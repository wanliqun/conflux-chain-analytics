import {isAbsolute, join} from 'node:path';
import {calibrationStatus, checkVolume, initCalibration, withCalibration} from './calibration.js';
import {FinalizedCore} from './confura/core.js';
import {createDatabasePool} from './database.js';
import {LiveMesonRpc} from './meson/live-rpc.js';
import {checkMesonNetwork, readBlock, readUsdt0Units} from './meson/window.js';

const directory = process.env.CCA_CALIBRATION_DIRECTORY;
const [command, note, ...extra] = process.argv.slice(2);
const commands = ['init', 'status', 'review', 'cfx', 'origin', 'verify', 'token', 'meson', 'oft'];
if (!directory || !isAbsolute(directory) || !commands.includes(command) || extra.length || (command === 'review') !== (note !== undefined)) {
  throw new Error(`expected absolute CCA_CALIBRATION_DIRECTORY and ${commands.join('|')}`);
}

function range(start?: string, end?: string) {
  if (!start || !end || !/^[1-9]\d{0,17}$/.test(start) || !/^[1-9]\d{0,17}$/.test(end) || BigInt(start) >= BigInt(end)) {
    throw new Error('calibration requires a bounded half-open range');
  }
  return [BigInt(start), BigInt(end)];
}

async function checkDate(first: bigint, end: bigint, timestamp: (height: bigint) => Promise<bigint>) {
  const start = BigInt(Date.parse('2026-12-14T00:00:00Z') / 1000);
  const lower = await timestamp(first);
  const last = await timestamp(end - 1n);
  if (lower < start || last >= start + 86400n || last < lower || await timestamp(first - 1n) >= lower || await timestamp(end) <= last) {
    throw new Error('calibration requires complete seconds in the approved UTC day');
  }
}

if (command === 'init') {
  checkVolume(directory);
  initCalibration(directory);
} else if (command !== 'status') {
  const stream = command === 'oft' || command === 'meson' || command === 'token' ? command : 'cfx';
  await withCalibration(directory, stream, async meter => {
    if (command === 'review') return meter.review(note);
    const env = process.env;
    if (stream === 'meson' || stream === 'oft') {
      const meson = stream === 'meson';
      const [first, end] = meson ? range(env.CCA_MESON_START_BLOCK, env.CCA_MESON_END_BLOCK) : range(env.CCA_OFT_START_BLOCK, env.CCA_OFT_END_BLOCK);
      if (meson && (env.CCA_MESON_PREFIX_END_BLOCK !== undefined || !readUsdt0Units(env) ||
          env.CCA_MESON_BUDGET_FILE !== join(directory, 'meson.json'))) throw new Error('expected multi-asset Meson and local budget');
      if (!meson && env.CCA_OFT_DIRECTORY !== directory) throw new Error('OFT evidence must use calibration directory');
      if (meson) {
        const pool = createDatabasePool('cca-calibration-preflight');
        try {
          const other = await pool.query(`SELECT 1 FROM analytics.meson_checkpoint WHERE contract->>'mode' IS DISTINCT FROM 'meson-live-v1'
            OR contract->>'streamStart' IS DISTINCT FROM $1 OR end_block > $2 LIMIT 1`, [String(first), String(end)]);
          if (other.rowCount) throw new Error('Meson calibration requires an isolated empty stream or its own prior checkpoints');
        } finally { await pool.end(); }
      }
      const reader = new LiveMesonRpc({requests: 8, maxRuntimeMs: 120000, timeoutMs: meson ? 8000 : 10000, intervalMs: 1050});
      await checkMesonNetwork(reader);
      if (BigInt((await readBlock(reader, 'finalized')).number) < end) throw new Error('unfinalized calibration end');
      await checkDate(first, end, async height => BigInt((await readBlock(reader, height)).timestamp));
      if (meson) await import('./meson/run-live.js');
      else {
        process.argv[2] = 'run';
        await import('./oft/sync.js');
      }
    } else {
      const [first, end] = range(env.CCA_CROSS_START_EPOCH, env.CCA_CROSS_END_EPOCH);
      env.CCA_CONFURA_ENDPOINT = 'https://main.confluxrpc.com';
      env.CCA_ESPACE_ENDPOINT = 'https://evm.confluxrpc.com';
      const core = await FinalizedCore.connect(env.CCA_CONFURA_ENDPOINT);
      if (end > core.finalizedEpoch) throw new Error('unfinalized calibration end');
      await checkDate(first, end, async height => (await core.pivotAt(height)).timestamp);
      if (command === 'cfx') {
        env.CCA_CFX_START_EPOCH = String(first);
        await core.scan(first, first, 1).next();
        await import('./indexer.js');
      } else if (command === 'verify') await import('./analytics/run-cfx-verification.js');
      else await import('./crossspace/run-sync.js');
    }
  });
}
console.info(JSON.stringify(calibrationStatus(directory)));
