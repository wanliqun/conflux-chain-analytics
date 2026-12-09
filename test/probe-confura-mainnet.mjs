// Run with Node 24 from the repo root after building dist/.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { FinalizedCore } from '../dist/src/confura/core.js';
import { CfxPagePreparer } from '../dist/src/crossspace/prepare-page.js';

const endpoint = process.env.CCA_CONFURA_ENDPOINT;
if (!endpoint) throw new Error('CCA_CONFURA_ENDPOINT is required');
const archive = gunzipSync(readFileSync('docs/research/crossspace-cfx/i01-t02-mainnet-rpc.jsonl.gz')).toString();
const capture = archive.trim().split('\n').map(line => JSON.parse(line))
  .find(row => JSON.parse(row.request_body).id === 'window-large');
const expected = JSON.parse(capture.response_body).result.logs;
const first = 0x9a9b9acn;
const last = 0x9a9ba11n;

// Keep the probe bounded even if the remote pagination or retries misbehave.
const methods = {};
let requests = 0;
const meter = async (url, init) => {
  if (requests >= 60) throw new Error('probe request budget exhausted');
  requests++;
  const { method } = JSON.parse(init.body);
  methods[method] = (methods[method] ?? 0) + 1;
  return fetch(url, init);
};

const started = performance.now();
const core = await FinalizedCore.connect(endpoint, meter);
const preScan = requests;
const beforePivot = methods.cfx_getBlockByEpochNumber;
const preparer = new CfxPagePreparer(core);
const pages = [];
for await (const page of core.scan(first, last, 17)) pages.push(await preparer.prepare(page));
const scanRequests = requests - preScan;
const scanPivotRequests = methods.cfx_getBlockByEpochNumber - beforePivot;
const logs = pages.flatMap(page => page.logs);
assert.deepEqual(logs, expected);
assert.equal(pages.at(-1).upperPivot.hash, '0xeaffc3fa0b42f0592605a9381358eaca59169fcd03bd7f45d3c96b048787dafd');
const facts = pages.flatMap(({events}) => events.flatMap(event => {
  if (event.state !== 'resolved') return [];
  const {raw, fact} = event;
  return [{ event: fact.name, drip: fact.amount.toString(), epoch: raw.epochNumber, pivotTime: fact.pivot.timestamp.toString() }];
}));
const prior = JSON.parse(readFileSync('docs/phases/01-foundation-vertical-slice/iterations/03-cfx-indexing/mainnet-probe.json', 'utf8'));
assert.deepEqual(facts, prior.facts);
const beforeBounds = requests;
// The captured neighboring pivots bracket the time window; one extra epoch after the scan closes it.
const bounds = await core.utcBounds(first, last + 1n, 0x6b17b811n, 0x6b17b931n);
assert.equal(bounds.kind, 'bounded');
assert.deepEqual([bounds.from.epoch, bounds.to.epoch], [first, last + 1n]);

console.log(JSON.stringify({
  observedAt: new Date().toISOString(),
  finalized: core.finalizedEpoch,
  first, last, upperPivot: pages.at(-1).upperPivot.hash,
  pageSizes: pages.map(page => page.logs.length),
  distinctEventEpochs: new Set(logs.map(log => log.epochNumber)).size,
  facts,
  scanRequests,
  scanPivotRequests,
  utcBoundaryRequests: requests - beforeBounds,
  utcBounds: bounds,
  methods, requests,
  elapsedMs: Math.round(performance.now() - started),
}, (_key, value) => typeof value === 'bigint' ? '0x' + value.toString(16) : value, 2));
