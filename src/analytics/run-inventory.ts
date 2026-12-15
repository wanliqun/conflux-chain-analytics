import {createDatabasePool} from '../database.js';
import {inventory} from './inventory.js';

if (process.argv.length !== 3) throw new Error('Usage: node dist/src/analytics/run-inventory.js <UTC exclusive end>');
const pool = createDatabasePool('cca-coverage-inventory');
try {
  const {rows: [role]} = await pool.query('SELECT current_user');
  if (role.current_user !== 'analytics_http') throw new Error('use the analytics_http read-only role');
  console.log(JSON.stringify(await inventory(pool, process.argv[2])));
} finally {
  await pool.end();
}
