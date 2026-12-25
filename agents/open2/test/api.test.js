import assert from 'node:assert/strict';
import { once } from 'node:events';
import { afterEach, beforeEach, test } from 'node:test';
import { createApp } from '../src/app.js';
import { openDatabase } from '../src/db.js';

let db, server, base;

beforeEach(async () => {
  db = openDatabase();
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
const order = (items, email = 'ada@example.com') => postRaw(JSON.stringify({ email, items }));

const stock = () => db.prepare('SELECT stock FROM products ORDER BY id').all().map((p) => p.stock);
const count = (table) => db.prepare(`SELECT count(*) AS n FROM ${table}`).get().n;

function assertNothingChanged() {
  assert.deepEqual(stock(), [5, 2]);
  assert.equal(count('orders'), 0);
  assert.equal(count('order_items'), 0);
}

test('GET /health reports ok', async () => {
  const res = await request('/health');
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, { status: 'ok' });
});

test('GET /health returns 503 when the database is unavailable', async (t) => {
  t.mock.method(console, 'error', () => {});
  db.close();
  assert.equal((await request('/health')).status, 503);
});

test('GET /products lists products with stock', async () => {
  const res = await request('/products');
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, [
    { id: 1, name: 'Keyboard', stock: 5 },
    { id: 2, name: 'Mouse', stock: 2 },
  ]);
});

test('POST /orders creates the order, takes stock, and the order can be fetched', async () => {
  const created = await order([{ productId: 1, quantity: 3 }, { productId: 2, quantity: 2 }]);
  assert.equal(created.status, 201);
  assert.equal(created.body.email, 'ada@example.com');
  assert.deepEqual(created.body.items, [
    { productId: 1, name: 'Keyboard', quantity: 3 },
    { productId: 2, name: 'Mouse', quantity: 2 },
  ]);
  assert.deepEqual(stock(), [2, 0]);

  const fetched = await request(created.headers.get('location'));
  assert.equal(fetched.status, 200);
  assert.deepEqual(fetched.body, created.body);
});

test('POST /orders returns 409 and changes nothing when one item is short', async () => {
  const res = await order([{ productId: 1, quantity: 1 }, { productId: 2, quantity: 3 }]);
  assert.equal(res.status, 409);
  assert.deepEqual(res.body, {
    error: 'Insufficient stock',
    items: [{ productId: 2, requested: 3, available: 2 }],
  });
  assertNothingChanged();
});

test('POST /orders adds up repeated products', async () => {
  const tooMany = await order([{ productId: 1, quantity: 3 }, { productId: 1, quantity: 3 }]);
  assert.equal(tooMany.status, 409);
  assertNothingChanged();

  const ok = await order([{ productId: 1, quantity: 2 }, { productId: 1, quantity: 3 }]);
  assert.equal(ok.status, 201);
  assert.deepEqual(ok.body.items, [{ productId: 1, name: 'Keyboard', quantity: 5 }]);
  assert.deepEqual(stock(), [0, 2]);
});

test('POST /orders rolls back when a write fails midway', async (t) => {
  t.mock.method(console, 'error', () => {});
  db.exec(`CREATE TRIGGER fail BEFORE INSERT ON order_items WHEN NEW.product_id = 2
           BEGIN SELECT RAISE(ABORT, 'secret detail'); END`);
  const res = await order([{ productId: 1, quantity: 1 }, { productId: 2, quantity: 1 }]);
  assert.equal(res.status, 500);
  assert.deepEqual(res.body, { error: 'Internal server error' });
  assertNothingChanged();

  db.exec('DROP TRIGGER fail');
  assert.equal((await order([{ productId: 1, quantity: 1 }])).status, 201);
});

test('simultaneous orders never oversell', async () => {
  const results = await Promise.all(
    Array.from({ length: 12 }, () => order([{ productId: 1, quantity: 1 }])),
  );
  const statuses = results.map((r) => r.status).sort();
  assert.deepEqual(statuses, [...Array(5).fill(201), ...Array(7).fill(409)]);
  assert.deepEqual(stock(), [0, 2]);
  assert.equal(count('orders'), 5);
});

test('POST /orders returns 422 for an unknown product', async () => {
  const res = await order([{ productId: 1, quantity: 1 }, { productId: 99, quantity: 1 }]);
  assert.equal(res.status, 422);
  assert.deepEqual(res.body, { error: 'Unknown product', productIds: [99] });
  assertNothingChanged();
});

const item = { productId: 1, quantity: 1 };
const invalidBodies = {
  'malformed JSON': '{',
  'no body': undefined,
  'no email': { items: [item] },
  'bad email': { email: 'nope', items: [item] },
  'no items': { email: 'a@b.co' },
  'empty items': { email: 'a@b.co', items: [] },
  'null item': { email: 'a@b.co', items: [null] },
  'no product id': { email: 'a@b.co', items: [{ quantity: 1 }] },
  'zero quantity': { email: 'a@b.co', items: [{ ...item, quantity: 0 }] },
  'negative quantity': { email: 'a@b.co', items: [{ ...item, quantity: -1 }] },
  'fractional quantity': { email: 'a@b.co', items: [{ ...item, quantity: 1.5 }] },
  'string quantity': { email: 'a@b.co', items: [{ ...item, quantity: '1' }] },
};
// Separate top-level tests, not subtests: the root hooks run for subtests too,
// which would replace the parent's server without closing it.
for (const [name, body] of Object.entries(invalidBodies)) {
  test(`POST /orders returns 400 for ${name}`, async () => {
    const res = await postRaw(typeof body === 'string' ? body : JSON.stringify(body));
    assert.equal(res.status, 400);
    assert.ok(res.body.error);
    assertNothingChanged();
  });
}

test('unknown orders and routes return a JSON 404', async () => {
  assert.deepEqual((await request('/orders/missing')).body, { error: 'Order not found' });
  assert.equal((await request('/orders/missing')).status, 404);
  assert.equal((await request('/nope')).status, 404);
});
