import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {fillOrigins, syncToken} from '../dist/src/crossspace/sync.js';
import {test} from 'node:test';
import SwaggerParser from '@apidevtools/swagger-parser';
import Ajv from 'ajv';
import addFormats from 'ajv-formats';
import pg from 'pg';
import {buildApp} from '../dist/src/app.js';
import {prepareCfxVerification, registerCfxVerification} from '../dist/src/analytics/cfx-verification.js';
import {CrossSpaceUserService, TokenAnalyticsService} from '../dist/src/crossspace/service.js';
import {prepareTokenWindow} from '../dist/src/crossspace/token.js';
import {prepareOrigin, registerOrigin, registerTokenWindow} from '../dist/src/crossspace/token-store.js';

const hash = number => '0x' + number.toString(16).padStart(64, '0');
const pivot = epoch => ({epoch: String(epoch), timestamp: String(epoch + 86299), hash: hash(epoch), parentHash: hash(epoch - 1)});
const bound = epoch => ({at: pivot(epoch), previous: pivot(epoch - 1)});
const boundary = (first, end) => ({utcFrom: pivot(first).timestamp, utcTo: pivot(end).timestamp, lower: bound(first), upper: bound(end)});
const log = {...JSON.parse(readFileSync('docs/research/legacy/testdata/crossspace/token_core_six_decimal.json', 'utf8')),
  epochNumber: '0x64', transactionLogIndex: '0x0'};
const observation = {
  log, receipt: {transactionHash: log.transactionHash, blockHash: log.blockHash, epochNumber: log.epochNumber,
    logs: [log], outcomeStatus: '0x0'}, pivot: pivot(100),
  unit: {asset: 'core:0x8413ff0697e5588e6012faf165a1e9baf4e211cf', epoch: '100', pivotHash: hash(100), result: hash(6)},
};
const form = {network: 'conflux-mainnet', finalizedEpoch: '102', boundary: boundary(100, 102),
  scan: {full: [log], split: [log]}, observations: [observation]};
const sampleCall = JSON.parse(readFileSync('docs/research/legacy/testdata/crossspace/cfx_core_to_espace.json', 'utf8')).receipt.logs[0];
sampleCall.topics[1] = '0x' + 'a'.repeat(40) + '0'.repeat(24);
sampleCall.topics[2] = '0xf377d213035c8673a1f26d49b029ddb40a389dad' + '0'.repeat(24);
sampleCall.data = hash(1) + sampleCall.data.slice(66);
const origin = {receipt: {transactionHash: hash(200), blockHash: hash(300), epochNumber: '0x64', outcomeStatus: '0x0', logs: [sampleCall]},
  transaction: {hash: hash(200), blockHash: hash(300), epochHeight: '0x60', transactionIndex: '0x0',
  from: '0x1377d213035c8673a1f26d49b029ddb40a389dad', status: '0x0'}, logIndex: '0x0', transactionLogIndex: '0x0'};
const reference = 'test-only: synthetic cross-space review';

