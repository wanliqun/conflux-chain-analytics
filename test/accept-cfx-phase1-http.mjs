import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import SwaggerParser from '@apidevtools/swagger-parser';
import Ajv from 'ajv';
import addFormats from 'ajv-formats';

const directory = process.argv[2];
const load = file => JSON.parse(readFileSync(`${directory}/${file}.json`, 'utf8'));
const route = '/v1/cross-space/cfx/summary';
const endpoint = 'http://http:3000';
const document = await (await fetch(`${endpoint}/openapi.json`)).json();
const parsed = await SwaggerParser.validate(structuredClone(document));
assert.equal(parsed.openapi, '3.0.3');
assert.equal(parsed.paths[route].get.operationId, 'getCrossSpaceCfxSummary');
const ajv = addFormats(new Ajv({allErrors: true}));
const validate = Object.fromEntries(Object.entries(parsed.paths[route].get.responses).map(([code, response]) =>
  [code, ajv.compile(response.content['application/json'].schema)]));
const evidence = {};

async function query(name, from, to, status = 200) {
  const response = await fetch(`${endpoint}${route}?${new URLSearchParams({from, to})}`);
  assert.equal(response.status, status);
  const body = await response.json();
  assert.ok(validate[status](body), JSON.stringify(validate[status].errors));
  evidence[name] = {status, body};
  return body;
}

