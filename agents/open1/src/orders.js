import { randomUUID } from 'node:crypto';
import { transaction } from './db.js';

export class ApiError extends Error {
  constructor(status, message, details) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

const isPositiveInteger = (n) => Number.isSafeInteger(n) && n > 0;

/** Validates a request body and merges repeated products into one line. */
export function parseOrder(body) {
  const email = typeof body?.email === 'string' ? body.email.trim() : '';
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new ApiError(400, 'email must be a valid email address');
  }
  if (!Array.isArray(body.items) || body.items.length === 0) {
    throw new ApiError(400, 'items must be a non-empty array');
  }

  const quantities = new Map();
  for (const item of body.items) {
    if (!isPositiveInteger(item?.productId) || !isPositiveInteger(item?.quantity)) {
      throw new ApiError(400, 'each item needs a positive integer productId and quantity');
    }
    quantities.set(item.productId, (quantities.get(item.productId) ?? 0) + item.quantity);
  }
  return { email, quantities };
}

export function createStore(db) {
  const selectProducts = db.prepare('SELECT id, name, stock FROM products ORDER BY id');
  const selectStock = db.prepare('SELECT stock FROM products WHERE id = ?');
  const takeStock = db.prepare('UPDATE products SET stock = stock - ? WHERE id = ?');
  const insertOrder = db.prepare('INSERT INTO orders (id, email, created_at) VALUES (?, ?, ?)');
  const insertItem = db.prepare(
    'INSERT INTO order_items (order_id, product_id, quantity) VALUES (?, ?, ?)',
  );
  const selectOrder = db.prepare(
    'SELECT id, email, created_at AS createdAt FROM orders WHERE id = ?',
  );
  const selectItems = db.prepare(`
    SELECT i.product_id AS productId, p.name, i.quantity
    FROM order_items i JOIN products p ON p.id = i.product_id
    WHERE i.order_id = ? ORDER BY i.product_id
  `);
  const ping = db.prepare('SELECT 1');

  function getOrder(id) {
    const order = selectOrder.get(id);
    return order && { ...order, items: selectItems.all(id) };
  }

  function createOrder({ email, quantities }) {
    return transaction(db, () => {
      const unknown = [];
      const shortages = [];
      for (const [productId, requested] of quantities) {
        const product = selectStock.get(productId);
        if (!product) unknown.push(productId);
        else if (product.stock < requested) {
          shortages.push({ productId, requested, available: product.stock });
        }
      }
      if (unknown.length) throw new ApiError(422, 'unknown product', { productIds: unknown });
      if (shortages.length) throw new ApiError(409, 'insufficient stock', { items: shortages });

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
    listProducts: () => selectProducts.all(),
    ping: () => ping.get(),
  };
}
