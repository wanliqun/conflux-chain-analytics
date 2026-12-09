import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CROSS_SPACE_TOPICS, decodeCrossSpaceLog, type ScanLog } from '../src/crossspace/decoder.js';

const address = '0x0888000000000000000000000000000000000006';
const topic = (hex: string) => `0x${hex.padStart(64, '0')}`;
const word = (value: bigint | number) => value.toString(16).padStart(64, '0');
const base = (topics: string[], data: string): ScanLog => ({
  address, topics, data, blockHash: '0xblock', epochNumber: '0x1', transactionHash: '0xtx',
  transactionIndex: '0x0', logIndex: '0x0', transactionLogIndex: '0x0', blockTimestamp: '0x1',
});
const dynamic = (amount: bigint) => `0x${word(amount)}${word(0)}${word(96)}${word(68)}${'0'.repeat(192)}`;

test('strictly decodes positive Call and keeps Create as raw business event', () => {
  const log = base([CROSS_SPACE_TOPICS.call, topic('12bf6283ccf8ad6ffa63f7da63edc217228d839a'), topic('4ce48b7e15a6120b7dafc59ba5184085a51c05ff')], dynamic(50n));
  const decoded = decodeCrossSpaceLog(log);
  assert.equal(decoded?.name, 'Call');
  assert.equal(decoded?.amount, 50n);
  assert.equal(decoded?.source, '0x12bf6283ccf8ad6ffa63f7da63edc217228d839a');
  const create = decodeCrossSpaceLog({ ...log, topics: [CROSS_SPACE_TOPICS.create, ...log.topics.slice(1)] });
  assert.equal(create?.name, 'Create');
});

test('decodes Withdraw amount and ignores unrelated addresses or topics', () => {
  const data = `0x${(2n ** 80n).toString(16).padStart(64, '0')}${'0'.repeat(64)}`;
  const log = base([CROSS_SPACE_TOPICS.withdraw, topic('9c3f316bba32283bc5b8b16402acb89ec7db1a4d'), topic('1f00b4718f907018421c62ef977700b69629ea16')], data);
  assert.equal(decodeCrossSpaceLog(log)?.amount, 2n ** 80n);
  assert.equal(decodeCrossSpaceLog({ ...log, address: '0x1' }), null);
  assert.equal(decodeCrossSpaceLog({ ...log, topics: ['0xdeadbeef'] }), null);
});

test('rejects incomplete dynamic ABI and invalid Outcome payload', () => {
  const call = base([CROSS_SPACE_TOPICS.call, topic('12'), topic('34')], '0x00');
  assert.throws(() => decodeCrossSpaceLog(call), /dynamic event head/);
  const outcome = base([CROSS_SPACE_TOPICS.outcome], `0x${'0'.repeat(64)}`);
  assert.equal(decodeCrossSpaceLog(outcome)?.name, 'Outcome');
  assert.throws(() => decodeCrossSpaceLog({ ...outcome, data: '0x01' }), /Outcome ABI/);
});
