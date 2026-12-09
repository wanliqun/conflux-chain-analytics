// Run via verify-cfx-mainnet.sh against its disposable PostgreSQL instance.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { gunzipSync } from 'node:zlib';
import pg from 'pg';
import { CROSS_SPACE_CORE_ADDRESS, CROSS_SPACE_TOPICS } from '../dist/src/crossspace/decoder.js';

const endpoint = 'https://main.confluxrpc.com';
const reader = new pg.Pool({connectionString: 'postgres://analytics_http:local_http@postgres:5432/analytics'});
const migrator = new pg.Pool({connectionString: 'postgres://analytics_migrator:local_migrator@postgres:5432/analytics'});
const fixedFirst = 0x9a9b9acn;
const fixedLast = 0x9a9ba11n;
const indexerCap = 16;
const probeCap = 8;
const archive = gunzipSync(readFileSync('docs/research/crossspace-cfx/i01-t02-mainnet-rpc.jsonl.gz')).toString();
const recorded = JSON.parse(archive.trim().split('\n').map(line => JSON.parse(line))
  .find(row => JSON.parse(row.request_body).id === 'window-large').response_body).result.logs;
const probes = [];
const hex = value => '0x' + value.toString(16);
const utc = seconds => new Date(Number(seconds) * 1000).toISOString();
const key = raw => `${raw.blockHash}:${BigInt(raw.logIndex)}`;
const encode = value => JSON.stringify(value, (_key, value) => typeof value === 'bigint' ? value.toString() : value);

async function probe(method, params) {
  assert.ok(probes.length < probeCap);
  const request = {jsonrpc: '2.0', id: probes.length + 1, method, params};
  const row = {request};
  probes.push(row);
  const started = performance.now();
  const response = await fetch(endpoint, {
    method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify(request),
    redirect: 'error', signal: AbortSignal.timeout(8000),
  });
  const payload = await response.json();
  Object.assign(row, {httpStatus: response.status, response: payload, elapsedMs: Math.round(performance.now() - started)});
  assert.ok(response.ok, `${method} HTTP ${response.status}`);
  assert.equal(payload.id, request.id);
  assert.equal(payload.jsonrpc, '2.0');
  assert.equal(payload.error, undefined);
  return payload.result;
}

async function getLogs(first, last) {
  const logs = await probe('cfx_getLogs', [{fromEpoch: hex(first), toEpoch: hex(last), address: CROSS_SPACE_CORE_ADDRESS}]);
  assert.ok(Array.isArray(logs));
  assert.ok(logs.every(raw => BigInt(raw.epochNumber) >= first && BigInt(raw.epochNumber) <= last));
  return logs;
}

function digest(logs) {
  return createHash('sha256').update(encode(logs.map(key).sort())).digest('hex');
}

function compareEvents(actual, reference, {strict}) {
  const actualEvents = new Map(actual.map(log => [key(log), log]));
  const referenceEvents = new Map(reference.map(log => [key(log), log]));
  assert.equal(actualEvents.size, actual.length);
  assert.equal(referenceEvents.size, reference.length);
  assert.deepEqual([...actualEvents.keys()].sort(), [...referenceEvents.keys()].sort());
  let transactionIndexDifferences = 0;
  let addressSpellingDifferences = 0;
  for (const [id, expected] of referenceEvents) {
    const got = actualEvents.get(id);
    if (strict) {
      assert.deepEqual(got, expected);
    } else {
      if (got.transactionIndex !== expected.transactionIndex) transactionIndexDifferences++;
      if (got.address !== expected.address) addressSpellingDifferences++;
      const { transactionIndex: _one, address: _two, ...data } = got;
      const { transactionIndex: _three, address: _four, ...expectedData } = expected;
      assert.deepEqual(data, expectedData);
      assert.ok([got.address, expected.address].every(address => {
        const candidate = address.toLowerCase().replace('cfx:type.builtin:', 'cfx:');
        return candidate === CROSS_SPACE_CORE_ADDRESS || candidate === '0x0888000000000000000000000000000000000006';
      }));
    }
  }
  return {matched: actual.length, identitySha256: digest(actual), transactionIndexDifferences, addressSpellingDifferences};
}

