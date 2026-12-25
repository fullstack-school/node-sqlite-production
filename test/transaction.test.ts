import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { openDatabase } from '../src/db.ts';
import { transaction } from '../src/transaction.ts';

const setup = () => {
  const db = openDatabase(':memory:');
  db.exec('CREATE TABLE t (a)');
  const add = db.prepare('INSERT INTO t VALUES (?)');
  const rows = () =>
    db
      .prepare('SELECT a FROM t')
      .all()
      .map((r) => r.a);
  return { db, add, rows };
};

test('commits what fn wrote and returns its result', () => {
  const { db, add, rows } = setup();
  assert.equal(
    transaction(db, () => {
      add.run(1);
      return 'done';
    }),
    'done',
  );
  assert.deepEqual([rows(), db.isTransaction], [[1], false]);
});

test('rolls back and rethrows when fn throws', () => {
  const { db, add, rows } = setup();
  assert.throws(
    () =>
      transaction(db, () => {
        add.run(1);
        throw new Error('no stock');
      }),
    /no stock/,
  );
  assert.deepEqual([rows(), db.isTransaction], [[], false]);
});

test('refuses an async function and rolls back what it wrote before its first await', () => {
  const { db, add, rows } = setup();
  assert.throws(
    () =>
      transaction(db, async () => {
        add.run(1);
      }),
    /must not be async/,
  );
  assert.deepEqual(rows(), []);
});

// #region await-trap
test('an await inside BEGIN lets another request write into the open transaction', async () => {
  const { db, add, rows } = setup();
  const checkout = async () => {
    db.exec('BEGIN IMMEDIATE');
    add.run('order');
    await sleep(20); // a payment call
    db.exec('ROLLBACK'); // the card was declined
  };
  const signup = async () => add.run('signup'); // a different request, no transaction

  const first = checkout();
  await signup();
  await first;
  assert.deepEqual(rows(), []); // the signup went with it
});
// #endregion
