import express from 'express';
import { ApiError } from './errors.js';
import { createStore } from './store.js';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const isPositiveInteger = (value) => Number.isSafeInteger(value) && value > 0;

function parseOrder(body) {
  const { email, items } = body ?? {};
  if (typeof email !== 'string' || email.length > 254 || !EMAIL.test(email)) {
    throw new ApiError(400, 'email must be a valid email address');
  }
  if (!Array.isArray(items) || items.length === 0) {
    throw new ApiError(400, 'items must be a non-empty array');
  }
  for (const [i, item] of items.entries()) {
    for (const field of ['productId', 'quantity']) {
      if (!isPositiveInteger(item?.[field])) {
        throw new ApiError(400, `items[${i}].${field} must be a positive integer`);
      }
    }
  }
  return { email, items };
}

export function createApp(db) {
  const store = createStore(db);
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json());

  app.get('/health', (req, res) => {
    try {
      store.ping();
      res.json({ status: 'ok' });
    } catch (err) {
      console.error(err);
      res.status(503).json({ status: 'unavailable' });
    }
  });

  app.get('/products', (req, res) => {
    res.json(store.listProducts());
  });

  app.post('/orders', (req, res) => {
    const order = store.createOrder(parseOrder(req.body));
    res.status(201).location(`/orders/${order.id}`).json(order);
  });

  app.get('/orders/:id', (req, res) => {
    const order = store.getOrder(req.params.id);
    if (!order) throw new ApiError(404, 'Order not found');
    res.json(order);
  });

  app.use((req, res) => {
    res.status(404).json({ error: 'Not found' });
  });

  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    // Express's own errors (malformed JSON, body too large) also carry a 4xx status.
    if (err.status >= 400 && err.status < 500) {
      return res.status(err.status).json({ error: err.message, ...err.details });
    }
    console.error(err);
    res.status(500).json({ error: 'Internal server error' });
  });

  return app;
}
