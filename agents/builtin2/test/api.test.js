import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { createApp } from '../src/app.js';
import { openDatabase } from '../src/db.js';
import { createStore } from '../src/store.js';

let dir, file, db, server, base, errors, widget, gadget;

beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orders-'));
  file = path.join(dir, 'test.db');
  db = openDatabase(file, { busyTimeoutMs: 50 });
  const store = createStore(db);
  widget = store.addProduct('Widget', 10);
  gadget = store.addProduct('Gadget', 3);
  errors = [];
  server = createApp(store, { logError: (e) => errors.push(e) }).listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

afterEach(async () => {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  if (db.isOpen) db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

const get = async (url) => {
  const res = await fetch(base + url);
  return { status: res.status, body: await res.json() };
};
const postRaw = async (body, type = 'application/json') => {
  const res = await fetch(`${base}/orders`, {
    method: 'POST',
    headers: { 'content-type': type },
    body,
  });
  return { status: res.status, headers: res.headers, body: await res.json() };
};
const order = (items, customerEmail = 'a@example.com') =>
  postRaw(JSON.stringify({ customerEmail, items }));
const stocks = () => db.prepare('SELECT stock FROM products ORDER BY id').all().map((p) => p.stock);
const orderCount = () => db.prepare('SELECT count(*) AS n FROM orders').get().n;

test('GET /health reports ok, and 503 when the database is unusable', async () => {
  assert.deepEqual(await get('/health'), { status: 200, body: { status: 'ok' } });
  db.close();
  assert.equal((await get('/health')).status, 503);
});

test('GET /products lists products with stock', async () => {
  assert.deepEqual(await get('/products'), {
    status: 200,
    body: [
      { id: widget, name: 'Widget', stock: 10 },
      { id: gadget, name: 'Gadget', stock: 3 },
    ],
  });
});

test('POST /orders creates an order, takes stock, and the order can be fetched', async () => {
  const items = [{ productId: widget, quantity: 4 }, { productId: gadget, quantity: 3 }];
  const created = await order(items);
  assert.equal(created.status, 201);
  assert.equal(created.body.customerEmail, 'a@example.com');
  assert.deepEqual(created.body.items, items);
  assert.equal(created.headers.get('location'), `/orders/${created.body.id}`);
  assert.deepEqual(stocks(), [6, 0]);
  assert.deepEqual(await get(`/orders/${created.body.id}`), { status: 200, body: created.body });
});

test('insufficient stock for one item gives 409 and changes nothing', async () => {
  const res = await order([{ productId: widget, quantity: 1 }, { productId: gadget, quantity: 4 }]);
  assert.equal(res.status, 409);
  assert.deepEqual(res.body.items, [{ productId: gadget, requested: 4, available: 3 }]);
  assert.deepEqual(stocks(), [10, 3]);
  assert.equal(orderCount(), 0);
});

test('repeated products are added together before checking stock', async () => {
  const twice = (q) => order([{ productId: gadget, quantity: q }, { productId: gadget, quantity: 1 }]);
  assert.equal((await twice(3)).status, 409);
  const ok = await twice(2);
  assert.equal(ok.status, 201);
  assert.deepEqual(ok.body.items, [{ productId: gadget, quantity: 3 }]);
  assert.deepEqual(stocks(), [10, 0]);
});

test('unknown product gives 422 and changes nothing', async () => {
  const res = await order([{ productId: widget, quantity: 1 }, { productId: 999, quantity: 1 }]);
  assert.equal(res.status, 422);
  assert.deepEqual(res.body.productIds, [999]);
  assert.deepEqual(stocks(), [10, 3]);
});

test('a failure part-way through the writes rolls everything back', async () => {
  db.exec(`CREATE TRIGGER fail BEFORE INSERT ON order_items WHEN new.product_id = ${gadget}
           BEGIN SELECT RAISE(ABORT, 'secret detail'); END`);
  const items = [{ productId: widget, quantity: 1 }, { productId: gadget, quantity: 1 }];
  const res = await order(items);
  assert.equal(res.status, 500);
  assert.deepEqual(res.body, { error: 'Internal server error' });
  assert.equal(errors.length, 1);
  assert.deepEqual(stocks(), [10, 3]);
  assert.equal(orderCount(), 0);
  db.exec('DROP TRIGGER fail');
  assert.equal((await order(items)).status, 201);
});

test('invalid requests give 400', async () => {
  const good = { productId: widget, quantity: 1 };
  for (const email of [undefined, null, 5, '', 'nope', 'a b@example.com']) {
    assert.equal((await postRaw(JSON.stringify({ customerEmail: email, items: [good] }))).status, 400);
  }
  const badItems = [
    undefined, {}, [], [null], [{ quantity: 1 }], [{ ...good, productId: '1' }],
    [{ productId: widget }], Array(101).fill(good),
    ...[0, -1, 1.5, '1', 1e9].map((quantity) => [{ ...good, quantity }]),
  ];
  for (const items of badItems) {
    assert.equal((await order(items)).status, 400, JSON.stringify(items));
  }
  assert.equal((await postRaw('{bad')).status, 400);
  assert.equal((await postRaw('[]')).status, 400);
  assert.equal((await postRaw('hello', 'text/plain')).status, 400);
  assert.deepEqual(stocks(), [10, 3]);
});

test('unknown orders and routes give JSON 404s', async () => {
  assert.equal((await get('/orders/nope')).status, 404);
  assert.equal((await get('/nope')).status, 404);
});

test('a write lock held too long gives 503, while reads keep working', async () => {
  const other = new DatabaseSync(file);
  try {
    other.exec('BEGIN IMMEDIATE');
    const res = await order([{ productId: widget, quantity: 1 }]);
    assert.equal(res.status, 503);
    assert.equal(res.headers.get('retry-after'), '1');
    assert.equal((await get('/products')).status, 200);
    other.exec('ROLLBACK');
    assert.equal((await order([{ productId: widget, quantity: 1 }])).status, 201);
  } finally {
    other.close();
  }
});
