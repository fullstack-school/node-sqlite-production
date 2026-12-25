import { mkdirSync, writeFileSync } from 'node:fs';
import { CASES, runCase, timeoutLabel } from '../src/busy.ts';

const orders = Number(process.env.ORDERS ?? 1000);
const results = [];
console.log(`2 processes, ${orders} orders each, one file, WAL`);
for (const c of CASES) {
  const r = await runCase(c, orders);
  results.push({ ...c, timeoutLabel: timeoutLabel(c), ...r });
  console.log(
    `${c.driver.padEnd(14)} timeout ${timeoutLabel(c).padEnd(12)} ${c.begin.padEnd(15)} ${String(r.failed).padStart(4)} failed`,
  );
}
mkdirSync('results', { recursive: true });
writeFileSync('results/busy.json', `${JSON.stringify({ orders, results }, null, 2)}\n`);
