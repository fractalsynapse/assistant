import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type {
  AgentBatch, AgentCapability, AgentCommit, AgentSource, JsonValue,
} from '../../../packages/agent/src/work/contracts.js';
import { openDatabase, transaction } from './database.js';

export class SqliteInbox implements AgentSource {
  readonly name = 'sqlite-inbox';
  readonly #database: DatabaseSync;

  constructor(path: string, private readonly scope: string) {
    this.#database = openDatabase(path, `
      CREATE TABLE IF NOT EXISTS inbox (
        scope TEXT NOT NULL,
        key TEXT NOT NULL,
        version TEXT NOT NULL,
        data TEXT NOT NULL,
        consumed INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY(scope, key)
      ) STRICT;
      CREATE TABLE IF NOT EXISTS inbox_receipts (
        scope TEXT NOT NULL,
        operation TEXT NOT NULL,
        result TEXT NOT NULL,
        PRIMARY KEY(scope, operation)
      ) STRICT;
    `);
  }

  put(key: string, data: JsonValue): string {
    if (!key.trim()) throw new Error('Inbox key is required');
    const version = randomUUID();
    this.#database.prepare(`
      INSERT INTO inbox (scope, key, version, data) VALUES (?, ?, ?, ?)
      ON CONFLICT(scope, key) DO UPDATE SET version=excluded.version, data=excluded.data, consumed=0
    `).run(this.scope, key, version, JSON.stringify(data));
    return version;
  }

  async scan(signal: AbortSignal): Promise<readonly AgentBatch[]> {
    signal.throwIfAborted();
    return this.#database.prepare(`
      SELECT key, version, data FROM inbox WHERE scope=? AND consumed=0 ORDER BY rowid
    `).all(this.scope).map(({ key, version, data }) => ({
      inputs: [{ key: String(key), version: String(version) }],
      data: JSON.parse(String(data)) as JsonValue,
    }));
  }

  async commit({ operationId, batch, result }: AgentCommit, signal: AbortSignal): Promise<'committed' | 'stale'> {
    signal.throwIfAborted();
    return transaction(this.#database, () => {
      const receipt = this.#database.prepare('SELECT 1 FROM inbox_receipts WHERE scope=? AND operation=?');
      if (receipt.get(this.scope, operationId)) return 'committed';
      const current = this.#database.prepare('SELECT 1 FROM inbox WHERE scope=? AND key=? AND version=? AND consumed=0');
      if (!batch.inputs.every(({ key, version }) => current.get(this.scope, key, version))) return 'stale';
      const consume = this.#database.prepare('UPDATE inbox SET consumed=1 WHERE scope=? AND key=? AND version=?');
      for (const { key, version } of batch.inputs) consume.run(this.scope, key, version);
      this.#database.prepare('INSERT INTO inbox_receipts (scope, operation, result) VALUES (?, ?, ?)')
        .run(this.scope, operationId, JSON.stringify(result));
      return 'committed';
    });
  }

  lookupCapability(): AgentCapability {
    return {
      name: 'lookup',
      description: 'Read a versioned record from the current batch',
      inputSchema: {
        type: 'object', properties: { key: { type: 'string' } }, required: ['key'], additionalProperties: false,
      },
      parse(value) {
        if (typeof value === 'object' && value !== null && 'key' in value && typeof value.key === 'string') {
          return value.key;
        }
        throw new Error('Expected an inbox key');
      },
      authorize: (context, key) => context.scope === this.scope && context.inputs.some((input) => input.key === key),
      invoke: (context, key) => {
        const selected = context.inputs.find((input) => input.key === key);
        if (!selected) throw new Error('Inbox key is outside the batch');
        const row = this.#database.prepare('SELECT data FROM inbox WHERE scope=? AND key=? AND version=?')
          .get(this.scope, selected.key, selected.version);
        if (!row) throw new Error('Inbox version is unavailable');
        return JSON.parse(String(row.data)) as JsonValue;
      },
      parseResult: (result) => result as JsonValue,
    };
  }

  close(): void {
    this.#database.close();
  }
}
