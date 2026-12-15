import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import SwaggerParser from '@apidevtools/swagger-parser';
import Ajv from 'ajv';
import addFormats from 'ajv-formats';
import pg from 'pg';
import {buildApp} from '../dist/src/app.js';
import {MesonAnalyticsService} from '../dist/src/meson/service.js';

const ledger = gunzipSync(readFileSync(new URL('../docs/phases/02-core-analytics-mvp/iterations/07-meson-single-asset/meson-full7-rpc.jsonl.gz', import.meta.url)));
assert.equal(createHash('sha256').update(ledger).digest('hex'), '032b00e7e6ac06806ae2666c37b1ab1826360bac1a0983fa3f8be5601045dde4');
const records = ledger.toString().trim().split('\n').map(JSON.parse);
const proxy = '0x25ab3efd52e6470681ce037cd546dc60726948d3';
const pod = '0xdd3d867db5ca13e5f055dd4484648fdddf3248eb';
const usdt0 = '0xaf37e8b6c9ed7f6318979f56fc287d76c30847ff';
const released = '0xfa628b578e095243f0544bfad9255f49d79d03a5bbf6c85875d05a215e247ad2';
const executed = '0x8d92c805c252261fcfff21ee60740eb8a38922469a7e6ee396976d57c22fc1c9';
const transfer = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const blocks = new Map(records.filter(row => row.method === 'eth_getBlockByNumber' && row.result)
  .map(({result}) => [result.hash, result]));
const receipts = records.filter(row => row.method === 'eth_getTransactionReceipt').map(row => row.result);
assert.equal(new Set(receipts.map(entry => entry.transactionHash)).size, 209);
const facts = receipts.map(receipt => {
  assert.equal(receipt.status, '0x1');
  const block = blocks.get(receipt.blockHash);
  assert.equal(block.transactions[Number(receipt.transactionIndex)], receipt.transactionHash);
  const completions = receipt.logs.filter(log => log.address === proxy && [released, executed].includes(log.topics[0]));
  const transfers = receipt.logs.filter(log => log.topics[0] === transfer);
  assert.equal(completions.length, 1);
  assert.equal(transfers.length, 1);
  const [event] = completions, [flow] = transfers;
  const direction = event.topics[0] === released ? 'inbound' : 'outbound';
  const [sender, recipient] = flow.topics.slice(1).map(word => `0x${word.slice(-40)}`);
  assert.equal(direction === 'inbound' ? sender : recipient, proxy);
  const encoded = Buffer.from(event.topics[1].slice(2), 'hex');
  assert.equal(encoded[0], 1);
  const index = direction === 'inbound' ? encoded[28] : encoded[31];
  const mapping = records.find(row => row.method === 'eth_call' && row.result && row.params[1] === block.number &&
    row.params[0].to === proxy && row.params[0].data === `0xff378719${index.toString(16).padStart(64, '0')}`);
  assert.equal(`0x${mapping.result.slice(-40)}`, flow.address);
  const gross = BigInt(encoded.readUIntBE(1, 5));
  if (flow.address === pod) assert.equal(gross, BigInt(flow.data));
  const chain = `0x${encoded.subarray(direction === 'inbound' ? 29 : 26, direction === 'inbound' ? 31 : 28).toString('hex')}`;
  return {asset: flow.address, direction, gross, chain, tx: receipt.transactionHash, local: direction === 'inbound' ? recipient : sender,
    day: new Date(Number(block.timestamp) * 1000).toISOString().slice(0, 10)};
});
assert.equal(facts.filter(fact => fact.asset === pod).length, 155);
assert.equal(facts.filter(fact => fact.asset === usdt0).length, 54);

function expected(rows) {
  const unique = group => new Set(group.map(fact => fact.local)).size.toString();
  const directions = ['inbound', 'outbound'].map(direction => {
    const group = rows.filter(fact => fact.direction === direction);
    return {direction, count: group.length.toString(), users: unique(group),
      encoded: group.reduce((sum, fact) => sum + fact.gross, 0n).toString()};
  });
  return {users: unique(rows), directions};
}