test('isolated PostgreSQL and real loopback HTTP: immutable review, partial overlap and role binding', async context => {
  const ownerUrl = new URL(process.env.CCA_TEST_OWNER ?? process.env.CCA_MESON_VERIFIER_DATABASE_URL);
  const readerUrl = new URL(process.env.DATABASE_URL);
  assert.ok(['127.0.0.1', 'localhost', '[::1]', 'postgres'].includes(ownerUrl.hostname));
  assert.equal(readerUrl.host, ownerUrl.host);
  assert.equal(readerUrl.pathname, ownerUrl.pathname);
  assert.equal(readerUrl.username, 'analytics_http');
  const owner = new pg.Pool({connectionString: ownerUrl.href});
  const reader = new pg.Pool({connectionString: readerUrl.href});
  const app = buildApp(async () => reader.query('SELECT 1'), {
    tokens: new TokenAnalyticsService(reader), crossSpaceUsers: new CrossSpaceUserService(reader),
  });
  context.after(async () => {
    await app.close();
    await Promise.all([owner.end(), reader.end()]);
  });
  for (const table of ['token_window', 'cfx_call_origin', 'cfx_raw_event', 'cfx_checkpoint', 'cfx_verification']) {
    assert.equal((await owner.query(`SELECT 1 FROM analytics.${table} LIMIT 1`)).rowCount, 0, 'requires an empty test DB');
  }
  const endpoint = await app.listen({host: '127.0.0.1', port: 0});
  const document = await SwaggerParser.validate(await (await fetch(`${endpoint}/openapi.json`)).json());
  const ajv = addFormats(new Ajv({allErrors: true}));
  async function summary(name) {
    const path = `/v1/cross-space/${name}/summary`;
    const result = await fetch(`${endpoint}${path}?from=1970-01-01T23:59:58Z&to=1970-01-02T00:00:01Z`);
    assert.equal(result.status, 200);
    const body = await result.json();
    const schema = document.paths[path].get.responses['200'].content['application/json'].schema;
    assert.ok(ajv.validate(schema, body), JSON.stringify(ajv.errors));
    return body;
  }
  assert.equal((await summary('tokens')).assets, null);
  const {dataVersion} = prepareTokenWindow(form);
  await assert.rejects(registerTokenWindow(reader, form, dataVersion, reference), {code: '42501'});
  await assert.rejects(registerTokenWindow(owner, form, 'a'.repeat(64), reference), /version/);
  for (let replay = 0; replay < 2; replay++) await registerTokenWindow(owner, form, dataVersion, reference);
  assert.equal((await owner.query('SELECT count(*) FROM analytics.token_window')).rows[0].count, '1');
  const overlap = {...form, boundary: boundary(100, 101)};
  await assert.rejects(registerTokenWindow(owner, overlap, prepareTokenWindow(overlap).dataVersion, reference), {code: '23P01'});
  await assert.rejects(owner.query("UPDATE analytics.token_window SET facts='[]'"), /immutable/);
  await assert.rejects(owner.query("UPDATE analytics.token_window SET evidence='{}'"), /immutable/);
  const tokens = await summary('tokens');
  assert.equal(tokens.status, 'partial');
  assert.equal(tokens.assets[0].metrics.netToEspace.display, '2');
  assert.equal(tokens.assets[0].samples[0].transactionHash, log.transactionHash);
  assert.equal(tokens.assets[0].daily.length, 2);
  assert.equal((await summary('users')).combined.metrics, null);
  await owner.query(`INSERT INTO analytics.cfx_checkpoint
    (first_epoch,last_epoch,scan_contract,upper_pivot_hash,upper_pivot_timestamp,scan_completed)
    VALUES (99,100,$1,$2,86399,true)`, [{sourceId: 'a'.repeat(64)}, hash(100)]);
  for (const epoch of [99, 100]) {
    await owner.query(`INSERT INTO analytics.cfx_raw_event
      (block_hash, log_index, epoch, tx_hash, tx_log_index, raw_log, parse_status)
      VALUES ($1,0,$2,$3,0,$4,'resolved')`, [hash(epoch + 200), epoch, hash(epoch + 100), {...sampleCall, transactionIndex: '0x0'}]);
    await owner.query(`INSERT INTO analytics.cfx_fact
      (block_hash, log_index, event_name, amount_drip, source_address, destination_address, pivot_hash, event_timestamp)
      VALUES ($1,0,$2,1,$3,$4,$5,$6)`, [hash(epoch + 200), epoch === 99 ? 'Withdraw' : 'Call', '0x' + 'a'.repeat(40),
      epoch === 99 ? '0x' + 'b'.repeat(40) : '0xf377d213035c8673a1f26d49b029ddb40a389dad', hash(epoch), pivot(epoch).timestamp]);
  }
  const scope = boundary(99, 101);
  const review = await prepareCfxVerification(reader, scope);
  await registerCfxVerification(owner, scope, review.dataVersion, reference);
  assert.equal((await summary('users')).cfx.metrics.unknownSourceEvents, '1');
  const wrong = {...origin, logIndex: '0x1'};
  await assert.rejects(registerOrigin(owner, wrong, prepareOrigin(wrong).dataVersion, reference), /does not match/);
  const receipt = {...origin.receipt, index: '0x0', from: '0x' + '1'.repeat(40)};
  const rpc = {async call(method, params) {
    assert.deepEqual(params, [origin.transaction.hash]);
    if (method === 'cfx_getTransactionByHash') return origin.transaction;
    assert.equal(method, 'cfx_getTransactionReceipt');
    return receipt;
  }};
  await assert.rejects(fillOrigins(owner, rpc, 99n, 101n), /disagree/);
  receipt.from = origin.transaction.from;
  assert.equal(await fillOrigins(owner, rpc, 99n, 101n), 1);
  assert.equal(await fillOrigins(owner, {}, 99n, 101n), 0);
  for (let replay = 0; replay < 2; replay++) await registerOrigin(owner, origin, prepareOrigin(origin).dataVersion, reference);
  const users = await summary('users');
  assert.equal(users.cfx.metrics.unknownSourceEvents, '0');
  assert.equal(users.cfx.metrics.participants, '4');
  assert.equal(users.cfx.samples[0].source, 'core:' + origin.transaction.from);
  assert.equal(users.combined.metrics.participants, '2');
  assert.deepEqual(users.combined.effective, [{from: '1970-01-01T23:59:59Z', to: '1970-01-02T00:00:00Z'}]);
  const conflict = structuredClone(form);
  conflict.observations[0].log.data = hash(2000001);
  await assert.rejects(registerTokenWindow(owner, conflict, prepareTokenWindow(conflict).dataVersion, reference), /conflict/);
  assert.equal((await owner.query('SELECT prior_version FROM analytics.token_conflict')).rows[0].prior_version, dataVersion);
  await assert.rejects(registerTokenWindow(owner, conflict, prepareTokenWindow(conflict).dataVersion, reference), /conflict/);
  const empty = {...form, finalizedEpoch: '103', scan: {full: [], split: []}, observations: []};
  for (const candidate of [
    {...form, boundary: boundary(99, 102)}, overlap, {...empty, boundary: boundary(101, 103)},
  ]) {
    await assert.rejects(registerTokenWindow(owner, candidate, prepareTokenWindow(candidate).dataVersion, reference), /conflict/);
  }
  const adjacent = {...empty, boundary: boundary(102, 103)};
  await registerTokenWindow(owner, adjacent, prepareTokenWindow(adjacent).dataVersion, reference);
  const blocked = await summary('tokens');
  assert.equal(blocked.status, 'unavailable');
  assert.ok(blocked.quality.gaps.some(gap => gap.reason === 'canonical_conflict'));
  assert.equal(blocked.assets, null);
  await assert.rejects(registerTokenWindow(owner, form, dataVersion, reference), /invalidated/);
  await owner.query(`
    ALTER TABLE analytics.token_window DISABLE TRIGGER check_token_overlap;
    INSERT INTO analytics.token_window
      SELECT repeat('b', 64), utc_from - 1, utc_to, first_epoch - 1, end_epoch,
        'legacy overlap', evidence, facts, 'verified' FROM analytics.token_window WHERE status = 'conflict';
    ALTER TABLE analytics.token_window ENABLE TRIGGER check_token_overlap;
  `);
  const legacy = await summary('tokens');
  assert.equal(legacy.status, 'unavailable');
  assert.deepEqual(legacy.quality.gaps, blocked.quality.gaps);
  assert.deepEqual(legacy.quality.verification, []);
  assert.equal(legacy.assets, null);
  assert.equal((await summary('users')).combined.metrics, null);
  const entries = gunzipSync(readFileSync('docs/phases/03-delivery/core-token.jsonl.gz')).toString().trim().split('\n').map(JSON.parse);
  const ledger = {async call(method, params) {
    const entry = entries.find(item => item.method === method && JSON.stringify(params) === JSON.stringify(item.params));
    assert.ok(entry, `unrecorded ${method}`);
    return entry.result;
  }};
  const result = await syncToken(owner, ledger, {}, 70683492n, 70683493n);
  assert.equal(result.count, 1);
  assert.equal((await owner.query('SELECT facts FROM analytics.token_window WHERE data_version=$1', [result.dataVersion])).rows[0].facts[0].decimals, 6);
  assert.equal(await syncToken(owner, {}, {}, 70683492n, 70683493n), null);
  const second = {async call(method, params) {
    assert.equal(method, 'cfx_getBlockByEpochNumber');
    return {height: params[0], timestamp: '0x1'};
  }};
  assert.equal(await syncToken(owner, second, {}, 200n, 201n, true), null);
  await assert.rejects(syncToken(owner, second, {}, 200n, 201n), /complete second/);
  for (const [first, follow] of [[300, false], [400, true]]) {
    const scans = [];
    let denseEpoch = first;
    const dense = {async call(method, params) {
      if (method === 'cfx_getLogs') {
        const {fromEpoch, toEpoch} = params[0];
        scans.push([Number(fromEpoch), Number(toEpoch) + 1]);
        return Number(fromEpoch) <= denseEpoch && denseEpoch <= Number(toEpoch)
          ? Array(49).fill({epochNumber: String(denseEpoch)}) : [];
      }
      if (method === 'cfx_getBlockByEpochNumber' && params[0] !== '0x0') {
        const epoch = Number(params[0]);
        const time = epoch >= first && epoch < first + 3 ? first : epoch;
        return {...pivot(epoch), height: params[0], timestamp: pivot(time).timestamp};
      }
      return ledger.call(method, params);
    }};
    const sync = () => syncToken(owner, dense, {}, BigInt(first), BigInt(first + 4), follow);
    await assert.rejects(sync(), /event limit exceeded within one second/);
    assert.deepEqual(scans, [[first, first + 4], [first, first + 3]]);
    denseEpoch = first + 3;
    assert.equal((await sync()).end, String(first + 3));
  }
});
