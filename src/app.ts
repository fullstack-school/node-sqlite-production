import express, { type NextFunction, type Request, type Response } from 'express';
import { busyCode } from './drivers.ts';
import { type Item, OutOfStock, type Store } from './orders.ts';

const isItem = (i: Item) =>
  Number.isInteger(i?.productId) && Number.isInteger(i?.quantity) && i.quantity > 0;

export function createApp(store: Store) {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json());
  app.get('/health', (_req, res) => void res.json({ ok: true }));
  app.get('/products', (_req, res) => void res.json(store.listProducts()));
  app.post('/orders', (req, res) => {
    const { email, items } = req.body ?? {};
    if (typeof email !== 'string' || !Array.isArray(items) || !items.length || !items.every(isItem))
      return void res.status(400).json({ error: 'email and items are required' });
    res.status(201).json({ id: store.createOrder(email, items) });
  });
  app.get('/orders/:id', (req, res) => {
    const order = store.getOrder(Number(req.params.id));
    if (!order) return void res.status(404).json({ error: 'not found' });
    res.json(order);
  });
  app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (error instanceof OutOfStock) return void res.status(409).json({ error: error.message });
    const busy = busyCode(error);
    if (busy) return void res.status(503).json({ error: busy });
    res.status(500).json({ error: 'internal error' });
  });
  return app;
}
