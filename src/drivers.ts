// The same API on either driver: the few calls the app uses, opened the same way.

import { Database } from 'node:sqlite';
import BetterSqlite3 from 'better-sqlite3';

export type Row = Record<string, unknown>;
export type Statement = {
  get(...params: unknown[]): unknown;
  all(...params: unknown[]): unknown[];
  run(...params: unknown[]): { changes: number | bigint; lastInsertRowid: number | bigint };
};
export type Db = { exec(sql: string): unknown; prepare(sql: string): Statement; close(): unknown };
export type Driver = 'node:sqlite' | 'better-sqlite3';
export const DRIVERS: Driver[] = ['node:sqlite', 'better-sqlite3'];
export type Sync = 'as opened' | 'FULL' | 'NORMAL';
export const SYNCS: Sync[] = ['as opened', 'FULL', 'NORMAL'];

/** Opens a file in WAL mode. Anything not given stays at the driver's own default. */
export function open(driver: Driver, path: string, sync: Sync = 'as opened', timeout?: number): Db {
  const options = timeout === undefined ? {} : { timeout };
  const db =
    driver === 'node:sqlite'
      ? (new Database(path, options) as unknown as Db)
      : (new BetterSqlite3(path, options) as unknown as Db);
  db.exec('PRAGMA journal_mode = WAL');
  if (sync !== 'as opened') db.exec(`PRAGMA synchronous = ${sync}`);
  return db;
}

export function inTransaction(db: Db): boolean {
  const d = db as { isTransaction?: boolean; inTransaction?: boolean };
  return Boolean(d.isTransaction ?? d.inTransaction);
}

/** SQLITE_BUSY in any of its forms: node:sqlite puts the number in errcode, better-sqlite3 the name in code. */
export function busyCode(error: unknown): string | undefined {
  const e = error as { code?: string; errcode?: number };
  if (e.code === 'ERR_SQLITE_ERROR')
    return { 5: 'SQLITE_BUSY', 517: 'SQLITE_BUSY_SNAPSHOT' }[e.errcode ?? 0];
  return e.code?.startsWith('SQLITE_BUSY') ? e.code : undefined;
}
