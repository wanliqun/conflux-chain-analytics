import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import SwaggerParser from '@apidevtools/swagger-parser';
import Ajv from 'ajv';
import addFormats from 'ajv-formats';
import pg from 'pg';
import { buildApp } from '../dist/src/app.js';
import { CfxAnalyticsService } from '../dist/src/analytics/cfx-service.js';
import { MesonAnalyticsService } from '../dist/src/meson/service.js';

const pool = new pg.Pool({connectionString: process.env.DATABASE_URL});
const app = buildApp(() => pool.query('SELECT 1'), {analytics: new CfxAnalyticsService(pool), meson: new MesonAnalyticsService(pool)});
const endpoint = '/v1/cross-chain/meson/summary';
const query = (from, to) => `${endpoint}?${new URLSearchParams({from, to})}`;
const from = '2026-12-03T00:00:00Z', to = '2026-12-10T00:00:00Z';
const full = query(from, to);
const report = JSON.parse(readFileSync(process.env.CCA_MESON_VERIFICATION_PATH, 'utf8'));
const timeout = 2000;
const origin = await app.listen({host: '127.0.0.1', port: 0});
const get = path => fetch(origin + path, {signal: AbortSignal.timeout(timeout)});
try {
  assert.equal((await get('/readyz')).status, 200);
  const api = await SwaggerParser.validate(await (await get('/openapi.json')).json());
  const cfx = await get(`/v1/cross-space/cfx/summary?${new URLSearchParams({from, to})}`);
  assert.equal(cfx.status, 200);
  assert.equal((await cfx.json()).status, 'unavailable');
  const path = api.paths[endpoint];
  assert.equal(path.get.operationId, 'getMesonPodSummary');
  assert.deepEqual(path.get.parameters.map(p => p.example), [from, to]);
  const ajv = new Ajv({strict: false}); addFormats(ajv);
  const validate = ajv.compile(path.get.responses['200'].content['application/json'].schema);
  const fetchSummary = async path => {
    const response = await get(path);
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.ok(validate(body), ajv.errorsText(validate.errors));
    return body;
  };
  const summary = await fetchSummary(full);
  const stats = new Map();
  for (const segment of report.details.filter(item => item.summary.unresolvedAssets === 0)) {
    for (const g of segment.summary.groups) {
      const current = stats.get(g.direction) ?? {count: 0n, raw: 0n, unknown: 0n, byChain: new Map()};
      current.count += BigInt(g.count); current.raw += BigInt(g.raw); current.unknown += BigInt(g.unknown);
      const chain = current.byChain.get(g.chain) ?? {count: 0n, raw: 0n, unknown: 0n};
      chain.count += BigInt(g.count); chain.raw += BigInt(g.raw); chain.unknown += BigInt(g.unknown);
      current.byChain.set(g.chain, chain); stats.set(g.direction, current);
    }
  }
  assert.ok(summary.metrics?.length === 2);
  for (const metric of summary.metrics) {
    const expected = stats.get(metric.direction);
    assert.ok(expected?.count > 0n);
    assert.equal(metric.count, expected.count.toString());
    assert.equal(metric.encodedGross?.raw ?? null, expected.unknown ? null : expected.raw.toString());
    assert.equal(metric.counterparties.length, expected.byChain.size);
    for (const item of metric.counterparties) {
      const chain = expected.byChain.get(item.chain);
      assert.equal(item.count, chain.count.toString());
      assert.equal(item.encodedGross?.raw ?? null, chain.unknown ? null : chain.raw.toString());
    }
  }
  assert.equal(summary.quality.verification.segments.length, report.registered);
  assert.ok(summary.samples.some(s => s.direction === 'inbound') && summary.samples.some(s => s.direction === 'outbound'));
  for (const sample of summary.samples) {
    const {rows: [witness]} = await pool.query(`SELECT tx_hash,block_hash,log_index,amount FROM analytics.meson_event
      WHERE tx_hash=$1 AND log_index=$2`, [sample.transactionHash, sample.logIndex]);
    assert.equal(witness.tx_hash, sample.transactionHash);
    assert.equal(witness.block_hash, sample.blockHash);
    assert.equal(witness.log_index, sample.logIndex);
    assert.equal(witness.amount, sample.encodedGross?.raw ?? null);
  }
  const empty = await fetchSummary(query(from, '2026-12-03T00:00:01Z'));
  assert.equal(empty.status, 'complete');
  assert.deepEqual(empty.metrics.map(item => item.count), ['0', '0']);
  const partial = await fetchSummary(query('2026-12-02T23:59:58Z', '2026-12-03T00:00:01Z'));
  assert.equal(partial.status, 'partial');
  assert.equal(partial.quality.coverage.gaps[0].reason, 'outside_supported_window');
  const missing = await fetchSummary(query(to, '2026-12-10T00:00:01Z'));
  assert.equal(missing.status, 'unavailable'); assert.equal(missing.metrics, null);
  assert.equal((await get(query(to, from))).status, 400);
  assert.equal((await get(`${full}&asset=0x1`)).status, 400);
  const unconfigured = buildApp(() => Promise.resolve());
  const unavailableOrigin = await unconfigured.listen({host: '127.0.0.1', port: 0});
  try { assert.equal((await fetch(unavailableOrigin + full)).status, 503); } finally { await unconfigured.close(); }
  const failure = buildApp(() => Promise.resolve(), {meson: {summary: async () => {throw new Error('isolated database failure');}}});
  const failureOrigin = await failure.listen({host: '127.0.0.1', port: 0});
  try { assert.equal((await fetch(failureOrigin + full)).status, 503); } finally { await failure.close(); }

  const durations = [];
  for (let batch = 0; batch < 10; batch++) {
    await Promise.all(Array.from({length: 4}, async () => {
      const start = performance.now();
      const response = await fetchSummary(full);
      assert.deepEqual(response.metrics, summary.metrics);
      durations.push(performance.now() - start);
    }));
  }
  const p95 = durations.sort((a,b) => a-b)[Math.ceil(durations.length * 0.95) - 1];
  await assert.rejects(pool.query('DELETE FROM analytics.meson_verification'), error => error.code === '42501');
  console.log(JSON.stringify({summary, http: {origin, concurrency: 4, success: durations.length, p95Ms: p95, timeoutMs: timeout},
    cases: {zero: empty.status, partial: partial.status, outside: missing.status, invalid: 400, unavailable: 503}}, null, 2));
} finally {
  await app.close();
  await pool.end();
}
