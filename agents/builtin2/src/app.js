import express from 'express';
import { isBusy } from './db.js';
import { InsufficientStockError, UnknownProductsError } from './store.js';

const MAX_ITEMS = 100;
const MAX_QUANTITY = 1_000_000;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Returns a message describing the first problem, or undefined if valid.
function validateOrder(body) {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    return 'Body must be a JSON object';
  }
  const { customerEmail, items } = body;
  if (typeof customerEmail !== 'string' || customerEmail.length > 254 || !EMAIL.test(customerEmail)) {
    return 'customerEmail must be a valid email address';
  }
  if (!Array.isArray(items) || items.length < 1 || items.length > MAX_ITEMS) {
    return `items must be an array of 1 to ${MAX_ITEMS} entries`;
  }
  for (const [i, item] of items.entries()) {
    if (!Number.isSafeInteger(item?.productId) || item.productId < 1) {
      return `items[${i}].productId must be a positive integer`;
    }
    if (!Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > MAX_QUANTITY) {
      return `items[${i}].quantity must be an integer from 1 to ${MAX_QUANTITY}`;
    }
  }
}

export function createApp(store, { logError = console.error } = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '100kb' }));

  app.get('/health', (req, res) => {
    try {
      store.ping();
      res.json({ status: 'ok' });
    } catch (err) {
      logError(err);
      res.status(503).json({ status: 'unavailable' });
    }
  });

  app.get('/products', (req, res) => {
    res.json(store.listProducts());
  });

  app.post('/orders', (req, res) => {
    const problem = validateOrder(req.body);
    if (problem) return res.status(400).json({ error: problem });
    const order = store.createOrder(req.body);
    res.status(201).location(`/orders/${order.id}`).json(order);
  });

  app.get('/orders/:id', (req, res) => {
    const order = store.getOrder(req.params.id);
    if (!order) return res.status(404).json({ error: 'Order not found' });
    res.json(order);
  });

  app.use((req, res) => {
    res.status(404).json({ error: 'Not found' });
  });

  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    if (err instanceof InsufficientStockError) {
      return res.status(409).json({ error: err.message, items: err.items });
    }
    if (err instanceof UnknownProductsError) {
      return res.status(422).json({ error: err.message, productIds: err.productIds });
    }
    if (isBusy(err)) {
      logError(err);
      return res.status(503).set('Retry-After', '1').json({ error: 'Database busy, try again' });
    }
    // Client errors raised by Express itself: malformed JSON, body too large...
    if (err.status >= 400 && err.status < 500) {
      return res.status(err.status).json({ error: err.message });
    }
    logError(err);
    res.status(500).json({ error: 'Internal server error' });
  });

  return app;
}
