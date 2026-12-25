import { createApp } from './app.js';
import { openDatabase } from './db.js';

const db = openDatabase(process.env.DB_PATH ?? 'orders.db');
const port = Number(process.env.PORT ?? 3000);

const server = createApp(db).listen(port, (err) => {
  if (err) throw err;
  console.log(`Listening on port ${server.address().port}`);
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => server.close(() => db.close()));
}
