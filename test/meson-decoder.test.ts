import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { gunzipSync } from 'node:zlib';
import {
  decodeMesonCompletion,
  MESON_COMPLETION_TOPICS,
  MESON_ESPACE_MAINNET_PROXY,
  type DecodedMesonCompletion,
  type MesonAssetEvidence,
  type MesonLog,
} from '../src/meson/decoder.js';

const FIXTURES = 'docs/research/legacy/testdata/meson';
const EVIDENCE = 'docs/phases/02-core-analytics-mvp/iterations/07-meson-single-asset';
const POD = '0xdd3d867db5ca13e5f055dd4484648fdddf3248eb';
const ASSET_INDEX = new Map([
  [POD, 32],
  ['0x6963efed0ab40f6c3d7bda44a05dcf1437c44372', 33],
  ['0xfe97e85d13abd9c1c33384e796f10b73905637ce', 34],
  ['0xaf37e8b6c9ed7f6318979f56fc287d76c30847ff', 2],
]);
const ERC20_TRANSFER = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';

type Resolved = Extract<DecodedMesonCompletion, { resolution: 'resolved' }>;

interface FixedCompactVector {
  block: string;
  tx: string;
  index: string;
  topic: string;
  encoded: string;
  token: string;
  decimals: number;
  gross: string;
}

interface FixedOrdinaryVector {
  espace_transaction: { hash: string; block_hash: string; block_number: string };
  receipt: { status: string; logs: Array<{ address: string; topics: string[]; data: string; log_index: string }> };
}

interface Group {
  asset: string;
  direction: string;
  counterparty_chain: string;
  decimals: number;
  count: number;
  gross_asset_raw: string;
}

interface RpcRecord {
  label: string;
  response: { result: unknown };
}

function readJson<T>(filename: string): T {
  return JSON.parse(readFileSync(filename, 'utf8')) as T;
}

function readJsonl<T>(data: string): T[] {
  return data.trimEnd().split('\n').map(line => JSON.parse(line) as T);
}

function erc20(address: string, decimals: number): MesonAssetEvidence {
  const tokenIndex = ASSET_INDEX.get(address);
  if (tokenIndex === undefined) throw new Error(`missing fixed asset index for ${address}`);
  return { tokenIndex, asset: { kind: 'token', address },
    unit: { decimals, assetRawPerEncodedUnit: 10n ** BigInt(decimals - 6) } };
}

function decodeFixture(log: MesonLog, asset: MesonAssetEvidence): Resolved {
  const event = decodeMesonCompletion(log, query => {
    assert.equal(query.blockHash, log.blockHash);
    assert.equal(query.blockNumber, BigInt(log.blockNumber));
    assert.equal(query.transactionHash, log.transactionHash);
    assert.equal(query.logIndex, BigInt(log.logIndex));
    assert.equal(query.localTokenIndex, asset.tokenIndex);
    assert.equal(query.version, 1);
    return asset;
  });
  assert.equal(event?.resolution, 'resolved');
  return event;
}

function ordinaryLog(name: string): MesonLog {
  const fixture = readJson<FixedOrdinaryVector>(`${FIXTURES}/${name}.json`);
  assert.equal(fixture.receipt.status, '0x1');
  const log = fixture.receipt.logs.find(item => item.address === MESON_ESPACE_MAINNET_PROXY);
  assert.ok(log);
  return { address: log.address, topics: log.topics, data: log.data,
    blockNumber: fixture.espace_transaction.block_number, blockHash: fixture.espace_transaction.block_hash,
    transactionHash: fixture.espace_transaction.hash, logIndex: log.log_index };
}

const compactBlockHashes = readJson<Record<string, string>>('test/fixtures/meson/compact-block-hashes.json');
const compactVectors = readJsonl<FixedCompactVector>(readFileSync(`${FIXTURES}/compact/events.jsonl`, 'utf8'));

function compactLog(vector: FixedCompactVector): MesonLog {
  const blockHash = compactBlockHashes[vector.block];
  assert.ok(blockHash, vector.block);
  return { address: MESON_ESPACE_MAINNET_PROXY, topics: [vector.topic, vector.encoded], data: '0x',
    blockNumber: vector.block, blockHash, transactionHash: vector.tx, logIndex: vector.index };
}

