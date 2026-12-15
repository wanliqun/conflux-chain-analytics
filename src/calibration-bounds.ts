import {isoUtc, NS, parseUtc} from './analytics/time.js';
import type {FinalizedCore} from './confura/core.js';
import type {MesonRpc} from './meson/rpc.js';
import {checkMesonNetwork, MESON_END_BLOCK, readBlock, type CanonicalBlock} from './meson/window.js';

export function calibrationInterval(from: string, to: string) {
  const start = parseUtc(from);
  const end = parseUtc(to);
  if (start % NS || end % NS || start >= end || start < parseUtc('2026-12-14T00:00:00Z') ||
      end > parseUtc('2026-12-15T00:00:00Z')) throw new RangeError('expected whole seconds within December 14 UTC');
  return {start: start / NS, end: end / NS};
}

export async function coreBounds(core: Pick<FinalizedCore, 'utcBounds' | 'finalizedEpoch'>, start: bigint, end: bigint) {
  const result = await core.utcBounds(155_140_000n, core.finalizedEpoch, start, end);
  if (result.kind !== 'bounded') throw new Error(result.kind);
  return {first: String(result.from.epoch), endExclusive: String(result.to.epoch),
    firstHash: result.from.hash, endHash: result.to.hash, exclusiveUtc: isoUtc(result.to.timestamp * NS)};
}

export async function espaceBounds(rpc: MesonRpc, start: bigint, end: bigint) {
  await checkMesonNetwork(rpc);
  const head = await readBlock(rpc, 'finalized');
  const last = BigInt(head.number);
  if (last < MESON_END_BLOCK || BigInt(head.timestamp) < end) throw new Error('eSpace interval not finalized');
  const blocks = new Map<bigint, CanonicalBlock>([[last, head]]);
  async function block(height: bigint) {
    const value = blocks.get(height) ?? await readBlock(rpc, height);
    blocks.set(height, value);
    return value;
  }
  async function lowerBound(first: bigint, target: bigint) {
    let high = last;
    while (first < high) {
      const middle = (first + high) / 2n;
      if (BigInt((await block(middle)).timestamp) < target) first = middle + 1n;
      else high = middle;
    }
    const at = await block(first);
    const previous = await block(first - 1n);
    if (BigInt(previous.timestamp) >= target || BigInt(at.timestamp) < target || at.parentHash !== previous.hash) {
      throw new Error('inconsistent eSpace UTC boundary');
    }
    return first;
  }
  const first = await lowerBound(MESON_END_BLOCK, start);
  const exclusive = await lowerBound(first, end);
  const upper = await block(exclusive);
  return {first: String(first), endExclusive: String(exclusive),
    firstHash: (await block(first)).hash, endHash: upper.hash, exclusiveUtc: isoUtc(BigInt(upper.timestamp) * NS)};
}
