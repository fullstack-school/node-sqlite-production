import { openDatabase } from '../src/db.js';
import { createStore } from '../src/store.js';

const [name, stockArg] = process.argv.slice(2);
const stock = /^\d+$/.test(stockArg ?? '') ? Number(stockArg) : NaN;

if (!name?.trim() || !Number.isSafeInteger(stock)) {
  console.error('Usage: npm run add-product -- <name> <stock>');
  process.exit(1);
}

const db = openDatabase(process.env.DB_PATH || undefined);
console.log(createStore(db).addProduct({ name: name.trim(), stock }));
db.close();