if (process.env.CCA_HTTP_UNAVAILABLE === '1') {
  assert.equal((await query('dbUnavailable', '2026-12-08T07:56:01Z', '2026-12-08T08:00:49Z', 503)).error.code, 'unavailable');
  evidence.health = (await fetch(`${endpoint}/healthz`)).status;
  evidence.readiness = (await fetch(`${endpoint}/readyz`)).status;
  assert.equal(evidence.health, 200);
  assert.equal(evidence.readiness, 503);
  console.log(JSON.stringify(evidence));
} else if (process.env.CCA_HTTP_INCREMENT === '1') {
  const from = '2026-12-08T07:56:01Z';
  const middle = '2026-12-08T08:00:49Z';
  const to = '2026-12-08T08:02:28Z';
  const archived = load('increment-core-reconciliation');
  const fixed = load('core-reconciliation');
  const registered = load('increment-registered');
  const run = load('increment-run');
  for (const response of [run.beforeAdjacentReview, run.adjacentUnavailable]) {
    assert.ok(validate[200](response), JSON.stringify(validate[200].errors));
  }
  const adjacent = await query('adjacent', middle, to);
  const union = await query('union', from, to);
  for (const [response, facts, start] of [[adjacent, archived.facts, middle], [union, [...fixed.facts, ...archived.facts], from]]) {
    assert.equal(response.status, 'complete');
    assert.deepEqual(response.quality.effective, [{from: start, to}]);
    assert.deepEqual(response.quality.gaps, []);
    assert.deepEqual(response.quality.resolution, {unresolvedEpochs: [], unknown: false});
    assert.equal(response.quality.freshness.indexedThrough.lastEpoch, '162118193');
    assert.equal(response.quality.freshness.indexedThrough.timestamp, '2026-12-08T08:02:26Z');
    assert.equal(response.quality.freshness.verifiedThrough.timestamp, to);
    assert.equal(response.quality.verification.at(-1).dataVersion, registered.dataVersion);
    assert.equal(response.quality.verification.at(-1).reference, registered.reference);
    const call = facts.filter(row => row.event_name === 'Call');
    const withdraw = facts.filter(row => row.event_name === 'Withdraw');
    const sum = rows => rows.reduce((total, row) => total + BigInt(row.amount_drip), 0n);
    const {coreToEspace, espaceToCore, netToEspace} = response.metrics;
    assert.deepEqual([coreToEspace.amount.raw, coreToEspace.count, espaceToCore.amount.raw, espaceToCore.count, netToEspace.raw],
      [String(sum(call)), String(call.length), String(sum(withdraw)), String(withdraw.length), String(sum(call) - sum(withdraw))]);
    assert.deepEqual(response.daily, [{day: '2026-12-08', effective: [{from: start, to}], coreToEspace, espaceToCore, netToEspace}]);
    assert.deepEqual(response.samples.map(sample => `${sample.transactionHash}:${sample.logIndex}:${sample.amount.raw}`).sort(),
      facts.map(fact => `${fact.tx_hash}:${fact.log_index}:${fact.amount_drip}`).sort());
  }
  assert.equal(adjacent.quality.verification.length, 1);
  assert.equal(union.quality.verification.length, 2);
  console.log(JSON.stringify(evidence));
} else {
  const from = '2026-12-08T07:56:01Z';
  const to = '2026-12-08T08:00:49Z';
  const before = load('before-review');
  assert.ok(validate[200](before), JSON.stringify(validate[200].errors));
  assert.equal(before.status, 'unavailable');
  assert.equal(before.metrics, null);
  assert.equal(before.quality.freshness.verifiedThrough, null);
  const registered = load('registered');
  const result = await query('complete', from, to);
  assert.equal(result.status, 'complete');
  assert.deepEqual(result.quality.effective, [{from, to}]);
  assert.deepEqual(result.quality.gaps, []);
  assert.deepEqual(result.quality.resolution, {unresolvedEpochs: [], unknown: false});
  assert.deepEqual(result.quality.verification, [{from, to, reference: registered.reference, dataVersion: registered.dataVersion}]);
  assert.equal(result.quality.freshness.indexedThrough.lastEpoch, '162118161');
  assert.equal(result.quality.freshness.verifiedThrough.timestamp, to);
  assert.deepEqual(result.quality.observedTimeRange, {min: from, max: '2026-12-08T08:00:48Z'});
  const {coreToEspace, espaceToCore, netToEspace} = result.metrics;
  assert.deepEqual([coreToEspace.amount.raw, coreToEspace.count, espaceToCore.amount.raw, espaceToCore.count, netToEspace.raw],
    ['50000000000000000000', '1', '599999580000000000000', '1', '-549999580000000000000']);
  assert.deepEqual(result.daily, [{day: '2026-12-08', effective: [{from, to}], coreToEspace, espaceToCore, netToEspace}]);
  const independent = load('core-reconciliation');
  const rpc = JSON.parse(gunzipSync(readFileSync(`${directory}/core-rpc.json.gz`)));
  assert.equal(result.samples.length, independent.facts.length);
  evidence.receiptTrace = result.samples.map(sample => {
    const fact = independent.facts.find(row => row.block_hash === sample.blockHash && row.log_index === sample.logIndex);
    assert.ok(fact);
    assert.deepEqual([sample.transactionHash, sample.transactionLogIndex, sample.epoch, sample.event, sample.amount.raw, sample.pivotHash],
      [fact.tx_hash, fact.tx_log_index, fact.epoch, fact.event_name, fact.amount_drip, fact.pivot_hash]);
    const entry = rpc.find(row => row.request.method === 'cfx_getTransactionReceipt' && row.request.params[0] === sample.transactionHash);
    const receipt = entry.response.result;
    const log = receipt.logs[Number(sample.transactionLogIndex)];
    assert.equal(receipt.transactionHash, sample.transactionHash);
    assert.equal(receipt.blockHash, sample.blockHash);
    assert.equal(receipt.outcomeStatus, '0x0');
    assert.equal(BigInt(log.data.slice(0, 66)).toString(), sample.amount.raw);
    const position = independent.receiptPositions.find(row => row.blockHash === sample.blockHash && BigInt(row.logIndex) === BigInt(sample.logIndex));
    assert.ok(position);
    return {sample, requestId: entry.request.id, outcomeStatus: receipt.outcomeStatus, log, position};
  });
  const zero = await query('zeroActivity', '2026-12-08T07:56:02Z', '2026-12-08T08:00:48Z');
  assert.equal(zero.status, 'complete');
  assert.equal(zero.metrics.coreToEspace.count, '0');
  assert.equal(zero.metrics.espaceToCore.count, '0');
  assert.equal(zero.metrics.netToEspace.raw, '0');
  assert.equal(zero.quality.observedTimeRange, null);
  const partial = await query('partial', '2026-12-08T07:56:00Z', to);
  assert.equal(partial.status, 'partial');
  assert.deepEqual(partial.metrics, result.metrics);
  assert.deepEqual(partial.quality.effective, [{from, to}]);
  const unavailable = await query('unavailable', '2026-12-08T07:55:59Z', from);
  assert.equal(unavailable.status, 'unavailable');
  assert.equal(unavailable.metrics, null);
  assert.deepEqual(unavailable.quality.freshness.verifiedThrough, result.quality.freshness.verifiedThrough);
  await query('invalid', to, from, 400);
  evidence.unimplementedProtocolHttpStatus = (await fetch(`${endpoint}/v1/meson/summary`)).status;
  assert.equal(evidence.unimplementedProtocolHttpStatus, 404);
  console.log(JSON.stringify({beforeReview: before, registered, evidence, openapi: document}));
}
