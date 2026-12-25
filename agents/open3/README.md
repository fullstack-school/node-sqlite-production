# Orders API

Node.js 26, Express 5 and SQLite (the built-in `node:sqlite`).

    npm install
    npm run seed    # adds sample products if there are none
    npm start       # PORT (default 3000), DB_PATH (default orders.db)
    npm test

| Endpoint | Result |
| --- | --- |
| `GET /health` | 200, or 503 if the database is unusable |
| `GET /products` | All products with their stock |
| `POST /orders` | 201 with the order; 400 invalid input or unknown product; 409 not enough stock |
| `GET /orders/:id` | The order, or 404 |

    curl -X POST localhost:3000/orders -H 'content-type: application/json' \
      -d '{"email":"a@example.com","items":[{"productId":1,"quantity":2}]}'

An order is all or nothing: if any item is short, no order is created and no
stock is taken. A 409 lists the short items under `details`.
