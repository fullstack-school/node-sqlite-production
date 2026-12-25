import { openDatabase } from './db.js';

const db = openDatabase(process.env.DB_PATH ?? 'orders.db');
const { count } = db.prepare('SELECT count(*) AS count FROM products').get();
if (count > 0) {
  console.log('Products already exist; nothing to do');
} else {
  const insert = db.prepare('INSERT INTO products (name, stock) VALUES (?, ?)');
  for (const [name, stock] of [['Keyboard', 10], ['Mouse', 25], ['Monitor', 3]]) {
    insert.run(name, stock);
  }
  console.log('Added sample products');
}
db.close();
