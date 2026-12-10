import { createDatabasePool } from '../database.js';
import { registerMesonWindow } from './register.js';

const ledger = process.env.CCA_MESON_RPC_LEDGER;
if (!ledger) throw new Error('CCA_MESON_RPC_LEDGER is required');
const pool = createDatabasePool('cca-meson-verification');
try {
  const db = await pool.connect();
  try {
    console.log(JSON.stringify(await registerMesonWindow(db, ledger), null, 2));
  } finally {
    db.release();
  }
} finally {
  await pool.end();
}
