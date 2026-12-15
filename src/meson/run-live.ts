import pg from 'pg';
import {calibration, ReviewRequired} from '../calibration.js';
import { createDatabasePool } from '../database.js';
import { MESON_LOCK } from './indexing.js';
import { DurableMesonBudget, MesonBudgetExhausted, MesonBudgetPaused, transientMesonError } from './live-budget.js';
import { LiveMesonRpc, MesonRequestTimeout, MesonRunLimit } from './live-rpc.js';
import { MesonRpcError } from './rpc.js';
import { mesonBudgetConfig, readMesonLiveConfig, runMesonCycle } from './live.js';
import { checkMesonNetwork } from './window.js';

const config = readMesonLiveConfig(process.env);
if (calibration) config.calibrationEnd = BigInt(process.env.CCA_MESON_END_BLOCK!);
const verifierUrl = process.env.CCA_MESON_VERIFIER_DATABASE_URL;
const file = process.env.CCA_MESON_BUDGET_FILE;
if (!verifierUrl || !file) throw new Error('CCA_MESON_VERIFIER_DATABASE_URL and CCA_MESON_BUDGET_FILE are required');
const stop = new AbortController();
let databaseFailure: Error | undefined;
const abort = () => stop.abort();
const connectionFailed = (error: Error) => {databaseFailure = error; stop.abort(error);};
process.once('SIGINT', abort);
process.once('SIGTERM', abort);
const pool = createDatabasePool('cca-meson-live-indexer');
const verifierPool = new pg.Pool({connectionString: verifierUrl, application_name: 'cca-meson-live-verifier',
  connectionTimeoutMillis: 2000, query_timeout: 2000});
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
      const budget = new DurableMesonBudget(file, mesonBudgetConfig(config));
      const rpc = new LiveMesonRpc({requests: config.requests, maxRuntimeMs: config.maxRuntimeMs, timeoutMs: 8000, intervalMs: 1050},
        stop.signal, undefined, budget);
      try {
        budget.check();
        const {rows: [checkpoint]} = await db.query<{next_block: string}>(`SELECT next_block FROM analytics.meson_checkpoint
          WHERE contract->>'mode'='meson-live-v1' AND contract->>'streamStart'=$1 ORDER BY first_block DESC LIMIT 1`,
        [config.start.toString()]);
        budget.observeCheckpoint(BigInt(checkpoint?.next_block ?? config.start));
        await checkMesonNetwork(rpc);
        for (;;) {
          rpc.checkBudget();
          const result = await runMesonCycle(db, registrar, rpc, config);
          if (result.state === 'indexed') budget.observeCheckpoint(BigInt(result.end));
          console.info(JSON.stringify({meson: result, rpc: rpc.snapshot(), budget: budget.status()}));
          if (result.state === 'calibrated') break;
          if (result.state === 'prefix_indexed') {
            budget.stop(result.state);
            break;
          }
          if (result.state === 'waiting_finality') await rpc.waitForFinality(config.pollMs);
        }
      } catch (error) {
        if (error instanceof ReviewRequired) throw error;
        if (databaseFailure) {
          budget.stop('fatal');
          throw databaseFailure;
        }
        if (error instanceof MesonBudgetExhausted || error instanceof MesonRunLimit) {
          budget.stop('budget');
          if (calibration) throw error;
        } else if (error instanceof MesonRpcError && (error.code === 429 || error.code === -32005)) {
          budget.stop('rate_limit'); process.exitCode = 75;
        } else if (error instanceof MesonBudgetPaused) {
          // An ambiguous prior request or a previous limit stays persisted for operator reconciliation.
          process.exitCode = 75;
        } else if (stop.signal.aborted) budget.stop('signal');
        else if (error instanceof MesonRequestTimeout || transientMesonError(error)) {
          budget.stop('transient'); process.exitCode = 74;
        } else { budget.stop('fatal'); throw error; }
        console.info(`Meson runtime stopped: ${error}`);
      } finally {
        console.info(JSON.stringify({meson: 'stopped', rpc: rpc.snapshot(), budget: budget.status()}));
      }
    } finally { registrar.release(true); }
  } finally { db.release(true); }
} finally {
  await Promise.all([pool.end(), verifierPool.end()]);
}
