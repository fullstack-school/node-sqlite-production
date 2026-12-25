import { randomUUID } from 'node:crypto';
import { withWriteTransaction } from './db.js';

export class UnknownProductsError extends Error {
  constructor(productIds) {
    super('Unknown product');
    this.productIds = productIds;
  }
}

export class InsufficientStockError extends Error {
  constructor(items) {
    super('Insufficient stock');
    this.items = items;
  }
}

export function createStore(db) {
  const selectProducts = db.prepare('SELECT id, name, stock FROM products ORDER BY id');
  const selectStock = db.prepare('SELECT stock FROM products WHERE id = ?');
  const insertProduct = db.prepare('INSERT INTO products (name, stock) VALUES (?, ?)');
  const takeStock = db.prepare('UPDATE products SET stock = stock - ? WHERE id = ?');
  const insertOrder = db.prepare(
    'INSERT INTO orders (id, customer_email, created_at) VALUES (?, ?, ?)',
  );
  const insertItem = db.prepare(
    'INSERT INTO order_items (order_id, product_id, quantity) VALUES (?, ?, ?)',
  );
  const selectOrder = db.prepare(
    'SELECT id, customer_email AS customerEmail, created_at AS createdAt FROM orders WHERE id = ?',
  );
  const selectItems = db.prepare(
    'SELECT product_id AS productId, quantity FROM order_items WHERE order_id = ? ORDER BY product_id',
  );
  const ping = db.prepare('SELECT 1 FROM products LIMIT 1');

  function getOrder(id) {
    const order = selectOrder.get(id);
    return order && { ...order, items: selectItems.all(id) };
  }

  function createOrder({ customerEmail, items }) {
    // The same product may be listed twice; stock must cover the total.
    const quantities = new Map();
    for (const { productId, quantity } of items) {
      quantities.set(productId, (quantities.get(productId) ?? 0) + quantity);
    }

    return withWriteTransaction(db, () => {
      const unknown = [];
      const short = [];
      for (const [productId, requested] of quantities) {
        const product = selectStock.get(productId);
        if (!product) unknown.push(productId);
        else if (product.stock < requested) {
          short.push({ productId, requested, available: product.stock });
        }
      }
      if (unknown.length) throw new UnknownProductsError(unknown);
      if (short.length) throw new InsufficientStockError(short);

      const id = randomUUID();
      insertOrder.run(id, customerEmail, new Date().toISOString());
      for (const [productId, quantity] of quantities) {
        takeStock.run(quantity, productId);
        insertItem.run(id, productId, quantity);
      }
      return getOrder(id);
    });
  }

  return {
    ping: () => void ping.get(),
    listProducts: () => selectProducts.all(),
    addProduct: (name, stock) => Number(insertProduct.run(name, stock).lastInsertRowid),
    getOrder,
    createOrder,
  };
}
