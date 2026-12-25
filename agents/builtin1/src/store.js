import { randomUUID } from 'node:crypto';
import { writeTransaction } from './db.js';
import { ApiError } from './errors.js';

export function createStore(db) {
  const sql = {
    ping: db.prepare('SELECT count(*) FROM products WHERE id = 0'),
    products: db.prepare('SELECT id, name, stock FROM products ORDER BY id'),
    product: db.prepare('SELECT id, name, stock FROM products WHERE id = ?'),
    addProduct: db.prepare('INSERT INTO products (name, stock) VALUES (?, ?) RETURNING id, name, stock'),
    takeStock: db.prepare('UPDATE products SET stock = stock - ? WHERE id = ?'),
    order: db.prepare(
      'SELECT id, customer_email AS customerEmail, created_at AS createdAt FROM orders WHERE id = ?',
    ),
    orderItems: db.prepare(`
      SELECT i.product_id AS productId, p.name, i.quantity
      FROM order_items i JOIN products p ON p.id = i.product_id
      WHERE i.order_id = ? ORDER BY i.product_id`),
    addOrder: db.prepare('INSERT INTO orders (id, customer_email, created_at) VALUES (?, ?, ?)'),
    addOrderItem: db.prepare(
      'INSERT INTO order_items (order_id, product_id, quantity) VALUES (?, ?, ?)',
    ),
  };

  function getOrder(id) {
    const order = sql.order.get(id);
    return order && { ...order, items: sql.orderItems.all(id) };
  }

  /** Expects each product at most once in `items` (see parseOrder). */
  function createOrder({ customerEmail, items }) {
    return writeTransaction(db, () => {
      const unknown = [];
      const short = [];
      for (const { productId, quantity } of items) {
        const product = sql.product.get(productId);
        if (!product) unknown.push(productId);
        else if (product.stock < quantity) {
          short.push({ productId, requested: quantity, available: product.stock });
        }
      }
      if (unknown.length) {
        throw new ApiError(422, 'unknown_product', 'Some products do not exist', {
          productIds: unknown,
        });
      }
      if (short.length) {
        throw new ApiError(409, 'insufficient_stock', 'Not enough stock', { items: short });
      }

      const id = randomUUID();
      sql.addOrder.run(id, customerEmail, new Date().toISOString());
      for (const { productId, quantity } of items) {
        sql.takeStock.run(quantity, productId);
        sql.addOrderItem.run(id, productId, quantity);
      }
      return getOrder(id);
    });
  }

  return {
    ping: () => void sql.ping.get(),
    listProducts: () => sql.products.all(),
    addProduct: (name, stock) => sql.addProduct.get(name, stock),
    getOrder,
    createOrder,
  };
}
