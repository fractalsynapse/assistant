import type { DatabaseSync } from 'node:sqlite';
import { openDatabase } from '../../journal/src/database.js';
import { watchKey, type WatchIdentity, type WatchOutcome } from './contracts.js';

export interface WatchConnection {
  id: string;
  kind: 'arcnexus' | 'platfolio';
  origin: string;
  scope: string;
  feedOrigin?: string;
}

export interface StoredWatch {
  key: string;
  identity: WatchIdentity;
  label: string;
  terminal?: WatchOutcome;
}

export class WatchStore {
  readonly #database: DatabaseSync;

  constructor(path: string) {
    this.#database = openDatabase(path, `
      CREATE TABLE IF NOT EXISTS desktop_watches (
        key TEXT PRIMARY KEY, connection TEXT NOT NULL, scope TEXT NOT NULL,
        task TEXT NOT NULL, label TEXT NOT NULL, terminal TEXT CHECK (terminal IN ('completed', 'failed'))
      ) STRICT;
      CREATE TABLE IF NOT EXISTS desktop_watch_acknowledgments (key TEXT PRIMARY KEY) STRICT;
      CREATE TABLE IF NOT EXISTS desktop_watch_replies (
        watch TEXT NOT NULL, gate TEXT NOT NULL,
        outcome TEXT NOT NULL CHECK (outcome IN ('pending', 'queued', 'uncertain')),
        PRIMARY KEY (watch, gate)
      ) STRICT;
      CREATE TABLE IF NOT EXISTS desktop_watch_connections (
        id TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK (kind IN ('arcnexus', 'platfolio')),
        origin TEXT NOT NULL, scope TEXT NOT NULL, feed_origin TEXT
      ) STRICT;
    `);
    const columns = this.#database.prepare('PRAGMA table_info(desktop_watch_connections)').all();
    if (!columns.some(({ name }) => name === 'feed_origin')) {
      this.#database.exec('ALTER TABLE desktop_watch_connections ADD COLUMN feed_origin TEXT');
    }
  }

  connections(): readonly WatchConnection[] {
    return this.#database.prepare('SELECT * FROM desktop_watch_connections ORDER BY rowid').all()
      .map(({ id, kind, origin, scope, feed_origin }) => ({
        id: String(id), kind: kind === 'arcnexus' ? 'arcnexus' : 'platfolio', origin: String(origin), scope: String(scope),
        ...(typeof feed_origin === 'string' ? { feedOrigin: feed_origin } : {}),
      }));
  }

  connect({ id, kind, origin, scope, feedOrigin }: WatchConnection): void {
    this.#database.prepare('INSERT INTO desktop_watch_connections (id, kind, origin, scope, feed_origin) VALUES (?, ?, ?, ?, ?)')
      .run(id, kind, origin, scope, feedOrigin ?? null);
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
      .map(({ key, connection, scope, task, label, terminal }) => ({
        key: String(key), identity: { connection: String(connection), scope: String(scope), id: String(task) },
        label: String(label),
        ...(terminal === 'completed' || terminal === 'failed' ? { terminal } : {}),
      }));
  }

  finish(key: string, label: string, outcome: WatchOutcome): void {
    this.#database.prepare('UPDATE desktop_watches SET label = ?, terminal = ? WHERE key = ? AND terminal IS NULL')
      .run(label, outcome, key);
  }

  acknowledged(key: string): boolean {
    return Boolean(this.#database.prepare('SELECT 1 FROM desktop_watch_acknowledgments WHERE key = ?').get(key));
  }

  acknowledge(key: string): void {
    this.#database.prepare('INSERT OR IGNORE INTO desktop_watch_acknowledgments (key) VALUES (?)').run(key);
  }

  replied(watch: string, gate: string): boolean {
    return Boolean(this.#database.prepare('SELECT 1 FROM desktop_watch_replies WHERE watch = ? AND gate = ?').get(watch, gate));
  }

  reserveReply(watch: string, gate: string): boolean {
    return this.#database.prepare("INSERT OR IGNORE INTO desktop_watch_replies VALUES (?, ?, 'pending')")
      .run(watch, gate).changes > 0;
  }

  settleReply(watch: string, gate: string, outcome: 'queued' | 'uncertain'): void {
    this.#database.prepare("UPDATE desktop_watch_replies SET outcome = ? WHERE watch = ? AND gate = ? AND outcome = 'pending'")
      .run(outcome, watch, gate);
  }

  close(): void {
    this.#database.close();
  }
}
