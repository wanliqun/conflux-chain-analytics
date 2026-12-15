import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {gunzipSync, gzipSync} from 'node:zlib';
import SwaggerParser from '@apidevtools/swagger-parser';
import Ajv from 'ajv';
import addFormats from 'ajv-formats';
import pg from 'pg';
import {buildApp} from '../dist/src/app.js';
import {OFT, USDT0} from '../dist/src/oft/decoder.js';
import {OftAnalyticsService, storeOftWindow} from '../dist/src/oft/service.js';
import {registerPlasmaReview} from '../dist/src/oft/plasma.js';
import {canonicalJson, digest} from '../dist/src/oft/window.js';
import {collectSegment, replaySegment} from '../dist/src/oft/segment.js';
import {nextGap, publishSegment, requireSeed} from '../dist/src/oft/checkpoint.js';
import {replayWitness} from '../dist/src/meson/live-rpc.js';

const read = name => gunzipSync(readFileSync(new URL(`../docs/phases/03-delivery/${name}.gz`, import.meta.url))).toString();
const ledger = read('plasma-rpc.jsonl');
const scan = read('plasma-scan.json');
const peer = '0x00000000000000000000000002ca37966753bdddf11216b73b16c1de756a7cf9';
const version = 'c014d512a0702771efb66718ffd120c5025d45bdb9f9053033ae12b318a1bd44';
const evidence = digest(canonicalJson({rpc: digest(ledger), scan: digest(scan), peer, chainId: '9745', eid: 30383, version}));
assert.equal(digest(ledger), '42567cf348d791173c0dfdcbebe9a6afc7950e4d481ee8379d03473352c44742');
assert.equal(digest(scan), 'f37d297685e975aea0601c267c73707c571382000cdfdcfb1b00ee4d6b381c3d');
const directory = mkdtempSync(join(tmpdir(), 'cca-plasma-'));
const ledgerPath = join(directory, 'ledger.jsonl');
let replay;
try {
  writeFileSync(ledgerPath, ledger);
  replay = JSON.parse(execFileSync(process.execPath, ['dist/src/oft/replay.js', ledgerPath, '162170300', '162170426', '--proof'],
    {encoding: 'utf8'}));
} finally {
  rmSync(directory, {recursive: true, force: true});
}
assert.equal(replay.version, version);
assert.equal(replay.proof.status, 'candidate_only');
const rows = ledger.trim().split('\n').map(JSON.parse);
const fixed = await collectSegment(replayWitness(rows), 162170300n, 162170426n);
assert.equal((await replaySegment(fixed)).version, version);
for (const change of ['peer', 'upgrade', 'amount']) {
  const damaged = structuredClone(fixed);
  for (const record of damaged.records) {
    const {method, params, result} = record;
    if (change === 'upgrade' && method === 'eth_getLogs' && params[0].address === USDT0) result.push({});
    if (change === 'peer' && method === 'eth_call' && params[0].data.startsWith('0xbb')) {
      record.result = `0x${'1'.repeat(64)}`;
    }
    if (change === 'amount' && method === 'eth_getTransactionReceipt') {
      result.logs.find(log => log.address === USDT0).data = `0x${'0'.repeat(64)}`;
    }
  }
  await assert.rejects(replaySegment(damaged), /missing|upgrade/);
}

