import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {gunzipSync} from 'node:zlib';
import {MESON_ESPACE_MAINNET_PROXY} from '../src/meson/decoder.js';
import {MESON_SEGMENT_BLOCKS, prepareSegment} from '../src/meson/indexing.js';
import {reconcileMeson} from '../src/meson/reconcile.js';
import type {MesonRpc, ReadMethod} from '../src/meson/rpc.js';
import {MESON_FIRST_BLOCK, readUsdt0Units, USDT0, USDT0_IMPLEMENTATION} from '../src/meson/window.js';

const path = 'docs/phases/02-core-analytics-mvp/iterations/07-meson-single-asset/meson-full7-rpc.jsonl.gz';
const records = new Map<string, unknown>();
for (const line of gunzipSync(readFileSync(path)).toString().trimEnd().split('\n')) {
  const row = JSON.parse(line);
  if ('result' in row) records.set(JSON.stringify([row.method, row.params]), row.result);
}
const word = (value: string) => `0x${value.slice(2).padStart(64, '0')}`;
const first = MESON_FIRST_BLOCK, end = first + MESON_SEGMENT_BLOCKS;

function ledger(mockUnits?: {decimals: number; implementation: string}): MesonRpc {
  return {async read<T>(method: ReadMethod, params: Array<string | boolean | object>) {
    const key = JSON.stringify([method, params]);
    if (records.has(key)) return records.get(key) as T;
    if (mockUnits) {
      if (method === 'eth_call' && (params[0] as {to: string}).to === USDT0) return word(`0x${mockUnits.decimals.toString(16)}`) as T;
      if (method === 'eth_getStorageAt' && params[0] === USDT0) return word(mockUnits.implementation) as T;
      if (method === 'eth_getStorageAt' && params[0] === MESON_ESPACE_MAINNET_PROXY) {
        return word('0xb4e1a2f4622ae30e7b70b7bbc00467cde289b71b') as T;
      }
    }
    throw new Error(`unexpected historical read: ${key}`);
  }};
}

test('fixed receipts count USDT0 separately without fabricating historical units', async () => {
  const segment = await prepareSegment(ledger(), first, end, true);
  const summary = await reconcileMeson(segment, ledger());
  assert.equal(summary.pod, 6);
  assert.equal(summary.usdt0.operations, 3);
  assert.equal(summary.usdt0.unresolvedAmounts, 3);
  assert.equal(summary.usdt0.groups.reduce((sum, group) => sum + BigInt(group.raw), 0n), 0n);
  const event = segment.events.find(item => item.asset === USDT0)!;
  event.gross = event.encoded;
  await assert.rejects(reconcileMeson(segment, ledger()), /unverified event/);
});

test('mock historical slots and decimals gate USDT0 encoded gross independently from local payouts', async () => {
  assert.equal(readUsdt0Units({}), false);
  assert.throws(() => readUsdt0Units({CCA_MESON_USDT0_IMPLEMENTATION: 'latest'}));
  assert.throws(() => readUsdt0Units({CCA_MESON_USDT0_IMPLEMENTATION: '0x2346d88699182f7c15cbfaa6e8824995eafab67a'}));
  assert.equal(USDT0_IMPLEMENTATION, '0xe7cd86e13ac4309349f30b3435a9d337750fc82d');
  assert.equal(readUsdt0Units({CCA_MESON_USDT0_IMPLEMENTATION: USDT0_IMPLEMENTATION}), true);
  const proved = ledger({decimals: 6, implementation: USDT0_IMPLEMENTATION});
  const segment = await prepareSegment(proved, first, end, false, undefined, true);
  const summary = await reconcileMeson(segment, proved, true);
  assert.equal(summary.usdt0.unresolvedAmounts, 0);
  const inbound = segment.events.find(item => item.asset === USDT0 && item.direction === 'inbound')!;
  assert.equal(inbound.gross, inbound.encoded);
  assert.notEqual(inbound.gross, BigInt(inbound.evidence.receipt.logs[0].data).toString());
  for (const invalid of [{decimals: 18, implementation: USDT0_IMPLEMENTATION}, {decimals: 6, implementation: '0x1'}]) {
    const mismatch = ledger(invalid);
    await assert.rejects(reconcileMeson(segment, mismatch, true), /USDT0 amount differs/);
    const missing = await prepareSegment(mismatch, first, end, false, undefined, true);
    assert.equal((await reconcileMeson(missing, mismatch, true)).usdt0.unresolvedAmounts, 3);
  }
});
