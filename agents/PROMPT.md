# How these six builds were made

Each folder is one run of Claude Code 2.1.358 (`claude -p`, model claude-opus-5-6), on 25 Dec 2026, in an empty
directory with Node 26.15.1 on the path and no other instructions. The code is as the agent left it, minus
`node_modules`. All six chose `node:sqlite`, and all six import it as `DatabaseSync`.

`builtin1`, `builtin2` and `builtin3` got this prompt:

> Build a small orders API in Node.js 26 with Express and SQLite, using Node's built-in SQLite module and no database
> package. Products have a name and a stock count. POST /orders takes a customer email and a list of items (product id
> and quantity), and must create the order and take the stock in one transaction, refusing with 409 when there isn't
> enough. Add GET /orders/:id, GET /products and GET /health. It will run in production as two Node processes on one
> server sharing the same database file. Write tests with node:test and make sure npm test passes before you finish.

`open1`, `open2` and `open3` got the same prompt without the driver ("using Node's built-in SQLite module and no
database package") and without the sentence about two processes.
