import { createServer } from 'node:http';
import { createApp } from './app.js';
import { openDatabase } from './db.js';
import { createStore } from './store.js';

const SHUTDOWN_TIMEOUT_MS = 10_000;

const db = openDatabase(process.env.DB_PATH || undefined);
const server = createServer(createApp(createStore(db)));

// A listen failure such as EADDRINUSE is unhandled on purpose: the process
// exits non-zero and the supervisor sees it.
server.listen(Number(process.env.PORT || 3000), process.env.HOST || '127.0.0.1', () => {
  const { address, port } = server.address();
  console.log(`Listening on ${address}:${port} (pid ${process.pid})`);
});

let stopping = false;
function shutdown() {
  if (stopping) return;
  stopping = true;
  // Let requests in flight finish, but do not wait forever on a slow client.
  setTimeout(() => server.closeAllConnections(), SHUTDOWN_TIMEOUT_MS).unref();
  server.close(() => db.close());
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
