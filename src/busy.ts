// Two processes place orders in one database file at the same moment. How many orders fail?
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { type Driver, open } from './drivers.ts';
import { withTempFile } from './files.ts';
import { createSchema } from './orders.ts';

export type Case = {
  driver: Driver;
  timeout?: number;
  begin: 'BEGIN' | 'BEGIN IMMEDIATE';
};
export type Outcome = {
  placed: number;
  failed: number;
  codes: Record<string, number>;
  p99: number;
};

// #region cases
export const CASES: Case[] = [
  // As opened: node:sqlite waits 0 ms for a lock, better-sqlite3 waits 5,000 ms.
  { driver: 'node:sqlite', begin: 'BEGIN' },
  { driver: 'node:sqlite', begin: 'BEGIN IMMEDIATE' },
  { driver: 'node:sqlite', timeout: 5000, begin: 'BEGIN' },
  { driver: 'node:sqlite', timeout: 5000, begin: 'BEGIN IMMEDIATE' },
  { driver: 'better-sqlite3', begin: 'BEGIN' },
  { driver: 'better-sqlite3', begin: 'BEGIN IMMEDIATE' },
];
// #endregion

export function runCase(c: Case, ordersEach: number): Promise<Outcome & { ordersInDb: number }> {
  return withTempFile(async (path) => {
    const db = open('node:sqlite', path);
    createSchema(db);
    const writer = new URL('../scripts/writer.ts', import.meta.url);
    const args = [JSON.stringify({ ...c, path, orders: ordersEach })];
    const writers = [0, 1].map(() => fork(writer, args));
    // Both connect before either starts.
    await Promise.all(writers.map((w) => once(w, 'message')));
    const done = writers.map((w) => once(w, 'message'));
    for (const w of writers) w.send('go');
    const [a, b] = (await Promise.all(done)).map(([m]) => m as Outcome);
    const codes = { ...a.codes };
    for (const [k, n] of Object.entries(b.codes)) codes[k] = (codes[k] ?? 0) + n;
    const { n } = db.prepare('SELECT count(*) AS n FROM orders').get() as { n: number };
    db.close();
    return {
      placed: a.placed + b.placed,
      failed: a.failed + b.failed,
      codes,
      p99: Math.max(a.p99, b.p99),
      ordersInDb: n,
    };
  });
}

export const timeoutLabel = (c: Case) =>
  c.timeout === undefined
    ? c.driver === 'node:sqlite'
      ? '0 (default)'
      : '5000 (default)'
    : `${c.timeout}`;
