import { type Db, inTransaction } from './drivers.ts';

export type Item = { productId: number; quantity: number };

export function createSchema(db: Db, products = 100, stock = 1_000_000_000): void {
  db.exec(`
    CREATE TABLE products (id INTEGER PRIMARY KEY, name TEXT NOT NULL,
      stock INTEGER NOT NULL CHECK (stock >= 0)) STRICT;
    CREATE TABLE orders (id INTEGER PRIMARY KEY, email TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP) STRICT;
    CREATE TABLE order_items (order_id INTEGER NOT NULL REFERENCES orders(id),
      product_id INTEGER NOT NULL REFERENCES products(id), quantity INTEGER NOT NULL,
      PRIMARY KEY (order_id, product_id)) STRICT, WITHOUT ROWID;
    BEGIN`);
  const add = db.prepare('INSERT INTO products (name, stock) VALUES (?, ?)');
  for (let i = 1; i <= products; i++) add.run(`Product ${i}`, stock);
  db.exec('COMMIT');
}

export class OutOfStock extends Error {}

/** The queries, prepared once. `begin` is BEGIN IMMEDIATE unless a run is showing what plain BEGIN does. */
export function createStore(db: Db, begin: 'BEGIN' | 'BEGIN IMMEDIATE' = 'BEGIN IMMEDIATE') {
  const stock = db.prepare('SELECT stock FROM products WHERE id = ?');
  const take = db.prepare('UPDATE products SET stock = stock - ? WHERE id = ?');
  const addOrder = db.prepare('INSERT INTO orders (email) VALUES (?)');
  const addItem = db.prepare(
    'INSERT INTO order_items (order_id, product_id, quantity) VALUES (?, ?, ?)',
  );
  const order = db.prepare('SELECT id, email, created_at FROM orders WHERE id = ?');
  const items = db.prepare(
    `SELECT p.id, p.name, i.quantity FROM order_items i JOIN products p ON p.id = i.product_id
     WHERE i.order_id = ?`,
  );
  const products = db.prepare('SELECT id, name, stock FROM products ORDER BY id LIMIT 100');

  return {
    createOrder(email: string, wanted: Item[]): number {
      db.exec(begin);
      try {
        for (const { productId, quantity } of wanted) {
          const row = stock.get(productId) as { stock: number } | undefined;
          if (!row || row.stock < quantity) throw new OutOfStock(`Not enough of ${productId}`);
        }
        const id = Number(addOrder.run(email).lastInsertRowid);
        for (const { productId, quantity } of wanted) {
          take.run(quantity, productId);
          addItem.run(id, productId, quantity);
        }
        db.exec('COMMIT');
        return id;
      } catch (error) {
        if (inTransaction(db)) db.exec('ROLLBACK');
        throw error;
      }
    },
    getOrder(id: number) {
      const row = order.get(id) as object | undefined;
      return row && { ...row, items: items.all(id) };
    },
    listProducts: () => products.all(),
  };
}
export type Store = ReturnType<typeof createStore>;
