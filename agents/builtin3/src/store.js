import { randomUUID } from 'node:crypto';
import { writeTransaction } from './db.js';

export class UnknownProductError extends Error {
  constructor(productIds) {
    super('One or more products do not exist');
    this.productIds = productIds;
  }
}

export class InsufficientStockError extends Error {
  constructor(shortages) {
    super('Not enough stock');
    this.shortages = shortages;
  }
}

export function createStore(db) {
  const ping = db.prepare('SELECT 1 FROM products LIMIT 1');
  const allProducts = db.prepare('SELECT id, name, stock FROM products ORDER BY id');
  const insertProduct = db.prepare('INSERT INTO products (name, stock) VALUES (?, ?)');
  const stockOf = db.prepare('SELECT stock FROM products WHERE id = ?');
  const takeStock = db.prepare('UPDATE products SET stock = stock - ? WHERE id = ?');
  const insertOrder = db.prepare(
    'INSERT INTO orders (id, customer_email, created_at) VALUES (?, ?, ?)',
  );
  const insertItem = db.prepare(
    'INSERT INTO order_items (order_id, product_id, quantity) VALUES (?, ?, ?)',
  );
  const orderById = db.prepare(
    'SELECT id, customer_email AS customerEmail, created_at AS createdAt FROM orders WHERE id = ?',
  );
  const itemsByOrder = db.prepare(
    'SELECT product_id AS productId, quantity FROM order_items WHERE order_id = ? ORDER BY product_id',
  );

  function getOrder(id) {
    const order = orderById.get(id);
    return order && { ...order, items: itemsByOrder.all(id) };
  }

  return {
    ping: () => void ping.get(),
    listProducts: () => allProducts.all(),
    getOrder,

    addProduct({ name, stock }) {
      const { lastInsertRowid } = insertProduct.run(name, stock);
      return { id: Number(lastInsertRowid), name, stock };
    },

    createOrder({ customerEmail, items }) {
      // A product listed twice must be checked against its combined quantity.
      const quantities = new Map();
      for (const { productId, quantity } of items) {
        quantities.set(productId, (quantities.get(productId) ?? 0) + quantity);
      }

      return writeTransaction(db, () => {
        const unknown = [];
        const shortages = [];
        for (const [productId, requested] of quantities) {
          const product = stockOf.get(productId);
          if (!product) unknown.push(productId);
          else if (product.stock < requested) {
            shortages.push({ productId, requested, available: product.stock });
          }
        }
        if (unknown.length) throw new UnknownProductError(unknown);
        if (shortages.length) throw new InsufficientStockError(shortages);

        // Random ids: orders contain an email address, so they must not be enumerable.
        const id = randomUUID();
        insertOrder.run(id, customerEmail, new Date().toISOString());
        for (const [productId, quantity] of quantities) {
          takeStock.run(quantity, productId);
          insertItem.run(id, productId, quantity);
        }
        return getOrder(id);
      });
    },
  };
}
