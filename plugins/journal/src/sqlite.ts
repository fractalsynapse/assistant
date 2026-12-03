import type { DatabaseSync, StatementSync } from 'node:sqlite';
import type { AgentRun, JournalStorage, JournalUpdate } from '../../../packages/agent/src/work/journal.js';
import { openDatabase, transaction } from './database.js';

export class SqliteJournalStorage implements JournalStorage {
  readonly #database: DatabaseSync;
  readonly #read: StatementSync;
  readonly #save: StatementSync;
  #closed = false;

  constructor(path: string) {
    const database = openDatabase(path, `
      CREATE TABLE IF NOT EXISTS agent_runs (
        scope TEXT NOT NULL,
        id TEXT NOT NULL,
        record TEXT NOT NULL,
        PRIMARY KEY(scope, id)
      ) STRICT;
    `);
    this.#database = database;
    try {
      this.#read = database.prepare('SELECT record FROM agent_runs WHERE scope = ? ORDER BY rowid');
      this.#save = database.prepare(`
        INSERT INTO agent_runs (scope, id, record) VALUES (?, ?, ?)
        ON CONFLICT(scope, id) DO UPDATE SET record = excluded.record
      `);
    } catch (error) {
      database.close();
      throw error;
    }
  }

  async transaction<T>(scope: string, apply: (rows: readonly AgentRun[]) => JournalUpdate<T>): Promise<T> {
    return transaction(this.#database, () => {
      const { value, writes } = apply(this.#read.all(scope).map(({ record }) => decode(record)));
      for (const run of writes ?? []) this.#save.run(scope, run.id, JSON.stringify(run));
      return value;
    });
  }

  close(): void {
    if (this.#closed) return;
    this.#database.close();
    this.#closed = true;
  }
}

function decode(record: unknown): AgentRun {
  if (typeof record !== 'string') throw new Error('Invalid journal record');
  return JSON.parse(record) as AgentRun;
}
