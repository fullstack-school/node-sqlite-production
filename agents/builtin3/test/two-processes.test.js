import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { openDatabase } from '../src/db.js';
import { createStore } from '../src/store.js';

const SERVER = resolve(import.meta.dirname, '../src/server.js');

function startServer(dbPath) {
  const child = spawn(process.execPath, [SERVER], {
    env: { ...process.env, DB_PATH: dbPath, PORT: '0', HOST: '127.0.0.1' },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const exited = once(child, 'exit');
  const url = new Promise((ok, fail) => {
    let out = '';
    child.stdout.on('data', (chunk) => {
      out += chunk;
      const match = out.match(/Listening on (\S+)/);
      if (match) ok(`http://${match[1]}`);
    });
    child.once('exit', (code) => fail(new Error(`server exited early with ${code}`)));
  });
  return { child, exited, url };
}

test('two server processes sharing a new database never oversell', { timeout: 60_000 }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'orders-'));
  const dbPath = join(dir, 'shared.db');
  // Started together on a file that does not exist yet, to cover the setup race.
  const servers = [startServer(dbPath), startServer(dbPath)];
  t.after(async () => {
    for (const { child } of servers) child.kill('SIGKILL');
    await Promise.all(servers.map(({ exited }) => exited));
    rmSync(dir, { recursive: true, force: true });
  });
  const urls = await Promise.all(servers.map(({ url }) => url));

  const db = openDatabase(dbPath);
  t.after(() => db.close());
  const product = createStore(db).addProduct({ name: 'Limited', stock: 100 });

  const statuses = await Promise.all(
    Array.from({ length: 300 }, async (_, i) => {
      const res = await fetch(`${urls[i % 2]}/orders`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          customerEmail: 'a@example.com',
          items: [{ productId: product.id, quantity: 1 }],
        }),
      });
      await res.arrayBuffer();
      return res.status;
    }),
  );

  assert.equal(statuses.filter((status) => status === 201).length, 100);
  assert.equal(statuses.filter((status) => status === 409).length, 200);
  assert.equal(db.prepare('SELECT stock FROM products').get().stock, 0);
  assert.equal(db.prepare('SELECT sum(quantity) AS n FROM order_items').get().n, 100);

  for (const { child } of servers) child.kill('SIGTERM');
  for (const { exited } of servers) assert.deepEqual(await exited, [0, null]);
});
