import {setTimeout as delay} from 'node:timers/promises';
import {FinalizedCore} from '../confura/core.js';
import {ReviewRequired} from '../calibration.js';
import {createDatabasePool} from '../database.js';
import {verifyCfxSegment} from './cfx-auto-review.js';

const {CCA_CONFURA_ENDPOINT: endpoint, CCA_CROSS_START_EPOCH: start, CCA_CROSS_END_EPOCH: end} = process.env;
if (!endpoint || !start || !/^[1-9]\d*$/.test(start) || BigInt(start) < 155_140_000n ||
    (end !== undefined && (!/^[1-9]\d*$/.test(end) || BigInt(end) <= BigInt(start)))) {
  throw new Error('expected Core RPC and a positive post-CIP-175 CFX epoch range');
}
const pool = createDatabasePool('cca-cfx-verifier');
const controller = new AbortController();
const {signal} = controller;
process.once('SIGINT', () => controller.abort());
process.once('SIGTERM', () => controller.abort());
const session = await pool.connect();
session.on('error', () => {
  console.error('CFX review session lost');
  process.exitCode = 1;
  controller.abort();
});
try {
  const {rows} = await session.query('SELECT pg_try_advisory_lock(14723, 3) AS acquired');
  if (!rows[0].acquired) throw new Error('CFX verifier already active');
  while (!signal.aborted) {
    const core = await FinalizedCore.connect(endpoint, fetch, signal);
    const progress = await verifyCfxSegment(pool, core, BigInt(start), end ? BigInt(end) : undefined);
    console.info(JSON.stringify({finalized: core.finalizedEpoch.toString(), progress}));
    if (!progress) {
      if (end) break;
      await delay(30_000, undefined, {signal});
    }
  }
} catch (error) {
  if (error instanceof ReviewRequired) throw error;
  if (!signal.aborted) {
    console.error(`CFX verification stopped: ${error instanceof Error ? error.message : 'unknown failure'}`);
    process.exitCode = 1;
  }
} finally {
  session.release(true);
  await pool.end();
}
