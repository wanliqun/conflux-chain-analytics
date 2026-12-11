import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {readdirSync, readFileSync, writeFileSync} from 'node:fs';
import pg from 'pg';

const evidence = '/evidence';
const load = filename => JSON.parse(readFileSync(`${evidence}/${filename}`, 'utf8'));
const grant = load('grant.json');
assert(Date.now() < grant.deadline);
assert.equal(load('verified-complete.json').end, grant.end);
const journal = readFileSync(`${evidence}/verified.jsonl`, 'utf8').trim().split('\n').map(line => JSON.parse(line));
const dirs = readdirSync(evidence, {withFileTypes:true}).filter(entry => entry.isDirectory() && /^\d+-\d+-\d+$/.test(entry.name));
const facts = [];
const days = new Map();
for (const entry of journal) {
  const stem = `${entry.first}-${entry.end}-`;
  const dir = dirs.find(item => {
    if (!item.name.startsWith(stem)) return false;
    try { return load(`${item.name}/registration.json`).dataVersion === entry.dataVersion; } catch { return false; }
  });
  assert(dir, `Missing evidence for ${stem}`);
  const snapshot = load(`${dir.name}/snapshot.json`);
  const rows = snapshot.rows.filter(row => row.fact).map(row => ({...row.fact, tx_hash:row.tx_hash}));
  assert.equal(rows.length, entry.facts);
  for (const row of rows) {
    const day = new Date(Number(row.event_timestamp) * 1000).toISOString().slice(0, 10);
    const bucket = days.get(day) ?? [];
    bucket.push(row);
    days.set(day, bucket);
  }
  facts.push(...rows);
}
const sum = rows => rows.reduce((total, row) => total + BigInt(row.amount_drip), 0n);
const sameLogIndex = (left, right) => String(left) === String(right);
const checkMetrics = (metrics, rows) => {
  const calls = rows.filter(row => row.event_name === 'Call');
  const withdrawals = rows.filter(row => row.event_name === 'Withdraw');
  assert.equal(metrics.coreToEspace.count, String(calls.length));
  assert.equal(metrics.espaceToCore.count, String(withdrawals.length));
  assert.equal(metrics.coreToEspace.amount.raw, String(sum(calls)));
  assert.equal(metrics.espaceToCore.amount.raw, String(sum(withdrawals)));
  assert.equal(metrics.netToEspace.raw, String(sum(calls) - sum(withdrawals)));
};
const iso = value => new Date(value * 1000).toISOString().replace('.000Z', 'Z');
const from = iso(grant.utcFrom);
const to = iso(grant.utcTo);
const pool = new pg.Pool({connectionString:process.env.DATABASE_URL});
const endpoint = 'http://127.0.0.1:3000';
const route = '/v1/cross-space/cfx/summary';
const service = spawn(process.execPath, ['dist/src/http.js'], {stdio:['ignore','pipe','inherit']});
const closed = once(service, 'exit');
try {
  for await (const line of service.stdout) { if (String(line).includes('HTTP listening')) break; }
  const openapi = await (await fetch(endpoint + '/openapi.json', {signal:AbortSignal.timeout(3000)})).json();
  assert.equal(openapi.paths[route].get.operationId, 'getCrossSpaceCfxSummary');
  const query = async (lower, upper) => {
    assert(Date.now() < grant.deadline);
    const response = await fetch(endpoint + route + '?' + new URLSearchParams({from:lower, to:upper}), {signal:AbortSignal.timeout(3000)});
    assert.equal(response.status, 200);
    return response.json();
  };
  const complete = await query(from, to);
  assert.equal(complete.status, 'complete');
  assert.deepEqual(complete.quality.effective, [{from,to}]);
  assert.deepEqual(complete.quality.verification.map(row => row.dataVersion).sort(), journal.map(row => row.dataVersion).sort());
  checkMetrics(complete.metrics, facts);
  assert.equal(complete.daily.length, 7);
  for (const day of complete.daily) checkMetrics(day, days.get(day.day) ?? []);
  for (const sample of complete.samples) {
    assert(facts.some(fact => fact.tx_hash === sample.transactionHash && sameLogIndex(fact.log_index, sample.logIndex)));
  }
  const partial = await query(iso(grant.utcFrom - 1), to);
  assert.equal(partial.status, 'partial');
  assert.deepEqual(partial.metrics, complete.metrics);
  const noEvidence = await query(to, iso(grant.utcTo + 60));
  assert.equal(noEvidence.status, 'unavailable');
  assert.equal(noEvidence.metrics, null);
  const bench = [];
  for (const concurrency of [1,4]) {
    const durations = [];
    const errors = [];
    for (let offset = 0; offset < 40; offset += concurrency) {
      await Promise.all(Array.from({length:concurrency}, async () => {
        const start = performance.now();
        try { checkMetrics((await query(from,to)).metrics, facts); durations.push(performance.now() - start); }
        catch (error) { errors.push(String(error)); }
      }));
    }
    durations.sort((a,b) => a-b);
    bench.push({concurrency,attempts:40,successful:durations.length,errors,p95:durations[Math.ceil(durations.length * .95)-1] ?? null});
  }
  const {rows:[database]} = await pool.query(`SELECT current_setting('server_version') AS version,
    pg_database_size(current_database())::text AS bytes, pg_current_wal_insert_lsn()::text AS wal_lsn,
    (SELECT max(last_epoch) FROM analytics.cfx_checkpoint WHERE scan_completed)::text AS indexed,
    (SELECT count(*) FROM analytics.cfx_checkpoint WHERE scan_completed)::text AS checkpoints,
    (SELECT count(*) FROM analytics.cfx_raw_event)::text AS raw,
    (SELECT count(*) FROM analytics.cfx_fact)::text AS facts,
    (SELECT count(*) FROM analytics.cfx_verification WHERE status='verified')::text AS verified`);
  writeFileSync(`${evidence}/http-complete.json`, JSON.stringify({complete,partial,noEvidence,bench,database},null,2) + '\n');
  assert(bench.every(row => row.successful === 40));
} finally {
  service.kill('SIGTERM');
  await closed;
  await pool.end();
}
