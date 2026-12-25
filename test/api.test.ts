import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { createApp } from '../src/app.ts';
import { DRIVERS, open } from '../src/drivers.ts';
import { withTempFile } from '../src/files.ts';
import { createSchema, createStore } from '../src/orders.ts';

for (const driver of DRIVERS)
  test(`the API takes stock, refuses with 409 and reports a lock as 503 on ${driver}`, () =>
    withTempFile(async (path) => {
      const db = open(driver, path, 'FULL', 0);
      createSchema(db, 2, 5);
      const server = createApp(createStore(db)).listen(0, '127.0.0.1');
      await once(server, 'listening');
      const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      const order = (quantity: number) =>
        fetch(`${base}/orders`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ email: 'a@example.com', items: [{ productId: 1, quantity }] }),
        });
      const made = await order(3);
      assert.equal(made.status, 201);
      const { id } = (await made.json()) as { id: number };
      const got = (await (await fetch(`${base}/orders/${id}`)).json()) as { items: unknown };
      assert.deepEqual(got.items, [{ id: 1, name: 'Product 1', quantity: 3 }]);
      assert.equal((await order(3)).status, 409);
      const [first] = (await (await fetch(`${base}/products`)).json()) as { stock: number }[];
      assert.equal(first.stock, 2);
      assert.equal((await fetch(`${base}/orders/99`)).status, 404);
      assert.equal((await order(0)).status, 400);

      const other = open(driver, path);
      other.exec('BEGIN IMMEDIATE');
      assert.equal((await order(1)).status, 503);
      other.exec('ROLLBACK');
      other.close();
      server.close();
      server.closeAllConnections();
      db.close();
    }));
