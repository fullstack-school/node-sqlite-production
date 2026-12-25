# Orders API

Node.js 26, Express, and the built-in `node:sqlite`.

```sh
npm ci
npm test
npm run add-product -- "Blue mug" 25
npm start
```

| Variable  | Default          | Notes                                       |
| --------- | ---------------- | ------------------------------------------- |
| `PORT`    | `3000`           | Must differ between the two processes       |
| `HOST`    | `127.0.0.1`      | Local only; put a reverse proxy in front    |
| `DB_PATH` | `data/orders.db` | Must be the same file for both processes    |

## Endpoints

- `POST /orders`: body `{"customerEmail": "a@example.com", "items": [{"productId": 1, "quantity": 2}]}`
  - `201` with the order and a `Location` header
  - `400` invalid body
  - `409` not enough stock; `shortages` lists each short product
  - `422` unknown product
  - `503` with `Retry-After`: database locked for too long; nothing was written
- `GET /orders/:id`: `200` or `404`
- `GET /products`: `{"products": [{"id", "name", "stock"}]}`
- `GET /health`: `200`, or `503` if the database cannot be read

## Production

```sh
PORT=3001 DB_PATH=/var/lib/orders/orders.db node src/server.js
PORT=3002 DB_PATH=/var/lib/orders/orders.db node src/server.js
```

Run each under a supervisor such as systemd. `SIGTERM` finishes requests in
flight before exiting.

The database uses WAL mode, so:

- Keep it on a local disk, not a network file system.
- `orders.db-wal` and `orders.db-shm` belong to it. Don't delete them or back up
  by copying `orders.db` alone; use `sqlite3 orders.db ".backup copy.db"`.
