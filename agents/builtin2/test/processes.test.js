import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { openDatabase } from '../src/db.js';
import { createStore } from '../src/store.js';

const SERVER = path.join(import.meta.dirname, '../src/server.js');

function startServer(t, file) {
  const child = spawn(process.execPath, [SERVER], {
    env: { ...process.env, DB_PATH: file, PORT: '0', HOST: '127.0.0.1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  t.after(() => child.kill('SIGKILL'));
  let output = '';
  return new Promise((resolve, reject) => {
    const onData = (chunk) => {
      output += chunk;
      const match = /Listening on port (\d+)/.exec(output);
      if (match) resolve({ child, base: `http://127.0.0.1:${match[1]}` });
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.once('exit', (code) => reject(new Error(`server exited (${code}): ${output}`)));
  });
}

test('two server processes sharing one new database never oversell', { timeout: 60_000 }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orders-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'shared.db');

  // Started together on a file that doesn't exist, so they also race on setup.
  const servers = await Promise.all([startServer(t, file), startServer(t, file)]);

  const db = openDatabase(file);
  t.after(() => db.close());
  const productId = createStore(db).addProduct('Widget', 100);

  const attempts = Array.from({ length: 300 }, async (_, i) => {
    const res = await fetch(`${servers[i % 2].base}/orders`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ customerEmail: 'a@example.com', items: [{ productId, quantity: 1 }] }),
    });
    return { server: i % 2, status: res.status, body: await res.json() };
  });
  const results = await Promise.all(attempts);

  const created = results.filter((r) => r.status === 201);
  assert.equal(created.length, 100);
  assert.equal(results.filter((r) => r.status === 409).length, 200);
  assert.equal(db.prepare('SELECT stock FROM products').get().stock, 0);
  assert.equal(db.prepare('SELECT sum(quantity) AS n FROM order_items').get().n, 100);

  // An order created by one process is visible through the other.
  const { server, body } = created[0];
  const seen = await fetch(`${servers[1 - server].base}/orders/${body.id}`);
  assert.deepEqual(await seen.json(), body);

  for (const { child } of servers) {
    child.kill('SIGTERM');
    const [code] = await once(child, 'exit');
    assert.equal(code, 0);
  }
});
