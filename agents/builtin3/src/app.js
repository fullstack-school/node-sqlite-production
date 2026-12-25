import express from 'express';
import { isBusyError } from './db.js';
import { InsufficientStockError, UnknownProductError } from './store.js';
import { parseOrder } from './validation.js';

export function createApp(store, { logError = console.error } = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json());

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
    res.json({ products: store.listProducts() });
  });

  app.post('/orders', (req, res) => {
    const { order, errors } = parseOrder(req.body);
    if (errors) {
      res.status(400).json({ error: 'Invalid order', details: errors });
      return;
    }
    const created = store.createOrder(order);
    res.status(201).location(`/orders/${created.id}`).json(created);
  });

  app.get('/orders/:id', (req, res) => {
    const order = store.getOrder(req.params.id);
    if (!order) {
      res.status(404).json({ error: 'Order not found' });
      return;
    }
    res.json(order);
  });

  app.use((req, res) => {
    res.status(404).json({ error: 'Not found' });
  });

  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    if (err instanceof InsufficientStockError) {
      return res.status(409).json({ error: err.message, shortages: err.shortages });
    }
    if (err instanceof UnknownProductError) {
      return res.status(422).json({ error: err.message, productIds: err.productIds });
    }
    if (isBusyError(err)) {
      // Nothing was written, so the client can safely retry.
      logError(err);
      return res.status(503).set('Retry-After', '1').json({ error: 'Busy, try again' });
    }
    // Client errors raised by Express itself: malformed JSON, body too large...
    if (err.status >= 400 && err.status < 500) {
      return res.status(err.status).json({ error: err.message });
    }
    logError(err);
    return res.status(500).json({ error: 'Internal server error' });
  });

  return app;
}
