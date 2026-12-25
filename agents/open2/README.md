# Orders API

Node.js 26, Express 5 and the built-in `node:sqlite`.

```sh
npm install
npm run seed   # adds three sample products if there are none
npm start      # PORT (default 3000), DB_PATH (default orders.db)
npm test
```

| Endpoint | Result |
| --- | --- |
| `GET /health` | 200, or 503 if the database is unavailable |
| `GET /products` | `[{ id, name, stock }]` |
| `POST /orders` | 201 with the order, or 400, 409, 422 |
| `GET /orders/:id` | 200 with the order, or 404 |

```sh
curl localhost:3000/orders -H 'content-type: application/json' \
  -d '{"email":"ada@example.com","items":[{"productId":1,"quantity":2}]}'
```

An order is all or nothing. 409 means not enough stock and lists the short items;
422 means a product id does not exist. Repeated products are added together.
