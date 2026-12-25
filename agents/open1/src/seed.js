import { openDatabase, transaction } from './db.js';

const db = openDatabase(process.env.DB_PATH ?? 'orders.db');

transaction(db, () => {
  if (db.prepare('SELECT 1 FROM products LIMIT 1').get()) {
    console.log('Products already exist; nothing to do.');
    return;
  }
  const insert = db.prepare('INSERT INTO products (name, stock) VALUES (?, ?)');
  insert.run('Keyboard', 10);
  insert.run('Mouse', 25);
  insert.run('Monitor', 3);
  console.log('Added 3 sample products.');
});
db.close();
