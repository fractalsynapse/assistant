import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { openDatabase, transaction } from '../../journal/src/database.js';
import { watchKey, type TimelinePoint, type WatchIdentity, type WatchOutcome, type WatchReplyRecovery } from './contracts.js';

const offeredPrefix = 'offered:';
const readiness = 'INTEGER NOT NULL DEFAULT 1 CHECK (ready IN (0, 1))';
const recoveryColumn = "TEXT CHECK (recovery IN ('queued', 'uncertain-open', 'uncertain-moved'))";

export interface WatchConnection {
  id: string;
  kind: 'arcnexus' | 'platfolio';
  origin: string;
  scope: string;
  feedOrigin?: string;
  webOrigin?: string;
  unavailable?: true;
}

export interface StoredWatch {
  key: string;
  identity: WatchIdentity;
  label: string;
  terminal?: WatchOutcome;
  accessNotice?: string;
}

export class WatchStore {
  readonly #database: DatabaseSync;

  constructor(path: string) {
    this.#database = openDatabase(path, `
      CREATE TABLE IF NOT EXISTS desktop_watches (
        key TEXT PRIMARY KEY, connection TEXT NOT NULL, scope TEXT NOT NULL,
        task TEXT NOT NULL, label TEXT NOT NULL, terminal TEXT CHECK (terminal IN ('completed', 'failed')),
        access_notice TEXT
      ) STRICT;
      CREATE TABLE IF NOT EXISTS desktop_watch_acknowledgments (key TEXT PRIMARY KEY) STRICT;
      CREATE TABLE IF NOT EXISTS desktop_watch_replies (
        watch TEXT NOT NULL, gate TEXT NOT NULL,
        outcome TEXT NOT NULL CHECK (outcome IN ('pending', 'queued', 'uncertain')),
        operation TEXT, recovery ${recoveryColumn},
        PRIMARY KEY (watch, gate)
      ) STRICT;
      CREATE TABLE IF NOT EXISTS desktop_watch_cursors (
        watch TEXT NOT NULL, execution TEXT NOT NULL, sequence TEXT NOT NULL, cursor TEXT NOT NULL,
        PRIMARY KEY (watch, execution)
      ) STRICT;
      CREATE TABLE IF NOT EXISTS desktop_watch_connections (
        id TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK (kind IN ('arcnexus', 'platfolio')),
        origin TEXT NOT NULL, scope TEXT NOT NULL, feed_origin TEXT, web_origin TEXT, ready ${readiness}
      ) STRICT;
    `);
    this.#ensureColumn('desktop_watch_connections', 'feed_origin');
    this.#ensureColumn('desktop_watch_connections', 'web_origin');
    this.#ensureColumn('desktop_watch_connections', 'ready', readiness);
    this.#ensureColumn('desktop_watch_replies', 'operation');
    this.#ensureColumn('desktop_watch_replies', 'recovery', recoveryColumn);
    this.#ensureColumn('desktop_watches', 'access_notice');
  }

  connections(): readonly WatchConnection[] {
    return this.#database.prepare('SELECT * FROM desktop_watch_connections ORDER BY rowid').all()
      .map(({ id, kind, origin, scope, feed_origin, web_origin, ready }) => ({
        id: String(id), kind: kind === 'arcnexus' ? 'arcnexus' : 'platfolio', origin: String(origin), scope: String(scope),
        ...(typeof feed_origin === 'string' ? { feedOrigin: feed_origin } : {}),
        ...(typeof web_origin === 'string' ? { webOrigin: web_origin } : {}),
        ...(ready === 1 ? {} : { unavailable: true as const }),
      }));
  }

  connect({ id, kind, origin, scope, feedOrigin, webOrigin }: WatchConnection): void {
    this.#database.prepare('INSERT INTO desktop_watch_connections (id, kind, origin, scope, feed_origin, web_origin, ready) VALUES (?, ?, ?, ?, ?, ?, 0)')
      .run(id, kind, origin, scope, feedOrigin ?? null, webOrigin ?? null);
  }

  activate(id: string): void {
    this.#database.prepare('UPDATE desktop_watch_connections SET ready = 1 WHERE id = ?').run(id);
  }

  deactivate(id: string): boolean {
    return this.#database.prepare('UPDATE desktop_watch_connections SET ready = 0 WHERE id = ?').run(id).changes > 0;
  }

  disconnect(id: string): void {
    this.#database.prepare('DELETE FROM desktop_watch_connections WHERE id = ?').run(id);
  }

  add(identity: WatchIdentity): boolean {
    return this.#database.prepare(`
      INSERT OR IGNORE INTO desktop_watches (key, connection, scope, task, label) VALUES (?, ?, ?, ?, ?)
    `).run(watchKey(identity), identity.connection, identity.scope, identity.id, identity.id).changes > 0;
  }

  list(): readonly StoredWatch[] {
    return this.#database.prepare('SELECT * FROM desktop_watches ORDER BY rowid').all()
      .map(({ key, connection, scope, task, label, terminal, access_notice }) => ({
        key: String(key), identity: { connection: String(connection), scope: String(scope), id: String(task) },
        label: String(label),
        ...(terminal === 'completed' || terminal === 'failed' ? { terminal } : {}),
        ...(typeof access_notice === 'string' ? { accessNotice: access_notice } : {}),
      }));
  }

  denyAccess(key: string): void {
    this.#database.prepare('UPDATE desktop_watches SET access_notice = ? WHERE key = ? AND access_notice IS NULL AND terminal IS NULL')
      .run(randomUUID(), key);
  }

  recordAccess(key: string, label: string): void {
    this.#database.prepare('UPDATE desktop_watches SET label = ?, access_notice = NULL WHERE key = ? AND (label != ? OR access_notice IS NOT NULL)')
      .run(label, key, label);
  }

  isTerminal(key: string): boolean {
    return Boolean(this.#database.prepare('SELECT 1 FROM desktop_watches WHERE key = ? AND terminal IS NOT NULL').get(key));
  }

  finish(key: string, label: string, outcome: WatchOutcome): void {
    this.#database.prepare('UPDATE desktop_watches SET label = ?, terminal = ?, access_notice = NULL WHERE key = ? AND terminal IS NULL')
      .run(label, outcome, key);
  }

  acknowledged(key: string): boolean {
    return Boolean(this.#database.prepare('SELECT 1 FROM desktop_watch_acknowledgments WHERE key = ?').get(key));
  }

  acknowledge(key: string): void {
    this.#database.prepare('INSERT OR IGNORE INTO desktop_watch_acknowledgments (key) VALUES (?)').run(key);
  }

  acknowledgeOffer(key: string): void {
    transaction(this.#database, () => {
      this.acknowledge(key);
      this.#database.prepare('DELETE FROM desktop_watch_acknowledgments WHERE key GLOB ?').run(offeredPrefix + '*');
      this.acknowledge(offeredPrefix + key);
    });
  }

  latestOffer(): string | undefined {
    return this.latestAcknowledgment(offeredPrefix)?.slice(offeredPrefix.length);
  }

  latestAcknowledgment(prefix: string): string | undefined {
    const row = this.#database.prepare(
      'SELECT key FROM desktop_watch_acknowledgments WHERE key GLOB ? ORDER BY rowid DESC LIMIT 1',
    ).get(prefix + '*');
    if (typeof row?.key === 'string') return row.key;
  }

  replied(watch: string, gate: string): boolean {
    return Boolean(this.#database.prepare('SELECT 1 FROM desktop_watch_replies WHERE watch = ? AND gate = ?').get(watch, gate));
  }

  reserveReply(watch: string, gate: string): string | undefined {
    const operation = randomUUID();
    const result = this.#database.prepare("INSERT OR IGNORE INTO desktop_watch_replies (watch, gate, outcome, operation) VALUES (?, ?, 'pending', ?)")
      .run(watch, gate, operation);
    return result.changes ? operation : undefined;
  }

  settleReply(watch: string, gate: string, outcome: 'queued' | 'uncertain'): void {
    this.#database.prepare("UPDATE desktop_watch_replies SET outcome = ? WHERE watch = ? AND gate = ? AND outcome = 'pending'")
      .run(outcome, watch, gate);
  }

  hasReplyToRecover(watch: string): boolean {
    return !!this.#database.prepare(`
      SELECT 1 FROM desktop_watch_replies WHERE watch = ?
      AND (outcome = 'pending' OR (outcome = 'uncertain' AND operation IS NOT NULL))
    `).get(watch);
  }

  unconfirmedReplies(watch: string) {
    return this.#database.prepare(
      "SELECT gate, operation, outcome FROM desktop_watch_replies WHERE watch = ? AND outcome != 'queued' ORDER BY rowid",
    ).all(watch).map(({ gate, operation, outcome }) => ({
      gate: String(gate), operation: typeof operation === 'string' ? operation : null,
      interrupted: outcome === 'pending',
    }));
  }

  recoverReply(watch: string, gate: string, operation: string | null, recovery: WatchReplyRecovery): void {
    this.#database.prepare(`
      UPDATE desktop_watch_replies SET outcome = ?, recovery = ?
      WHERE watch = ? AND gate = ? AND operation IS ? AND outcome != 'queued'
    `).run(recovery === 'queued' ? 'queued' : 'uncertain', recovery, watch, gate, operation);
  }

  recoveredReplies(watch: string) {
    return this.#database.prepare(
      'SELECT gate, recovery FROM desktop_watch_replies WHERE watch = ? AND recovery IS NOT NULL ORDER BY rowid',
    ).all(watch).map(({ gate, recovery }) => ({ gate: String(gate), recovery: recovery as WatchReplyRecovery }));
  }

  cursor(watch: string, execution: string): string | undefined {
    const value = this.#database.prepare('SELECT cursor FROM desktop_watch_cursors WHERE watch = ? AND execution = ?')
      .get(watch, execution)?.cursor;
    return typeof value === 'string' ? value : undefined;
  }

  advance(watch: string, execution: string, { sequence, cursor }: TimelinePoint): boolean {
    const result = this.#database.prepare(`
      INSERT INTO desktop_watch_cursors VALUES (?, ?, ?, ?)
      ON CONFLICT(watch, execution) DO UPDATE SET sequence = excluded.sequence, cursor = excluded.cursor
      WHERE length(excluded.sequence) > length(desktop_watch_cursors.sequence)
        OR (length(excluded.sequence) = length(desktop_watch_cursors.sequence) AND excluded.sequence > desktop_watch_cursors.sequence)
    `).run(watch, execution, sequence, cursor);
    return result.changes > 0;
  }

  close(): void {
    this.#database.close();
  }

  #ensureColumn(table: 'desktop_watches' | 'desktop_watch_connections' | 'desktop_watch_replies',
                column: 'feed_origin' | 'web_origin' | 'operation' | 'ready' | 'recovery' | 'access_notice', definition = 'TEXT'): void {
    if (!this.#database.prepare('PRAGMA table_info(' + table + ')').all().some(({ name }) => name === column)) {
      this.#database.exec('ALTER TABLE ' + table + ' ADD COLUMN ' + column + ' ' + definition);
    }
  }
}
