import type { DatabaseSync } from 'node:sqlite';
import { openDatabase, transaction } from '../../journal/src/database.js';

const retentionMs = 7 * 24 * 60 * 60 * 1000;
const recentLimit = 8;

export interface VoiceExchange {
  user: string;
  assistant: string;
  interrupted: boolean;
}

export interface VoiceSummary {
  summary: string;
  topic: string;
}

export interface ResumeOffer {
  id: number;
  topic: string;
}

type Summarize = (exchange: VoiceExchange) => Promise<VoiceSummary | undefined>;

interface MemoryRow {
  id: number;
  summary: string;
  topic: string | null;
  offered: number;
}

/** Recent voice context scoped to one private Assistant profile. */
export class VoiceMemory {
  readonly #db: DatabaseSync;
  readonly #pending = new Set<Promise<void>>();
  #generation = 0;

  constructor(path: string, private readonly summarize: Summarize) {
    this.#db = openDatabase(path, `
      PRAGMA secure_delete = ON;
      CREATE TABLE IF NOT EXISTS voice_memory (
        id INTEGER PRIMARY KEY AUTOINCREMENT, created INTEGER NOT NULL, summary TEXT NOT NULL,
        topic TEXT, offered INTEGER NOT NULL DEFAULT 0
      ) STRICT;
    `);
    this.#prune();
  }

  get recall(): string {
    return this.#recent().reverse().map(({ summary, topic, offered }) => {
      if (!topic) return summary;
      return summary + (offered ? ' Previously offered to resume: ' : ' Unfinished topic: ') + topic;
    }).join('\n');
  }

  get offer(): ResumeOffer | undefined {
    const row = this.#recent().find(({ topic }) => topic);
    return row?.topic && !row.offered ? { id: row.id, topic: row.topic } : undefined;
  }

  remember(exchange: VoiceExchange): Promise<void> {
    const generation = this.#generation;
    const created = Date.now();
    const work = this.summarize(exchange).then((result) => {
      if (!result || generation !== this.#generation || !result.summary.trim()) return;
      const topic = exchange.interrupted ? result.topic.trim().slice(0, 120) : '';
      transaction(this.#db, () => {
        this.#db.prepare('INSERT INTO voice_memory (created, summary, topic) VALUES (?, ?, ?)')
          .run(created, result.summary.trim().slice(0, 320), topic || null);
        this.#prune();
      });
    });
    this.#pending.add(work);
    void work.then(() => this.#pending.delete(work), () => this.#pending.delete(work));
    return work;
  }

  offered(id: number): void {
    this.#db.prepare('UPDATE voice_memory SET offered=1 WHERE id=?').run(id);
  }

  clear(): void {
    ++this.#generation;
    this.#db.exec('DELETE FROM voice_memory; PRAGMA wal_checkpoint(TRUNCATE);');
  }

  async close(): Promise<void> {
    await Promise.allSettled(this.#pending);
    this.#db.close();
  }

  #recent(): MemoryRow[] {
    return this.#db.prepare(`
      SELECT id, summary, topic, offered FROM voice_memory
      WHERE created >= ? ORDER BY created DESC, id DESC LIMIT ?
    `).all(Date.now() - retentionMs, recentLimit) as unknown as MemoryRow[];
  }

  #prune(): void {
    this.#db.prepare(`
      DELETE FROM voice_memory WHERE created < ? OR id NOT IN (
        SELECT id FROM voice_memory ORDER BY created DESC, id DESC LIMIT ?
      )
    `).run(Date.now() - retentionMs, recentLimit);
  }
}
