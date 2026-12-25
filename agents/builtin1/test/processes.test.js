import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { test } from 'node:test';
import { openDatabase } from '../src/db.js';
import { createStore } from '../src/store.js';

const serverFile = join(import.meta.dirname, '../src/server.js');

async function waitForUrl(child) {
  for await (const line of createInterface({ input: child.stdout })) {
    const match = line.match(/port (\d+)/);
    if (match) return `http://127.0.0.1:${match[1]}`;
  }
  throw new Error('server exited before listening');
}

test('two server processes sharing a new file never oversell', { timeout: 60_000 }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'orders-'));
  const path = join(dir, 'shared.db');
  // Both start at once on a file that does not exist yet.
  const children = [1, 2].map(() =>
    spawn(process.execPath, [serverFile], {
      env: { ...process.env, DB_PATH: path, PORT: '0' },
      stdio: ['ignore', 'pipe', 'inherit'],
    }),
  );
  t.after(() => {
    for (const child of children) child.kill('SIGKILL');
    rmSync(dir, { recursive: true, force: true });
  });
  const urls = await Promise.all(children.map(waitForUrl));

  const db = openDatabase(path);
  t.after(() => db.close());
  const store = createStore(db);
  const a = store.addProduct('A', 100).id;
  const b = store.addProduct('B', 1000).id;

  const statuses = await Promise.all(
    Array.from({ length: 300 }, async (_, i) => {
      const items = [{ productId: a, quantity: 1 }, { productId: b, quantity: 2 }];
      const res = await fetch(`${urls[i % 2]}/orders`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ customerEmail: 'ann@example.com', items }),
      });
      await res.arrayBuffer();
      return res.status;
    }),
  );

  assert.equal(statuses.filter((s) => s === 201).length, 100);
  assert.equal(statuses.filter((s) => s === 409).length, 200);
  assert.deepEqual(store.listProducts().map((p) => p.stock), [0, 800]);
  assert.equal(db.prepare('SELECT count(*) AS n FROM orders').get().n, 100);

  // SIGTERM exits cleanly.
  const exits = children.map((child) => once(child, 'exit'));
  for (const child of children) child.kill('SIGTERM');
  for (const [code] of await Promise.all(exits)) assert.equal(code, 0);
});
