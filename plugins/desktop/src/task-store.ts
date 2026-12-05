import type { DatabaseSync, SQLOutputValue } from 'node:sqlite';
import { openDatabase } from '../../journal/src/database.js';

export interface LocalTask {
  id: string;
  label: string;
  status: 'running' | 'waiting' | 'completed' | 'failed' | 'interrupted';
  created: number;
  detail?: string;
}

function localTask({ id, label, status, created, detail }: Record<string, SQLOutputValue>): LocalTask {
  return { id: String(id), label: String(label), status: status as LocalTask['status'], created: Number(created),
    ...(typeof detail === 'string' ? { detail } : {}) };
}

export class LocalTaskStore {
  readonly #database: DatabaseSync;

  constructor(file: string) {
    this.#database = openDatabase(file, `
      CREATE TABLE IF NOT EXISTS desktop_tasks (
        id TEXT PRIMARY KEY, label TEXT NOT NULL, status TEXT NOT NULL,
        created INTEGER NOT NULL, detail TEXT
      ) STRICT;
      CREATE TABLE IF NOT EXISTS desktop_conversations (
        scope TEXT PRIMARY KEY, thread_id TEXT NOT NULL
      ) STRICT;
    `);
  }

  save(task: LocalTask): void {
    this.#database.prepare(`
      INSERT INTO desktop_tasks (id, label, status, created, detail) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET status=excluded.status, detail=excluded.detail
    `).run(task.id, task.label, task.status, task.created, task.detail ?? null);
  }

  list(): readonly LocalTask[] {
    return this.#database.prepare(
      'SELECT id, label, status, created, detail FROM desktop_tasks ORDER BY created DESC, rowid DESC',
    ).all().map(localTask);
  }

  get(id: string): LocalTask | undefined {
    const row = this.#database.prepare('SELECT id, label, status, created, detail FROM desktop_tasks WHERE id=?').get(id);
    return row ? localTask(row) : undefined;
  }

  get busy(): boolean {
    return Boolean(this.#database.prepare("SELECT 1 FROM desktop_tasks WHERE status IN ('running', 'waiting') LIMIT 1").get());
  }

  recover(): void {
    this.#database.exec("UPDATE desktop_tasks SET status='interrupted' WHERE status IN ('running','waiting')");
  }

  conversation(scope: string): string | undefined {
    const id = this.#database.prepare('SELECT thread_id FROM desktop_conversations WHERE scope=?').get(scope)?.thread_id;
    return typeof id === 'string' ? id : undefined;
  }

  rememberConversation(scope: string, threadId: string): void {
    this.#database.prepare('INSERT INTO desktop_conversations (scope, thread_id) VALUES (?, ?)').run(scope, threadId);
  }

  forgetConversation(scope: string): void {
    this.#database.prepare('DELETE FROM desktop_conversations WHERE scope=?').run(scope);
  }

  close(): void {
    this.#database.close();
  }
}
