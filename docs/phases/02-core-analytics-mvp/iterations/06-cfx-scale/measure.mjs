import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync, writeFileSync} from 'node:fs';
import {setTimeout as delay} from 'node:timers/promises';
import {gunzipSync} from 'node:zlib';
import pg from 'pg';
import {buildApp} from './dist/src/app.js';
import {CfxAnalyticsService} from './dist/src/analytics/cfx-service.js';
import {completedCheckpoints, prepareCfxVerification} from './dist/src/analytics/cfx-verification.js';
import {CfxStore} from './dist/src/crossspace/store.js';

const [mode, firstText, lastText] = process.argv.slice(2);
const first = Number(firstText);
const last = Number(lastText);
const endpoint = 'https://main.confluxrpc.com/';
const emitter = 'cfx:aaejuaaaaaaaaaaaaaaaaaaaaaaaaaaaa2sn102vjv';
const fixture = '/evidence/phase1';
const batchSize = Number(process.env.CCA_MEASURE_BATCH ?? 64);
const spacingMs = Number(process.env.CCA_MEASURE_RPC_SPACING_MS ?? 260);
const attempts = Number(process.env.CCA_MEASURE_ATTEMPTS ?? 64);
assert.ok([64, 256].includes(batchSize) && [260, 1000].includes(spacingMs));
assert.ok(Number.isSafeInteger(attempts) && attempts > 0 && attempts <= 64);
const budgets = {attempts, spacingMs, wallMs: 75_000, bytes: 12 * 1024 ** 2,
  writes: 1800, changedRows: 1200, relationBytes: 32 * 1024 ** 2, walBytes: 32 * 1024 ** 2};
const read = new pg.Pool({connectionString: 'postgres://analytics_http:local_http@postgres:5432/analytics'});
const tables = ['cfx_checkpoint', 'cfx_raw_event', 'cfx_fact', 'cfx_verification'];
const checkpointSql = 'SELECT * FROM analytics.cfx_checkpoint ORDER BY first_epoch, last_epoch';
const statement = sql => sql.trim().replace(/\s+/g, ' ');
const metric = values => {
  const sorted = values.toSorted((left, right) => left - right);
  const sum = sorted.reduce((total, value) => total + value, 0);
  return {n: sorted.length, sum, median: sorted[Math.ceil(sorted.length / 2) - 1] ?? null,
    p95: sorted[Math.ceil(sorted.length * 0.95) - 1] ?? null, max: sorted.at(-1) ?? null};
};
const save = (name, value) => writeFileSync(`/evidence/${name}.json`, JSON.stringify(value, null, 2) + '\n');
function load(file) {
  const bytes = readFileSync(file);
  return JSON.parse(file.endsWith('.gz') ? gunzipSync(bytes) : bytes);
}

async function state() {
  const {rows} = await read.query(`SELECT relname, pg_relation_size(relid)::integer AS heap,
    pg_indexes_size(relid)::integer AS indexes, pg_total_relation_size(relid)::integer AS total,
    n_tup_ins::integer AS inserts, n_tup_upd::integer AS updates, n_tup_del::integer AS deletes
    FROM pg_stat_user_tables WHERE schemaname = 'analytics' ORDER BY relname`);
  const {rows: [wal]} = await read.query('SELECT pg_current_wal_insert_lsn()::text AS lsn');
  return {tables: rows, wal: wal.lsn};
}

function explain(db, sql, values) {
  assert.match(sql.trim(), /^(SELECT|WITH)\b/i);
  return db.query('EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ' + sql, values)
    .then(result => result.rows[0]['QUERY PLAN'][0]);
}

