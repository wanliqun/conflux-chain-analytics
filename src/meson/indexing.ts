import { MesonDataConflict } from './conflict.js';
import { MESON_COMPLETION_TOPICS, MESON_ESPACE_MAINNET_PROXY } from './decoder.js';
import { fetchLogs, prepareEvent, sameCompletion } from './prepare.js';
import { ESPACE_ARCHIVE, type MesonRpc } from './rpc.js';
import { MesonStore, type MesonSegment } from './store.js';
import { checkWindow, MESON_END_BLOCK, MESON_FIRST_BLOCK, MESON_FROM, MESON_RULE, MESON_TO, POD, readBlock, USDT0_IMPLEMENTATION } from './window.js';

export const MESON_SEGMENT_BLOCKS = 8000n;
export const MESON_LOCK = '191670660458870786';

export async function prepareSegment(rpc: MesonRpc, first: bigint, end: bigint, compareSplit = false, liveFromTime?: bigint, usdt0Units = false): Promise<MesonSegment> {
  const lower = await readBlock(rpc, first);
  const upper = await readBlock(rpc, end);
  // Segment time boundaries include the first equal-timestamp block group across adjacent segments.
  const fromTime = liveFromTime ?? (first === MESON_FIRST_BLOCK ? BigInt(Date.parse(MESON_FROM) / 1000) : BigInt(lower.timestamp));
  const toTime = liveFromTime === undefined && end === MESON_END_BLOCK ? BigInt(Date.parse(MESON_TO) / 1000) : BigInt(upper.timestamp);
  const logs = await fetchLogs(rpc, first, end);
  if (compareSplit && end - first > 1n) {
    const middle = first + (end - first) / 2n;
    const split = [...await fetchLogs(rpc, first, middle), ...await fetchLogs(rpc, middle, end)];
    if (logs.length !== split.length || !logs.every((log, i) => sameCompletion(log, split[i]))) {
      throw new Error('Meson small-window split enumeration differs');
    }
  }
  const events = [];
  let precedingTimestamp = fromTime;
  for (const log of logs) {
    const event = await prepareEvent(rpc, log, usdt0Units);
    const timestamp = BigInt(event.timestamp);
    if (timestamp < precedingTimestamp || timestamp > toTime || (liveFromTime === undefined && end === MESON_END_BLOCK && timestamp === toTime)) {
      throw new MesonDataConflict(`Meson event timestamp outside its canonical time segment: ${event.id}`, {log, fromTime: String(fromTime), toTime: String(toTime)}, 'canonical');
    }
    precedingTimestamp = timestamp;
    events.push(event);
  }
  return {first: first.toString(), end: end.toString(), fromTime: fromTime.toString(), toTime: toTime.toString(),
    anchor: {firstHash: lower.hash, endHash: upper.hash}, events};
}

export async function indexMesonWindow(store: MesonStore, rpc: MesonRpc, mode: 'small' | 'full', stop?: AbortSignal, usdt0Units = false) {
  const bounds = await checkWindow(rpc);
  const contract = {endpoint: ESPACE_ARCHIVE, chainId: '0x406', proxy: MESON_ESPACE_MAINNET_PROXY,
    topics: Object.values(MESON_COMPLETION_TOPICS), asset: POD, rule: MESON_RULE,
    from: MESON_FROM, to: MESON_TO, lowerHash: bounds.lower.hash, upperHash: bounds.upper.hash,
    segmentBlocks: MESON_SEGMENT_BLOCKS.toString(), ...(usdt0Units ? {usdt0Implementation: USDT0_IMPLEMENTATION} : {})};
  const next = await store.freeze(MESON_FIRST_BLOCK, MESON_END_BLOCK, contract);
  const limit = mode === 'small' ? MESON_FIRST_BLOCK + MESON_SEGMENT_BLOCKS : MESON_END_BLOCK;
  // Recheck the same committed segment in small mode to exercise exact replay.
  for (let current = mode === 'small' ? MESON_FIRST_BLOCK : next; current < limit;) {
    stop?.throwIfAborted();
    const end = current + MESON_SEGMENT_BLOCKS < limit ? current + MESON_SEGMENT_BLOCKS : limit;
    const segment = await prepareSegment(rpc, current, end, mode === 'small', undefined, usdt0Units);
    await store.save(MESON_FIRST_BLOCK, segment);
    console.info(JSON.stringify({segment: [segment.first, segment.end], events: segment.events.length,
      pod: segment.events.filter(event => event.asset === POD).length,
      issues: segment.events.filter(event => event.reason).map(event => [event.id, event.reason])}));
    current = end;
  }
}
