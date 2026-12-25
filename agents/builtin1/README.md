# Orders API

Node.js 26, Express 5 and the built-in `node:sqlite`.

```sh
npm install
npm test
npm run product:add -- "Blue mug" 25
npm start
```

| Variable  | Default          |                                              |
| --------- | ---------------- | -------------------------------------------- |
| `PORT`    | `3000`           | Must differ between processes                |
| `DB_PATH` | `data/orders.db` | Must be the same for all processes           |

## Endpoints

- `GET /health`: 200, or 503 if the database can't be read
- `GET /products`: `{ "products": [{ "id", "name", "stock" }] }`
- `GET /orders/:id`: the order, or 404
- `POST /orders`: 201 with the order

```sh
curl localhost:3000/orders -H 'content-type: application/json' \
  -d '{"customerEmail":"ann@example.com","items":[{"productId":1,"quantity":2}]}'
```

`POST /orders` errors: 400 invalid body, 409 not enough stock (lists each short
product), 422 unknown product, 503 database locked for over 2 seconds (nothing
was saved, safe to retry). Errors look like `{ "error": { "code", "message" } }`.

## Production

Run two processes behind a reverse proxy:

```sh
DB_PATH=/var/lib/orders/orders.db PORT=3001 node src/server.js
DB_PATH=/var/lib/orders/orders.db PORT=3002 node src/server.js
```

- Keep the database on a local disk. SQLite's WAL mode does not work over
  network filesystems.
- Don't back up by copying only the `.db` file: recent writes may still be in
  `.db-wal`. Use `sqlite3 orders.db ".backup backup.db"`.