async function index() {
  assert.ok([162118060, 162118316].includes(first) && last === first + 255);
  const before = await state();
  const session = {queries: [], rpc: [], batches: [], bytes: 0, writes: 0, changedRows: 0};
  const baseFetch = globalThis.fetch;
  const baseQuery = pg.Client.prototype.query;
  const baseInfo = console.info;
  const rpcAttempts = new Map();
  let previous = -Infinity;
  let done = false;
  const started = performance.now();
  const stop = reason => {
    session.stop ??= reason;
    process.emit('SIGTERM');
    throw new Error(reason);
  };
  const timer = setTimeout(() => {
    session.stop = 'wall budget';
    process.emit('SIGTERM');
  }, budgets.wallMs);
  globalThis.fetch = async (url, init) => {
    const request = JSON.parse(init.body);
    const {method, params} = request;
    assert.equal(new URL(url).href, endpoint);
    assert.equal(init.method, 'POST');
    switch (method) {
      case 'cfx_getStatus': assert.deepEqual(params, []); break;
      case 'cfx_epochNumber': assert.deepEqual(params, ['latest_finalized']); break;
      case 'cfx_getBlockByEpochNumber': {
        const epoch = Number(BigInt(params[0]));
        assert.ok(epoch === 0 || epoch >= first - 1 && epoch <= last);
        assert.equal(params[1], false);
        break;
      }
      case 'cfx_scanLogs': {
        const [{filter, limit, reverse}] = params;
        const start = Number(BigInt(filter.fromEpoch));
        const end = Number(BigInt(filter.toEpoch));
        assert.ok(start >= first && (start - first) % batchSize === 0 && end === start + batchSize - 1 && end <= last);
        assert.equal(filter.address, emitter);
        assert.equal(limit, 100);
        assert.equal(reverse, false);
        break;
      }
      default: stop('RPC allowlist');
    }
    if (session.rpc.length >= budgets.attempts) stop('RPC count budget');
    const key = init.body;
    const attempt = (rpcAttempts.get(key) ?? 0) + 1;
    if (attempt > 3) stop('retry budget');
    rpcAttempts.set(key, attempt);
    const waiting = budgets.spacingMs - (performance.now() - previous);
    if (waiting > 0) await delay(waiting, undefined, {signal: init.signal});
    previous = performance.now();
    const row = {request, attempt, startedMs: previous - started, bytes: 0};
    session.rpc.push(row);
    try {
      const response = await baseFetch(url, init);
      row.http = response.status;
      const parts = [];
      for await (const part of response.body ?? []) {
        row.bytes += part.length;
        session.bytes += part.length;
        if (session.bytes > budgets.bytes) stop('RPC byte budget');
        parts.push(part);
      }
      const body = Buffer.concat(parts);
      const payload = JSON.parse(body.toString());
      row.code = payload.error?.code ?? null;
      row.logs = payload.result?.logs?.length ?? null;
      if (payload.error) row.rpcError = payload.error;
      if (row.code === -32005 || row.http === 429) stop('shared RPC rate limit');
      return new Response(body, {status: response.status});
    } catch (error) {
      row.error = error.name;
      throw error;
    } finally {
      row.elapsedMs = performance.now() - previous;
    }
  };
  pg.Client.prototype.query = function (sql, values) {
    assert.equal(this.connectionParameters.host, 'postgres');
    assert.equal(this.connectionParameters.user, 'analytics_indexer');
    assert.equal(typeof sql, 'string');
    const text = statement(sql);
    const write = /^(INSERT|UPDATE|DELETE)\b/i.test(text);
    if (write && (++session.writes > budgets.writes || session.changedRows >= budgets.changedRows)) stop('database write budget');
    const start = performance.now();
    return baseQuery.call(this, sql, values).then(result => {
      const rows = result.rowCount ?? 0;
      if (write) session.changedRows += rows;
      session.queries.push({sql: text, rows, ms: performance.now() - start, write});
      return result;
    });
  };
  console.info = (...parts) => {
    baseInfo(...parts);
    const match = /^Indexer completed epochs (\d+)–(\d+)$/.exec(parts[0]);
    if (match) {
      session.batches.push({first: Number(match[1]), last: Number(match[2]), ms: performance.now() - started});
      rpcAttempts.clear();
    }
    if (match && Number(match[2]) === last) {
      done = true;
      process.emit('SIGTERM');
    }
  };
  Object.assign(process.env, {DATABASE_URL: 'postgres://analytics_indexer:local_indexer@postgres:5432/analytics',
    CCA_CONFURA_ENDPOINT: endpoint, CCA_CFX_START_EPOCH: '162118060', CCA_CFX_BATCH_EPOCHS: String(batchSize),
    CCA_CFX_PAGE_SIZE: '100', CCA_CFX_POLL_MS: '5000'});
  try {
    await import('./dist/src/indexer.js');
  } finally {
    clearTimeout(timer);
    globalThis.fetch = baseFetch;
    pg.Client.prototype.query = baseQuery;
    console.info = baseInfo;
    session.elapsedMs = performance.now() - started;
    save(`index-${first}`, {node: process.version, budgets, complete: done, before, ...session});
  }
  const after = await state();
  const {rows: [{bytes}]} = await read.query('SELECT pg_wal_lsn_diff($2, $1)::integer AS bytes', [before.wal, after.wal]);
  const snapshot = {};
  const {rows: checkpoints} = await read.query(checkpointSql);
  snapshot.checkpoints = checkpoints;
  snapshot.raw = (await read.query(`SELECT * FROM analytics.cfx_raw_event WHERE epoch BETWEEN $1 AND $2
    ORDER BY epoch, block_hash, log_index`, [first, last])).rows;
  snapshot.facts = (await read.query(`SELECT f.*, e.epoch, e.tx_hash, e.tx_log_index, e.physical_timestamp
    FROM analytics.cfx_fact f JOIN analytics.cfx_raw_event e USING (block_hash, log_index)
    WHERE e.epoch BETWEEN $1 AND $2 ORDER BY e.epoch, block_hash, log_index`, [first, last])).rows;
  save(`snapshot-${first}`, snapshot);
  save(`index-${first}`, {node: process.version, postgres: (await read.query('SHOW server_version')).rows[0].server_version,
    budgets, complete: done, before, after, walBytes: bytes, checkpointPlan: await explain(read, checkpointSql), ...session});
  assert.ok(done, session.stop ?? 'incomplete Indexer range');
  assert.ok(bytes <= budgets.walBytes && after.tables.reduce((sum, row) => sum + row.total, 0) <= budgets.relationBytes);
  assert.ok(checkpoints.at(-1).scan_completed && Number(checkpoints.at(-1).last_epoch) === last);
}

