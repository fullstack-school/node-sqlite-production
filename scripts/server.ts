// The API as its own process, for the bench: node scripts/server.ts <driver> <sync> <path>
import type { AddressInfo } from 'node:net';
import { createApp } from '../src/app.ts';
import { type Driver, open, type Sync } from '../src/drivers.ts';
import { createSchema, createStore } from '../src/orders.ts';

const [driver, sync, path] = process.argv.slice(2) as [Driver, Sync, string];
const db = open(driver, path, sync);
createSchema(db);
const store = createStore(db);
for (let i = 0; i < 1000; i++)
  store.createOrder('seed@example.com', [{ productId: 1 + (i % 100), quantity: 1 }]);
const server = createApp(store).listen(0, '127.0.0.1', () => {
  process.send?.((server.address() as AddressInfo).port);
});
