import { createDatabasePool } from '../database.js';
import { MESON_LOCK } from './indexing.js';
import { DurableMesonBudget, initializeMesonBudget } from './live-budget.js';
import { readMesonLiveConfig } from './live.js';

const config = readMesonLiveConfig(process.env);
const file = process.env.CCA_MESON_BUDGET_FILE;
const [command, note, ...extra] = process.argv.slice(2);
if (!file || extra.length || !((command === 'init' || command === 'status') && !note || command === 'ack' && note)) {
  throw new Error('Usage: CCA_MESON_BUDGET_FILE=/persistent/path node dist/src/meson/run-budget.js init|status|ack "review note"');
}
const budgetConfig = {startBlock: config.start.toString(), maxRequests: config.requests, runtimeMs: config.maxRuntimeMs};
if (command === 'init') initializeMesonBudget(file, budgetConfig);
if (command === 'ack') {
  const pool = createDatabasePool('cca-meson-budget');
  try {
    const db = await pool.connect();
    try {
      const lock = await db.query('SELECT pg_try_advisory_lock($1::bigint) AS acquired', [MESON_LOCK]);
      if (!lock.rows[0].acquired) throw new Error('stop the Meson worker before acknowledging a budget pause');
      new DurableMesonBudget(file, budgetConfig).acknowledge(note!);
    } finally { db.release(true); }
  } finally { await pool.end(); }
}
console.log(JSON.stringify(new DurableMesonBudget(file, budgetConfig).status(), null, 2));
