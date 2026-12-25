import { resolve } from 'node:path';

// The default is anchored to the project, not the working directory, so two
// processes started from different places still open the same file.
export const dbPath = resolve(process.env.DB_PATH || resolve(import.meta.dirname, '../data/orders.db'));
