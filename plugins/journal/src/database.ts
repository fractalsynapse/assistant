import { closeSync, openSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

export function openDatabase(path: string, schema: string): DatabaseSync {
  if (path !== ':memory:') closeSync(openSync(path, 'a', 0o600));
  const database = new DatabaseSync(path);
  try {
    database.exec('PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL;');
    database.exec(schema);
    return database;
  } catch (error) {
    database.close();
    throw error;
  }
}

export function transaction<T>(database: DatabaseSync, update: () => T): T {
  database.exec('BEGIN IMMEDIATE');
  try {
    const result = update();
    database.exec('COMMIT');
    return result;
  } catch (error) {
    database.exec('ROLLBACK');
    throw error;
  }
}

/** A separate lock database keeps recovery exclusive across worker processes. */
export function acquireWorkerLease(path: string): () => void {
  const database = openDatabase(path, '');
  try {
    database.exec('PRAGMA busy_timeout = 0; BEGIN EXCLUSIVE;');
  } catch (error) {
    database.close();
    throw new Error('Worker state directory is already owned', { cause: error });
  }
  return () => database.close();
}
