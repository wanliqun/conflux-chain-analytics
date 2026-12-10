// Run only on the disposable Phase 1 databases restored from the fixed I03 snapshot.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import pg from 'pg';

const mode = process.argv[2];
assert.ok(['recover', 'clean'].includes(mode));
const dsn = role => `postgres://analytics_${role}:local_${role}@postgres:5432/analytics`;
const reader = new pg.Pool({connectionString: dsn('http')});
const admin = new pg.Pool({connectionString: 'postgres://analytics:local_analytics@postgres:5432/analytics'});
const origin = 162118060;
const adjacent = 162118162;
const end = 162118193;
const from = '2026-12-08T07:56:01Z';
const middle = '2026-12-08T08:00:49Z';
const to = '2026-12-08T08:02:28Z';
const runs = [];

async function snapshot() {
  const {rows: raw} = await reader.query('SELECT * FROM analytics.cfx_raw_event ORDER BY epoch, block_hash, log_index');
  const {rows: facts} = await reader.query(`
    SELECT f.*, e.epoch, e.tx_hash, e.tx_log_index, e.physical_timestamp
    FROM analytics.cfx_fact f JOIN analytics.cfx_raw_event e USING (block_hash, log_index)
    ORDER BY epoch, block_hash, log_index`);
  const {rows: checkpoints} = await reader.query('SELECT * FROM analytics.cfx_checkpoint ORDER BY first_epoch');
  const {rows: verification} = await reader.query('SELECT * FROM analytics.cfx_verification ORDER BY first_epoch, last_epoch');
  return {raw, facts, checkpoints, verification};
}

async function summary(start = from, finish = to) {
  const response = await fetch(`http://http:3000/v1/cross-space/cfx/summary?${new URLSearchParams({from: start, to: finish})}`);
  assert.equal(response.status, 200);
  return response.json();
}

