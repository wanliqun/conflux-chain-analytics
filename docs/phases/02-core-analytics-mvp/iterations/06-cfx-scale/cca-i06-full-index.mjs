import assert from 'node:assert/strict';
import {appendFileSync, existsSync, readFileSync, writeFileSync} from 'node:fs';
import {setTimeout as delay} from 'node:timers/promises';
import pg from 'pg';

const evidence = '/evidence';
const grant = JSON.parse(readFileSync(`${evidence}/grant.json`, 'utf8'));
const {first, end, deadline} = grant;
assert.deepEqual([first, end, grant.batch, grant.publicMax, grant.spacingMs], [161979360, 162160037, 256, 14000, 1000]);
const target = Number(process.argv[2]);
const span = Number(process.argv[3]);
const cut = first + Math.floor((end - first) / grant.batch) * grant.batch;
assert((target === cut - 1 && span === grant.batch) || (target === end - 1 && span === end - cut));
const phaseFirst = span === grant.batch ? first : cut;
const endpoint = 'https://main.confluxrpc.com/';
const emitter = 'cfx:aaejuaaaaaaaaaaaaaaaaaaaaaaaaaaaa2sn102vjv';
const publicJournal = `${evidence}/public.jsonl`;
const batchJournal = `${evidence}/batches.jsonl`;
const resultFile = `${evidence}/index-${target}.json`;
const append = (file, row) => appendFileSync(file, JSON.stringify(row) + '\n');
const lines = file => existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse) : [];
const publicRows = lines(publicJournal);
const completedRows = lines(batchJournal);
const previousRun = existsSync(resultFile) ? JSON.parse(readFileSync(resultFile, 'utf8')) : null;
const reader = new pg.Pool({connectionString:'postgres://analytics_http:local_http@postgres:5432/analytics'});
const {rows: [position]} = await reader.query(`SELECT
  max(last_epoch) FILTER (WHERE scan_completed) AS closed, min(first_epoch) AS origin,
  min(first_epoch) FILTER (WHERE NOT scan_completed) AS pending_first,
  max(last_epoch) FILTER (WHERE NOT scan_completed) AS pending_last
  FROM analytics.cfx_checkpoint`);
const state = async () => (await reader.query(`SELECT pg_current_wal_insert_lsn()::text AS wal,
  pg_size_pretty(pg_database_size(current_database())) AS db_size,
  pg_database_size(current_database())::text AS db_bytes,
  (SELECT count(*) FROM analytics.cfx_raw_event)::text AS raw,
  (SELECT count(*) FROM analytics.cfx_fact)::text AS facts,
  (SELECT count(*) FROM analytics.cfx_checkpoint WHERE scan_completed)::text AS completed`)).rows[0];
