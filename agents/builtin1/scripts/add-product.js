// Usage: npm run product:add -- "Blue mug" 25
import { dbPath } from '../src/config.js';
import { openDatabase } from '../src/db.js';
import { createStore } from '../src/store.js';

const [name, stockArg] = process.argv.slice(2);
const stock = Number(stockArg);
if (!name?.trim() || !stockArg?.trim() || !Number.isSafeInteger(stock) || stock < 0) {
  console.error('Usage: npm run product:add -- <name> <stock>');
  process.exit(1);
}

const db = openDatabase(dbPath);
console.log(createStore(db).addProduct(name.trim(), stock));
db.close();
