import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { gunzipSync } from 'node:zlib';
import { readFileSync } from 'node:fs';
import pg from 'pg';
import { prepareCfxVerification, registerCfxVerification } from '../dist/src/analytics/cfx-verification.js';

const dsn = role => `postgres://analytics_${role}:local_${role}@postgres:5432/analytics`;
const migrator = new pg.Pool({connectionString: dsn('migrator')});
const reader = new pg.Pool({connectionString: dsn('http')});
after(() => Promise.all([migrator.end(), reader.end()]));

const fixture = JSON.parse(gunzipSync(readFileSync('test/i03-t05-mainnet-evidence.json.gz'))).fixed.db;
const boundary = JSON.parse(readFileSync('test/i03-mainnet-utc.json', 'utf8')).utcBounds;
const pivot = input => input && {...input, epoch: BigInt(input.epoch).toString(), timestamp: BigInt(input.timestamp).toString()};
const historical = {
  utcFrom: '1796716561', utcTo: '1796716849',
  lower: {at: pivot(boundary.from), previous: pivot(boundary.beforeFrom)},
  upper: {at: pivot(boundary.to), previous: pivot(boundary.beforeTo)},
};
const from = '2026-12-08T07:56:01Z';
const to = '2026-12-08T08:00:49Z';
const endpoint = 'http://http:3000';

async function seed() {
  await migrator.query('TRUNCATE analytics.cfx_fact, analytics.cfx_raw_event, analytics.cfx_checkpoint, analytics.cfx_verification');
  for (const row of fixture.checkpoints) await migrator.query(`
    INSERT INTO analytics.cfx_checkpoint
      (first_epoch, last_epoch, scan_contract, upper_pivot_hash, upper_pivot_timestamp, next_cursor, scan_completed)
    VALUES ($1,$2,$3,$4,$5,$6,$7)
  `, [row.first_epoch, row.last_epoch, row.scan_contract, row.upper_pivot_hash, row.upper_pivot_timestamp,
    row.next_cursor, row.scan_completed]);
  for (const row of fixture.raw) await migrator.query(`
    INSERT INTO analytics.cfx_raw_event
      (block_hash, log_index, epoch, tx_hash, tx_log_index, physical_timestamp, raw_log, parse_status, parse_error)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
  `, [row.block_hash, row.log_index, row.epoch, row.tx_hash, row.tx_log_index, row.physical_timestamp,
    row.raw_log, row.parse_status, row.parse_error]);
  for (const row of fixture.facts) await migrator.query(`
    INSERT INTO analytics.cfx_fact
      (block_hash, log_index, event_name, amount_drip, source_address, destination_address, pivot_hash, event_timestamp)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
  `, [row.block_hash, row.log_index, row.event_name, row.amount_drip, row.source_address, row.destination_address,
    row.pivot_hash, row.event_timestamp]);
  const reviewed = await prepareCfxVerification(reader, historical);
  await registerCfxVerification(migrator, historical, reviewed.dataVersion, 'test-only: HTTP isolated fixture');
}

test('I04-T02 real HTTP and OpenAPI contract', {timeout: 30000}, async t => {
  await seed();
  const complete = await fetch(`${endpoint}/v1/cross-space/cfx/summary?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`);
  assert.equal(complete.status, 200);
  const summary = await complete.json();
  assert.equal(summary.status, 'complete');
  assert.equal(summary.metrics.coreToEspace.amount.raw, '50000000000000000000');
  assert.equal(summary.metrics.espaceToCore.amount.raw, '599999580000000000000');
  assert.equal(summary.metrics.netToEspace.raw, '-549999580000000000000');
  assert.equal(summary.quality.freshness.indexedThrough.lastEpoch, '162118161');
  assert.equal(summary.quality.freshness.verifiedThrough.timestamp, to);
  assert.equal(summary.samples.length, 2);
  assert.equal(summary.samples[0].network, 'conflux-mainnet');

  await t.test('partial and unavailable are successful business responses', async () => {
    const partial = await fetch(`${endpoint}/v1/cross-space/cfx/summary?from=2026-12-08T07:56:00Z&to=2026-12-08T08:01:00Z`);
    assert.equal(partial.status, 200);
    assert.equal((await partial.json()).status, 'partial');
    const unavailable = await fetch(`${endpoint}/v1/cross-space/cfx/summary?from=2026-12-09T00:00:00Z&to=2026-12-09T00:00:01Z`);
    assert.equal(unavailable.status, 200);
    const body = await unavailable.json();
    assert.equal(body.status, 'unavailable');
    assert.equal(body.metrics, null);
    assert.equal(body.quality.freshness.verifiedThrough, null);
  });

  await t.test('OpenAPI, parameter limits and health probes are consistent', async () => {
    const openapi = await (await fetch(`${endpoint}/openapi.json`)).json();
    assert.equal(openapi.openapi, '3.0.3');
    assert.equal(openapi.paths['/v1/cross-space/cfx/summary'].get.operationId, 'getCrossSpaceCfxSummary');
    assert.equal((await fetch(`${endpoint}/v1/cross-space/cfx/summary?from=bad&to=2026-12-08T00:00:01Z`)).status, 400);
    assert.equal((await fetch(`${endpoint}/v1/cross-space/cfx/summary?from=2026-12-01T00:00:00Z&to=2027-01-01T00:00:00Z`)).status, 400);
    assert.equal((await fetch(`${endpoint}/healthz`)).status, 200);
    assert.equal((await fetch(`${endpoint}/readyz`)).status, 200);
  });

  await t.test('Indexer stop does not remove valid historical HTTP reads', async () => {
    const response = await fetch(`${endpoint}/v1/cross-space/cfx/summary?from=${from}&to=${to}`);
    assert.equal(response.status, 200);
    assert.equal((await response.json()).metrics.netToEspace.display, '-549.99958');
  });
});
