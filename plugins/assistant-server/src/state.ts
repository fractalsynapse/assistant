import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { openDatabase, transaction } from '../../journal/src/database.js';
import { defaults, type Answer, type Submission, type Profile, type ProviderEvent, type Registration, type Snapshot } from './contracts.js';

import { deviceSessionSeconds, type OwnerIdentity } from '../../identity/src/contracts.js';
import { WorkQueue, StateConflict, UnknownRecord } from './work-queue.js';
export { StateConflict, UnknownRecord };

export interface StateOptions { path: string; owner?: string; provider: string; allowFixture?: boolean; identity?: OwnerIdentity }

const deviceTtlMs = 7 * 24 * 60 * 60 * 1000;
const providerId = 'phase-one-provider';
const providerOnlineMs = 8_000;

function digest(value: string): Buffer { return createHash('sha256').update(value).digest(); }

/** Owns the shared profile, devices and assigned work for one owner. */
export class AssistantState {
  readonly #queue: WorkQueue;
  readonly #db: DatabaseSync;
  readonly #owner: Buffer | undefined;
  readonly #identity: boolean;
  readonly #provider: Buffer;
  #lastContact = 0;
  #presenceTimer: ReturnType<typeof setTimeout> | undefined;
  readonly #listeners = new Set<() => void>();

  readonly #allowFixture: boolean;

