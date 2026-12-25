import { createApp } from './app.js';
import { dbPath } from './config.js';
import { openDatabase } from './db.js';
import { createStore } from './store.js';

const SHUTDOWN_MS = 10_000;

const db = openDatabase(dbPath);
const server = createApp(createStore(db)).listen(process.env.PORT || 3000, (err) => {
  if (err) throw err;
  console.log(`Listening on port ${server.address().port}, database ${dbPath}`);
});

let stopping = false;
function shutdown() {
  if (stopping) return;
  stopping = true;
  // Finish requests in progress, then close the database.
  server.close(() => db.close());
  setTimeout(() => server.closeAllConnections(), SHUTDOWN_MS).unref();
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
