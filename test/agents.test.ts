import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

const agents = join(import.meta.dirname, '..', 'agents');
const builds = readdirSync(agents, { withFileTypes: true }).filter((d) => d.isDirectory());
const db = (name: string) => readFileSync(join(agents, name, 'src', 'db.js'), 'utf8');

test('six of six Claude Code builds open node:sqlite as DatabaseSync, and none as Database', () => {
  assert.equal(builds.length, 6);
  for (const { name } of builds) {
    assert.match(db(name), /import \{ DatabaseSync \} from 'node:sqlite'/, name);
    assert.doesNotMatch(db(name), /new Database\(/, name);
  }
});

test('all six set a busy timeout, WAL and BEGIN IMMEDIATE; one sets synchronous', () => {
  for (const { name } of builds) {
    assert.match(db(name), /timeout/, name);
    assert.match(db(name), /journal_mode = WAL/, name);
    assert.match(
      readdirSync(join(agents, name, 'src'))
        .map((f) => readFileSync(join(agents, name, 'src', f), 'utf8'))
        .join(),
      /BEGIN IMMEDIATE/,
      name,
    );
  }
  const sync = builds.filter(({ name }) => /PRAGMA synchronous/.test(db(name)));
  assert.deepEqual(
    sync.map((d) => d.name),
    ['builtin2'],
  );
});
