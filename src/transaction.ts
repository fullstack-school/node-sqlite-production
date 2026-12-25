// #region transaction
import type { Database } from 'node:sqlite';

export function transaction<T>(db: Database, fn: () => T): T {
  // Take the write lock now, while the busy timeout still applies.
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    if (result instanceof Promise) throw new TypeError('A transaction function must not be async');
    db.exec('COMMIT');
    return result;
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK');
    throw error;
  }
}
// #endregion
