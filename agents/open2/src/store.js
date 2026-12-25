import { randomUUID } from 'node:crypto';
import { ApiError } from './errors.js';

export function createStore(db) {
  const listProducts = db.prepare('SELECT id, name, stock FROM products ORDER BY id');
  const findProduct = db.prepare('SELECT id, stock FROM products WHERE id = ?');
  const takeStock = db.prepare('UPDATE products SET stock = stock - ? WHERE id = ?');
  const insertOrder = db.prepare('INSERT INTO orders (id, email, created_at) VALUES (?, ?, ?)');
  const insertItem = db.prepare(
    'INSERT INTO order_items (order_id, product_id, quantity) VALUES (?, ?, ?)',
  );
  const findOrder = db.prepare(
    'SELECT id, email, created_at AS createdAt FROM orders WHERE id = ?',
  );
  const findItems = db.prepare(`
    SELECT i.product_id AS productId, p.name, i.quantity
    FROM order_items i JOIN products p ON p.id = i.product_id
    WHERE i.order_id = ? ORDER BY i.product_id
  `);

  // IMMEDIATE takes the write lock before stock is read, so another process
  // sharing the database file cannot change it between the check and the update.
  function transaction(fn) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      db.exec('COMMIT');
      return result;
    } catch (err) {
      if (db.isTransaction) db.exec('ROLLBACK');
      throw err;
    }
  }

  function getOrder(id) {
    const order = findOrder.get(id);
    return order && { ...order, items: findItems.all(id) };
  }

  function createOrder({ email, items }) {
    // The same product may be listed twice; stock is checked against the total.
    const quantities = new Map();
    for (const { productId, quantity } of items) {
      quantities.set(productId, (quantities.get(productId) ?? 0) + quantity);
    }

    return transaction(() => {
      const unknown = [];
      const short = [];
      for (const [productId, requested] of quantities) {
        const product = findProduct.get(productId);
        if (!product) unknown.push(productId);
        else if (product.stock < requested) {
          short.push({ productId, requested, available: product.stock });
        }
      }
      if (unknown.length) throw new ApiError(422, 'Unknown product', { productIds: unknown });
      if (short.length) throw new ApiError(409, 'Insufficient stock', { items: short });

      const id = randomUUID();
      insertOrder.run(id, email, new Date().toISOString());
      for (const [productId, quantity] of quantities) {
        takeStock.run(quantity, productId);
        insertItem.run(id, productId, quantity);
      }
      return getOrder(id);
    });
  }

  return {
    createOrder,
    getOrder,
    listProducts: () => listProducts.all(),
    ping: () => db.prepare('SELECT 1').get(),
  };
}
