import assert from 'node:assert/strict';
import {test} from 'node:test';
import type pg from 'pg';
import SwaggerParser from '@apidevtools/swagger-parser';
import {Ajv} from 'ajv';
import {buildApp} from '../src/app.js';
import {NS} from '../src/analytics/time.js';
import {activity, cfxEndpoint, CrossSpaceUserService, tokenAssets, TokenAnalyticsService} from '../src/crossspace/service.js';
import type {TokenFact} from '../src/crossspace/token.js';

const address = '0x' + 'a'.repeat(40);
const source = 'core:' + address;
const destination = 'espace:' + address;
const hash = '0x' + 'f'.repeat(64);
const first: TokenFact = {
  source, destination, asset: source, amountRaw: '9007199254740993123456', decimals: 6,
  timestamp: '86399', direction: 'core_to_espace', event: 'CrossToEvm', epoch: '100',
  blockHash: hash, transactionHash: hash, logIndex: '0', transactionLogIndex: '0', pivotHash: hash,
};
const second: TokenFact = {...first, direction: 'espace_to_core', event: 'WithdrawFromEvm', timestamp: '86400',
  source: destination, destination: source, amountRaw: '9007199254740995123457', logIndex: '1', transactionLogIndex: '1'};
const effective = [{from: 86399n * NS, to: 86401n * NS}];

test('asset identity separates equal hex across spaces; negative exact net and midnight buckets reconcile', () => {
  const [core, espace] = tokenAssets([first, second, {...first, asset: destination, decimals: null}], effective);
  assert.deepEqual(core.metrics.netToEspace, {raw: '-2000001', display: '-2.000001', decimals: 6});
  assert.equal(core.metrics.coreToEspace.amount?.display, '9007199254740993.123456');
  assert.deepEqual(core.daily.map(row => [row.day, row.coreToEspace.count, row.espaceToCore.count]),
    [['1970-01-01', '1', '0'], ['1970-01-02', '0', '1']]);
  assert.equal(core.daily.reduce((total, row) => total + BigInt(row.netToEspace!.raw), 0n), -2000001n);
  assert.equal(espace.metrics.netToEspace, null);
  assert.equal(espace.amountStatus, 'missing_historical_unit');
  assert.equal(espace.metrics.coreToEspace.count, '1');
  assert.equal(espace.daily[1].coreToEspace.count, '0');
  const [mixed] = tokenAssets([first, {...second, decimals: 0}], effective);
  assert.equal(mixed.amountStatus, 'incompatible_units');
  assert.equal(mixed.metrics.coreToEspace.amount, null);
  assert.equal(tokenAssets([{...first, decimals: 0}], effective)[0].metrics.netToEspace?.display, first.amountRaw);
});

test('known endpoint union, repeated dates, unknown origins and CFX mapped roles follow only common coverage', () => {
  const row = {event_name: 'Call' as const, source_address: '0x' + 'c'.repeat(40), destination_address: address,
    event_timestamp: '86399', origin: null, reference: null, data_version: null, tx_hash: hash, block_hash: hash,
    epoch: '100', log_index: '0', tx_log_index: '0'};
  const unknown = cfxEndpoint(row);
  assert.equal(unknown.source, null);
  const forward = cfxEndpoint({...row, origin: source});
  const reverse = cfxEndpoint({...row, event_name: 'Withdraw', source_address: address, event_timestamp: '86400'});
  assert.equal(reverse.source, destination);
  const endpoints = [first, second, unknown, forward, reverse, {...first, timestamp: '86400'}];
  assert.deepEqual(activity(endpoints, effective), {sources: '2', destinations: '2', participants: '2',
    unknownSourceEvents: '1', unknownDestinationEvents: '0',
    cfxRoles: {coreInitiators: '1', forwardMappedSenders: '1', reverseMappedSenders: '1'}});
  assert.equal(activity(endpoints, [{from: 86400n * NS, to: 86401n * NS}])?.unknownSourceEvents, '0');
  assert.equal(activity(endpoints, []), null);
});

test('HTTP and OpenAPI distinguish unavailable CFX, partial Token, zero activity, gaps and invalid queries', async context => {
  const pool = {connect: async () => ({release() {}, async query(sql: string) {
    if (sql.includes('min(f.event_timestamp)')) return {rows: [{first: null, last: null}]};
    if (sql.includes('SELECT utc_to, end_epoch')) return {rows: [{utc_to: '86401', end_epoch: '102'}]};
    if (sql.includes('FROM analytics.token_window')) return {rows: [
      {utc_from: '86399', utc_to: '86401', status: 'verified', reference: 'synthetic', data_version: 'a'.repeat(64), facts: [first, second]},
      {utc_from: '86401', utc_to: '86402', status: 'invalidated', facts: [second]},
    ]};
    return {rows: []};
  }})} as unknown as Pick<pg.Pool, 'connect'>;
  const app = buildApp(async () => {}, {tokens: new TokenAnalyticsService(pool), crossSpaceUsers: new CrossSpaceUserService(pool)});
  context.after(() => app.close());
  const document = await SwaggerParser.validate((await app.inject('/openapi.json')).json());
  for (const path of ['/v1/cross-space/tokens/summary', '/v1/cross-space/users/summary']) {
    const operation = document.paths![path]!.get!;
    const validate = new Ajv({validateFormats: false}).compile((operation.responses['200'] as {content: Record<string, {schema: object}>}).content['application/json'].schema);
    const query = '?from=1970-01-01T23:59:59.1Z&to=1970-01-02T00:00:02Z';
    const response = await app.inject(path + query);
    assert.equal(response.statusCode, 200);
    assert.ok(validate(response.json()), JSON.stringify(validate.errors));
    const body = response.json();
    assert.equal((await app.inject(path + query + '&extra=1')).statusCode, 400);
    if (path.includes('tokens')) {
      assert.equal(body.status, 'partial');
      assert.equal(body.assets[0].metrics.coreToEspace.count, '0');
      assert.equal(body.assets[0].metrics.espaceToCore.count, '1');
      assert.equal(body.quality.gaps[0].reason, 'verification_invalidated');
      const empty = await app.inject(path + '?from=1970-01-02T00:00:00.1Z&to=1970-01-02T00:00:01Z');
      assert.deepEqual(empty.json().assets, []);
      const outside = await app.inject(path + '?from=1970-01-02T00:00:01Z&to=1970-01-02T00:00:02Z');
      assert.equal(outside.json().assets, null);
    } else {
      assert.equal(body.cfx.status, 'unavailable');
      assert.equal(body.tokens.metrics.participants, '2');
      assert.equal(body.combined.metrics, null);
    }
  }
});
