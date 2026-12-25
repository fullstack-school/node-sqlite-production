import { createApp } from './app.js';
import { openDatabase } from './db.js';

const db = openDatabase(process.env.DB_PATH ?? 'orders.db');
const server = createApp(db).listen(process.env.PORT ?? 3000, (err) => {
  if (err) throw err;
  console.log(`Listening on port ${server.address().port}`);
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => server.close(() => db.close()));
}
