import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { createApp } from '../src/app.js';
import { openDatabase } from '../src/db.js';
import { createStore } from '../src/store.js';

let dir, path, db, server, base, mug, pen, logged;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'orders-'));
  path = join(dir, 'test.db');
  db = openDatabase(path, { timeout: 50 });
  const store = createStore(db);
  mug = store.addProduct('Mug', 5).id;
  pen = store.addProduct('Pen', 10).id;
  logged = [];
  server = createApp(store, { logError: (err) => logged.push(err) }).listen(0);
  await once(server, 'listening');
  base = `http://127.0.0.1:${server.address().port}`;
});

afterEach(async () => {
  server.closeAllConnections();
  await new Promise((done) => server.close(done));
  if (db.isOpen) db.close();
  rmSync(dir, { recursive: true, force: true });
});

const get = async (url) => {
  const res = await fetch(base + url);
  return { status: res.status, body: await res.json() };
};
const post = async (body) => {
  const res = await fetch(`${base}/orders`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
  return { status: res.status, headers: res.headers, body: await res.json() };
};
const order = (...items) => ({
  customerEmail: 'ann@example.com',
  items: items.map(([productId, quantity]) => ({ productId, quantity })),
});
const stock = () => db.prepare('SELECT stock FROM products ORDER BY id').all().map((r) => r.stock);
const orderCount = () => db.prepare('SELECT count(*) AS n FROM orders').get().n;

test('GET /health reports the state of the database', async () => {
  assert.deepEqual(await get('/health'), { status: 200, body: { status: 'ok' } });
  db.close();
  assert.equal((await get('/health')).status, 503);
});

test('GET /products lists products with stock', async () => {
  assert.deepEqual(await get('/products'), {
    status: 200,
    body: {
      products: [
        { id: mug, name: 'Mug', stock: 5 },
        { id: pen, name: 'Pen', stock: 10 },
      ],
    },
  });
});

test('POST /orders creates the order, takes stock, and it can be fetched', async () => {
  const created = await post(order([mug, 5], [pen, 3]));
  assert.equal(created.status, 201);
  assert.equal(created.body.customerEmail, 'ann@example.com');
  assert.deepEqual(created.body.items, [
    { productId: mug, name: 'Mug', quantity: 5 },
    { productId: pen, name: 'Pen', quantity: 3 },
  ]);
  assert.deepEqual(stock(), [0, 7]);

  const fetched = await get(created.headers.get('location'));
  assert.deepEqual(fetched, { status: 200, body: created.body });
});

test('insufficient stock gives 409 and changes nothing', async () => {
  const res = await post(order([pen, 1], [mug, 6]));
  assert.equal(res.status, 409);
  assert.deepEqual(res.body.error.items, [{ productId: mug, requested: 6, available: 5 }]);
  assert.deepEqual(stock(), [5, 10]);
  assert.equal(orderCount(), 0);
});

test('repeated products are added together', async () => {
  assert.equal((await post(order([mug, 3], [mug, 3]))).status, 409);
  assert.deepEqual(stock(), [5, 10]);

  const res = await post(order([mug, 2], [mug, 2]));
  assert.equal(res.status, 201);
  assert.deepEqual(res.body.items, [{ productId: mug, name: 'Mug', quantity: 4 }]);
  assert.deepEqual(stock(), [1, 10]);
});

test('unknown product gives 422 and changes nothing', async () => {
  const res = await post(order([mug, 1], [999, 1]));
  assert.equal(res.status, 422);
  assert.deepEqual(res.body.error.productIds, [999]);
  assert.deepEqual(stock(), [5, 10]);
});

test('a failure halfway through writing rolls everything back', async () => {
  db.exec(`CREATE TRIGGER fail BEFORE INSERT ON order_items WHEN NEW.product_id = ${pen}
           BEGIN SELECT RAISE(ABORT, 'secret detail'); END`);
  const res = await post(order([mug, 1], [pen, 1]));
  assert.equal(res.status, 500);
  assert.doesNotMatch(JSON.stringify(res.body), /secret/);
  assert.equal(logged.length, 1);
  assert.deepEqual(stock(), [5, 10]);
  assert.equal(orderCount(), 0);

  db.exec('DROP TRIGGER fail');
  assert.equal((await post(order([mug, 1]))).status, 201);
});

test('invalid bodies give 400', async () => {
  const item = { productId: mug, quantity: 1 };
  const customerEmail = 'ann@example.com';
  const bodies = [
    '{not json',
    [],
    {},
    { items: [item] },
    { customerEmail: 'nope', items: [item] },
    { customerEmail: 5, items: [item] },
    { customerEmail },
    { customerEmail, items: [] },
    { customerEmail, items: [null] },
    { customerEmail, items: Array(101).fill(item) },
    ...[0, -1, 1.5, '1', null, 1e9].map((quantity) => ({
      customerEmail,
      items: [{ ...item, quantity }],
    })),
    ...[0, '1', 1.5, 2 ** 60].map((productId) => ({
      customerEmail,
      items: [{ ...item, productId }],
    })),
  ];
  for (const body of bodies) {
    const res = await post(body);
    assert.equal(res.status, 400, JSON.stringify(body));
    assert.equal(res.body.error.code, 'invalid_request');
  }
  const noBody = await fetch(`${base}/orders`, { method: 'POST' });
  assert.equal(noBody.status, 400);
  assert.deepEqual(stock(), [5, 10]);
});

test('unknown orders and routes give 404 as JSON', async () => {
  assert.equal((await get('/orders/nope')).body.error.code, 'not_found');
  assert.equal((await get('/orders/nope')).status, 404);
  assert.equal((await get('/nope')).status, 404);
});

test('a write lock held too long gives 503, while reads still work', async () => {
  const other = openDatabase(path);
  try {
    other.exec('BEGIN IMMEDIATE');
    const res = await post(order([mug, 1]));
    assert.equal(res.status, 503);
    assert.equal(res.headers.get('retry-after'), '1');
    assert.equal((await get('/products')).status, 200);
    other.exec('ROLLBACK');
    assert.equal((await post(order([mug, 1]))).status, 201);
  } finally {
    other.close();
  }
});
