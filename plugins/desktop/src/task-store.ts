import type { DatabaseSync } from 'node:sqlite';
import { openDatabase } from '../../journal/src/database.js';

export interface LocalTask {
  id: string;
  label: string;
  status: 'running' | 'waiting' | 'completed' | 'failed' | 'interrupted';
  created: number;
  detail?: string;
}

export class LocalTaskStore {
  readonly #database: DatabaseSync;

  constructor(file: string) {
    this.#database = openDatabase(file, `
      CREATE TABLE IF NOT EXISTS desktop_tasks (
        id TEXT PRIMARY KEY, label TEXT NOT NULL, status TEXT NOT NULL,
        created INTEGER NOT NULL, detail TEXT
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
    ).all().map(({ id, label, status, created, detail }) => ({
      id: String(id), label: String(label), status: status as LocalTask['status'], created: Number(created),
      ...(typeof detail === 'string' ? { detail } : {}),
    }));
  }

  recover(): void {
    this.#database.exec("UPDATE desktop_tasks SET status='interrupted' WHERE status IN ('running','waiting')");
  }

  close(): void {
    this.#database.close();
  }
}