function observed() {
  const statements = new Map();
  let sqlMs = 0;
  const pool = {async connect() {
    const client = await read.connect();
    return {release: client.release.bind(client), async query(sql, values) {
      const started = performance.now();
      const result = await client.query(sql, values);
      const elapsed = performance.now() - started;
      sqlMs += elapsed;
      const key = statement(sql);
      if (/^(SELECT|WITH)\b/i.test(key)) {
        const existing = statements.get(key) ?? {sql, values, rows: result.rowCount, times: []};
        existing.times.push(elapsed);
        statements.set(key, existing);
      }
      return result;
    }};
  }};
  return {pool, async plans() {
    return Promise.all([...statements.values()].map(async ({sql, values, rows, times}) => ({
      sql: statement(sql), rows, clientMs: metric(times), plan: await explain(read, sql, values),
    })));
  }, timing() { return {sqlMs}; }};
}

async function prepare(proof, expected) {
  const instrument = observed();
  const times = [];
  const stringify = JSON.stringify;
  const versionSerialization = [];
  let versionInput;
  let result;
  JSON.stringify = (value, ...options) => {
    if (value?.kind !== 'cfx-reviewed-v1' || !Array.isArray(value.rows)) return stringify(value, ...options);
    const start = performance.now();
    versionInput = stringify(value, ...options);
    versionSerialization.push(performance.now() - start);
    return versionInput;
  };
  try {
    for (let iteration = 0; iteration < 25; iteration++) {
      const start = performance.now();
      const current = await prepareCfxVerification(instrument.pool, proof);
      times.push(performance.now() - start);
      if (result) assert.deepEqual(current, result);
      result = current;
    }
  } finally {
    JSON.stringify = stringify;
  }
  if (expected) assert.equal(result.dataVersion, expected);
  assert.equal(versionSerialization.length, times.length);
  const hashReplay = [];
  for (let iteration = 0; iteration < 25; iteration++) {
    const start = performance.now();
    const digest = createHash('sha256').update(versionInput).digest('hex');
    hashReplay.push(performance.now() - start);
    assert.equal(digest, result.dataVersion);
  }
  return {result, latencyMs: metric(times), timing: instrument.timing(), digestInputBytes: Buffer.byteLength(versionInput),
    versionSerializationMs: metric(versionSerialization), sameInputHashReplayMs: metric(hashReplay), plans: await instrument.plans()};
}

const iso = seconds => new Date(Number(seconds) * 1000).toISOString().replace('.000Z', 'Z');
async function http(proof, expected) {
  const instrument = observed();
  const app = buildApp(() => read.query('SELECT 1'), {analytics: new CfxAnalyticsService(instrument.pool)});
  const actual = await app.listen({host: '127.0.0.1', port: 0});
  const from = iso(proof.utcFrom);
  const to = iso(proof.utcTo);
  const url = `${actual}/v1/cross-space/cfx/summary?${new URLSearchParams({from, to})}`;
  let body;
  async function query() {
    const start = performance.now();
    const response = await fetch(url, {signal: AbortSignal.timeout(2500)});
    const current = await response.json();
    assert.equal(response.status, 200);
    assert.equal(current.status, expected ? 'complete' : 'unavailable');
    assert.deepEqual(current.metrics, expected?.metrics ?? null);
    if (expected) {
      assert.deepEqual(current.daily, expected.daily);
      assert.deepEqual(current.samples, expected.samples);
      assert.deepEqual(current.quality.verification, expected.quality.verification);
    }
    body = current;
    return performance.now() - start;
  }
  try {
    for (let iteration = 0; iteration < 5; iteration++) await query();
    const latency = [];
    for (const concurrency of [1, 4]) {
      const elapsed = [];
      for (let offset = 0; offset < 40; offset += concurrency) {
        elapsed.push(...await Promise.all(Array.from({length: concurrency}, query)));
      }
      latency.push({concurrency, success: elapsed.length, latencyMs: metric(elapsed)});
    }
    return {from, to, http: body, latency, plans: await instrument.plans()};
  } finally {
    await app.close();
  }
}

