import type { DatabaseSync } from 'node:sqlite';
import { openDatabase } from '../../journal/src/database.js';
import { watchKey, type WatchIdentity, type WatchOutcome } from './contracts.js';

export interface WatchConnection {
  id: string;
  kind: 'arcnexus' | 'platfolio';
  origin: string;
  scope: string;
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
      CREATE TABLE IF NOT EXISTS desktop_watch_connections (
        id TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK (kind IN ('arcnexus', 'platfolio')),
        origin TEXT NOT NULL, scope TEXT NOT NULL
      ) STRICT;
    `);
  }

  connections(): readonly WatchConnection[] {
    return this.#database.prepare('SELECT * FROM desktop_watch_connections ORDER BY rowid').all()
      .map(({ id, kind, origin, scope }) => ({
        id: String(id), kind: kind === 'arcnexus' ? 'arcnexus' : 'platfolio', origin: String(origin), scope: String(scope),
      }));
  }

  connect({ id, kind, origin, scope }: WatchConnection): void {
    this.#database.prepare('INSERT INTO desktop_watch_connections VALUES (?, ?, ?, ?)').run(id, kind, origin, scope);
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

  close(): void {
    this.#database.close();
  }
}
