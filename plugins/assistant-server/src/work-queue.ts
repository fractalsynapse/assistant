import type { DatabaseSync } from 'node:sqlite';
import type { Answer, Submission, Task, Work } from './contracts.js';

export class StateConflict extends Error {}
export class UnknownRecord extends Error {}

export class WorkQueue {
  constructor(private readonly db: DatabaseSync) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS assignments (id TEXT PRIMARY KEY, text TEXT NOT NULL) STRICT;
      CREATE TABLE IF NOT EXISTS answers (id TEXT PRIMARY KEY, task TEXT NOT NULL, revision INTEGER NOT NULL,
        json TEXT NOT NULL, UNIQUE (task, revision)) STRICT;
      CREATE TABLE IF NOT EXISTS speech_routes (task TEXT PRIMARY KEY, device TEXT NOT NULL) STRICT;
    `);
  }

  submit({ id, text }: Submission): boolean {
    const previous = this.db.prepare('SELECT text FROM assignments WHERE id = ?').get(id);
    if (previous?.text === text) return false;
    if (this.task(id)) throw new StateConflict('This task ID was already used');
    const queued: Task = { id, title: text.slice(0, 160), revision: 0, status: 'queued' };
    this.db.prepare('INSERT INTO tasks VALUES (?, 0, ?)').run(id, JSON.stringify(queued));
    this.db.prepare('INSERT INTO assignments VALUES (?, ?)').run(id, text);
    return true;
  }

  task(id: string): Task | undefined {
    const row = this.db.prepare('SELECT json FROM tasks WHERE id = ?').get(id);
    return row ? JSON.parse(String(row.json)) as Task : undefined;
  }

  assignedTask(id: string): Task | undefined {
    return this.db.prepare('SELECT id FROM assignments WHERE id = ?').get(id) ? this.task(id) : undefined;
  }

  checkQuestion({ taskId, questionId, revision }: Omit<Answer, 'id' | 'text'>): void {
    const task = this.assignedTask(taskId);
    if (!task) {
      throw new UnknownRecord('Assigned task not found');
    }
    if (task.revision !== revision || task.question?.id !== questionId ||
        this.db.prepare('SELECT id FROM answers WHERE task = ? AND revision = ?').get(taskId, revision)) {
      throw new StateConflict('This question changed or already has an answer. Reload the task.');
    }
  }

  hasAnswerReceipt({ id, taskId, questionId, revision }: Omit<Answer, 'text'>): boolean {
    const row = this.db.prepare('SELECT json FROM answers WHERE id = ?').get(id);
    if (!row) return false;
    const previous = JSON.parse(String(row.json)) as Answer;
    if (previous.taskId !== taskId || previous.questionId !== questionId || previous.revision !== revision) {
      throw new StateConflict('This answer ID was already used');
    }
    return true;
  }

  answer(answer: Answer): boolean {
    const previous = this.db.prepare('SELECT json FROM answers WHERE id = ?').get(answer.id);
    const value = JSON.stringify(answer);
    if (previous?.json === value) return false;
    if (previous) throw new StateConflict('This answer ID was already used');
    this.checkQuestion(answer);
    this.db.prepare('INSERT INTO answers VALUES (?, ?, ?, ?)').run(answer.id, answer.taskId, answer.revision, value);
    return true;
  }

  routeSpeech(task: string, device: string): void {
    this.db.prepare(`INSERT INTO speech_routes VALUES (?, ?)
      ON CONFLICT(task) DO UPDATE SET device = excluded.device`).run(task, device);
  }

  speechTarget(id: string): string | undefined {
    const row = this.db.prepare(`SELECT device FROM speech_routes
      JOIN devices ON devices.id = device AND expires > ? WHERE task = ?`).get(Date.now(), id);
    return typeof row?.device === 'string' ? row.device : undefined;
  }

  speechTargets(): Record<string, string> {
    return Object.fromEntries(this.db.prepare(`SELECT task, device FROM speech_routes
      JOIN devices ON devices.id = device AND expires > ?`).all(Date.now())
      .map(({ task, device }) => [String(task), String(device)]));
  }

  list(): Work[] {
    return this.db.prepare(`
      SELECT assignments.text, tasks.json AS task, answers.json AS answer
      FROM assignments JOIN tasks USING (id)
      LEFT JOIN answers ON answers.task = tasks.id AND answers.revision = tasks.revision
      WHERE json_extract(tasks.json, '$.status') IN ('queued', 'running', 'waiting')
      ORDER BY assignments.rowid
    `).all().map(({ task, text, answer }) => ({
      task: JSON.parse(String(task)) as Task, text: String(text),
      ...(typeof answer === 'string' ? { answer: JSON.parse(answer) as Answer } : {}),
    }));
  }
}
