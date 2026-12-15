import { createDatabasePool } from '../database.js';
import { indexMesonWindow, MESON_LOCK } from './indexing.js';
import { MeteredMesonRpc } from './rpc.js';
import { MesonStore } from './store.js';
import { readUsdt0Units } from './window.js';

const mode = process.argv[2];
const ledger = process.env.CCA_MESON_RPC_LEDGER;
if ((mode !== 'small' && mode !== 'full') || !ledger) {
  throw new Error('Usage: CCA_MESON_RPC_LEDGER=/path/to/rpc.jsonl node dist/src/meson/run-index.js small|full');
}
const pool = createDatabasePool('cca-meson-indexer');
const stop = new AbortController();
const abort = () => stop.abort();
process.once('SIGINT', abort);
process.once('SIGTERM', abort);
try {
  const client = await pool.connect();
  client.on('error', abort);
  try {
    const {rows: [lock]} = await client.query<{acquired: boolean}>('SELECT pg_try_advisory_lock($1::bigint) AS acquired', [MESON_LOCK]);
    if (!lock.acquired) throw new Error('another Meson indexer holds the stream lock');
    await indexMesonWindow(new MesonStore(client), new MeteredMesonRpc(ledger, stop.signal), mode, stop.signal, readUsdt0Units(process.env));
  } finally {
    client.release(true);
  }
} finally {
  await pool.end();
}
