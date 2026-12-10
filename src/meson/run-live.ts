import { setTimeout as wait } from 'node:timers/promises';
import pg from 'pg';
import { createDatabasePool } from '../database.js';
import { MESON_LOCK } from './indexing.js';
import { LiveMesonRpc, MesonRunLimit } from './live-rpc.js';
import { MesonRpcError } from './rpc.js';
import { readMesonLiveConfig, runMesonCycle } from './live.js';
import { checkMesonNetwork } from './window.js';

const config = readMesonLiveConfig(process.env);
const verifierUrl = process.env.CCA_MESON_VERIFIER_DATABASE_URL;
if (!verifierUrl) throw new Error('CCA_MESON_VERIFIER_DATABASE_URL is required');
const stop = new AbortController();
let databaseFailure: Error | undefined;
const abort = () => stop.abort();
const connectionFailed = (error: Error) => {databaseFailure = error; stop.abort(error);};
process.once('SIGINT', abort);
process.once('SIGTERM', abort);
const pool = createDatabasePool('cca-meson-live-indexer');
const verifierPool = new pg.Pool({connectionString: verifierUrl, application_name: 'cca-meson-live-verifier',
  connectionTimeoutMillis: 2000, query_timeout: 2000});
const rpc = new LiveMesonRpc({requests: config.requests, maxRuntimeMs: config.maxRuntimeMs, timeoutMs: 8000, intervalMs: 1050}, stop.signal);
const databaseIdentity = 'SELECT current_database(),inet_server_addr(),inet_server_port()';
try {
  const db = await pool.connect();
  db.on('error', connectionFailed);
  try {
    const lock = await db.query('SELECT pg_try_advisory_lock($1::bigint) AS acquired', [MESON_LOCK]);
    if (!lock.rows[0].acquired) throw new Error('Meson stream already has a writer');
    const registrar = await verifierPool.connect();
    registrar.on('error', connectionFailed);
    try {
      const indexIdentity = await db.query(databaseIdentity);
      const verifierIdentity = await registrar.query(databaseIdentity);
      if (JSON.stringify(indexIdentity.rows) !== JSON.stringify(verifierIdentity.rows)) {
        throw new Error('Meson indexer and registrar must use the same database');
      }
      await checkMesonNetwork(rpc);
      while (!stop.signal.aborted) {
        rpc.checkBudget();
        const result = await runMesonCycle(db, registrar, rpc, config);
        console.info(JSON.stringify({meson: result, rpc: rpc.snapshot()}));
        if (result.state === 'waiting_finality') await wait(config.pollMs, undefined, {signal: stop.signal});
      }
    } finally { registrar.release(true); }
  } finally { db.release(true); }
} catch (error) {
  if (databaseFailure) throw databaseFailure;
  if (error instanceof MesonRunLimit || stop.signal.aborted) console.info(`Meson runtime stopped: ${error}`);
  else if (error instanceof MesonRpcError && (error.code === 429 || error.code === -32005)) {
    process.exitCode = 75;
    console.error(`Meson rate limit; coordinate before resuming: ${error.message}`);
  } else throw error;
} finally {
  console.info(JSON.stringify({meson: 'stopped', rpc: rpc.snapshot()}));
  await Promise.all([pool.end(), verifierPool.end()]);
}
