import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const SQLITE_BUSY = 5;

// Anchored to the project, not the working directory, so that both production
// processes open the same file however they are started.
export const DEFAULT_DB_PATH = resolve(import.meta.dirname, '../data/orders.db');

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS products (
    id    INTEGER PRIMARY KEY,
    name  TEXT NOT NULL,
    stock INTEGER NOT NULL CHECK (stock >= 0)
  ) STRICT;

  CREATE TABLE IF NOT EXISTS orders (
    id             TEXT PRIMARY KEY,
    customer_email TEXT NOT NULL,
    created_at     TEXT NOT NULL
  ) STRICT;

  CREATE TABLE IF NOT EXISTS order_items (
    order_id   TEXT NOT NULL REFERENCES orders (id),
    product_id INTEGER NOT NULL REFERENCES products (id),
    quantity   INTEGER NOT NULL CHECK (quantity > 0),
    PRIMARY KEY (order_id, product_id)
  ) STRICT, WITHOUT ROWID;
`;

export function isBusyError(err) {
  // The low byte is the primary code; extended codes such as
  // SQLITE_BUSY_SNAPSHOT carry detail in the higher bits.
  return err?.code === 'ERR_SQLITE_ERROR' && (err.errcode & 0xff) === SQLITE_BUSY;
}

/**
 * Runs fn in a write transaction. BEGIN IMMEDIATE takes the write lock up
 * front, so nothing fn reads can be changed by the other process before commit.
 * fn must be synchronous.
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

// Switching a new file to WAL can fail with SQLITE_BUSY without honouring the
// busy timeout, which happens when both processes first start together.
function enableWal(db) {
  const deadline = Date.now() + 5000;
  for (;;) {
    try {
      db.exec('PRAGMA journal_mode = WAL');
      return;
    } catch (err) {
      if (!isBusyError(err) || Date.now() > deadline) throw err;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);
    }
  }
}

export function openDatabase(path = DEFAULT_DB_PATH, { busyTimeoutMs = 2000 } = {}) {
  mkdirSync(dirname(path), { recursive: true });
  // Waiting for the lock blocks this process's event loop, so the timeout is
  // short; write transactions here are very brief.
  const db = new DatabaseSync(path, {
    timeout: busyTimeoutMs,
    enableForeignKeyConstraints: true,
  });
  try {
    enableWal(db);
    writeTransaction(db, () => db.exec(SCHEMA));
    return db;
  } catch (err) {
    db.close();
    throw err;
  }
}