async function restore(alreadyRestored) {
  const snapshot = load(`${fixture}/snapshot.json.gz`).fixed.db;
  const accepted = load(`${fixture}/fixed-http-acceptance.json.gz`);
  const pool = new pg.Pool({connectionString: 'postgres://analytics_migrator:local_migrator@postgres:5432/analytics'});
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const groups = [snapshot.checkpoints, snapshot.raw, snapshot.facts, [accepted.databaseRecord]];
    for (const [index, table] of tables.entries()) {
      if (alreadyRestored) {
        const actual = (await client.query(`SELECT count(*)::integer AS count FROM analytics.${table}`)).rows[0].count;
        assert.equal(actual, groups[index].length);
      } else {
        assert.equal((await client.query(`SELECT count(*) FROM analytics.${table}`)).rows[0].count, '0');
        await client.query(`INSERT INTO analytics.${table} SELECT * FROM jsonb_populate_recordset(NULL::analytics.${table}, $1::jsonb)`,
          [JSON.stringify(groups[index])]);
      }
    }
    await client.query('COMMIT');
  } finally {
    client.release();
    await pool.end();
  }
  const {dataVersion} = accepted.databaseRecord.evidence;
  const boundary = load(`${fixture}/core-reconciliation.json`).review;
  assert.deepEqual(boundary, accepted.databaseRecord.evidence.boundary);
  const measured = await prepare(boundary, dataVersion);
  const response = await http(boundary, accepted.http.evidence.complete.body);
  save('approved-fixture', {label: 'Phase 1 approved fixed-window copy restored in isolation', prepare: measured, ...response});
}

async function checkpointScale() {
  const pool = new pg.Pool({connectionString: 'postgres://analytics_migrator:local_migrator@postgres:5432/analytics'});
  const client = await pool.connect();
  const completedSql = `SELECT first_epoch, last_epoch, upper_pivot_hash, upper_pivot_timestamp, scan_contract,
    COALESCE(next_cursor -> 'contract', scan_contract) AS final_scan_contract
    FROM analytics.cfx_checkpoint WHERE scan_completed ORDER BY first_epoch, last_epoch`;
  const scales = [];
  try {
    const {rows: [initial]} = await client.query('SELECT count(*)::integer AS count FROM analytics.cfx_checkpoint');
    assert.equal(initial.count, 1);
    for (const size of [1, 1024, 4096]) {
      await client.query('BEGIN');
      try {
        await client.query(`INSERT INTO analytics.cfx_checkpoint
          SELECT last_epoch + n * 64 - 63, last_epoch + n * 64,
            scan_contract, upper_pivot_hash, upper_pivot_timestamp, next_cursor, TRUE
          FROM analytics.cfx_checkpoint CROSS JOIN generate_series(1, $1::integer) AS n`, [size - 1]);
        await client.query('ANALYZE analytics.cfx_checkpoint');
        const store = new CfxStore(client);
        const indexer = [], coverage = [];
        for (let iteration = 0; iteration < 25; iteration++) {
          const start = performance.now();
          assert.equal((await store.checkpoints()).length, size);
          indexer.push(performance.now() - start);
          const next = performance.now();
          assert.equal((await completedCheckpoints(client)).length, size);
          coverage.push(performance.now() - next);
        }
        const {rows: [{bytes}]} = await client.query(`SELECT pg_total_relation_size('analytics.cfx_checkpoint')::integer AS bytes`);
        assert.ok(bytes < 32 * 1024 ** 2);
        scales.push({rows: size, bytes, indexerClientMs: metric(indexer), completedClientMs: metric(coverage),
          indexerPlan: await explain(client, checkpointSql), completedPlan: await explain(client, completedSql)});
      } finally {
        await client.query('ROLLBACK');
      }
    }
    const {rows: [final]} = await client.query('SELECT count(*)::integer AS count FROM analytics.cfx_checkpoint');
    assert.equal(final.count, 1);
    save('checkpoint-scale', {label: 'synthetic metadata rows, rolled back per scale', scales});
  } finally {
    client.release();
    await pool.end();
  }
}

try {
  if (mode === 'index') await index();
  else if (mode === 'prepare') {
    const proof = load(`/evidence/reconcile-${first}.json`).review;
    const measured = await prepare(proof);
    save(`prepare-${first}`, measured);
    save(`unverified-http-${first}`, await http(proof));
  } else if (mode === 'approved-fixture' || mode === 'approved-fixture-restored') {
    await restore(mode === 'approved-fixture-restored');
    await checkpointScale();
  }
  else throw new Error('invalid mode');
} finally {
  await read.end();
}
