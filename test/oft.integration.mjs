import assert from 'node:assert/strict';
import SwaggerParser from '@apidevtools/swagger-parser';
import Ajv from 'ajv';
import addFormats from 'ajv-formats';
import pg from 'pg';
import { buildApp } from '../dist/src/app.js';
import { OFT, SENT } from '../dist/src/oft/decoder.js';
import { OftAnalyticsService, storeOftWindow } from '../dist/src/oft/service.js';

function local(key, role) {
  const url = new URL(process.env[key]);
  assert.equal(url.hostname, '127.0.0.1');
  assert.equal(url.username, role);
  assert.equal(url.pathname, '/analytics');
  assert.equal(url.search, '');
  return {connectionString: url.toString()};
}

const http = new pg.Pool(local('DATABASE_URL', 'analytics_http'));
const writer = new pg.Client(local('CCA_INDEXER_DATABASE_URL', 'analytics_indexer'));
const reviewer = new pg.Client(local('CCA_OFT_VERIFIER_DATABASE_URL', 'analytics_migrator'));
const app = buildApp(() => http.query('SELECT 1'), {oft: new OftAnalyticsService(http)});
const word = number => number.toString(16).padStart(64, '0');
const hash = number => `0x${word(number)}`;
const log = {address: OFT, topics: [SENT, hash(41), hash(42)], data: `0x${word(30101)}${word(1000001)}${word(999999)}`,
  blockNumber: '0x4', blockHash: hash(4), transactionHash: hash(55), logIndex: '0x0'};
const window = {rule: 'usdt0-local-v1', first: '4', end: '6', startHash: hash(4), endHash: hash(6), from: '4', to: '6',
  events: [{log, timestamp: '4', transactionDigest: 'a'.repeat(64), receiptDigest: 'b'.repeat(64)}]};
try {
  await writer.connect();
  await reviewer.connect();
  assert.equal((await writer.query('SELECT count(*) FROM analytics.oft_window')).rows[0].count, '0');
  const origin = await app.listen({host: '127.0.0.1', port: 0});
  const endpoint = '/v1/cross-chain/usdt0/summary';
  const api = await SwaggerParser.validate(await (await fetch(origin + '/openapi.json')).json());
  const ajv = new Ajv({strict: false});
  addFormats(ajv);
  const validate = ajv.compile(api.paths[endpoint].get.responses['200'].content['application/json'].schema);
  async function summary() {
    const response = await fetch(`${origin}${endpoint}?from=1970-01-01T00:00:04Z&to=1970-01-01T00:00:06Z`);
    assert.equal(response.status, 200);
    const result = await response.json();
    assert.ok(validate(result), ajv.errorsText(validate.errors));
    return result;
  }
  const version = await storeOftWindow(writer, window);
  assert.equal(await storeOftWindow(writer, window), version);
  assert.equal(await storeOftWindow(writer, Object.fromEntries(Object.entries(window).reverse())), version);
  assert.equal((await writer.query('SELECT count(*) FROM analytics.oft_window')).rows[0].count, '1');
  assert.equal((await summary()).reason, 'no_verified_route');
  const statement = `INSERT INTO analytics.oft_review(data_version,direction,eid,chain_id,peer,local_decimals,
    shared_decimals,sample_tx,evidence) VALUES ($1,'outbound',30101,'1',$2,6,6,$3,$4)`;
  const values = [version, hash(303), log.transactionHash, 'c'.repeat(64)];
  await assert.rejects(writer.query(statement, values), {code: '42501'});
  await assert.rejects(http.query(statement, values), {code: '42501'});
  await reviewer.query(statement, values);
  const result = await summary();
  assert.equal(result.status, 'complete');
  assert.equal(result.routes.length, 1);
  assert.equal(result.routes[0].metrics.amount.display, '1.000001');
  assert.equal(result.routes[0].samples[0].transactionHash, log.transactionHash);
  await storeOftWindow(writer, {...window, startHash: hash(304)});
  assert.equal((await summary()).status, 'unavailable');
  console.log('USDT0 synthetic window: isolated registration, replay, real HTTP, schema and invalidation passed');
} finally {
  await app.close();
  await Promise.all([http.end(), writer.end(), reviewer.end()]);
}
