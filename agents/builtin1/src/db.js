import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const SQLITE_BUSY = 5;

// Mask off the extended code, so SQLITE_BUSY_SNAPSHOT etc. also match.
export const isBusy = (err) =>
  err?.code === 'ERR_SQLITE_ERROR' && (err.errcode & 0xff) === SQLITE_BUSY;

/**
 * Runs `fn` in a write transaction. BEGIN IMMEDIATE takes the write lock before
 * anything is read, so another process cannot change stock between our check
 * and our update. `fn` must be synchronous.
 */
export function writeTransaction(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    // SQLite rolls back by itself on some errors (e.g. disk full).
    if (db.isTransaction) db.exec('ROLLBACK');
    throw err;
  }
}

/**
 * `timeout` is how long (ms) to wait for the other process's write lock.
 * node:sqlite is synchronous, so that wait also blocks this event loop.
 */
export function openDatabase(path, { timeout = 2000 } = {}) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path, { timeout });
  try {
    enableWal(db);
    migrate(db);
  } catch (err) {
    db.close();
    throw err;
  }
  return db;
}

// Switching to WAL can report BUSY immediately, ignoring the timeout, when both
// processes start together on a new file.
function enableWal(db) {
  for (let attempt = 1; ; attempt++) {
    try {
      db.exec('PRAGMA journal_mode = WAL');
      return;
    } catch (err) {
      if (!isBusy(err) || attempt === 50) throw err;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
    }
  }
}

function migrate(db) {
  writeTransaction(db, () => {
    const { user_version: version } = db.prepare('PRAGMA user_version').get();
    if (version >= 1) return;
    db.exec(`
      CREATE TABLE products (
        id    INTEGER PRIMARY KEY,
        name  TEXT    NOT NULL,
        stock INTEGER NOT NULL CHECK (stock >= 0)
      ) STRICT;

      CREATE TABLE orders (
        id             TEXT PRIMARY KEY,
        customer_email TEXT NOT NULL,
        created_at     TEXT NOT NULL
      ) STRICT;

      CREATE TABLE order_items (
        order_id   TEXT    NOT NULL REFERENCES orders (id),
        product_id INTEGER NOT NULL REFERENCES products (id),
        quantity   INTEGER NOT NULL CHECK (quantity > 0),
        PRIMARY KEY (order_id, product_id)
      ) STRICT, WITHOUT ROWID;

      PRAGMA user_version = 1;
    `);
  });
}
