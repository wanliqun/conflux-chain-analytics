import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { checkOftProof } from '../src/oft/proof.js';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import SwaggerParser from '@apidevtools/swagger-parser';
import { buildApp } from '../src/app.js';
import { decodeOft, OFT, RECEIVED, SENT, uniqueOftLogs, USDT0, type OftLog } from '../src/oft/decoder.js';
import { summarizeOft, type Review } from '../src/oft/service.js';
import { canonicalJson, collectOftWindow, digest, type OftReader } from '../src/oft/window.js';

const word = (value: bigint) => value.toString(16).padStart(64, '0');
const hash = (value: bigint) => `0x${word(value)}`;
const sent = 9007199254740993123456n;
const outbound: OftLog = {address: OFT, topics: [SENT, hash(70n), hash(80n)],
  data: `0x${word(30101n)}${word(sent)}${word(10n)}`, blockNumber: '0x4', blockHash: hash(4n),
  transactionHash: hash(100n), logIndex: '0x0'};
const inbound = {...outbound, topics: [RECEIVED, hash(71n), hash(80n)], data: `0x${word(30101n)}${word(11n)}`, logIndex: '0x1'};
const query = {from: '1970-01-01T00:00:04Z', to: '1970-01-01T00:00:06Z'};

function fixture(failure = ''): OftReader {
  return {async read<Result>(method: string, params: unknown[]): Promise<Result> {
    const [arg] = params;
    if (method === 'eth_chainId') return (failure === 'network' ? '0x1' : '0x406') as Result;
    if (method === 'eth_getBlockByNumber') {
      const number = arg === 'finalized' ? failure === 'finalized' ? '0x5' : '0xa' : String(arg);
      return {number, hash: number === '0x0' ? '0xf6cec5af1ee95f56038fc30589bcfeb4b960075c3c76b8a0eaa6d36e8e623b50' : hash(BigInt(number)),
        parentHash: hash(number === '0x0' ? 0n : BigInt(number) - 1n), timestamp: number, transactions: [outbound.transactionHash]} as Result;
    }
    if (method === 'eth_getLogs') {
      const filter = arg as {fromBlock: string; toBlock: string};
      return (filter.fromBlock === '0x5' || (failure === 'split' && filter.toBlock === '0x4') ? [] : [outbound, inbound]) as Result;
    }
    if (method === 'eth_getTransactionByHash') return {hash: arg, blockHash: outbound.blockHash} as Result;
    if (method === 'eth_getTransactionReceipt') return {status: failure === 'receipt' ? '0x0' : '0x1', transactionHash: arg,
      blockHash: outbound.blockHash, logs: [failure === 'payload' ? {...outbound, data: inbound.data} : outbound, inbound]} as Result;
    throw new Error('unsupported fixture method');
  }};
}

test('OFT proof checks real deployments without promoting empty windows or simulated peer evidence', async context => {
  const directory = mkdtempSync(join(tmpdir(), 'cca-proof-'));
  context.after(() => rmSync(directory, {recursive: true, force: true}));
  const path = join(directory, 'ledger.jsonl');
  const ledger = gunzipSync(readFileSync('docs/phases/03-delivery/oft-window.jsonl.gz')).toString();
  writeFileSync(path, ledger);
  const output = JSON.parse(execFileSync(process.execPath, ['dist/src/oft/replay.js', path, '162386980', '162387480', '--proof'],
    {encoding: 'utf8'}));
  assert.equal(output.stored, false);
  assert.equal(output.proof.status, 'no_sample');
  assert.deepEqual(output.proof.samples, []);
  const records = new Map(ledger.trim().split('\n').map(line => {
    const {method, params, result} = JSON.parse(line);
    return [canonicalJson([method, params.slice(0, -1)]), result] as const;
  }));
  const window = await collectOftWindow(fixture(), 4n, 6n);
  function proof(failure = '') {
    return checkOftProof(window, (method, params) => {
      if (params.at(-1) === '0x5' && method === failure) return hash(0n);
      if (method === 'eth_call' && (params[0] as {data: string}).data === `0xbb0b6a53${word(30101n)}`) {
        if (failure === 'missing') return undefined;
        return hash(failure === 'changed' && params.at(-1) === '0x5' ? 2n : 1n);
      }
      return records.get(canonicalJson([method, params.slice(0, -1)]));
    });
  }
  assert.equal(proof().status, 'candidate_only');
  assert.deepEqual(proof().samples.map(sample => sample.amountLD), [sent.toString(), '11']);
  for (const failure of ['missing', 'changed', 'eth_call', 'eth_getCode', 'eth_getStorageAt']) {
    assert.throws(() => proof(failure), /OFT/);
  }
});

async function review(): Promise<Review> {
  const payload = JSON.stringify(await collectOftWindow(fixture(), 4n, 6n));
  return {direction: 'outbound', eid: '30101', chain_id: '1', peer: hash(500n), local_decimals: 6, shared_decimals: 6,
    data_version: digest(payload), evidence: 'a'.repeat(64), sample_tx: outbound.transactionHash, payload, conflict: false};
}

