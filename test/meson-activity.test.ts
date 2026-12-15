import assert from 'node:assert/strict';
import {test} from 'node:test';
import {DAY, NS} from '../src/analytics/time.js';
import {mesonActivity, type ActivityRow} from '../src/meson/activity.js';
import {MESON_COMPLETION_TOPICS, MESON_ESPACE_MAINNET_PROXY} from '../src/meson/decoder.js';
import {ERC20_TRANSFER, POD} from '../src/meson/window.js';

const word = (value: string) => `0x${value.slice(2).padStart(64, '0')}`;
const proxy = word(MESON_ESPACE_MAINNET_PROXY);
const effective = [{from: DAY - NS, to: DAY + NS}, {from: DAY + 2n * NS, to: DAY + 3n * NS}];
const gross = (raw: bigint) => ({raw: raw.toString()});

function operation(direction: 'inbound' | 'outbound', address: string, time: string): ActivityRow {
  const inbound = direction === 'inbound';
  const raw = {blockHash: word('0x123'), blockNumber: '0x1', transactionHash: word('0x456'), transactionIndex: '0x1',
    address: MESON_ESPACE_MAINNET_PROXY, logIndex: '0x1', removed: false, data: '0x',
    topics: [inbound ? MESON_COMPLETION_TOPICS.SwapReleased : MESON_COMPLETION_TOPICS.SwapExecuted, word('0x1')]};
  const flow = {...raw, address: POD, data: word('0x1'), logIndex: '0x0',
    topics: [ERC20_TRANSFER, ...(inbound ? [proxy, word(address)] : [word(address), proxy])]};
  return {direction, event_time: time, amount: '9007199254740993', document: {
    id: 'fixture', direction, raw, timestamp: time, version: 1, index: 32, counterparty: null, encoded: null,
    asset: POD, gross: null, decimals: null, reason: null, evidence: {transferIndex: '0', receipt: {
      ...raw, status: '0x1', logs: [flow, raw]}},
  }};
}

test('Meson counts addresses across roles and days without adding users or filling coverage gaps', () => {
  const result = mesonActivity([operation('inbound', '0x11', '86399'), operation('inbound', '0x11', '86400'),
    operation('outbound', '0x11', '86402'), operation('outbound', '0x22', '86402')], effective, gross);
  assert.deepEqual(result.users, {recipients: '1', payers: '2', participants: '2', unknownRecipientOperations: '0', unknownPayerOperations: '0'});
  assert.deepEqual(result.daily.map(day => day.day), ['1970-01-01', '1970-01-02']);
  assert.equal(result.daily[1].effective.length, 2);
  assert.deepEqual(result.daily[1].outbound.encodedGross, {raw: '18014398509481986'});
  assert.deepEqual(result.daily[0].outbound.encodedGross, {raw: '0'});
});

test('Meson keeps operations when local evidence is ambiguous or the amount is unproven', () => {
  const ambiguous = operation('inbound', '0x11', '86400');
  const logs = ambiguous.document.evidence.receipt.logs;
  logs.push({...logs[0], logIndex: '0x2'});
  const unknown = operation('outbound', '0x0', '86402');
  unknown.amount = null;
  const result = mesonActivity([ambiguous, unknown], effective, gross);
  assert.deepEqual(result.users, {recipients: '0', payers: '0', participants: '0', unknownRecipientOperations: '1', unknownPayerOperations: '1'});
  assert.equal(result.daily[1].inbound.count, '1');
  assert.deepEqual(result.daily[1].outbound, {count: '1', amountUnresolved: '1', encodedGross: null});
});