test('fixed Go inputs reproduce 75 distinct completions and the 26 independent groups', () => {
  const results: Resolved[] = [];
  for (const [name, direction, chain, gross] of [
    ['inbound_001', 'inbound', '0x003c', 70_000_000_000n],
    ['outbound_001', 'outbound', '0x01f5', 20_000_000_000n],
  ] as const) {
    const event = decodeFixture(ordinaryLog(name), erc20(POD, 6));
    assert.equal(event.direction, direction);
    assert.equal(event.counterpartyChain, chain);
    assert.equal(event.grossEncodedRaw, gross);
    assert.equal(event.grossAssetRaw, gross);
    results.push(event);
  }
  assert.equal(compactVectors.length, 73);
  for (const vector of compactVectors) {
    const asset = erc20(vector.token, vector.decimals);
    const result = decodeFixture(compactLog(vector), asset);
    assert.equal(result.direction, vector.topic === MESON_COMPLETION_TOPICS.SwapReleased ? 'inbound' : 'outbound');
    assert.deepEqual(result.asset, asset.asset);
    assert.equal(result.grossAssetRaw.toString(), vector.gross);
    assert.equal(result.position.blockNumber, BigInt(vector.block));
    assert.equal(result.position.logIndex, BigInt(vector.index));
    results.push(result);
  }

  const unique = new Map(results.concat(results).map(event => [event.id, event]));
  assert.equal(unique.size, 75);
  assert.equal(new Set(results.map(event => event.encodedSwap)).size, 74);
  const groups = new Map<string, Group>();
  for (const result of unique.values()) {
    assert.equal(result.asset.kind, 'token');
    const asset = `espace:${result.asset.address}`;
    const key = [asset, result.direction, result.counterpartyChain, result.decimals].join('/');
    const group = groups.get(key) ?? { asset, direction: result.direction, counterparty_chain: result.counterpartyChain,
      decimals: result.decimals, count: 0, gross_asset_raw: '0' };
    group.count += 1;
    group.gross_asset_raw = (BigInt(group.gross_asset_raw) + result.grossAssetRaw).toString();
    groups.set(key, group);
  }
  const actual = [...groups.keys()].sort().map(key => groups.get(key));
  assert.equal(actual.length, 26);
  assert.deepEqual(actual, readJson<Group[]>(`${EVIDENCE}/regression-groups.json`));
});

test('same encoded swap counts separately at different completion positions, while replay and supplemental evidence keep the ID', () => {
  const encoded = '0x0100064fa4338000000000009addc58f00000293780065795ccb01f722232902';
  const pair = compactVectors.filter(vector => vector.encoded === encoded);
  assert.equal(pair.length, 2);
  const [first, second] = pair.map(vector => decodeFixture(compactLog(vector), erc20(vector.token, vector.decimals)));
  assert.notEqual(first.id, second.id);
  assert.equal(first.grossEncodedRaw + second.grossEncodedRaw, 211_765_350n);

  const duplicate: MesonLog = { ...first.raw, transactionHash: first.position.transactionHash.toUpperCase(),
    logIndex: `0x00${first.position.logIndex.toString(16)}` };
  assert.equal(decodeMesonCompletion(duplicate)?.id, first.id);
  const differentLogInSameTx = { ...first.raw, logIndex: `0x${(first.position.logIndex + 1n).toString(16)}` };
  assert.notEqual(decodeMesonCompletion(differentLogInSameTx)?.id, first.id);
  const unitPending = decodeMesonCompletion(first.raw, () => ({ tokenIndex: 34, asset: first.asset }));
  assert.equal(unitPending?.resolution, 'unknown-unit');
  assert.equal(unitPending.id, first.id);
});

test('unknown version, asset and amount unit retain the event and the evidence available at each stage', () => {
  const log = ordinaryLog('inbound_001');
  const unmapped = decodeMesonCompletion(log);
  assert.equal(unmapped?.resolution, 'unknown-asset');
  assert.equal(unmapped.grossEncodedRaw, 70_000_000_000n);
  assert.equal(unmapped.localTokenIndex, 32);
  assert.equal(unmapped.counterpartyChain, '0x003c');

  const asset: MesonAssetEvidence = { tokenIndex: 32, asset: { kind: 'token', address: POD } };
  const unitUnknown = decodeMesonCompletion(log, () => asset);
  assert.equal(unitUnknown?.resolution, 'unknown-unit');
  assert.equal(unitUnknown.id, unmapped.id);
  assert.deepEqual(unitUnknown.asset, asset.asset);
  assert.equal('grossAssetRaw' in unitUnknown, false);

  const unknownLog = { ...log, topics: [log.topics[0], `0x02${log.topics[1].slice(4)}`] };
  const unsupported = decodeMesonCompletion(unknownLog, () => assert.fail('must not resolve an unsupported version'));
  assert.equal(unsupported?.resolution, 'unsupported-version');
  assert.equal(unsupported.version, 2);
  assert.equal(unsupported.id, unitUnknown.id);
  assert.deepEqual(unsupported.raw, unknownLog);
  assert.equal('localTokenIndex' in unsupported, false);
});

