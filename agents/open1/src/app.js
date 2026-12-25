import express from 'express';
import { ApiError, createStore, parseOrder } from './orders.js';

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
    if (!order) throw new ApiError(404, 'order not found');
    res.json(order);
  });

  app.use(() => {
    throw new ApiError(404, 'not found');
  });

  // Express recognises error handlers by their four arguments.
  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    // Express's own 4xx errors (e.g. malformed JSON) also carry a status.
    if (err.status >= 400 && err.status < 500) {
      return res.status(err.status).json({ error: err.message, details: err.details });
    }
    console.error(err);
    res.status(500).json({ error: 'internal server error' });
  });

  return app;
}
