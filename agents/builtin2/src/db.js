import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const SCHEMA_VERSION = 1;
const SCHEMA = `
  CREATE TABLE products (
    id    INTEGER PRIMARY KEY,
    name  TEXT NOT NULL,
    stock INTEGER NOT NULL CHECK (stock >= 0)
  ) STRICT;

  CREATE TABLE orders (
    id             TEXT PRIMARY KEY,
    customer_email TEXT NOT NULL,
    created_at     TEXT NOT NULL
  ) STRICT;

  CREATE TABLE order_items (
    order_id   TEXT NOT NULL REFERENCES orders(id),
    product_id INTEGER NOT NULL REFERENCES products(id),
    quantity   INTEGER NOT NULL CHECK (quantity > 0),
    PRIMARY KEY (order_id, product_id)
  ) STRICT, WITHOUT ROWID;
`;

// The low byte of errcode is the primary code; the rest is the extended code.
const SQLITE_BUSY = 5;
export const isBusy = (err) =>
  err?.code === 'ERR_SQLITE_ERROR' && (err.errcode & 0xff) === SQLITE_BUSY;

/**
 * Runs fn in a write transaction. BEGIN IMMEDIATE takes the write lock up
 * front, so nothing fn reads can be changed by another process before commit.
 * A plain BEGIN would take it at the first write, which fails with SQLITE_BUSY
 * (without waiting) if another process wrote since our first read.
 */
export function withWriteTransaction(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    if (db.isTransaction) db.exec('ROLLBACK');
    throw err;
  }
}

// Switching a new file to WAL can report SQLITE_BUSY without honouring the
// busy timeout when two processes start together, so retry it here.
function enableWal(db, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      db.exec('PRAGMA journal_mode = WAL');
      return;
    } catch (err) {
      if (!isBusy(err) || Date.now() >= deadline) throw err;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
    }
  }
}

export function openDatabase(file, { busyTimeoutMs = 2000 } = {}) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  // node:sqlite is synchronous: waiting for a lock blocks this process's event
  // loop, so the timeout is kept fairly short.
  const db = new DatabaseSync(file, {
    timeout: busyTimeoutMs,
    enableForeignKeyConstraints: true,
  });
  try {
    enableWal(db, 5000);
    // FULL: an acknowledged order survives power loss, not just a crash.
    db.exec('PRAGMA synchronous = FULL');
    withWriteTransaction(db, () => {
      const { user_version: version } = db.prepare('PRAGMA user_version').get();
      if (version > SCHEMA_VERSION) {
        throw new Error(`Database schema ${version} is newer than this app supports`);
      }
      if (version === 0) {
        db.exec(SCHEMA);
        db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
      }
    });
    return db;
  } catch (err) {
    db.close();
    throw err;
  }
}