async function checkpoints() {
  return (await reader.query('SELECT * FROM analytics.cfx_checkpoint ORDER BY first_epoch, last_epoch')).rows;
}

async function snapshot() {
  const raw = (await reader.query(`
    SELECT * FROM analytics.cfx_raw_event ORDER BY epoch, block_hash, log_index
  `)).rows;
  const facts = (await reader.query(`
    SELECT f.*, e.epoch, e.tx_hash, e.tx_log_index, e.physical_timestamp
    FROM analytics.cfx_fact f JOIN analytics.cfx_raw_event e USING (block_hash, log_index)
    ORDER BY e.epoch, block_hash, log_index
  `)).rows;
  const {rows: [totals]} = await reader.query(`
    SELECT count(*) FILTER (WHERE event_name = 'Call')::integer AS forward_count,
      count(*) FILTER (WHERE event_name = 'Withdraw')::integer AS reverse_count,
      COALESCE(sum(amount_drip) FILTER (WHERE event_name = 'Call'), 0)::text AS forward_drip,
      COALESCE(sum(amount_drip) FILTER (WHERE event_name = 'Withdraw'), 0)::text AS reverse_drip,
      COALESCE(sum(CASE WHEN event_name = 'Call' THEN amount_drip ELSE -amount_drip END), 0)::text AS net_drip,
      min(event_timestamp)::text AS first_observed_fact_s, max(event_timestamp)::text AS last_observed_fact_s
    FROM analytics.cfx_fact
  `);
  const verification = (await reader.query('SELECT status, count(*)::integer FROM analytics.cfx_verification GROUP BY status')).rows;
  return {raw, facts: facts.map(fact => ({...fact, event_utc: utc(fact.event_timestamp)})), totals, verification,
    checkpoints: await checkpoints()};
}

async function batch(origin, first, last, expectedWindows) {
  const start = performance.now();
  const startedUtc = new Date().toISOString();
  const child = spawn(process.execPath, ['--import', './test/meter-cfx-mainnet.mjs', 'dist/src/indexer.js'], {
    env: {
      ...process.env, DATABASE_URL: 'postgres://analytics_indexer:local_indexer@postgres:5432/analytics',
      CCA_CONFURA_ENDPOINT: endpoint, CCA_CFX_START_EPOCH: origin.toString(), CCA_CFX_POLL_MS: '250',
      CCA_CFX_BATCH_EPOCHS: (last - first + 1n).toString(), CCA_CFX_PAGE_SIZE: '17',
      ACCEPT_CFX_FIRST: first.toString(), ACCEPT_CFX_LAST: last.toString(), ACCEPT_CFX_REQUESTS: String(indexerCap),
    },
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  });
  const finished = once(child, 'close');
  let output = '';
  const requests = [];
  child.on('message', row => requests.push(row));
  for (const stream of [child.stdout, child.stderr]) stream.on('data', part => { output += part; });
  let committed;
  let elapsedMs;
  let completedUtc;
  try {
    while (performance.now() - start < 18_000) {
      if (child.exitCode !== null || child.signalCode !== null) throw new Error(`Indexer exited early: ${output}`);
      const rows = await checkpoints();
      const checkpoint = rows.at(-1);
      if (rows.length === expectedWindows && checkpoint.scan_completed &&
          BigInt(checkpoint.first_epoch) === first && BigInt(checkpoint.last_epoch) === last) {
        committed = checkpoint;
        elapsedMs = Math.round(performance.now() - start);
        completedUtc = new Date().toISOString();
        break;
      }
      await delay(25);
    }
    assert.ok(committed, `Indexer did not complete the bounded batch: ${output}`);
  } finally {
    child.kill('SIGTERM');
    const closeTimeout = setTimeout(() => child.kill('SIGKILL'), 3000);
    try {
      const [code, signal] = await finished;
      if (committed) assert.deepEqual([code, signal], [0, null]);
    } finally {
      clearTimeout(closeTimeout);
    }
  }
  const methods = Object.groupBy(requests, row => row.request.method);
  assert.ok(requests.length <= indexerCap);
  assert.deepEqual(methods.cfx_scanLogs.at(-1).response.result.logs, []);
  const pivotCalls = methods.cfx_getBlockByEpochNumber.filter(row => row.request.params[0] !== '0x0');
  assert.equal(pivotCalls.at(-1).response.result.hash, committed.upper_pivot_hash);
  assert.equal(BigInt(pivotCalls.at(-1).response.result.timestamp).toString(), committed.upper_pivot_timestamp);
  const summary = {
    pid: child.pid, first, last, startedUtc, completedUtc, elapsedMs, checkpoint: committed,
    finalized: methods.cfx_epochNumber[0].response.result, requests: requests.length,
    methods: Object.fromEntries(Object.entries(methods).map(([name, rows]) => [name, rows.length])),
    pageSizes: methods.cfx_scanLogs.map(row => row.response.result.logs.length),
    pivotCalls: pivotCalls.map(row => row.request.params[0]),
    factPivotLookups: pivotCalls.filter(row => {
      const epoch = BigInt(row.request.params[0]);
      return epoch >= first && epoch < last;
    }).map(row => row.request.params[0]),
    output: output.trim(),
  };
  return {summary, requests};
}

