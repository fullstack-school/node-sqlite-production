import assert from 'node:assert/strict';
import { once } from 'node:events';
import { afterEach, beforeEach, test } from 'node:test';
import { createApp } from '../src/app.js';
import { openDatabase } from '../src/db.js';

let db, server, base;

beforeEach(async () => {
  db = openDatabase();
  db.exec("INSERT INTO products (id, name, stock) VALUES (1, 'Keyboard', 10), (2, 'Mouse', 2)");
  server = createApp(db).listen(0, '127.0.0.1');
  await once(server, 'listening');
  base = `http://127.0.0.1:${server.address().port}`;
});

afterEach(async () => {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  db.close();
});

async function get(path) {
  const res = await fetch(base + path);
  return { status: res.status, body: await res.json() };
}

async function post(body) {
  const res = await fetch(`${base}/orders`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
  return { status: res.status, location: res.headers.get('location'), body: await res.json() };
}

const order = (...items) => ({
  email: 'a@example.com',
  items: items.map(([productId, quantity]) => ({ productId, quantity })),
});
const stock = () => db.prepare('SELECT stock FROM products ORDER BY id').all().map((p) => p.stock);
const count = (table) => db.prepare(`SELECT count(*) AS n FROM ${table}`).get().n;

function assertNothingChanged() {
  assert.deepEqual(stock(), [10, 2]);
  assert.equal(count('orders'), 0);
  assert.equal(count('order_items'), 0);
}

test('GET /health reports ok, and 503 when the database is unusable', async () => {
  assert.deepEqual(await get('/health'), { status: 200, body: { status: 'ok' } });
  const { prepare } = db;
  db.prepare = () => { throw new Error('simulated failure'); };
  try {
    assert.equal((await get('/health')).status, 503);
  } finally {
    db.prepare = prepare;
  }
});

test('GET /products lists products with stock', async () => {
  assert.deepEqual(await get('/products'), {
    status: 200,
    body: [{ id: 1, name: 'Keyboard', stock: 10 }, { id: 2, name: 'Mouse', stock: 2 }],
  });
});

test('POST /orders creates a retrievable order and takes stock', async () => {
  const res = await post(order([1, 3], [2, 2]));
  assert.equal(res.status, 201);
  assert.equal(res.location, `/orders/${res.body.id}`);
  assert.equal(res.body.email, 'a@example.com');
  assert.deepEqual(res.body.items, [
    { productId: 1, name: 'Keyboard', quantity: 3 },
    { productId: 2, name: 'Mouse', quantity: 2 },
  ]);
  assert.deepEqual(stock(), [7, 0]);
  assert.deepEqual(await get(res.location), { status: 200, body: res.body });
});

test('insufficient stock on any item returns 409 and changes nothing', async () => {
  const res = await post(order([1, 3], [2, 3]));
  assert.equal(res.status, 409);
  assert.deepEqual(res.body.details, [{ productId: 2, requested: 3, available: 2 }]);
  assertNothingChanged();
});

test('repeated products are merged before checking stock', async () => {
  assert.equal((await post(order([2, 1], [2, 2]))).status, 409);
  assertNothingChanged();
  const res = await post(order([2, 1], [2, 1]));
  assert.equal(res.status, 201);
  assert.deepEqual(res.body.items, [{ productId: 2, name: 'Mouse', quantity: 2 }]);
});

test('simultaneous requests cannot oversell', async () => {
  const results = await Promise.all(Array.from({ length: 6 }, () => post(order([2, 1]))));
  assert.deepEqual(results.map((r) => r.status).sort(), [201, 201, 409, 409, 409, 409]);
  assert.deepEqual(stock(), [10, 0]);
});

test('a database failure midway rolls everything back', async (t) => {
  t.mock.method(console, 'error', () => {});
  db.exec(`CREATE TRIGGER fail BEFORE UPDATE ON products WHEN old.id = 2
           BEGIN SELECT RAISE(ABORT, 'simulated failure'); END`);
  const res = await post(order([1, 1], [2, 1]));
  assert.deepEqual([res.status, res.body], [500, { error: 'Internal server error' }]);
  assertNothingChanged();
  // The connection is still usable afterwards.
  assert.equal((await post(order([1, 1]))).status, 201);
});

test('invalid orders return 400 and change nothing', async () => {
  const items = [{ productId: 1, quantity: 1 }];
  const invalid = [
    '{bad json',
    [],
    { items },
    { email: 'nope', items },
    { email: 'a@example.com' },
    order(),
    { email: 'a@example.com', items: [null] },
    order([1, 0]),
    order([1, -1]),
    order([1, 1.5]),
    order([1, '1']),
    order(['1', 1]),
    order([1, 1], [999, 1]),
  ];
  for (const body of invalid) {
    const res = await post(body);
    assert.equal(res.status, 400, JSON.stringify(body));
    assert.equal(typeof res.body.error, 'string');
  }
  assertNothingChanged();
});

test('unknown orders and routes return 404, malformed ids 400', async () => {
  assert.equal((await get('/orders/999')).status, 404);
  assert.equal((await get('/nope')).status, 404);
  assert.equal((await get('/orders/abc')).status, 400);
});
