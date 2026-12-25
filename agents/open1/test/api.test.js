import assert from 'node:assert/strict';
import { once } from 'node:events';
import { afterEach, beforeEach, test } from 'node:test';
import { createApp } from '../src/app.js';
import { openDatabase } from '../src/db.js';

let db, server, base;

beforeEach(async () => {
  db = openDatabase(':memory:');
  db.exec("INSERT INTO products (id, name, stock) VALUES (1, 'Keyboard', 5), (2, 'Mouse', 2)");
  server = createApp(db).listen(0, '127.0.0.1');
  await once(server, 'listening');
  base = `http://127.0.0.1:${server.address().port}`;
});

afterEach(async () => {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  if (db.isOpen) db.close();
});

async function request(path, options) {
  const res = await fetch(base + path, options);
  return { status: res.status, headers: res.headers, body: await res.json() };
}

const postRaw = (body) =>
  request('/orders', { method: 'POST', headers: { 'content-type': 'application/json' }, body });
const postOrder = (items, email = 'a@example.com') => postRaw(JSON.stringify({ email, items }));

const stock = () => db.prepare('SELECT stock FROM products ORDER BY id').all().map((p) => p.stock);
const count = (table) => db.prepare(`SELECT count(*) AS n FROM ${table}`).get().n;

function assertNothingChanged() {
  assert.deepEqual(stock(), [5, 2]);
  assert.equal(count('orders'), 0);
  assert.equal(count('order_items'), 0);
}

test('GET /health reports ok, and 503 when the database is gone', async () => {
  const healthy = await request('/health');
  assert.equal(healthy.status, 200);
  assert.deepEqual(healthy.body, { status: 'ok' });

  const log = console.error;
  console.error = () => {};
  try {
    db.close();
    assert.equal((await request('/health')).status, 503);
  } finally {
    console.error = log;
  }
});

test('GET /products lists products with stock', async () => {
  const { status, body } = await request('/products');
  assert.equal(status, 200);
  assert.deepEqual(body, [
    { id: 1, name: 'Keyboard', stock: 5 },
    { id: 2, name: 'Mouse', stock: 2 },
  ]);
});

test('POST /orders creates the order, takes stock, and it can be fetched', async () => {
  const created = await postOrder([
    { productId: 1, quantity: 3 },
    { productId: 2, quantity: 2 },
  ]);
  assert.equal(created.status, 201);
  assert.equal(created.body.email, 'a@example.com');
  assert.deepEqual(created.body.items, [
    { productId: 1, name: 'Keyboard', quantity: 3 },
    { productId: 2, name: 'Mouse', quantity: 2 },
  ]);
  assert.deepEqual(stock(), [2, 0]);

  const fetched = await request(created.headers.get('location'));
  assert.equal(fetched.status, 200);
  assert.deepEqual(fetched.body, created.body);
});

test('one short item refuses the whole order with 409', async () => {
  const { status, body } = await postOrder([
    { productId: 1, quantity: 1 },
    { productId: 2, quantity: 3 },
  ]);
  assert.equal(status, 409);
  assert.deepEqual(body.details.items, [{ productId: 2, requested: 3, available: 2 }]);
  assertNothingChanged();
});

test('repeated products are added together', async () => {
  const line = { productId: 1, quantity: 3 };
  assert.equal((await postOrder([line, line])).status, 409);
  assertNothingChanged();

  const ok = await postOrder([line, { productId: 1, quantity: 2 }]);
  assert.equal(ok.status, 201);
  assert.deepEqual(ok.body.items, [{ productId: 1, name: 'Keyboard', quantity: 5 }]);
  assert.deepEqual(stock(), [0, 2]);
});

test('simultaneous orders never oversell', async () => {
  const results = await Promise.all(
    Array.from({ length: 12 }, () => postOrder([{ productId: 1, quantity: 1 }])),
  );
  assert.equal(results.filter((r) => r.status === 201).length, 5);
  assert.equal(results.filter((r) => r.status === 409).length, 7);
  assert.deepEqual(stock(), [0, 2]);
  assert.equal(count('orders'), 5);
});

test('a failure midway rolls back the order and stock', async (t) => {
  t.mock.method(console, 'error', () => {});
  db.exec(`CREATE TRIGGER fail BEFORE INSERT ON order_items WHEN NEW.product_id = 2
           BEGIN SELECT RAISE(ABORT, 'secret detail'); END`);
  const { status, body } = await postOrder([
    { productId: 1, quantity: 1 },
    { productId: 2, quantity: 1 },
  ]);
  assert.equal(status, 500);
  assert.deepEqual(body, { error: 'internal server error' });
  assertNothingChanged();

  db.exec('DROP TRIGGER fail');
  assert.equal((await postOrder([{ productId: 1, quantity: 1 }])).status, 201);
});

test('unknown products are refused with 422', async () => {
  const { status, body } = await postOrder([
    { productId: 1, quantity: 1 },
    { productId: 99, quantity: 1 },
  ]);
  assert.equal(status, 422);
  assert.deepEqual(body.details.productIds, [99]);
  assertNothingChanged();
});

test('invalid bodies are refused with 400', async () => {
  const items = [{ productId: 1, quantity: 1 }];
  const cases = {
    'malformed JSON': '{',
    'missing email': JSON.stringify({ items }),
    'bad email': JSON.stringify({ email: 'nope', items }),
    'missing items': JSON.stringify({ email: 'a@example.com' }),
    'empty items': JSON.stringify({ email: 'a@example.com', items: [] }),
    'null item': JSON.stringify({ email: 'a@example.com', items: [null] }),
  };
  for (const quantity of [0, -1, 1.5, '1']) {
    cases[`quantity ${JSON.stringify(quantity)}`] = JSON.stringify({
      email: 'a@example.com',
      items: [{ productId: 1, quantity }],
    });
  }
  for (const [name, body] of Object.entries(cases)) {
    const res = await postRaw(body);
    assert.equal(res.status, 400, name);
    assert.equal(typeof res.body.error, 'string', name);
  }
  assert.equal((await request('/orders', { method: 'POST' })).status, 400, 'no body');
  assertNothingChanged();
});

test('missing orders and routes return a JSON 404', async () => {
  assert.equal((await request('/orders/nope')).status, 404);
  assert.equal((await request('/nope')).status, 404);
});
