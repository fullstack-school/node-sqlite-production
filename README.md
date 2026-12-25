# node-sqlite-production

[![ci](https://github.com/fullstack-school/node-sqlite-production/actions/workflows/ci.yml/badge.svg)](https://github.com/fullstack-school/node-sqlite-production/actions/workflows/ci.yml) [![Node 26.11+](https://img.shields.io/badge/node-26.11%2B-2f6f4f)](https://nodejs.org) [![Article](https://img.shields.io/badge/article-fullstack.school-2f6f4f)](https://fullstack.school/node-sqlite/) [![Open in Codespaces](https://img.shields.io/badge/open_in-Codespaces-24292f?logo=github&logoColor=white)](https://codespaces.new/fullstack-school/node-sqlite-production)

Runs one Express orders API on `node:sqlite` and on `better-sqlite3`, measures both at each `synchronous` setting, and has two processes write to the same file at once.

<!-- run -->
```console
$ npm run -s busy
2 processes, 1000 orders each, one file, WAL
node:sqlite    timeout 0 default    BEGIN           … failed
node:sqlite    timeout 0 default    BEGIN IMMEDIATE … failed
node:sqlite    timeout 5000         BEGIN           … failed
node:sqlite    timeout 5000         BEGIN IMMEDIATE    0 failed
better-sqlite3 timeout 5000 default BEGIN           … failed
better-sqlite3 timeout 5000 default BEGIN IMMEDIATE    0 failed
```

## What it shows

The article is [Is node:sqlite ready for production on Node 26?](https://fullstack.school/node-sqlite/).

- Opened in WAL mode with no other settings, `better-sqlite3` takes far more orders per second than `node:sqlite`.
  It is compiled with `SQLITE_DEFAULT_WAL_SYNCHRONOUS=1` (`NORMAL`); Node's SQLite uses `FULL`, which syncs to disk
  on every commit. On one GitHub runner that was 18,697 orders
  a second against 8,003, and 7,667 against 8,099 with both on `FULL`.
- `node:sqlite` waits 0 ms for a lock unless you pass `timeout`. `better-sqlite3` waits 5,000 ms.
- A timeout alone doesn't save a transaction that reads before it writes. Under a plain `BEGIN` another process can
  commit in between, and SQLite refuses the write at once. `BEGIN IMMEDIATE` fixes it on both drivers.
- Six Claude Code builds on Node 26 (`agents/`) all import `DatabaseSync`, the name Node 26.11 deprecated in favor
  of `Database`. All six set a timeout and use `BEGIN IMMEDIATE`.

## Run it

```bash
git clone https://github.com/fullstack-school/node-sqlite-production.git && cd node-sqlite-production
npm install
npm test           # every finding above as a test
npm run busy       # two processes, six ways
npm run bench      # both drivers at each synchronous setting, about 2 minutes
```

`better-sqlite3` ships its binaries inside the npm package, so it needs no compiler and no install script here.

## Use it in your project

Copy `src/db.ts`. It sets what `node:sqlite` leaves to you:

<!-- include: src/db.ts#open -->
```ts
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
```

And `src/transaction.ts`, in place of better-sqlite3's `db.transaction()`:

<!-- include: src/transaction.ts#transaction -->
```ts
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
```

In TypeScript you also need `src/node-sqlite.d.ts` until `@types/node` knows the name `Database`.

## How it works

| File | What it does |
|---|---|
| `src/db.ts`, `src/transaction.ts` | The two functions to copy |
| `src/drivers.ts` | Opens either driver behind one small interface, leaving its defaults alone unless told |
| `src/orders.ts`, `src/app.ts` | The schema, the queries and the Express API, the same on both drivers |
| `src/busy.ts`, `scripts/writer.ts` | Two forked processes placing orders in one file |
| `scripts/bench.ts` | Requests per second through Express, median of 5 rounds |
| `results/` | Three GitHub runs with every round: Node 26.13.1, then two on 26.15.1, the ones the article's tables quote |
| `agents/` | Six Claude Code builds as written, with the prompts in `agents/PROMPT.md` |

## What the tests prove

- The two drivers differ in busy timeout (0 and 5,000 ms) and in the WAL `synchronous` default (`FULL` and `NORMAL`).
- `node:sqlite` binds a missing parameter, or a lone `Date`, as `NULL`; `better-sqlite3` throws.
- `node:sqlite` throws on an integer past 2^53; `better-sqlite3` returns it rounded.
- A read-then-write transaction under plain `BEGIN` gets `SQLITE_BUSY_SNAPSHOT` at once, whatever the timeout.
- Two processes lose orders without a timeout, and lose none with a timeout and `BEGIN IMMEDIATE`.
- Switching a locked file to WAL ignores the timeout, so do it once, before the processes start.
- An `await` between `BEGIN` and `ROLLBACK` takes another request's write down with it.
- The API answers 409 when stock runs out and 503 when the file is locked, on both drivers.

## Limits

- Write speed on `FULL` depends on how fast your disk syncs. Your disk will give other numbers; run the bench on it.
- The load generator and the server share one machine, and the orders are small.
- One host only: SQLite's WAL mode doesn't work over a network filesystem.
- Node 26.15 and better-sqlite3 13.2. Both move quickly, so rerun the tests on newer versions.
- The two writers never pause or retry, so the failure counts are far above what a real app would see.

MIT licence. Questions and corrections: [open an issue](https://github.com/fullstack-school/node-sqlite-production/issues).