function verifyFacts(data, batches, reference) {
  const eventsByKey = new Map(reference.map(raw => [key(raw), raw]));
  const referenceFacts = reference.flatMap(raw => {
    const topic = raw.topics[0];
    if (topic !== CROSS_SPACE_TOPICS.call && topic !== CROSS_SPACE_TOPICS.withdraw) return [];
    const amount = BigInt(raw.data.slice(0, 66));
    return amount === 0n ? [] : [{ key: key(raw), amount: amount.toString(),
      name: topic === CROSS_SPACE_TOPICS.call ? 'Call' : 'Withdraw' }];
  }).sort((left, right) => left.key.localeCompare(right.key));
  const facts = data.facts.map(fact => ({
    key: key({blockHash: fact.block_hash, logIndex: fact.log_index}), amount: fact.amount_drip, name: fact.event_name,
  })).sort((left, right) => left.key.localeCompare(right.key));
  assert.deepEqual(facts, referenceFacts);
  const pivots = new Map(batches.flatMap(batch => batch.requests)
    .filter(row => row.request.method === 'cfx_getBlockByEpochNumber' && row.response?.result)
    .map(row => [BigInt(row.request.params[0]), row.response.result]));
  for (const fact of data.facts) {
    const raw = eventsByKey.get(key({blockHash: fact.block_hash, logIndex: fact.log_index}));
    const pivot = pivots.get(BigInt(fact.epoch));
    assert.ok(pivot);
    assert.equal(fact.tx_hash, raw.transactionHash);
    assert.equal(fact.tx_log_index, BigInt(raw.transactionLogIndex).toString());
    assert.equal(fact.event_timestamp, BigInt(pivot.timestamp).toString());
    assert.equal(fact.pivot_hash, pivot.hash);
  }
  for (const row of data.raw) {
    assert.equal(row.physical_timestamp, row.raw_log.blockTimestamp === undefined
      ? null : BigInt(row.raw_log.blockTimestamp).toString());
    const expected = referenceFacts.some(fact => fact.key === key(row.raw_log)) ? 'resolved' : 'raw-only';
    assert.equal(row.parse_status, expected);
    assert.equal(row.parse_error, null);
  }
  assert.deepEqual(data.verification, []);
}