if (position.origin !== null) assert.equal(Number(position.origin), first);
if (Number(position.closed) === target || (span === 256 && Number(position.closed) === end - 1)) {
  await reader.end();
  process.exit(0);
}
const next = position.closed === null ? first : Number(position.closed) + 1;
assert(next >= phaseFirst && next <= target && (next - phaseFirst) % span === 0);
if (position.pending_first !== null) {
  assert.equal(Number(position.pending_first), next);
  assert.equal(Number(position.pending_last), next + span - 1);
}
const before = await state();
const stateFile = `${evidence}/initial-db.json`;
if (!existsSync(stateFile)) writeFileSync(stateFile, JSON.stringify(before) + '\n');
const baseFetch = globalThis.fetch;
const baseQuery = pg.Client.prototype.query;
const baseInfo = console.info;
const baseWarn = console.warn;
let previousStart = publicRows.filter(row => row.kind === 'attempt').at(-1)?.started ?? 0;
let count = publicRows.filter(row => row.kind === 'attempt').length;
let responseBytes = publicRows.filter(row => row.kind === 'result').reduce((total, row) => total + (row.bytes || 0), 0);
let changedRows = Math.max(completedRows.at(-1)?.changedRows ?? 0, previousRun?.changedRows ?? 0);
let writes = Math.max(completedRows.at(-1)?.writes ?? 0, previousRun?.writes ?? 0);
let checkpoint = {n: 0, rows: 0, durationMs: 0};
let stopReason;
let done = false;
const guard = reason => {
  stopReason ??= reason;
  process.emit('SIGTERM');
  throw new Error(reason);
};
assert(deadline > Date.now());
const timer = setTimeout(() => { stopReason = 'wall budget'; process.emit('SIGTERM'); }, deadline - Date.now());
globalThis.fetch = async (url, init) => {
  const {method, params} = JSON.parse(init.body);
  assert.equal(new URL(url).href, endpoint);
  assert.equal(init.method, 'POST');
  if (method === 'cfx_getStatus') assert.deepEqual(params, []);
  else if (method === 'cfx_epochNumber') assert.deepEqual(params, ['latest_finalized']);
  else if (method === 'cfx_getBlockByEpochNumber') {
    const epoch = Number(BigInt(params[0]));
    assert(epoch === 0 || (epoch >= first && epoch <= target));
    assert.equal(params[1], false);
  } else if (method === 'cfx_scanLogs') {
    const [{filter, limit, reverse}] = params;
    const low = Number(BigInt(filter.fromEpoch)), high = Number(BigInt(filter.toEpoch));
    assert(low >= phaseFirst && (low - phaseFirst) % span === 0 && high === low + span - 1 && high <= target);
    assert.equal(filter.address, emitter);
    assert.equal(limit, 100);
    assert.equal(reverse, false);
  } else guard('unexpected RPC');
  if (count >= grant.publicMax || Date.now() >= deadline) guard('public RPC budget');
  const wait = grant.spacingMs - (Date.now() - previousStart);
  if (wait > 0) await delay(wait, undefined, {signal: init.signal});
  if (Date.now() >= deadline) guard('wall budget');
  previousStart = Date.now();
  const attempt = ++count;
  append(publicJournal, {kind:'attempt', attempt, method, params, started:previousStart});
  const result = {kind:'result', attempt, bytes:0};
  try {
    const response = await baseFetch(url, init);
    result.http = response.status;
    if (result.http === 429) guard('shared RPC rate limit HTTP 429');
    const parts = [];
    for await (const part of response.body ?? []) {
      result.bytes += part.length;
      responseBytes += part.length;
      if (responseBytes > grant.publicBytes) guard('public RPC byte budget');
      parts.push(part);
    }
    const body = Buffer.concat(parts);
    if (response.ok) {
      const payload = JSON.parse(body);
      result.errorCode = payload.error?.code ?? null;
      if (typeof payload.error?.message === 'string') result.errorMessage = payload.error.message.slice(0, 500);
      result.logs = payload.result?.logs?.length ?? null;
      if (result.errorCode === -32005) guard('shared RPC rate limit -32005');
      if (method === 'cfx_epochNumber' && payload.result && Number(BigInt(payload.result)) < end) guard('finalized upper anchor unavailable');
    }
    return new Response(body, {status:response.status});
  } catch (error) {
    result.failure = error.name;
    throw error;
  } finally {
    result.durationMs = Date.now() - previousStart;
    append(publicJournal, result);
  }
};
pg.Client.prototype.query = function(sql, values) {
  assert.equal(this.connectionParameters.host, 'postgres');
  assert.equal(this.connectionParameters.user, 'analytics_indexer');
  const text = sql.trim().replace(/\s+/g, ' ');
  const write = /^(INSERT|UPDATE|DELETE)\b/i.test(text);
  if (write && (writes >= grant.writeMax || changedRows >= grant.changedMax)) guard('database write budget');
  if (write) writes++;
  const started = performance.now();
  return baseQuery.call(this, sql, values).then(result => {
    if (write) changedRows += result.rowCount ?? 0;
    if (text === 'SELECT * FROM analytics.cfx_checkpoint ORDER BY first_epoch, last_epoch') {
      checkpoint.n++;
      checkpoint.rows += result.rowCount;
      checkpoint.durationMs += performance.now() - started;
    }
    return result;
  });
};
console.info = (...parts) => {
  baseInfo(...parts);
  const match = /^Indexer completed epochs (\d+)–(\d+)$/.exec(parts[0]);
  if (!match) return;
  const completed = Number(match[2]);
  append(batchJournal, {first:Number(match[1]), last:completed, publicAttempts:count, writes, changedRows, checkpoint, at:new Date().toISOString()});
  checkpoint = {n:0, rows:0, durationMs:0};
  if (completed === target) {
    done = true;
    process.emit('SIGTERM');
  }
};
console.warn = (...parts) => {
  baseWarn(...parts);
  if (String(parts[0]).includes('Indexer waiting after temporary RPC failure')) {
    stopReason = 'transport retry limit reached';
    process.emit('SIGTERM');
  }
};
Object.assign(process.env, {DATABASE_URL:'postgres://analytics_indexer:local_indexer@postgres:5432/analytics',
  CCA_CONFURA_ENDPOINT:endpoint, CCA_CFX_START_EPOCH:String(first), CCA_CFX_BATCH_EPOCHS:String(span),
  CCA_CFX_PAGE_SIZE:'100', CCA_CFX_POLL_MS:'5000'});
try {
  await import('./dist/src/indexer.js');
} finally {
  clearTimeout(timer);
  pg.Client.prototype.query = baseQuery;
  globalThis.fetch = baseFetch;
  writeFileSync(resultFile, JSON.stringify({done, stopReason, before, after:await state(), writes, changedRows,
    publicAttempts:count, responseBytes}, null, 2) + '\n');
  await reader.end();
}
assert(done, stopReason || 'incomplete CFX index; preserve checkpoint and review');