  constructor(options: StateOptions) {
    this.#allowFixture = Boolean(options.allowFixture);
    this.#owner = options.owner && !options.identity ? digest(options.owner) : undefined;
    this.#identity = Boolean(options.identity);
    this.#provider = digest(options.provider);
    this.#db = openDatabase(options.path, `
      CREATE TABLE IF NOT EXISTS owner_identity (id INTEGER PRIMARY KEY CHECK (id = 1),
        issuer TEXT NOT NULL, subject TEXT NOT NULL) STRICT;
      CREATE TABLE IF NOT EXISTS profile (id INTEGER PRIMARY KEY, json TEXT NOT NULL) STRICT;
      CREATE TABLE IF NOT EXISTS devices (id TEXT PRIMARY KEY, name TEXT NOT NULL,
        token TEXT NOT NULL UNIQUE, expires INTEGER NOT NULL) STRICT;
      CREATE TABLE IF NOT EXISTS providers (id TEXT PRIMARY KEY, name TEXT NOT NULL, version TEXT NOT NULL) STRICT;
      CREATE TABLE IF NOT EXISTS revoked_provider_keys (fingerprint TEXT PRIMARY KEY) STRICT;
      CREATE TABLE IF NOT EXISTS tasks (id TEXT PRIMARY KEY, revision INTEGER NOT NULL, json TEXT NOT NULL) STRICT;
      CREATE TABLE IF NOT EXISTS provider_events (id TEXT PRIMARY KEY, payload TEXT NOT NULL) STRICT;
      CREATE TABLE IF NOT EXISTS changes (cursor INTEGER PRIMARY KEY CHECK (cursor = 1), revision INTEGER NOT NULL) STRICT;
      CREATE TABLE IF NOT EXISTS connection_checks (id TEXT PRIMARY KEY, tool_count INTEGER) STRICT;
      INSERT OR IGNORE INTO changes VALUES (1, 0);
    `);
    try {
      this.#queue = new WorkQueue(this.#db);
      const bound = this.#db.prepare('SELECT issuer, subject FROM owner_identity WHERE id = 1').get();
      const identity = options.identity;
      if (bound && (identity?.issuer !== bound.issuer || identity?.subject !== bound.subject)) {
        throw new Error('Assistant data is already bound to a different identity configuration');
      }
      if (identity && !bound) this.#changed(() => {
        this.#db.prepare('INSERT INTO owner_identity VALUES (1, ?, ?)').run(identity.issuer, identity.subject);
        this.#db.prepare('DELETE FROM devices').run();
        return true;
      });
    } catch (error) {
      this.#db.close();
      throw error;
    }
    this.#db.prepare('INSERT OR IGNORE INTO profile VALUES (1, ?)').run(JSON.stringify(defaults));
  }

  signIn(passcode: string, name: string): string | undefined {
    if (!this.#owner || !timingSafeEqual(this.#owner, digest(passcode))) return;
    return this.#newDevice(name, deviceTtlMs);
  }

  enroll(name: string): string {
    if (!this.#identity) throw new Error('Configure owner identity before enrolling a device');
    return this.#newDevice(name, deviceSessionSeconds * 1000);
  }

  #newDevice(name: string, ttl: number): string {
    const token = randomBytes(32).toString('base64url');
    const now = Date.now();
    this.#changed(() => {
      this.#db.prepare('DELETE FROM devices WHERE expires <= ?').run(now);
      this.#db.prepare('INSERT INTO devices VALUES (?, ?, ?, ?)')
        .run(randomUUID(), name, digest(token).toString('hex'), now + ttl);
      return true;
    });
    return token;
  }

  session(token: string | undefined): string | undefined {
    if (!token || !/^[a-zA-Z0-9_-]{43}$/.test(token)) return;
    const row = this.#db.prepare('SELECT id FROM devices WHERE token = ? AND expires > ?')
      .get(digest(token).toString('hex'), Date.now());
    return typeof row?.id === 'string' ? row.id : undefined;
  }

  revoke(id: string): void {
    if (!this.#changed(() => Boolean(this.#db.prepare('DELETE FROM devices WHERE id = ?').run(id).changes))) {
      throw new UnknownRecord('Device not found');
    }
  }

  allowsProvider(secret: string): boolean {
    return timingSafeEqual(this.#provider, digest(secret)) && !this.#providerRevoked();
  }

  revokeProvider(id: string): void {
    if (id !== providerId) throw new UnknownRecord('Provider not found');
    this.#changed(() => Boolean(this.#db.prepare('INSERT OR IGNORE INTO revoked_provider_keys VALUES (?)')
      .run(this.#provider.toString('hex')).changes));
    clearTimeout(this.#presenceTimer);
    this.#lastContact = 0;
  }

  register(registration: Registration): void {
    this.#changed(() => Boolean(this.#db.prepare(`INSERT INTO providers VALUES (?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET name=excluded.name, version=excluded.version
      WHERE name<>excluded.name OR version<>excluded.version`).run(providerId, registration.name, registration.version).changes));
  }

  receive(event: ProviderEvent): void {
    this.#changed(() => {
      const stored = this.#db.prepare('SELECT payload FROM provider_events WHERE id = ?').get(event.id);
      const payload = JSON.stringify(event.task);
      if (stored) {
        if (stored.payload !== payload) throw new StateConflict('This provider event ID was already used');
        return false;
      }
      if (!this.#db.prepare('SELECT id FROM providers WHERE id = ?').get(providerId)) {
        throw new StateConflict('Register the provider first');
      }
      const previous = this.#queue.assignedTask(event.task.id);
      if (!previous && !this.#allowFixture) throw new UnknownRecord('Assigned task not found');
      if (previous && (['completed', 'failed', 'interrupted'].includes(previous.status) ||
          event.task.revision !== previous.revision + 1 || event.task.status === 'queued' || event.task.title !== previous.title)) {
        throw new StateConflict('Invalid assigned task transition');
      }
      const result = this.#db.prepare(`INSERT INTO tasks VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE
        SET revision=excluded.revision, json=excluded.json WHERE tasks.revision < excluded.revision`)
        .run(event.task.id, event.task.revision, payload);
      if (!result.changes) throw new StateConflict('The task revision is stale');
      this.#db.prepare('INSERT INTO provider_events VALUES (?, ?)').run(event.id, payload);
      return true;
    });
  }

  submit(input: Submission, speechDevice?: string): void {
    this.#changed(() => {
      if (!this.#queue.submit(input)) return false;
      if (speechDevice) this.#queue.routeSpeech(input.id, speechDevice);
      return true;
    });
  }

  answer(input: Answer, speechDevice?: string): void {
    this.#changed(() => {
      if (!this.#queue.answer(input)) return false;
      if (speechDevice) this.#queue.routeSpeech(input.taskId, speechDevice);
      return true;
    });
  }

  speechTarget(task: string): string | undefined { return this.#queue.speechTarget(task); }

  speechTargets(): Record<string, string> { return this.#queue.speechTargets(); }

  hasAnswerReceipt(input: Omit<Answer, 'text'>): boolean { return this.#queue.hasAnswerReceipt(input); }

  checkQuestion(input: Omit<Answer, 'id' | 'text'>): void { this.#queue.checkQuestion(input); }

  assignedTask(id: string) { return this.#queue.assignedTask(id); }

  retireDemo(): void {
    this.#changed(() => {
      const demo = this.#db.prepare(
        "DELETE FROM tasks WHERE id = 'demo-handoff' AND revision = 1 AND id NOT IN (SELECT id FROM assignments)"
      ).run();
      if (demo.changes) this.#db.prepare("DELETE FROM provider_events WHERE id = 'demo-question-v1'").run();
      return Boolean(demo.changes);
    });
  }

  work() {
    if (!this.#db.prepare('SELECT id FROM providers WHERE id = ?').get(providerId)) {
      throw new StateConflict('Register the provider first');
    }
    this.#heartbeat();
    return this.#queue.list();
  }

  update(profile: Profile): void {
    this.#changed(() => {
      if (profile.revision !== this.profile.revision) throw new StateConflict('Settings changed. Load the latest profile.');
      this.#db.prepare('UPDATE profile SET json = ? WHERE id = 1')
        .run(JSON.stringify({ ...profile, revision: profile.revision + 1 }));
      return true;
    });
  }

  connectionChanged(id?: string, toolCount?: number | null): void {
    this.#changed(() => {
      if (id && toolCount === undefined) this.#db.prepare('DELETE FROM connection_checks WHERE id = ?').run(id);
      if (id && toolCount !== undefined) this.#db.prepare('INSERT OR REPLACE INTO connection_checks VALUES (?, ?)').run(id, toolCount);
      return true;
    });
  }

  connectionStatus(id: string): Pick<Snapshot['connections'][number], 'status' | 'toolCount'> {
    const check = this.#db.prepare('SELECT tool_count FROM connection_checks WHERE id = ?').get(id);
    if (!check) return { status: 'unchecked' };
    return typeof check.tool_count === 'number' ? { status: 'available', toolCount: check.tool_count } : { status: 'unavailable' };
  }

  get cursor(): number {
    return Number(this.#db.prepare('SELECT revision FROM changes WHERE cursor = 1').get()?.revision);
  }

  snapshot(sessionId: string, connections: Snapshot['connections']): Omit<Snapshot, 'voiceAvailable' | 'assignedTaskIds'> {
    const devices = this.#db.prepare('SELECT id, name FROM devices WHERE expires > ? ORDER BY rowid').all(Date.now());
    const providers = this.#db.prepare('SELECT id, name, version FROM providers').all();
    return { sessionId, connections, cursor: this.cursor, profile: this.profile,
      devices: devices.map((row) => ({ id: String(row.id), name: String(row.name) })),
      providers: providers.map((row) => ({ id: String(row.id), name: String(row.name), version: String(row.version),
        status: this.#providerRevoked() ? 'revoked' : this.#online ? 'online' : 'offline' })),
      tasks: this.#db.prepare('SELECT json FROM tasks ORDER BY rowid DESC').all().map((row) => JSON.parse(String(row.json))) };
  }

  onChange(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  close(): void {
    clearTimeout(this.#presenceTimer);
    this.#listeners.clear();
    this.#db.close();
  }

  #providerRevoked(): boolean {
    return Boolean(this.#db.prepare('SELECT fingerprint FROM revoked_provider_keys WHERE fingerprint = ?')
      .get(this.#provider.toString('hex')));
  }

  get #online(): boolean { return Date.now() - this.#lastContact < providerOnlineMs; }

  #heartbeat(): void {
    const online = this.#online;
    this.#lastContact = Date.now();
    if (!online) this.#changed(() => true);
    clearTimeout(this.#presenceTimer);
    this.#presenceTimer = setTimeout(() => this.#changed(() => true), providerOnlineMs);
    this.#presenceTimer.unref();
  }

  get profile(): Profile {
    return JSON.parse(String(this.#db.prepare('SELECT json FROM profile WHERE id = 1').get()?.json)) as Profile;
  }

  #changed(update: () => boolean): boolean {
    const changed = transaction(this.#db, () => {
      if (!update()) return false;
      this.#db.exec('UPDATE changes SET revision = revision + 1 WHERE cursor = 1');
      return true;
    });
    if (changed) for (const listener of this.#listeners) listener();
    return changed;
  }
}
