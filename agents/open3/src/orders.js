export class ApiError extends Error {
  constructor(status, message, details) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

const MAX_ITEMS = 100;
const MAX_QUANTITY = 1_000_000;

const isPositiveInt = (n) => Number.isSafeInteger(n) && n > 0;

/** Validates a request body; repeated products are merged into one line. */
export function parseOrder(body) {
  const { email, items } = body ?? {};
  if (typeof email !== 'string' || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new ApiError(400, 'email must be a valid email address');
  }
  if (!Array.isArray(items) || items.length === 0 || items.length > MAX_ITEMS) {
    throw new ApiError(400, `items must be an array of 1 to ${MAX_ITEMS} entries`);
  }

  const quantities = new Map();
  for (const item of items) {
    const { productId, quantity } = item ?? {};
    if (!isPositiveInt(productId)) {
      throw new ApiError(400, 'productId must be a positive integer');
    }
    if (!isPositiveInt(quantity) || quantity > MAX_QUANTITY) {
      throw new ApiError(400, `quantity must be an integer from 1 to ${MAX_QUANTITY}`);
    }
    quantities.set(productId, (quantities.get(productId) ?? 0) + quantity);
  }
  return { email, quantities };
}

export function getOrder(db, id) {
  const order = db
    .prepare('SELECT id, email, created_at AS createdAt FROM orders WHERE id = ?')
    .get(id);
  if (!order) return null;
  const items = db
    .prepare(`
      SELECT i.product_id AS productId, p.name, i.quantity
      FROM order_items i JOIN products p ON p.id = i.product_id
      WHERE i.order_id = ? ORDER BY i.product_id
    `)
    .all(id);
  return { ...order, items };
}

/** Creates the order and takes the stock atomically: all of it or none. */
export function createOrder(db, { email, quantities }) {
  // IMMEDIATE takes the write lock up front, so stock can't change between
  // the check and the update, even with other processes on the same file.
  db.exec('BEGIN IMMEDIATE');
  try {
    const findProduct = db.prepare('SELECT stock FROM products WHERE id = ?');
    const shortages = [];
    for (const [productId, requested] of quantities) {
      const product = findProduct.get(productId);
      if (!product) throw new ApiError(400, `Unknown product: ${productId}`);
      if (product.stock < requested) {
        shortages.push({ productId, requested, available: product.stock });
      }
    }
    if (shortages.length > 0) throw new ApiError(409, 'Insufficient stock', shortages);

    const { lastInsertRowid: orderId } = db
      .prepare('INSERT INTO orders (email, created_at) VALUES (?, ?)')
      .run(email, new Date().toISOString());
    const addItem = db.prepare(
      'INSERT INTO order_items (order_id, product_id, quantity) VALUES (?, ?, ?)',
    );
    const takeStock = db.prepare('UPDATE products SET stock = stock - ? WHERE id = ?');
    for (const [productId, quantity] of quantities) {
      addItem.run(orderId, productId, quantity);
      takeStock.run(quantity, productId);
    }
    const order = getOrder(db, orderId);
    db.exec('COMMIT');
    return order;
  } catch (err) {
    if (db.isTransaction) db.exec('ROLLBACK');
    throw err;
  }
}
