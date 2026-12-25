// #region open
import { Database } from 'node:sqlite';

type Options = { timeout?: number; synchronous?: 'FULL' | 'NORMAL' };

export function openDatabase(
  path: string,
  { timeout = 5000, synchronous = 'FULL' }: Options = {},
): Database {
  // node:sqlite waits 0 ms for a lock unless you say otherwise.
  const db = new Database(path, { timeout });
  db.exec('PRAGMA journal_mode = WAL');
  // FULL syncs every commit. NORMAL is faster and can lose the last commits in a power cut.
  db.exec(`PRAGMA synchronous = ${synchronous}`);
  return db;
}
// #endregion
