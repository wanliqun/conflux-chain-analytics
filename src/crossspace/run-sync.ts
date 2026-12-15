import {setTimeout as delay} from 'node:timers/promises';
import {CoreRpc, FinalizedCore} from '../confura/core.js';
import {ReviewRequired} from '../calibration.js';
import {createDatabasePool} from '../database.js';
import {fillOrigins, syncToken} from './sync.js';

const [mode, ...extra] = process.argv.slice(2);
const {CCA_CONFURA_ENDPOINT: endpoint, CCA_ESPACE_ENDPOINT: evm, CCA_CROSS_START_EPOCH: startText,
  CCA_CROSS_END_EPOCH: endText} = process.env;
if (extra.length || !['token', 'origin'].includes(mode) || !endpoint || !startText || !/^[1-9]\d*$/.test(startText) ||
    (mode === 'token' && !evm) || (endText !== undefined && (!/^[1-9]\d*$/.test(endText) || BigInt(endText) <= BigInt(startText)))) {
  throw new Error('expected token|origin, Core RPC, positive epoch range and eSpace RPC for token');
}
const start = BigInt(startText);
const until = endText ? BigInt(endText) : undefined;
const controller = new AbortController();
const {signal} = controller;
process.once('SIGINT', () => controller.abort());
process.once('SIGTERM', () => controller.abort());
const pool = createDatabasePool(`cca-cross-${mode}`);
const client = await pool.connect();
client.on('error', () => {
  process.exitCode = 1;
  controller.abort();
});
try {
  const {rows} = await client.query('SELECT pg_try_advisory_lock(14723, $1) AS acquired', [mode === 'token' ? 1 : 2]);
  if (!rows[0].acquired) throw new Error('Cross Space writer already active');
  const core = new CoreRpc(endpoint, fetch, signal);
  const espace = mode === 'token' ? new CoreRpc(evm!, fetch, signal) : undefined;
  if (espace && await espace.call('eth_chainId', []) !== '0x406') throw new Error('expected eSpace mainnet');
  while (!signal.aborted) {
    const {finalizedEpoch} = await FinalizedCore.connect(endpoint, fetch, signal);
    if (until && until > finalizedEpoch) throw new Error('requested Cross Space boundary is not finalized');
    const end = until ?? finalizedEpoch;
    const progress = espace ? await syncToken(client, core, espace, start, end, until === undefined) : await fillOrigins(client, core, start, end);
    console.info(JSON.stringify({mode, targetEnd: end.toString(), progress}));
    if (!progress) {
      if (until) break;
      await delay(30_000, undefined, {signal});
    }
  }
} catch (error) {
  if (error instanceof ReviewRequired) throw error;
  if (!signal.aborted) {
    console.error(`Cross Space ${mode} stopped: ${error instanceof Error ? error.message : 'unknown failure'}`);
    process.exitCode = 1;
  }
} finally {
  client.release(true);
  await pool.end();
}