const result = { endpoint, rpcBudget: { indexerPerBatch: indexerCap, verificationProbes: probeCap }, probes };
try {
  result.environment = {
    node: process.version, postgres: (await reader.query('SHOW server_version')).rows[0].server_version,
    revision: process.env.ACCEPT_CFX_REVISION ?? null,
  };
  const fixed = await batch(fixedFirst, fixedFirst, fixedLast, 1);
  const fixedDb = await snapshot();
  const fixedCross = await getLogs(fixedFirst, fixedLast);
  const fixedRaw = fixedDb.raw.map(row => row.raw_log);
  const archivedCompare = compareEvents(fixedRaw, recorded, {strict: true});
  const fixedCompare = compareEvents(fixedRaw, fixedCross, {strict: false});
  verifyFacts(fixedDb, [fixed], fixedCross);
  assert.equal(fixedDb.raw.length, 41);
  assert.deepEqual(fixedDb.totals, {forward_count: 1, reverse_count: 1, forward_drip: '50000000000000000000',
    reverse_drip: '599999580000000000000', net_drip: '-549999580000000000000',
    first_observed_fact_s: '1796716561', last_observed_fact_s: '1796716848'});
  assert.deepEqual(fixedDb.facts.map(fact => fact.event_utc), ['2026-12-08T07:56:01.000Z','2026-12-08T08:00:48.000Z']);
  assert.equal(fixed.summary.checkpoint.upper_pivot_hash, '0xeaffc3fa0b42f0592605a9381358eaca59169fcd03bd7f45d3c96b048787dafd');
  result.fixed = { batch: fixed, db: fixedDb, archiveComparison: archivedCompare, sameSourceComparison: fixedCompare };

  const status = await probe('cfx_getStatus', []);
  assert.equal(BigInt(status.chainId), 1029n);
  assert.equal(BigInt(status.networkId), 1029n);
  const genesis = await probe('cfx_getBlockByEpochNumber', ['0x0', false]);
  assert.equal(genesis.hash, '0xf6cec5af1ee95f56038fc30589bcfeb4b960075c3c76b8a0eaa6d36e8e623b50');
  const finalized = BigInt(await probe('cfx_epochNumber', ['latest_finalized']));
  const discovered = await getLogs(finalized - 63n, finalized);
  const recentFacts = discovered.filter(log => [CROSS_SPACE_TOPICS.call, CROSS_SPACE_TOPICS.withdraw].includes(log.topics[0])
    && BigInt(log.data.slice(0, 66)) > 0n);
  // Pick the most recent highest-activity pair of 16-epoch batches within one 64-epoch read.
  let origin = finalized - 31n;
  let best = -1;
  for (let candidate = origin; candidate >= finalized - 63n; candidate--) {
    const count = recentFacts.filter(log => {
      const epoch = BigInt(log.epochNumber);
      return epoch >= candidate && epoch <= candidate + 31n;
    }).length;
    if (count > best) {
      origin = candidate;
      best = count;
    }
  }
  const split = origin + 15n;
  const end = origin + 31n;
  await migrator.query('TRUNCATE analytics.cfx_fact, analytics.cfx_raw_event, analytics.cfx_checkpoint, analytics.cfx_verification');
  const before = await batch(origin, origin, split, 1);
  const beforeDb = await snapshot();
  const after = await batch(origin, split + 1n, end, 2);
  const afterDb = await snapshot();
  assert.notEqual(before.summary.pid, after.summary.pid);
  assert.deepEqual(afterDb.checkpoints[0], beforeDb.checkpoints[0]);
  assert.deepEqual(afterDb.checkpoints.map(row => [BigInt(row.first_epoch), BigInt(row.last_epoch), row.scan_completed]),
    [[origin, split, true], [split + 1n, end, true]]);
  assert.deepEqual(afterDb.raw.filter(row => BigInt(row.epoch) <= split), beforeDb.raw);
  assert.deepEqual(afterDb.facts.filter(row => BigInt(row.epoch) <= split), beforeDb.facts);
  const recentReference = discovered.filter(raw => BigInt(raw.epochNumber) >= origin && BigInt(raw.epochNumber) <= end);
  const recentCompare = compareEvents(afterDb.raw.map(row => row.raw_log), recentReference, {strict: false});
  verifyFacts(afterDb, [before, after], recentReference);
  result.recent = { discoveryFinalized: finalized, before, beforeDb, after, afterDb, sameSourceComparison: recentCompare };
  process.stdout.write(encode(result) + '\n');
} finally {
  await Promise.all([reader.end(), migrator.end()]);
}