async function adjacent(broken = false) {
  const previous = rows.find(row => row.params[0] === '0x9aa8639').result;
  const first = structuredClone(rows.find(row => row.params[0] === '0x9aa863a').result);
  if (broken) first.hash = `0x${'1'.repeat(64)}`;
  const next = {...first, number: '0x9aa863b', parentHash: first.hash, hash: `0x${'2'.repeat(64)}`, timestamp: '0x6b1a6e52'};
  const sameSecond = {...next, number: '0x9aa863c', parentHash: next.hash, hash: `0x${'3'.repeat(64)}`};
  const source = replayWitness(rows);
  return collectSegment({async read(method, params) {
    if (method === 'eth_getLogs') return [];
    if (method === 'eth_getBlockByNumber') {
      const block = [previous, first, next, sameSecond].find(item => item.number === params[0]);
      if (block) return block;
    }
    if (params.at(-1) === first.number) return source.read(method, [params[0], ...params.slice(1, -1), previous.number]);
    return source.read(method, params);
  }}, 162170426n, 162170428n);
}
for (const address of [OFT, USDT0]) {
  const changes = rows.find(row => row.method === 'eth_getLogs' && row.params[0].address === address &&
    row.params[0].topics[0][0] === '0xbc7cd75a20ee27fd9adebab32041f755214dbc6bffa90cc0225b39da2e5c2d3b');
  assert.equal(changes.params[0].topics[0][1], '0x238399d427b947898edb290f5ff0f9109849b1c3ba196a42e35f00c50a54b98b');
  assert.equal(changes.params[0].fromBlock, '0x9aa85bc');
  assert.equal(changes.params[0].toBlock, '0x9aa8639');
  assert.deepEqual(changes.result, []);
}
const samples = replay.proof.samples;
assert.deepEqual(samples.map(sample => sample.direction), ['inbound', 'outbound']);
for (const sample of samples) {
  const inbound = sample.direction === 'inbound';
  const message = JSON.parse(scan).find(row => row.guid === sample.guid);
  const {srcEid, dstEid, sender, receiver} = message.pathway;
  assert.deepEqual([srcEid, dstEid], inbound ? [30383, 30212] : [30212, 30383]);
  assert.equal((inbound ? sender : receiver).chain, 'plasma');
  assert.equal((inbound ? sender : receiver).address, `0x${peer.slice(-40)}`);
  assert.equal((inbound ? receiver : sender).address, OFT);
  assert.equal(sample.peer, peer);
  assert.equal(sample.counterpartyEid, 30383);
  const local = inbound ? message.destination : message.source;
  assert.deepEqual([sample.transactionHash, sample.blockHash, sample.blockNumber], [local.txHash, local.blockHash, String(local.blockNumber)]);
  const receipt = rows.find(row => row.method === 'eth_getTransactionReceipt' && row.params[0] === local.txHash).result;
  const transfers = receipt.logs.filter(log => log.address === USDT0 &&
    log.topics[0] === '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef');
  assert.equal(transfers.length, 1);
  const [transfer] = transfers;
  assert.equal(BigInt(transfer.topics[inbound ? 1 : 2]), 0n);
  assert.equal(BigInt(transfer.topics[inbound ? 2 : 1]), BigInt(sample.account));
  assert.equal(BigInt(transfer.data).toString(), sample.amountLD);
  assert.equal(BigInt(transfer.data), BigInt(`0x${message.source.payload.slice(66, 82)}`));
}

function local(key, role) {
  const url = new URL(process.env[key]);
  assert.deepEqual([url.hostname, url.username, url.pathname, url.search], ['127.0.0.1', role, '/analytics', '']);
  assert.equal(url.host, new URL(process.env.DATABASE_URL).host);
  return {connectionString: url.href};
}
const http = new pg.Pool(local('DATABASE_URL', 'analytics_http'));
const writer = new pg.Client(local('CCA_INDEXER_DATABASE_URL', 'analytics_indexer'));
const reviewer = new pg.Client(local('CCA_OFT_VERIFIER_DATABASE_URL',
  process.env.CCA_OFT_TEST_REVIEW_ROLE === 'analytics_oft_review' ? 'analytics_oft_review' : 'analytics_migrator'));
