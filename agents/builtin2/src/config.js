import path from 'node:path';

// The default is anchored to the project rather than the working directory, so
// processes started from different directories still open the same file.
export const dbPath = path.resolve(
  process.env.DB_PATH || path.join(import.meta.dirname, '../data/orders.db'),
);
