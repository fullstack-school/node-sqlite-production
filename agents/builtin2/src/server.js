import { createServer } from 'node:http';
import { createApp } from './app.js';
import { dbPath } from './config.js';
import { openDatabase } from './db.js';
import { createStore } from './store.js';

const db = openDatabase(dbPath);
const server = createServer(createApp(createStore(db)));

server.on('error', (err) => {
  console.error(err);
  process.exit(1);
});
server.listen(process.env.PORT || 3000, process.env.HOST, () => {
  console.log(`Listening on port ${server.address().port}, database ${dbPath}`);
});

let stopping = false;
function shutdown() {
  if (stopping) return;
  stopping = true;
  // Finish in-flight requests, but don't let a stuck client hold up a restart.
  setTimeout(() => process.exit(1), 10_000).unref();
  server.close(() => db.close());
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
