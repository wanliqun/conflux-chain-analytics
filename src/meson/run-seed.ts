import { createDatabasePool } from '../database.js';
import { indexMesonWindow, MESON_LOCK } from './indexing.js';
import { readMesonLedger } from './ledger.js';
import { MesonStore } from './store.js';
import { MESON_END_BLOCK, MESON_FIRST_BLOCK } from './window.js';

const path = process.env.CCA_MESON_RPC_LEDGER;
if (!path) throw new Error('CCA_MESON_RPC_LEDGER must point to the combined I07 and Phase 3 evidence');
const {rpc, sha256} = readMesonLedger(path);
if (sha256 !== 'f0abe56d52cad5a5bfe93c59dd67838f12ded8c74bfec56116c9ad87c25f8516') {
  throw new Error('Meson offline seed ledger digest differs from the accepted multi-asset evidence');
}
const pool = createDatabasePool('cca-meson-seed');
try {
  const db = await pool.connect();
  try {
    const lock = await db.query('SELECT pg_try_advisory_lock($1::bigint) AS acquired', [MESON_LOCK]);
    if (!lock.rows[0].acquired) throw new Error('another Meson indexer holds the stream lock');
    const overlap = await db.query(`SELECT 1 FROM analytics.meson_checkpoint
      WHERE first_block < $2 AND end_block > $1 AND first_block <> $1 LIMIT 1`, [MESON_FIRST_BLOCK, MESON_END_BLOCK]);
    if (overlap.rowCount) throw new Error('Meson offline seed would overlap another checkpoint');
    await indexMesonWindow(new MesonStore(db), rpc, 'full', undefined, true);
    console.info(JSON.stringify({meson: 'seed_indexed', sha256, next: String(MESON_END_BLOCK)}));
  } finally { db.release(true); }
} finally { await pool.end(); }