const app = buildApp(() => http.query('SELECT 1'), {oft: new OftAnalyticsService(http)});
try {
  await writer.connect();
  await reviewer.connect();
  assert.equal((await writer.query('SELECT 1 FROM analytics.oft_window LIMIT 1')).rowCount, 0, 'requires an empty OFT database');
  const origin = await app.listen({host: '127.0.0.1', port: 0});
  const path = '/v1/cross-chain/usdt0/summary';
  const api = await SwaggerParser.validate(await (await fetch(origin + '/openapi.json')).json());
  const validate = addFormats(new Ajv({strict: false})).compile(api.paths[path].get.responses['200'].content['application/json'].schema);
  const from = '2026-12-10T09:11:50Z', to = '2026-12-10T09:18:09Z';
  async function query(start = from, end = to) {
    const response = await fetch(`${origin}${path}?from=${start}&to=${end}`);
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.ok(validate(body), JSON.stringify(validate.errors));
    return body;
  }
  await assert.rejects(registerPlasmaReview(reviewer, 'inbound', evidence), /missing or overlapping/);
  assert.equal(await storeOftWindow(writer, replay.window), version);
  await assert.rejects(requireSeed(reviewer), /missing/);
  await assert.rejects(registerPlasmaReview(reviewer, 'inbound', '0'.repeat(64)), /unrecognized/);
  assert.equal((await query()).reason, 'no_verified_route');
  for (const sample of samples) {
    await registerPlasmaReview(reviewer, sample.direction, evidence);
    await registerPlasmaReview(reviewer, sample.direction, evidence);
    if (sample.direction === 'inbound') assert.deepEqual((await query()).routes.map(route => route.direction), ['inbound']);
  }
  assert.equal(await storeOftWindow(writer, replay.window), version);
  const result = await query();
  const seeded = JSON.parse(execFileSync(process.execPath, ['dist/src/oft/seed.js', 'docs/phases/03-delivery'],
    {env: {DATABASE_URL: process.env.CCA_INDEXER_DATABASE_URL, CCA_OFT_VERIFIER_DATABASE_URL: process.env.CCA_OFT_VERIFIER_DATABASE_URL}, encoding: 'utf8'}));
  assert.deepEqual(seeded, {version, evidence});
  assert.equal(result.status, 'complete');
  assert.equal(result.routes.length, 2);
  for (const sample of samples) {
    const route = result.routes.find(item => item.direction === sample.direction);
    assert.equal(route.counterpartyChainId, '9745');
    assert.equal(route.counterpartyEid, 30383);
    assert.equal(route.peer, peer);
    assert.equal(route.metrics.count, '1');
    assert.equal(route.metrics.amount.raw, sample.amountLD);
    assert.equal(route.metrics.amount.display, sample.direction === 'inbound' ? '499.998' : '500.54');
    assert.equal(route.samples[0].transactionHash, sample.transactionHash);
    assert.deepEqual(route.quality.verification, [{from, to, dataVersion: version, evidence}]);
  }
  assert.equal((await query('2026-12-10T09:11:49Z')).status, 'partial');
  const outside = await query(to, '2026-12-10T09:18:10Z');
  assert.equal(outside.status, 'unavailable');
  assert.ok(outside.routes.every(route => route.metrics === null));
  await requireSeed(reviewer);
  assert.deepEqual(await nextGap(reviewer, 162170299n), {first: 162170299n, limit: 162170300n});
  assert.equal((await nextGap(reviewer, 162170300n)).first, 162170426n);
  await assert.rejects(publishSegment(writer, reviewer, await adjacent(true)), /disconnected/);
  const segment = await adjacent();
  assert.equal(segment.end, '162170427');
  const verified = await replaySegment(segment);
  assert.notEqual(verified.evidence, evidence);
  await storeOftWindow(writer, verified.window);
  await assert.rejects(nextGap(reviewer, 162170300n), /unreviewed/);
  const state = mkdtempSync(join(tmpdir(), 'oft-restart-'));
  try {
    const archive = gzipSync(canonicalJson(segment));
    writeFileSync(join(state, `${verified.evidence}.json.gz`), archive);
    writeFileSync(join(state, 'pending.json.gz'), archive);
    const env = {DATABASE_URL: process.env.CCA_INDEXER_DATABASE_URL, CCA_OFT_VERIFIER_DATABASE_URL: process.env.CCA_OFT_VERIFIER_DATABASE_URL,
      CCA_OFT_START_BLOCK: '162170300', CCA_OFT_END_BLOCK: segment.end, CCA_OFT_DIRECTORY: state,
      CCA_OFT_MAX_REQUESTS: '1', CCA_OFT_RUNTIME_MS: '5000'};
    const sync = mode => execFileSync(process.execPath, ['dist/src/oft/sync.js', mode], {env, encoding: 'utf8'});
    sync('init');
    assert.equal(JSON.parse(sync('run')).requests, 0);
    assert.equal(sync('run'), '');
  } finally { rmSync(state, {recursive: true, force: true}); }
  await publishSegment(writer, reviewer, segment);
  assert.equal((await nextGap(reviewer, 162170300n)).first, 162170427n);
  const extended = await query(from, '2026-12-10T09:18:10Z');
  assert.equal(extended.status, 'complete');
  assert.ok(extended.routes.every(route => route.metrics.count === '1' && route.quality.verification.length === 2));
  await storeOftWindow(writer, {...replay.window, events: []});
  await assert.rejects(registerPlasmaReview(reviewer, 'outbound', evidence), /overlapping/);
  assert.equal((await query()).status, 'unavailable');
  console.log({version, evidence, metrics: result.routes.map(route => route.metrics.amount)});
} finally {
  await app.close();
  await Promise.all([http.end(), writer.end(), reviewer.end()]);
}
