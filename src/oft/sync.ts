import {randomUUID} from 'node:crypto';
import {closeSync, existsSync, fsyncSync, linkSync, openSync, readFileSync, unlinkSync, writeFileSync} from 'node:fs';
import {isAbsolute, join} from 'node:path';
import {gunzipSync, gzipSync} from 'node:zlib';
import pg from 'pg';
import {calibration} from '../calibration.js';
import {DurableMesonBudget, initializeMesonBudget} from '../meson/live-budget.js';
import {LiveMesonRpc} from '../meson/live-rpc.js';
import {nextGap, publishSegment, requireSeed} from './checkpoint.js';
import {collectSegment, replaySegment, type Segment} from './segment.js';
import {canonicalJson} from './window.js';
import {calibrationBudgetPath} from './calibration-budget.js';

const directory = process.env.CCA_OFT_DIRECTORY;
const startBlock = process.env.CCA_OFT_START_BLOCK ?? '';
const endBlock = process.env.CCA_OFT_END_BLOCK;
const maxRequests = Number(process.env.CCA_OFT_MAX_REQUESTS);
const runtimeMs = Number(process.env.CCA_OFT_RUNTIME_MS);
const mode = process.argv[2];
if (!directory || !isAbsolute(directory) || !/^[1-9]\d*$/.test(startBlock) ||
    (endBlock !== undefined && (!/^[1-9]\d*$/.test(endBlock) || BigInt(endBlock) <= BigInt(startBlock))) ||
    !['init', 'run'].includes(mode) || process.argv.length !== 3) throw new Error('invalid OFT sync settings');
const config = {startBlock, maxRequests, runtimeMs};
const calibrating = process.env.CCA_CALIBRATION_DIRECTORY !== undefined;
if (calibrating && (process.env.CCA_CALIBRATION_DIRECTORY !== directory || !endBlock || (mode === 'run' && !calibration))) {
  throw new Error('use run-calibration.js oft with a shared directory and bounded range');
}
const budgetPath = calibrating && endBlock ? calibrationBudgetPath(directory, config, BigInt(endBlock), mode === 'init')
  : join(directory, `oft-${endBlock ?? 'follow'}.budget.json`);
const pending = join(directory, 'pending.json.gz');
const stop = new AbortController();
process.once('SIGINT', () => stop.abort());
process.once('SIGTERM', () => stop.abort());

function flushDirectory(path: string) {
  const descriptor = openSync(path, 'r');
  try { fsyncSync(descriptor); } finally { closeSync(descriptor); }
}

async function stage(path: string, segment: Segment) {
  const {evidence} = await replaySegment(segment);
  const temporary = join(path, `${randomUUID()}.tmp`);
  const archive = join(path, `${evidence}.json.gz`);
  writeFileSync(temporary, gzipSync(canonicalJson(segment)), {flag: 'wx', mode: 0o600, flush: true});
  try {
    if (!existsSync(archive)) linkSync(temporary, archive);
    if (gunzipSync(readFileSync(archive)).toString() !== canonicalJson(segment)) throw new Error('OFT archive mismatch');
    linkSync(archive, pending);
    flushDirectory(path);
  } finally {
    unlinkSync(temporary);
  }
}

async function run(path: string) {
  const writerUrl = process.env.DATABASE_URL, verifierUrl = process.env.CCA_OFT_VERIFIER_DATABASE_URL;
  if (!writerUrl || !verifierUrl || writerUrl === verifierUrl) throw new Error('separate OFT writer and verifier required');
  const settings = {application_name: 'cca-oft', connectionTimeoutMillis: 5000, statement_timeout: 15000};
  const writer = new pg.Client({...settings, connectionString: writerUrl});
  const verifier = new pg.Client({...settings, connectionString: verifierUrl});
  try {
    await writer.connect();
    await verifier.connect();
    const lock = await verifier.query('SELECT pg_try_advisory_lock(30212,30383) AS acquired');
    if (!lock.rows[0].acquired) throw new Error('another OFT verifier is running');
    await requireSeed(verifier);
    const budget = new DurableMesonBudget(budgetPath, config);
    const rpc = new LiveMesonRpc({requests: maxRequests, maxRuntimeMs: runtimeMs, timeoutMs: 10000, intervalMs: 1050},
      stop.signal, undefined, budget);
    const end = endBlock ? BigInt(endBlock) : undefined;
    let cursor = BigInt(startBlock);
    while (!stop.signal.aborted) {
      if (existsSync(pending)) {
        const segment: Segment = JSON.parse(gunzipSync(readFileSync(pending), {maxOutputLength: 9 * 1024 * 1024}).toString());
        if (BigInt(segment.first) < cursor || (end && BigInt(segment.end) > end)) throw new Error('pending OFT segment outside run');
        const {evidence} = await replaySegment(segment);
        if (!readFileSync(join(path, `${evidence}.json.gz`)).equals(readFileSync(pending))) throw new Error('OFT archive mismatch');
        const checkpoint = await publishSegment(writer, verifier, segment);
        unlinkSync(pending);
        flushDirectory(path);
        console.info(JSON.stringify({...checkpoint, requests: budget.status().totalUsed, session: rpc.snapshot()}));
      }
      const {first, limit} = await nextGap(verifier, cursor, end);
      cursor = first;
      budget.observeCheckpoint(first);
      if (end && first >= end) break;
      const segment = await collectSegment(rpc, first, limit);
      if (segment) await stage(path, segment);
      else await rpc.waitForFinality(60000);
    }
  } finally {
    await Promise.all([writer.end(), verifier.end()]);
  }
}

if (mode === 'init') initializeMesonBudget(budgetPath, config);
else await run(directory);
