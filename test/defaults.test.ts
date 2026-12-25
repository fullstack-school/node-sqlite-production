import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type Db, DRIVERS, type Driver, open } from '../src/drivers.ts';
import { withTempFile } from '../src/files.ts';

const pragma = (db: Db, name: string) =>
  Object.values(db.prepare(`PRAGMA ${name}`).get() as Record<string, number>)[0];
const both = (fn: (db: Db, driver: Driver) => unknown) =>
  Promise.all(
    DRIVERS.map((d) =>
      withTempFile((path) => {
        const db = open(d, path);
        try {
          return fn(db, d);
        } finally {
          db.close();
        }
      }),
    ),
  );

test('both drivers run the same SQLite version', async () => {
  const [node, better] = await both((db) => db.prepare('SELECT sqlite_version() AS v').get());
  assert.equal((node as { v: string }).v, (better as { v: string }).v);
});

test('node:sqlite waits 0 ms for a lock by default, better-sqlite3 5,000 ms', async () => {
  assert.deepEqual(await both((db) => pragma(db, 'busy_timeout')), [0, 5000]);
});

test('in WAL mode node:sqlite syncs every commit and better-sqlite3 is compiled not to', async () => {
  const option = (db: Db) =>
    (db.prepare('PRAGMA compile_options').all() as { compile_options: string }[])
      .map((r) => r.compile_options)
      .find((o) => o.startsWith('DEFAULT_WAL_SYNCHRONOUS'));
  assert.deepEqual(await both(option), ['DEFAULT_WAL_SYNCHRONOUS=2', 'DEFAULT_WAL_SYNCHRONOUS=1']);
  // The setting a connection has once it has written in WAL mode.
  const live = await both((db) => {
    db.exec('CREATE TABLE t (a)');
    return pragma(db, 'synchronous');
  });
  assert.deepEqual(live, [2, 1]);
});

test('a missing parameter is NULL on node:sqlite and an error on better-sqlite3', async () => {
  const [node, better] = await both((db) => {
    try {
      return { ...(db.prepare('SELECT ? AS a, ? AS b').get(1) as object) };
    } catch (e) {
      return (e as Error).name;
    }
  });
  assert.deepEqual(node, { a: 1, b: null });
  assert.equal(better, 'RangeError');
});

test('a Date as the only parameter is stored as NULL on node:sqlite and refused by better-sqlite3', async () => {
  const [node, better] = await both((db) => {
    db.exec('CREATE TABLE t (at TEXT)');
    try {
      db.prepare('INSERT INTO t VALUES (?)').run(new Date());
      return (db.prepare('SELECT at FROM t').get() as { at: unknown }).at;
    } catch (e) {
      return (e as Error).name;
    }
  });
  assert.equal(node, null);
  assert.equal(better, 'TypeError');
});

test('an integer past 2^53 throws on node:sqlite and comes back rounded from better-sqlite3', async () => {
  const [node, better] = await both((db) => {
    try {
      return (db.prepare('SELECT 9007199254740993 AS n').get() as { n: number }).n;
    } catch (e) {
      return (e as { code: string }).code;
    }
  });
  assert.equal(node, 'ERR_OUT_OF_RANGE');
  assert.equal(better, 9007199254740992);
});

test('a unique violation is errcode 2067 on node:sqlite and a named code on better-sqlite3', async () => {
  const [node, better] = await both((db) => {
    db.exec('CREATE TABLE t (a UNIQUE); INSERT INTO t VALUES (1)');
    try {
      db.exec('INSERT INTO t VALUES (1)');
    } catch (e) {
      const { code, errcode } = e as { code: string; errcode?: number };
      return [code, errcode];
    }
  });
  assert.deepEqual(node, ['ERR_SQLITE_ERROR', 2067]);
  assert.deepEqual(better, ['SQLITE_CONSTRAINT_UNIQUE', undefined]);
});
