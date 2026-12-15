import { setTimeout as delay } from 'node:timers/promises';
import { createDatabasePool } from './database.js';
import { ReviewRequired } from './calibration.js';
import { CfxStore } from './crossspace/store.js';
import { readIndexConfig, runCfxIndex } from './crossspace/indexing.js';

// This database holds one Core mainnet CrossSpaceCall stream.
const CFX_LOCK = '288459633760166705';
const pool = createDatabasePool('cca-indexer');
const stop = new AbortController();
process.once('SIGINT', () => stop.abort());
process.once('SIGTERM', () => stop.abort());
let sessionFailed = false;

try {
  const config = readIndexConfig(process.env);
  const client = await pool.connect();
  const connectionLost = () => {
    if (sessionFailed) return;
    sessionFailed = true;
    console.error('Indexer database session lost');
    stop.abort();
  };
  client.on('error', connectionLost);
  client.on('end', connectionLost);
  try {
    if (config) {
      let acquired = false;
      while (!stop.signal.aborted && !acquired) {
        const { rows: [row] } = await client.query<{ acquired: boolean }>(
          'SELECT pg_try_advisory_lock($1::bigint) AS acquired', [CFX_LOCK]);
        acquired = row.acquired;
        if (!acquired) {
          console.info('Indexer waiting for the CFX advisory lock');
          await delay(config.pollMs, undefined, { signal: stop.signal });
        }
      }
      if (acquired && !stop.signal.aborted) {
        console.info('Indexer acquired the CFX advisory lock');
        await runCfxIndex(new CfxStore(client), config, stop.signal);
      }
    } else {
      await client.query('SELECT 1');
      console.info('Indexer process started with database connectivity');
      if (!stop.signal.aborted) {
        await new Promise<void>(resolve => stop.signal.addEventListener('abort', () => resolve(), { once: true }));
      }
    }
  } finally {
    // Discarding this session releases the advisory lock and any unfinished transaction.
    client.removeListener('end', connectionLost);
    client.release(true);
    client.removeListener('error', connectionLost);
  }
} catch (error) {
  if (error instanceof ReviewRequired) throw error;
  if (!stop.signal.aborted) {
    console.error(`Indexer stopped: ${error instanceof Error ? error.message : 'unknown error'}`);
    process.exitCode = 1;
  }
} finally {
  if (sessionFailed) process.exitCode = 1;
  await pool.end();
}
