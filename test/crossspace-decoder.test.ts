import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { gunzipSync } from 'node:zlib';
import { CROSS_SPACE_ADDRESS, CROSS_SPACE_TOPICS, decodeCrossSpaceLog, type ScanLog } from '../src/crossspace/decoder.js';

const research = 'docs/research/crossspace-cfx';
const archive = (file: string) => gunzipSync(readFileSync(`${research}/${file}`)).toString();
const capture = JSON.parse(archive('i01-t03-evidence.json.gz'));
const rows = archive('i01-t02-mainnet-rpc.jsonl.gz').trim().split('\n').map(line => JSON.parse(line));
const windowLogs: ScanLog[] = JSON.parse(rows.find(row => JSON.parse(row.request_body).id === 'window-large').response_body).result.logs;

test('replays the 41 canonical mainnet logs and their exact CS-01 facts', () => {
  const { statistics } = JSON.parse(readFileSync(`${research}/i01-t04-expected.json`, 'utf8'));
  assert.equal(windowLogs.length, 41);
  const facts = windowLogs.flatMap(log => decodeCrossSpaceLog(log) ?? []);
  assert.deepEqual(facts.map(fact => ({
    event: fact.name,
    drip: fact.amount.toString(),
    transaction_hash: fact.raw.transactionHash,
    transaction_log_index: Number(fact.raw.transactionLogIndex),
  })), statistics.facts_with_create.map(({ event, drip, transaction_hash, transaction_log_index }: Record<string, unknown>) => ({
    event, drip, transaction_hash, transaction_log_index,
  })));
  assert.equal(facts[0].source, '0x9c3f316bba32283bc5b8b16402acb89ec7db1a4d');
  assert.equal(facts[0].destination, '0x1f00b4718f907018421c62ef977700b69629ea16');
  assert.equal(facts[0].amount, 599999580000000000000n);
  const zeroCalls = windowLogs.filter(log => log.topics[0] === CROSS_SPACE_TOPICS.call && BigInt(log.data.slice(0, 66)) === 0n);
  assert.equal(zeroCalls.length, 19);
  assert.ok(zeroCalls.every(log => decodeCrossSpaceLog(log) === null));
});

test('accepts the two re-fetched historical receipts and rejects the legacy short Call', () => {
  for (const [id, name, amount] of [
    ['historic-forward', 'Call', 10n ** 18n], ['historic-back', 'Withdraw', 2n * 10n ** 18n],
  ] as const) {
    const row = capture.mainnet.find((entry: {request_body: string}) => JSON.parse(entry.request_body).id === id);
    const log = JSON.parse(row.response_body).result.logs[0];
    assert.equal(decodeCrossSpaceLog(log)?.name, name);
    assert.equal(decodeCrossSpaceLog(log)?.amount, amount);
  }
  const legacy = JSON.parse(readFileSync('docs/research/legacy/testdata/crossspace/cfx_core_to_espace.json', 'utf8'));
  assert.throws(() => decodeCrossSpaceLog(legacy.receipt.logs[0]), /dynamic event/);
});

test('replays mixed outcomes within a transaction and leaves raw-only events untouched', () => {
  const byName = (name: string): ScanLog[] =>
    capture.local_dev.results.find((result: {name: string}) => result.name === name).canonical
      .map((log: ScanLog) => ({ ...log, address: CROSS_SPACE_ADDRESS }));
  const mixed = byName('mixed').flatMap(log => decodeCrossSpaceLog(log) ?? []);
  assert.deepEqual(mixed.map(fact => [fact.amount, fact.raw.transactionLogIndex]), [[1n, '0x0'], [3n, '0x2']]);
  assert.equal(mixed[0].raw.transactionHash, mixed[1].raw.transactionHash);
  const rawOnly = [...byName('create_success'), { ...windowLogs[0], topics: ['0xdeadbeef'] }];
  assert.equal(rawOnly.length, 3);
  for (const log of rawOnly) {
    assert.equal(decodeCrossSpaceLog(log), null);
    assert.equal(decodeCrossSpaceLog({ ...log, data: '0x01' }), null);
  }
});

test('checks indexed padding, dynamic padding and the full uint256 value', () => {
  const call = windowLogs.find(log => decodeCrossSpaceLog(log)?.name === 'Call')!;
  const badTopic = call.topics[1].slice(0, -2) + '01';
  assert.throws(() => decodeCrossSpaceLog({ ...call, topics: [call.topics[0], badTopic, call.topics[2]] }), /indexed bytes20/);
  assert.throws(() => decodeCrossSpaceLog({ ...call, data: call.data.slice(0, -2) + '01' }), /non-zero dynamic padding/);
  const maximum = { ...call, data: `0x${'f'.repeat(64)}${call.data.slice(66)}` };
  assert.equal(decodeCrossSpaceLog(maximum)?.amount, (2n ** 256n) - 1n);
  assert.equal(decodeCrossSpaceLog({ ...call, address: '0x1' }), null);
});
