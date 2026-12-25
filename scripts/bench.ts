// Requests per second through Express for each driver, with synchronous as it opens, on FULL and on NORMAL.
// One server process, 50 connections, median of 3 rounds in alternating order. About 75 seconds.

import { fork } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import autocannon from 'autocannon';
import { DRIVERS, type Driver, SYNCS, type Sync } from '../src/drivers.ts';
import { withTempFile } from '../src/files.ts';

const rounds = Number(process.env.BENCH_ROUNDS ?? 3);
const seconds = Number(process.env.BENCH_SECONDS ?? 3);
const connections = 50;

const http = (driver: Driver, sync: Sync) =>
  withTempFile(async (path) => {
    const server = fork(new URL('./server.ts', import.meta.url), [driver, sync, path]);
    const [port] = await once(server, 'message');
    const url = `http://127.0.0.1:${port}`;
    const hit = async (options: Partial<autocannon.Options>) => {
      const r = await autocannon({ url, connections, duration: seconds, ...options });
      if (r.non2xx || r.errors) throw new Error(`${driver} ${sync}: ${r.non2xx} non-2xx`);
      return { rps: Math.round(r.requests.average), p99: r.latency.p99 };
    };
    try {
      const post = await hit({
        url: `${url}/orders`,
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'a@example.com', items: [{ productId: 1, quantity: 1 }] }),
      });
      // Reads don't sync, so one setting is enough.
      const get = sync === 'as opened' ? await hit({ url: `${url}/orders/500` }) : undefined;
      return { post, get };
    } finally {
      server.kill();
      await once(server, 'exit');
    }
  });

const median = (xs: number[]) => xs.toSorted((a, b) => a - b)[Math.floor(xs.length / 2)];
const combos = SYNCS.flatMap((sync) => DRIVERS.map((driver) => ({ driver, sync })));
const raw = combos.map((c) => ({
  ...c,
  post: [] as number[],
  postP99: [] as number[],
  get: [] as number[],
  getP99: [] as number[],
}));
for (let round = 0; round < rounds; round++)
  for (const r of round % 2 ? raw.toReversed() : raw) {
    const h = await http(r.driver, r.sync);
    r.post.push(h.post.rps);
    r.postP99.push(h.post.p99);
    if (h.get) {
      r.get.push(h.get.rps);
      r.getP99.push(h.get.p99);
    }
  }

console.log(
  '| synchronous | Driver | POST /orders req/s | p99 ms | GET /orders/:id req/s |\n|---|---|---|---|---|',
);
for (const r of raw)
  console.log(
    `| ${r.sync} | ${r.driver} | ${median(r.post)} | ${median(r.postP99)} | ${r.get.length ? median(r.get) : ''} |`,
  );
mkdirSync('results', { recursive: true });
const machine = {
  cpu: cpus()[0].model,
  vcpus: cpus().length,
  node: process.version,
  image: process.env.ImageVersion,
  rounds,
  seconds,
  connections,
};
writeFileSync('results/bench.json', `${JSON.stringify({ machine, raw }, null, 2)}\n`);