test('offline OFT replay reproduces the collected version and rejects missing evidence', async context => {
  const directory = mkdtempSync(join(tmpdir(), 'cca-oft-'));
  context.after(() => rmSync(directory, {recursive: true, force: true}));
  const path = join(directory, 'ledger.jsonl');
  const reader = fixture();
  const rows: string[] = [];
  const window = await collectOftWindow({async read<Result>(method: Parameters<OftReader['read']>[0], params: unknown[]) {
    const result = await reader.read<Result>(method, params);
    rows.push(JSON.stringify({method, params, result}));
    return result;
  }}, 4n, 6n);
  const replay = () => execFileSync(process.execPath, ['dist/src/oft/replay.js', path, '4', '6'],
    {env: {}, encoding: 'utf8', stdio: 'pipe'});
  writeFileSync(path, rows.join('\n'));
  assert.deepEqual(JSON.parse(replay()), {window, version: digest(canonicalJson(window)), stored: false});
  writeFileSync(path, rows.slice(1).join('\n'));
  assert.throws(replay, /missing OFT ledger response/);
});

test('counts only local OFT events and treats identical replays as one operation', () => {
  assert.equal(decodeOft(outbound)?.amountLD, sent.toString());
  assert.equal(decodeOft(inbound)?.amountLD, '11');
  assert.equal(decodeOft({...outbound, address: USDT0}), null);
  assert.equal(decodeOft({...outbound, topics: [hash(1234n)]}), null);
  assert.equal(uniqueOftLogs([outbound, inbound, outbound]).length, 2);
  assert.throws(() => uniqueOftLogs([outbound, {...outbound, logIndex: '0x2'}]), /GUID/);
  assert.throws(() => uniqueOftLogs([outbound, {...outbound, transactionHash: hash(45n)}]), /position/);
  for (const invalid of [{removed: true}, {data: inbound.data}, {topics: outbound.topics.slice(0, 2)},
    {data: `0x${word(2n ** 32n)}${word(1n)}${word(1n)}`}]) assert.throws(() => decodeOft({...outbound, ...invalid}));
});

test('fails closed for mismatched network, finality, split logs, receipts and payloads', async () => {
  for (const [failure, message] of Object.entries({network: /mainnet/, finalized: /unfinalized/, split: /split/,
    receipt: /unsuccessful/, payload: /payload/})) {
    await assert.rejects(collectOftWindow(fixture(failure), 4n, 6n), message);
  }
  await assert.rejects(collectOftWindow(fixture(), 1n, 502n), /500/);
});

test('only reviewed directions with successful local samples appear; no coverage is not zero', async () => {
  const approved = await review();
  const result = summarizeOft(query, [approved]);
  assert.equal(result.status, 'complete');
  assert.equal(result.routes.length, 1);
  assert.deepEqual(result.routes[0].metrics, {count: '1', amount: {raw: sent.toString(), display: '9007199254740993.123456',
    decimals: 6, unit: 'USDT0', stage: 'localSentLD'}});
  assert.equal(result.routes[0].samples[0].transactionHash, outbound.transactionHash);
  const incoming = summarizeOft(query, [{...approved, direction: 'inbound'}]);
  assert.equal(incoming.routes[0].metrics?.amount.stage, 'localReceivedLD');
  assert.equal(incoming.routes[0].metrics?.amount.display, '0.000011');
  assert.equal(summarizeOft({...query, from: '1970-01-01T00:00:04.000000001Z'}, [approved]).routes[0].metrics?.count, '0');
  assert.equal(summarizeOft({...query, from: '1970-01-01T00:00:03Z'}, [approved]).status, 'partial');
  assert.equal(summarizeOft({from: query.to, to: '1970-01-01T00:00:09Z'}, [approved]).routes[0].metrics, null);
  for (const issue of [{sample_tx: hash(1n)}, {conflict: true}, {data_version: 'b'.repeat(64)}, {eid: '30102'}]) {
    assert.equal(summarizeOft(query, [{...approved, ...issue}]).reason, 'no_verified_route');
  }
});

test('USDT0 HTTP contract defaults to unavailable and rejects extra route selectors', async context => {
  const app = buildApp(async () => {}, {oft: {summary: async request => summarizeOft(request, [])}});
  context.after(() => app.close());
  const path = `/v1/cross-chain/usdt0/summary?from=${query.from}&to=${query.to}`;
  const result = await app.inject(path);
  assert.equal(result.statusCode, 200);
  assert.equal(result.json().reason, 'no_verified_route');
  assert.equal((await app.inject(path + '&eid=1')).statusCode, 400);
  const contract = (await app.inject('/openapi.json')).json();
  assert.equal(contract.paths['/v1/cross-chain/usdt0/summary'].get.operationId, 'getUsdt0Summary');
  await SwaggerParser.validate(contract);
});
