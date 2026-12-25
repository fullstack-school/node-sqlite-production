import { openDatabase } from './db.js';

const db = openDatabase(process.env.DB_PATH ?? 'orders.db');
const { count } = db.prepare('SELECT count(*) AS count FROM products').get();
if (count > 0) {
  console.log('Products already exist, nothing to do');
} else {
  db.exec("INSERT INTO products (name, stock) VALUES ('Keyboard', 10), ('Mouse', 25), ('Monitor', 3)");
  console.log('Added 3 sample products');
}
db.close();
