# Orders API

Node.js 26, Express 5 and the built-in `node:sqlite`.

```sh
npm install
npm run seed   # adds sample products if there are none
npm start      # PORT (default 3000), DB_PATH (default orders.db)
npm test
```

| Endpoint | Result |
| --- | --- |
| `GET /health` | 200, or 503 if the database is unavailable |
| `GET /products` | All products with stock |
| `POST /orders` | 201 with the order; 400 invalid body, 422 unknown product, 409 not enough stock |
| `GET /orders/:id` | The order, or 404 |

```sh
curl -i localhost:3000/orders -H 'content-type: application/json' \
  -d '{"email":"a@example.com","items":[{"productId":1,"quantity":2}]}'
```

There is no authentication: anyone with an order's ID can read it, including the email.
