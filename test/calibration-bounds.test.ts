import assert from 'node:assert/strict';
import {test} from 'node:test';
import {calibrationInterval, coreBounds, espaceBounds} from '../src/calibration-bounds.js';
import {MESON_END_BLOCK} from '../src/meson/window.js';
import type {MesonRpc} from '../src/meson/rpc.js';

const midnight = '2026-12-14T00:00:00Z';
const {start, end} = calibrationInterval(midnight, '2026-12-14T00:00:03Z');
const hash = (height: bigint) => '0x' + height.toString(16).padStart(64, '0');
const first = MESON_END_BLOCK + 5n;

function chain(broken?: bigint): MesonRpc {
  const seen = new Set<bigint>();
  return {async read<Result>(method: string, params: unknown[]) {
    if (method === 'eth_chainId') return '0x406' as Result;
    assert.equal(method, 'eth_getBlockByNumber');
    const height = params[0] === 'finalized' ? first + 12n : BigInt(String(params[0]));
    assert.ok(!seen.has(height));
    seen.add(height);
    return {number: String(height), transactions: [], timestamp: String(start + ((height - first) >> 1n)),
      hash: height === 0n ? '0xf6cec5af1ee95f56038fc30589bcfeb4b960075c3c76b8a0eaa6d36e8e623b50' : hash(height),
      parentHash: hash(height === 0n || height === broken ? 0n : height - 1n)} as Result;
  }};
}

test('calibration maps both UTC edges to the first block of the second, without rereading blocks', async () => {
  assert.deepEqual(await espaceBounds(chain(), start, end), {first: String(first), endExclusive: String(first + 6n),
    firstHash: hash(first), endHash: hash(first + 6n), exclusiveUtc: '2026-12-14T00:00:03Z'});
  await assert.rejects(espaceBounds(chain(first), start, end), /inconsistent/);
  await assert.rejects(espaceBounds(chain(first + 6n), start, end), /inconsistent/);
  await assert.rejects(espaceBounds(chain(), start, end + 4n), /not finalized/);
});

test('calibration fails closed for invalid days, fractional seconds and insufficient Core finality', async () => {
  for (const to of [midnight, '2026-12-14T00:01:00.1Z', '2026-12-15T00:00:01Z']) {
    assert.throws(() => calibrationInterval(midnight, to), /whole seconds/);
  }
  await assert.rejects(coreBounds({finalizedEpoch: first, async utcBounds() {
    return {kind: 'finalized-upper-insufficient'};
  }}, start, end), /insufficient/);
});
