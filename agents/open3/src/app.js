import express from 'express';
import { ApiError, createOrder, getOrder, parseOrder } from './orders.js';

export function createApp(db) {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json());

  app.get('/health', (req, res) => {
    try {
      db.prepare('SELECT 1').get();
      res.json({ status: 'ok' });
    } catch (err) {
      console.error(err);
      res.status(503).json({ status: 'unavailable' });
    }
  });

  app.get('/products', (req, res) => {
    res.json(db.prepare('SELECT id, name, stock FROM products ORDER BY id').all());
  });

  app.post('/orders', (req, res) => {
    const order = createOrder(db, parseOrder(req.body));
    res.status(201).location(`/orders/${order.id}`).json(order);
  });

  app.get('/orders/:id', (req, res) => {
    const id = Number(req.params.id);
    if (!/^\d+$/.test(req.params.id) || !Number.isSafeInteger(id)) {
      throw new ApiError(400, 'Order id must be a positive integer');
    }
    const order = getOrder(db, id);
    if (!order) throw new ApiError(404, 'Order not found');
    res.json(order);
  });

  app.use((req, res) => {
    res.status(404).json({ error: 'Not found' });
  });

  // Express identifies error handlers by their four parameters.
  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    // Covers ApiError and body-parser errors (malformed JSON, body too large).
    if (err.status >= 400 && err.status < 500) {
      return res.status(err.status).json({ error: err.message, details: err.details });
    }
    console.error(err);
    res.status(500).json({ error: 'Internal server error' });
  });

  return app;
}