test('amount uses exact integers and explicit evidence, including a nonstandard decimal convention', () => {
  const log = ordinaryLog('outbound_001');
  const maximal = { ...log, topics: [log.topics[0], `0x01ffffffffff${log.topics[1].slice(14, -2)}31`] };
  const converted = decodeFixture(maximal, { tokenIndex: 49, asset: { kind: 'native' },
    unit: { decimals: 18, assetRawPerEncodedUnit: 10n ** 12n } });
  assert.equal(converted.grossEncodedRaw, (1n << 40n) - 1n);
  assert.equal(converted.grossAssetRaw, 1_099_511_627_775_000_000_000_000n);
  assert.deepEqual(converted.asset, { kind: 'native' });

  const uctLog = { ...log, topics: [log.topics[0], `${log.topics[1].slice(0, -2)}ff`] };
  const uct = decodeFixture(uctLog, { tokenIndex: 255,
    asset: { kind: 'token', address: '0xd955a8279a7a96cf6c7d11a3a6fb25f415c5139c' },
    unit: { decimals: 4, assetRawPerEncodedUnit: 1n } });
  assert.equal(uct.decimals, 4);
  assert.equal(uct.grossAssetRaw, uct.grossEncodedRaw);
});

test('only the canonical completion event shape is parsed', () => {
  const log = ordinaryLog('inbound_001');
  assert.equal(decodeMesonCompletion({ ...log, removed: true }), null);
  assert.equal(decodeMesonCompletion({ ...log, address: POD }), null);
  assert.equal(decodeMesonCompletion({ ...log, topics: [ERC20_TRANSFER] }), null);
  assert.throws(() => decodeMesonCompletion({ ...log, topics: log.topics.slice(0, 1) }), /event ABI/);
  assert.throws(() => decodeMesonCompletion({ ...log, data: '0x00' }), /event ABI/);
  assert.throws(() => decodeMesonCompletion({ ...log, topics: [log.topics[0], '0x01'] }), /indexed encodedSwap/);
  assert.throws(() => decodeMesonCompletion({ ...log, logIndex: 'invalid' }), /log index/);
  assert.throws(() => decodeMesonCompletion({ ...log, topics: [MESON_COMPLETION_TOPICS.SwapExecuted, log.topics[1]] }), /direction/);
  assert.throws(() => decodeMesonCompletion(log, () => ({ tokenIndex: 33, asset: { kind: 'native' } })), /index mismatch/);
  assert.throws(() => decodeMesonCompletion(log, () => ({ tokenIndex: 32, asset: { kind: 'native' },
    unit: { decimals: 18, assetRawPerEncodedUnit: 0n } })), /amount unit/);
});

interface EvidenceReceiptLog extends MesonLog { transactionIndex: string; blockTimestamp: string }
interface EvidenceReceipt { status: string; logs: EvidenceReceiptLog[]; blockHash: string; transactionHash: string }

test('recent PoD in both directions matches archived receipts, event positions and verified six-decimal units', () => {
  for (const [archive, cases] of [
    ['espace-rpc.jsonl.gz', [
      ['sample0', 'outbound', '0x2328', 6_333_330_000n],
      ['sample1', 'inbound', '0x02ca', 29_999_990_070n],
      ['sample2', 'outbound', '0x02ca', 20_000_000_000n],
    ]],
    ['espace-archive-rpc.jsonl.gz', [
      ['pod0', 'inbound', '0x03c6', 20_000_000_000n],
      ['pod1', 'inbound', '0x00c3', 54_998_000_000n],
      ['pod2', 'outbound', '0x2329', 30_000_000_000n],
      ['pod3', 'outbound', '0x003c', 15_000_000_000n],
    ]],
  ] as const) {
    const records = new Map(readJsonl<RpcRecord>(gunzipSync(readFileSync(`${EVIDENCE}/${archive}`)).toString('utf8'))
      .map(row => [row.label, row.response.result]));
    for (const [sample, direction, chain, gross] of cases) {
      const receipt = records.get(`${sample}-receipt`) as EvidenceReceipt;
      const registryLabel = sample.startsWith('pod') ? 'registry32' : 'registry';
      assert.equal(records.get(`${sample}-${registryLabel}`), `0x${'0'.repeat(24)}${POD.slice(2)}`);
      assert.equal(BigInt(records.get(`${sample}-decimals`) as string), 6n);
      assert.equal(receipt.status, '0x1');
      const completion = receipt.logs.find(item => item.address === MESON_ESPACE_MAINNET_PROXY
        && Object.values(MESON_COMPLETION_TOPICS).some(topic => topic === item.topics[0]));
      const transfer = receipt.logs.find(item => item.address === POD && item.topics[0] === ERC20_TRANSFER);
      assert.ok(completion);
      assert.ok(transfer);
      const operation = decodeFixture(completion, erc20(POD, 6));
      assert.equal(operation.direction, direction);
      assert.equal(operation.counterpartyChain, chain);
      assert.equal(operation.grossEncodedRaw, gross);
      assert.equal(operation.grossAssetRaw, BigInt(transfer.data));
      assert.equal(operation.position.blockHash, receipt.blockHash);
      assert.equal(operation.position.transactionHash, receipt.transactionHash);
    }
  }
});
