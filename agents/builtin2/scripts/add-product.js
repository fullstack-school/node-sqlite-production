import { dbPath } from '../src/config.js';
import { openDatabase } from '../src/db.js';
import { createStore } from '../src/store.js';

const [name, stockArg] = process.argv.slice(2);
const stock = Number(stockArg);
if (!name?.trim() || !/^\d+$/.test(stockArg ?? '') || !Number.isSafeInteger(stock)) {
  console.error('Usage: npm run add-product -- "<name>" <stock>');
  process.exit(1);
}

const db = openDatabase(dbPath);
const id = createStore(db).addProduct(name.trim(), stock);
db.close();
console.log(`Added product ${id}: ${name.trim()} (stock ${stock})`);