async function run(first, last, fault, finish) {
  const batch = {first, last, fault, trace: [], output: '', milliseconds: null};
  runs.push(batch);
  const started = performance.now();
  const child = spawn(process.execPath, ['--import', './test/meter-cfx-mainnet.mjs', 'dist/src/indexer.js'], {
    env: {...process.env, DATABASE_URL: dsn('indexer'), CCA_CONFURA_ENDPOINT: 'https://main.confluxrpc.com',
      CCA_CFX_START_EPOCH: String(origin), CCA_CFX_POLL_MS: '250', CCA_CFX_BATCH_EPOCHS: String(last - first + 1),
      CCA_CFX_PAGE_SIZE: '5', ACCEPT_CFX_FIRST: String(first), ACCEPT_CFX_LAST: String(last),
      ACCEPT_CFX_REQUESTS: '16', ACCEPT_CFX_FAULT: fault ?? ''},
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  });
  const closed = once(child, 'close');
  child.on('message', entry => batch.trace.push(entry));
  for (const stream of [child.stdout, child.stderr]) stream.on('data', text => { batch.output += text; });
  try {
    while (performance.now() - started < 18_000) {
      const checkpoint = (await reader.query('SELECT * FROM analytics.cfx_checkpoint WHERE first_epoch = $1', [first])).rows[0];
      if (fault ? batch.trace.some(row => row.injected === fault) : checkpoint?.scan_completed) {
        batch.checkpoint = checkpoint;
        batch.pid = child.pid;
        await finish?.(batch, child);
        return;
      }
      if (child.exitCode !== null || child.signalCode !== null) throw new Error(batch.output);
      await delay(25);
    }
    throw new Error(`batch did not reach its expected boundary: ${batch.output}`);
  } finally {
    if (!child.killed && child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
    const timeout = setTimeout(() => child.kill('SIGKILL'), 2500);
    batch.exit = await closed;
    clearTimeout(timeout);
    batch.milliseconds = Math.round(performance.now() - started);
    if (!fault && batch.checkpoint) assert.deepEqual(batch.exit, [0, null]);
  }
}

const result = {mode, runs, node: process.version};
try {
  const fixed = await snapshot();
  assert.equal(fixed.checkpoints.length, 1);
  assert.equal(fixed.raw.length, 41);
  assert.equal(fixed.facts.length, 2);
  result.fixedHttp = await summary(from, middle);
  assert.equal(result.fixedHttp.status, 'complete');
  const before = await summary();
  assert.equal(before.status, 'partial');
  result.before = before;
  let cursor;
  if (mode === 'recover') {
    await run(adjacent, 162118177, 'before-page', (batch, child) => {
      assert.equal(batch.checkpoint.scan_completed, false);
      assert.equal(batch.checkpoint.next_cursor, null);
      child.kill('SIGKILL');
    });
    assert.deepEqual(runs.at(-1).exit, [null, 'SIGKILL']);
    const beforeCommit = await snapshot();
    assert.deepEqual(beforeCommit.raw, fixed.raw);
    assert.deepEqual(beforeCommit.facts, fixed.facts);
    await run(adjacent, 162118177, 'after-page', (batch, child) => {
      cursor = batch.checkpoint.next_cursor;
      assert.ok(cursor);
      assert.equal(batch.checkpoint.scan_completed, false);
      child.kill('SIGKILL');
    });
    assert.deepEqual(runs.at(-1).exit, [null, 'SIGKILL']);
    result.interrupted = await snapshot();
    assert.ok(result.interrupted.raw.length > fixed.raw.length);
    await run(adjacent, 162118177, 'outage', async () => {
      result.duringOutage = await summary();
      assert.deepEqual(result.duringOutage.metrics, before.metrics);
      assert.deepEqual(result.duringOutage.quality.verification, before.quality.verification);
      assert.equal(result.duringOutage.status, 'partial');
    });
    assert.deepEqual(await snapshot(), result.interrupted);
  }
  await run(adjacent, 162118177, null);
  if (cursor) {
    const firstScan = runs.at(-1).trace.find(row => row.request.method === 'cfx_scanLogs');
    assert.deepEqual(firstScan.request.params[0].cursor, cursor.cursor);
  }
  result.firstBatch = await summary();
  assert.equal(result.firstBatch.quality.freshness.indexedThrough.lastEpoch, '162118177');
  let secondCursor;
  if (mode === 'recover') {
    await run(162118178, end, 'after-page', async batch => {
      secondCursor = batch.checkpoint.next_cursor;
      assert.ok(secondCursor);
      const {rows: [row]} = await admin.query(`SELECT pg_terminate_backend(pid) AS terminated
        FROM pg_stat_activity WHERE application_name = 'cca-indexer' AND usename = 'analytics_indexer'`);
      assert.equal(row.terminated, true);
      await delay(100);
      result.duringSessionLoss = await summary();
      assert.deepEqual(result.duringSessionLoss.metrics, before.metrics);
    });
    assert.deepEqual(runs.at(-1).exit, [1, null]);
    assert.match(runs.at(-1).output, /Indexer database session lost/);
  }
  await run(162118178, end, null);
  if (secondCursor) {
    const firstScan = runs.at(-1).trace.find(row => row.request.method === 'cfx_scanLogs');
    assert.deepEqual(firstScan.request.params[0].cursor, secondCursor.cursor);
  }
  result.db = await snapshot();
  assert.deepEqual(result.db.verification, fixed.verification);
  assert.deepEqual(result.db.checkpoints.map(row => [row.first_epoch, row.last_epoch, row.scan_completed]),
    [['162118060', '162118161', true], ['162118162', '162118177', true], ['162118178', '162118193', true]]);
  for (const run of runs.filter(run => run.fault === null)) {
    assert.deepEqual(run.trace.filter(row => row.request.method === 'cfx_scanLogs').at(-1).response.result.logs, []);
  }
  assert.ok(result.db.raw.every(row => row.parse_status !== 'unresolved'));
  result.beforeAdjacentReview = await summary();
  result.adjacentUnavailable = await summary(middle);
  assert.equal(result.adjacentUnavailable.status, 'unavailable');
  assert.equal(result.adjacentUnavailable.metrics, null);
  assert.equal(result.beforeAdjacentReview.status, 'partial');
  assert.deepEqual(result.beforeAdjacentReview.metrics, before.metrics);
  assert.equal(result.beforeAdjacentReview.quality.freshness.indexedThrough.lastEpoch, String(end));
  assert.equal(result.beforeAdjacentReview.quality.freshness.verifiedThrough.timestamp, middle);
  result.adjacent = {
    raw: result.db.raw.filter(row => Number(row.epoch) >= adjacent),
    facts: result.db.facts.filter(row => Number(row.epoch) >= adjacent),
  };
} finally {
  await Promise.all([reader.end(), admin.end()]);
  await new Promise((resolve, reject) => process.stdout.write(`${JSON.stringify(result)}\n`, error => error ? reject(error) : resolve()));
}
