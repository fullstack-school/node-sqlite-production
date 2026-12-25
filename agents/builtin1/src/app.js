import express from 'express';
import { isBusy } from './db.js';
import { ApiError } from './errors.js';
import { parseOrder } from './validate.js';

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
    const order = store.createOrder(parseOrder(req.body));
    res.status(201).location(`/orders/${order.id}`).json(order);
  });

  app.get('/orders/:id', (req, res) => {
    const order = store.getOrder(req.params.id);
    if (!order) throw new ApiError(404, 'not_found', 'Order not found');
    res.json(order);
  });

  app.use(() => {
    throw new ApiError(404, 'not_found', 'Route not found');
  });

  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    const send = (status, code, message, details) =>
      res.status(status).json({ error: { code, message, ...details } });

    if (err instanceof ApiError) return send(err.status, err.code, err.message, err.details);
    if (isBusy(err)) {
      logError(err);
      res.set('Retry-After', '1');
      return send(503, 'busy', 'Database is busy, try again');
    }
    // Client errors raised by Express itself: bad JSON, body too large, bad URL.
    if (err.status >= 400 && err.status < 500) {
      return send(err.status, 'invalid_request', 'Request could not be read');
    }
    logError(err);
    send(500, 'internal_error', 'Internal server error');
  });

  return app;
}
