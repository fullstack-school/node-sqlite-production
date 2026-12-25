import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** Runs fn with a path in a new temporary folder, then deletes the folder. */
export async function withTempFile<T>(fn: (path: string) => T | Promise<T>): Promise<T> {
  const dir = mkdtempSync(join(tmpdir(), 'node-sqlite-'));
  try {
    return await fn(join(dir, 'app.db'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
