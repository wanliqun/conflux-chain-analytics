import assert from 'node:assert/strict';
import test from 'node:test';
import { fetchLogs } from '../src/meson/prepare.js';
import { MesonRpcError, type MesonRpc } from '../src/meson/rpc.js';
import { MESON_COMPLETION_TOPICS, MESON_ESPACE_MAINNET_PROXY } from '../src/meson/decoder.js';

function testRpc(callback: (method: string, params: unknown[]) => unknown): MesonRpc {
  return {async read<T>(method: string, params: unknown[]) { return callback(method, params) as T; }};
}

test('Meson splits only explicit log limits into adjacent inclusive RPC ranges', async () => {
  const seen: unknown[] = [];
  const rpc = testRpc((_method, [filter]) => {
    const q = filter as {fromBlock: string; toBlock: string};
    seen.push([q.fromBlock, q.toBlock]);
    if (q.fromBlock === '0x10' && q.toBlock === '0x13') {
      throw new MesonRpcError('eth_getLogs', -32016, 'Filter error: max_gap');
    }
    return [];
  });
  assert.deepEqual(await fetchLogs(rpc, 16n, 20n), []);
  assert.deepEqual(seen, [['0x10', '0x13'], ['0x10', '0x11'], ['0x12', '0x13']]);
  const rate = new MesonRpcError('eth_getLogs', -32005, 'rate limit');
  let calls = 0;
  await assert.rejects(fetchLogs(testRpc(() => {calls++; throw rate;}), 16n, 20n), error => error === rate);
  assert.equal(calls, 1);
});

test('Meson rejects a duplicate, out-of-range or removed completion instead of recording coverage', async () => {
  const first = {address: MESON_ESPACE_MAINNET_PROXY, topics: [MESON_COMPLETION_TOPICS.SwapReleased],
    blockNumber: '0x10', logIndex: '0x0', removed: false};
  const expected = await fetchLogs(testRpc(() => [first]), 16n, 17n);
  assert.equal(expected.length, 1);
  for (const rows of [[first, first], [{...first, blockNumber: '0x11'}], [{...first, removed: true}]]) {
    await assert.rejects(fetchLogs(testRpc(() => rows), 16n, 17n), /filter, order or uniqueness/);
  }
});
