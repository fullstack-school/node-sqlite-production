import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { createApp } from '../src/app.js';
import { openDatabase } from '../src/db.js';
import { createStore } from '../src/store.js';

let dir, path, db, server, base, apple, pear, logged;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'orders-'));
  path = join(dir, 'test.db');
  db = openDatabase(path, { busyTimeoutMs: 50 });
  const store = createStore(db);
  apple = store.addProduct({ name: 'Apple', stock: 10 });
  pear = store.addProduct({ name: 'Pear', stock: 2 });
  logged = [];
  server = createApp(store, { logError: (err) => logged.push(err) }).listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

afterEach(async () => {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  if (db.isOpen) db.close();
  rmSync(dir, { recursive: true, force: true });
});

async function request(url, options) {
  const res = await fetch(base + url, options);
  return { status: res.status, headers: res.headers, body: await res.json() };
}

const postRaw = (body) =>
  request('/orders', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body,
  });

const postOrder = (items, customerEmail = 'a@example.com') =>
  postRaw(JSON.stringify({ customerEmail, items }));

const stocks = async () =>
  (await request('/products')).body.products.map((product) => product.stock);

const orderCount = () => db.prepare('SELECT count(*) AS n FROM orders').get().n;

test('GET /products lists products', async () => {
  const { status, body } = await request('/products');
  assert.equal(status, 200);
  assert.deepEqual(body, { products: [apple, pear] });
});

test('POST /orders creates the order, takes the stock, and GET returns it', async () => {
  const created = await postOrder([
    { productId: apple.id, quantity: 3 },
    { productId: pear.id, quantity: 2 },
  ]);
  assert.equal(created.status, 201);
  assert.equal(created.body.customerEmail, 'a@example.com');
  assert.deepEqual(created.body.items, [
    { productId: apple.id, quantity: 3 },
    { productId: pear.id, quantity: 2 },
  ]);
  assert.deepEqual(await stocks(), [7, 0]);

  const fetched = await request(created.headers.get('location'));
  assert.equal(fetched.status, 200);
  assert.deepEqual(fetched.body, created.body);
});

test('insufficient stock gives 409 and changes nothing', async () => {
  const { status, body } = await postOrder([
    { productId: apple.id, quantity: 1 },
    { productId: pear.id, quantity: 3 },
  ]);
  assert.equal(status, 409);
  assert.deepEqual(body.shortages, [{ productId: pear.id, requested: 3, available: 2 }]);
  assert.deepEqual(await stocks(), [10, 2]);
  assert.equal(orderCount(), 0);
});

test('repeated products are combined before checking stock', async () => {
  const line = { productId: pear.id, quantity: 1 };
  assert.equal((await postOrder([line, line, line])).status, 409);
  const { status, body } = await postOrder([line, line]);
  assert.equal(status, 201);
  assert.deepEqual(body.items, [{ productId: pear.id, quantity: 2 }]);
  assert.deepEqual(await stocks(), [10, 0]);
});

test('unknown product gives 422 and changes nothing', async () => {
  const { status, body } = await postOrder([
    { productId: apple.id, quantity: 1 },
    { productId: 999, quantity: 1 },
  ]);
  assert.equal(status, 422);
  assert.deepEqual(body.productIds, [999]);
  assert.deepEqual(await stocks(), [10, 2]);
});

test('a failure part way through the writes rolls everything back', async () => {
  db.exec(`CREATE TRIGGER fail BEFORE INSERT ON order_items WHEN NEW.product_id = ${pear.id}
           BEGIN SELECT RAISE(ABORT, 'secret detail'); END`);
  const items = [
    { productId: apple.id, quantity: 1 },
    { productId: pear.id, quantity: 1 },
  ];
  const { status, body } = await postOrder(items);
  assert.equal(status, 500);
  assert.deepEqual(body, { error: 'Internal server error' });
  assert.equal(logged.length, 1);
  assert.deepEqual(await stocks(), [10, 2]);
  assert.equal(orderCount(), 0);

  db.exec('DROP TRIGGER fail');
  assert.equal((await postOrder(items)).status, 201);
});

test('invalid orders give 400', async () => {
  const ok = { productId: apple.id, quantity: 1 };
  for (const email of [undefined, null, 5, '', 'nope', 'a b@c.d', `${'a'.repeat(260)}@b.c`]) {
    const { status } = await postRaw(JSON.stringify({ customerEmail: email, items: [ok] }));
    assert.equal(status, 400, `email ${email}`);
  }
  for (const items of [undefined, {}, [], [null], Array(101).fill(ok)]) {
    assert.equal((await postOrder(items)).status, 400, `items ${JSON.stringify(items)}`);
  }
  for (const quantity of [undefined, 0, -1, 1.5, '1', 1e300]) {
    const { status } = await postOrder([{ ...ok, quantity }]);
    assert.equal(status, 400, `quantity ${quantity}`);
  }
  for (const productId of [undefined, 0, 1.5, '1', 2 ** 60]) {
    const { status } = await postOrder([{ ...ok, productId }]);
    assert.equal(status, 400, `productId ${productId}`);
  }
  for (const raw of ['{', '[]', '', 'null']) {
    assert.equal((await postRaw(raw)).status, 400, `body ${raw}`);
  }
  assert.deepEqual(await stocks(), [10, 2]);
});

test('unknown orders and routes give a JSON 404', async () => {
  assert.equal((await request('/orders/1')).status, 404);
  assert.equal((await request('/nope')).status, 404);
});

test('a write lock held elsewhere gives a retryable 503, while reads still work', async () => {
  const other = openDatabase(path);
  try {
    other.exec('BEGIN IMMEDIATE');
    const busy = await postOrder([{ productId: apple.id, quantity: 1 }]);
    assert.equal(busy.status, 503);
    assert.equal(busy.headers.get('retry-after'), '1');
    assert.deepEqual(await stocks(), [10, 2]);
    other.exec('ROLLBACK');
    assert.equal((await postOrder([{ productId: apple.id, quantity: 1 }])).status, 201);
  } finally {
    other.close();
  }
});

test('GET /health reflects whether the database is usable', async () => {
  const healthy = await request('/health');
  assert.equal(healthy.status, 200);
  assert.deepEqual(healthy.body, { status: 'ok' });
  db.close();
  assert.equal((await request('/health')).status, 503);
});
