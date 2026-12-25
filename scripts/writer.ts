// One of the two processes in src/busy.ts: places its orders one after another, no retries.
import { setImmediate as tick } from 'node:timers/promises';
import type { Case } from '../src/busy.ts';
import { busyCode, open } from '../src/drivers.ts';
import { createStore } from '../src/orders.ts';

const c: Case & { path: string; orders: number } = JSON.parse(process.argv[2]);
const db = open(c.driver, c.path, 'FULL', c.timeout);
const store = createStore(db, c.begin);
const go = new Promise((resolve) => process.once('message', resolve));
process.send?.('ready');
await go;

let placed = 0;
const codes: Record<string, number> = {};
const times: number[] = [];
for (let i = 0; i < c.orders; i++) {
  const start = performance.now();
  try {
    store.createOrder('a@example.com', [{ productId: 1 + (i % 100), quantity: 1 }]);
    placed++;
  } catch (error) {
    const code = busyCode(error);
    if (!code) throw error;
    codes[code] = (codes[code] ?? 0) + 1;
  }
  times.push(performance.now() - start);
  await tick();
}
times.sort((x, y) => x - y);
const p99 = Math.round(times[Math.floor(times.length * 0.99)] * 10) / 10;
db.close();
process.send?.({ placed, failed: c.orders - placed, codes, p99 });
process.disconnect?.();