const pool = new pg.Pool({connectionString: process.env.DATABASE_URL});
const app = buildApp(() => pool.query('SELECT 1'), {meson: new MesonAnalyticsService(pool)});
const path = '/v1/cross-chain/meson/summary';
const from = '2026-12-03T00:00:00Z', to = '2026-12-10T00:00:00Z';
try {
  const origin = await app.listen({host: '127.0.0.1', port: 0});
  const api = await SwaggerParser.validate(await (await fetch(origin + '/openapi.json')).json());
  const ajv = addFormats(new Ajv({strict: false}));
  const validate = ajv.compile(api.paths[path].get.responses['200'].content['application/json'].schema);
  async function summary(start, end) {
    const response = await fetch(`${origin}${path}?${new URLSearchParams({from: start, to: end})}`);
    assert.equal(response.status, 200);
    const result = await response.json();
    assert.ok(validate(result), ajv.errorsText(validate.errors));
    return result;
  }
  const result = await summary(from, to);
  const rows = facts.filter(fact => fact.asset === pod);
  const period = expected(rows);
  assert.equal(result.status, 'complete');
  assert.deepEqual(result.users, {participants: period.users, recipients: period.directions[0].users,
    payers: period.directions[1].users, unknownRecipientOperations: '0', unknownPayerOperations: '0'});
  assert.equal(result.daily.length, 7);
  for (const [index, bucket] of result.daily.entries()) {
    const day = new Date(Date.parse(from) + index * 86400000).toISOString().slice(0, 10);
    assert.equal(bucket.day, day);
    for (const group of expected(rows.filter(fact => fact.day === day)).directions) {
      assert.equal(bucket[group.direction].count, group.count);
      assert.equal(bucket[group.direction].encodedGross.raw, group.encoded);
    }
  }
  for (const metric of result.metrics) {
    assert.equal(result.daily.reduce((sum, day) => sum + BigInt(day[metric.direction].encodedGross.raw), 0n).toString(), metric.encodedGross.raw);
  }
  const zero = await summary(from, '2026-12-03T00:00:01Z');
  assert.equal(zero.users.participants, '0');
  assert.equal(zero.daily[0].inbound.count, '0');
  const clipped = await summary('2026-12-02T23:59:59Z', '2026-12-03T00:00:01Z');
  assert.equal(clipped.status, 'partial');
  assert.deepEqual(clipped.daily, zero.daily);
  const missing = await summary(to, '2026-12-10T00:00:01Z');
  assert.equal(missing.status, 'unavailable');
  assert.equal(missing.users, null);
  assert.equal(missing.daily, null);
  const assetPath = '/v1/cross-chain/meson/assets/summary';
  const assetSchema = ajv.compile(api.paths[assetPath].get.responses['200'].content['application/json'].schema);
  const getAsset = query => fetch(`${origin}${assetPath}?${new URLSearchParams({from, to, ...query})}`);
  for (const query of [{}, {asset: 'USDT0'}, {asset: '0x' + '1'.repeat(40)}]) assert.equal((await getAsset(query)).status, 400);
  const legacy = await (await getAsset({asset: pod})).json();
  assert.deepEqual(legacy.metrics, result.metrics);
  assert.deepEqual(legacy.daily, result.daily);
  const stable = await (await getAsset({asset: usdt0})).json();
  assert.ok(assetSchema(stable), ajv.errorsText(assetSchema.errors));
  const stableRows = facts.filter(fact => fact.asset === usdt0);
  const stablePeriod = expected(stableRows);
  assert.equal(stable.asset.address, usdt0);
  assert.equal(stable.asset.symbol, 'USDT0');
  const verified = process.env.CCA_MESON_USDT0_IMPLEMENTATION === '0xe7cd86e13ac4309349f30b3435a9d337750fc82d';
  assert.equal(stable.status, verified ? 'complete' : 'partial');
  assert.equal(stable.quality.resolution.unresolvedAmountCount, verified ? '0' : '54');
  assert.equal(stable.quality.coverage.gaps.length, 0);
  assert.equal(stable.quality.verification.segments.length, 23);
  assert.deepEqual(stable.users, {participants: stablePeriod.users, recipients: stablePeriod.directions[0].users,
    payers: stablePeriod.directions[1].users, unknownRecipientOperations: '0', unknownPayerOperations: '0'});
  assert.equal(stable.daily.length, 7);
  for (const [index, metric] of stable.metrics.entries()) {
    const group = stablePeriod.directions[index];
    assert.equal(metric.direction, group.direction);
    assert.equal(metric.count, group.count);
    assert.equal(metric.amountUnresolved, verified ? '0' : group.count);
    if (verified) {
      assert.equal(metric.encodedGross.raw, group.encoded);
      assert.equal(metric.encodedGross.display, group.direction === 'inbound' ? '50581.176161' : '56812.405826');
    } else assert.equal(metric.encodedGross, null);
    const operations = stableRows.filter(fact => fact.direction === group.direction);
    assert.equal(metric.counterparties.length, new Set(operations.map(fact => fact.chain)).size);
    for (const counterparty of metric.counterparties) {
      assert.equal(counterparty.count, String(operations.filter(fact => fact.chain === counterparty.chain).length));
      if (verified) assert.equal(counterparty.encodedGross.raw, operations.filter(fact => fact.chain === counterparty.chain)
        .reduce((sum, fact) => sum + fact.gross, 0n).toString());
      else assert.equal(counterparty.encodedGross, null);
    }
    for (const bucket of stable.daily) {
      const count = operations.filter(fact => fact.day === bucket.day).length;
      assert.equal(bucket[group.direction].count, String(count));
      assert.equal(bucket[group.direction].amountUnresolved, verified ? '0' : String(count));
      if (verified) assert.equal(bucket[group.direction].encodedGross.raw, operations.filter(fact => fact.day === bucket.day)
        .reduce((sum, fact) => sum + fact.gross, 0n).toString());
      else if (count) assert.equal(bucket[group.direction].encodedGross, null);
      else assert.equal(bucket[group.direction].encodedGross.raw, '0');
    }
  }
  assert.ok(stable.samples.length > 0);
  for (const sample of stable.samples) {
    assert.ok(stableRows.some(fact => fact.tx === sample.transactionHash && fact.direction === sample.direction));
    if (verified) assert.equal(sample.encodedGross.raw, stableRows.find(fact => fact.tx === sample.transactionHash).gross.toString());
    else assert.equal(sample.encodedGross, null);
  }
  console.log(JSON.stringify({verifiedDays: result.daily.length, pod: period, usdt0: stablePeriod, usdt0Amounts: verified ? 'verified' : 'unverified'}));
} finally {
  await app.close();
  await pool.end();
}
