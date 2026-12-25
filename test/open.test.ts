import assert from 'node:assert/strict';
import { Database, DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { openDatabase } from '../src/db.ts';
import { withTempFile } from '../src/files.ts';

// #region open-test
test('openDatabase sets the three things node:sqlite leaves to you', () =>
  withTempFile((path) => {
    const db = openDatabase(path);
    db.exec('CREATE TABLE t (a)');
    const get = (name: string) => Object.values(db.prepare(`PRAGMA ${name}`).get() ?? {})[0];
    assert.equal(get('busy_timeout'), 5000);
    assert.equal(get('journal_mode'), 'wal');
    assert.equal(get('synchronous'), 2); // FULL
    db.close();
  }));
// #endregion

test('synchronous can be NORMAL', () =>
  withTempFile((path) => {
    const db = openDatabase(path, { synchronous: 'NORMAL' });
    assert.equal(db.prepare('PRAGMA synchronous').get()?.synchronous, 1);
    db.close();
  }));

test('DatabaseSync is the same class as Database, and using it prints no warning', async () => {
  assert.equal(DatabaseSync, Database);
  const warnings: Error[] = [];
  const onWarning = (w: Error) => warnings.push(w);
  process.on('warning', onWarning);
  new DatabaseSync(':memory:').close();
  await new Promise((resolve) => setTimeout(resolve, 20));
  process.off('warning', onWarning);
  assert.deepEqual(
    warnings.filter((w) => /DatabaseSync|DEP0210/.test(w.message)),
    [],
  );
});
