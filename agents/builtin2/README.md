# Orders API

Express on Node.js 26, storing data with the built-in `node:sqlite`.

```sh
npm ci
npm run add-product -- "Widget" 25
npm start
npm test
```

| Variable  | Default          | Meaning                                   |
| --------- | ---------------- | ----------------------------------------- |
| `PORT`    | `3000`           | Listening port                            |
| `HOST`    | all interfaces   | Listening address                         |
| `DB_PATH` | `data/orders.db` in the project | SQLite file; its directory is created |

## Endpoints

- `GET /health`: 200, or 503 if the database can't be read
- `GET /products`: `[{ "id": 1, "name": "Widget", "stock": 25 }]`
- `GET /orders/:id`: the order, or 404
- `POST /orders`: 201 with the order

```json
{ "customerEmail": "a@example.com", "items": [{ "productId": 1, "quantity": 2 }] }
```

`POST /orders` errors: 400 invalid request, 409 not enough stock (lists the
short items), 422 unknown product, 503 database locked for over 2 seconds
(nothing was saved; safe to retry). An order is all or nothing.

## Running two processes

Give both the same `DB_PATH` and different ports, behind a reverse proxy:

```sh
NODE_ENV=production HOST=127.0.0.1 DB_PATH=/var/lib/orders/orders.db PORT=3001 npm start
NODE_ENV=production HOST=127.0.0.1 DB_PATH=/var/lib/orders/orders.db PORT=3002 npm start
```

The database uses WAL mode, so it must be on a local disk (not NFS), and both
processes need write access to its directory. While running, recent data may be
in `orders.db-wal`: don't back up by copying only `orders.db`; use
`sqlite3 orders.db ".backup copy.db"`.
