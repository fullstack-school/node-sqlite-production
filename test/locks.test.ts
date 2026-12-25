import assert from 'node:assert/strict';
import { Database } from 'node:sqlite';
import { test } from 'node:test';
import { runCase } from '../src/busy.ts';
import { withTempFile } from '../src/files.ts';

function attempt(fn: () => unknown) {
  const start = performance.now();
  try {
    fn();
    return { errcode: 0, ms: performance.now() - start };
  } catch (e) {
    return { errcode: (e as { errcode: number }).errcode, ms: performance.now() - start };
  }
}

/** Two connections to one WAL file; the second waits up to 300 ms. */
const pair = (fn: (a: Database, b: Database, path: string) => void) =>
  withTempFile((path) => {
    const a = new Database(path);
    a.exec('PRAGMA journal_mode = WAL; CREATE TABLE t (a)');
    const b = new Database(path, { timeout: 300 });
    fn(a, b, path);
    a.close();
    b.close();
  });

test('with no timeout a locked write fails at once; with one it waits', () =>
  pair((a, b, path) => {
    const none = new Database(path);
    a.exec('BEGIN IMMEDIATE');
    const now = attempt(() => none.exec('INSERT INTO t VALUES (1)'));
    const later = attempt(() => b.exec('BEGIN IMMEDIATE'));
    none.close();
    assert.equal(now.errcode, 5);
    assert.ok(now.ms < 100, `${now.ms} ms`);
    assert.equal(later.errcode, 5);
    assert.ok(later.ms >= 250, `${later.ms} ms`);
  }));

// #region snapshot
test('a plain BEGIN that reads first loses its snapshot, and the timeout does not help', () =>
  pair((a, b) => {
    b.exec('BEGIN');
    b.prepare('SELECT * FROM t').all();
    a.exec('INSERT INTO t VALUES (1)');
    const write = attempt(() => b.exec('INSERT INTO t VALUES (2)'));
    assert.equal(write.errcode, 517); // SQLITE_BUSY_SNAPSHOT
    assert.ok(write.ms < 100, `${write.ms} ms`);
  }));
// #endregion

test('switching a locked file to WAL fails at once, whatever the timeout', () =>
  withTempFile((path) => {
    const a = new Database(path);
    const b = new Database(path, { timeout: 300 });
    a.exec('CREATE TABLE t (a); BEGIN IMMEDIATE');
    const wal = attempt(() => b.exec('PRAGMA journal_mode = WAL'));
    a.close();
    b.close();
    assert.equal(wal.errcode, 5);
    assert.ok(wal.ms < 100, `${wal.ms} ms`);
  }));

test('two processes: orders fail with no timeout, and with a timeout on a plain BEGIN', async () => {
  const none = await runCase({ driver: 'node:sqlite', begin: 'BEGIN IMMEDIATE' }, 200);
  const plain = await runCase({ driver: 'node:sqlite', timeout: 5000, begin: 'BEGIN' }, 200);
  const better = await runCase({ driver: 'better-sqlite3', begin: 'BEGIN' }, 200);
  for (const r of [none, plain, better]) {
    assert.ok(r.failed > 0);
    assert.equal(r.ordersInDb, r.placed);
  }
});

test('two processes: a timeout and BEGIN IMMEDIATE place every order', async () => {
  const r = await runCase({ driver: 'node:sqlite', timeout: 5000, begin: 'BEGIN IMMEDIATE' }, 200);
  assert.deepEqual([r.failed, r.ordersInDb], [0, 400]);
});
