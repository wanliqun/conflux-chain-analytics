import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { gunzipSync } from 'node:zlib';
import { readFileSync } from 'node:fs';
import SwaggerParser from '@apidevtools/swagger-parser';
import Ajv from 'ajv';
import addFormats from 'ajv-formats';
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
const route = '/v1/cross-space/cfx/summary';

async function responseValidators() {
  const exported = await fetch(`${endpoint}/openapi.json`);
  assert.equal(exported.status, 200);
  const document = await SwaggerParser.validate(await exported.json());
  assert.equal(document.openapi, '3.0.3');
  const operation = document.paths[route].get;
  assert.equal(operation.operationId, 'getCrossSpaceCfxSummary');
  const ajv = addFormats(new Ajv({allErrors: true}));
  return Object.fromEntries(Object.entries(operation.responses).map(([status, response]) => [
    status, ajv.compile(response.content['application/json'].schema),
  ]));
}

async function query(validators, expectedStatus, search = `from=${from}&to=${to}`) {
  const response = await fetch(`${endpoint}${route}?${search}`);
  assert.equal(response.status, expectedStatus);
  assert.match(response.headers.get('content-type'), /^application\/json\b/);
  const body = await response.json();
  const validate = validators[expectedStatus];
  assert.ok(validate(body), JSON.stringify(validate.errors));
  return body;
}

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
  const validators = await responseValidators();
  if (process.env.CCA_HTTP_TEST_DB_DOWN === '1') {
    assert.equal((await query(validators, 503)).error.code, 'unavailable');
    assert.equal((await fetch(`${endpoint}/healthz`)).status, 200);
    assert.equal((await fetch(`${endpoint}/readyz`)).status, 503);
    return;
  }

  await seed();
  const summary = await query(validators, 200);
  assert.equal(summary.status, 'complete');
  assert.equal(summary.metrics.coreToEspace.amount.raw, '50000000000000000000');
  assert.equal(summary.metrics.espaceToCore.amount.raw, '599999580000000000000');
  assert.equal(summary.metrics.netToEspace.raw, '-549999580000000000000');
  assert.equal(summary.quality.freshness.indexedThrough.lastEpoch, '162118161');
  assert.equal(summary.quality.freshness.verifiedThrough.timestamp, to);
  assert.equal(summary.samples.length, 2);
  assert.equal(summary.samples[0].network, 'conflux-mainnet');
  assert.equal(summary.daily[0].day, '2026-12-08');
  const malformed = structuredClone(summary);
  delete malformed.samples[0].logIndex;
  assert.equal(validators[200](malformed), false);

  await t.test('partial and unavailable are successful business responses', async () => {
    const partial = await query(validators, 200, 'from=2026-12-08T07:56:00Z&to=2026-12-08T08:01:00Z');
    assert.equal(partial.status, 'partial');
    assert.equal(partial.quality.gaps.length, 2);
    const body = await query(validators, 200, 'from=2026-12-09T00:00:00Z&to=2026-12-09T00:00:01Z');
    assert.equal(body.status, 'unavailable');
    assert.equal(body.metrics, null);
    assert.equal(body.daily, null);
    assert.deepEqual(body.quality.freshness.verifiedThrough, summary.quality.freshness.verifiedThrough);
  });

  await t.test('verified zero activity returns zero totals and no samples', async () => {
    const body = await query(validators, 200, 'from=2026-12-08T07:56:02Z&to=2026-12-08T08:00:48Z');
    assert.equal(body.status, 'complete');
    assert.equal(body.metrics.netToEspace.raw, '0');
    assert.equal(body.daily[0].coreToEspace.count, '0');
    assert.deepEqual(body.samples, []);
  });

  await t.test('invalid, extra, duplicate and over-limit parameters return the documented error', async () => {
    for (const search of [
      `from=bad&to=${to}`, `from=${from}`, `from=${from}&to=${to}&extra=1`,
      `from=${from}&from=${from}&to=${to}`, `from=${to}&to=${from}`,
    ]) assert.equal((await query(validators, 400, search)).error.code, 'invalid_request');
    const overLimit = await query(validators, 400, 'from=2026-12-01T00:00:00Z&to=2026-12-31T00:00:00.000000001Z');
    assert.equal(overLimit.error.code, 'query_too_large');
    assert.equal((await fetch(`${endpoint}/healthz`)).status, 200);
    assert.equal((await fetch(`${endpoint}/readyz`)).status, 200);
  });

  await t.test('Indexer stop does not remove valid historical HTTP reads', async () => {
    assert.equal((await query(validators, 200)).metrics.netToEspace.display, '-549.99958');
  });
});
