import type pg from 'pg';
import type {CorePivot, CoreScanContract, FinalizedCore} from '../confura/core.js';
import {CROSS_SPACE_TOPICS, isCrossSpaceAddress, type ScanLog} from '../crossspace/decoder.js';
import {chainScope, completedCheckpoints, readCfxEvidence, registerCfxVerification,
  snapshotCfxVerification, stableCfxReviewKind} from './cfx-verification.js';
import {readSnapshot} from './snapshot.js';

type Snapshot = Awaited<ReturnType<typeof snapshotCfxVerification>>;
type Core = Pick<FinalizedCore, 'pivotAt' | 'finalizedEpoch'>;

export async function recalculateCfx(rows: Snapshot['rows'], pivot: Core['pivotAt']) {
  const positions = new Set<string>();
  for (const row of rows) {
    const raw = row.raw_log as ScanLog;
    const position = `${row.tx_hash}:${row.tx_log_index}`;
    if (!isCrossSpaceAddress(raw.address) || raw.blockHash.toLowerCase() !== row.block_hash ||
      raw.transactionHash.toLowerCase() !== row.tx_hash || BigInt(raw.epochNumber).toString() !== row.epoch ||
      BigInt(raw.logIndex).toString() !== row.log_index || BigInt(raw.transactionLogIndex).toString() !== row.tx_log_index ||
      positions.has(position)) throw new Error('inconsistent CFX log identity');
    positions.add(position);
    const [signature, source, destination] = raw.topics.map(topic => topic.toLowerCase());
    const call = signature === CROSS_SPACE_TOPICS.call;
    if (!call && signature !== CROSS_SPACE_TOPICS.withdraw) {
      if (row.fact || (signature !== CROSS_SPACE_TOPICS.create && signature !== CROSS_SPACE_TOPICS.outcome)) {
        throw new Error('unrecognized CFX event');
      }
      continue;
    }
    const data = raw.data.slice(2);
    const left = /^0x[0-9a-f]{40}0{24}$/;
    if (!/^0x[0-9a-f]+$/i.test(raw.data) || raw.topics.length !== 3 || !left.test(source) ||
      !(call ? left : /^0x0{24}[0-9a-f]{40}$/).test(destination) ||
      (call ? data.length < 256 || BigInt('0x' + data.slice(128, 192)) !== 96n : data.length !== 128)) {
      throw new Error('invalid CFX event layout');
    }
    if (call) {
      const size = BigInt('0x' + data.slice(192, 256));
      if (256n + ((size + 31n) / 32n) * 64n !== BigInt(data.length) || !/^0*$/.test(data.slice(256 + Number(size) * 2))) {
        throw new Error('invalid CFX event tail');
      }
    }
    const amount = BigInt('0x' + data.slice(0, 64));
    if (amount === 0n && !row.fact) continue;
    const fact = row.fact;
    if (!fact || amount === 0n || fact.amount_drip !== amount.toString() || fact.event_name !== (call ? 'Call' : 'Withdraw') ||
      fact.source_address !== source.slice(0, 42) || fact.destination_address !== (call ? destination.slice(0, 42) : '0x' + destination.slice(-40))) {
      throw new Error('independent CFX calculation disagrees with indexed fact');
    }
    const at = await pivot(BigInt(row.epoch));
    if (at.hash !== fact.pivot_hash || at.timestamp.toString() !== fact.event_timestamp) throw new Error('CFX fact pivot changed');
  }
}

async function reviewGap(pool: pg.Pool, start: bigint, target: bigint) {
  return readSnapshot(pool, async client => {
    const checkpoints = await completedCheckpoints(client);
    const {rows} = await client.query(`SELECT * FROM analytics.cfx_verification
      WHERE status = 'verified' AND last_epoch >= $1 AND first_epoch < $2 ORDER BY first_epoch`, [start, target]);
    let first = start;
    let stop = target;
    let previous: {hash: string; utc: string} | undefined;
    let following: {hash: string; utc: string} | undefined;
    let cursor = 0;
    for (const row of rows) {
      while (cursor < checkpoints.length && BigInt(checkpoints[cursor].last_epoch) < BigInt(row.first_epoch)) cursor++;
      let next = cursor;
      while (next < checkpoints.length && BigInt(checkpoints[next].first_epoch) <= BigInt(row.last_epoch)) next++;
      const evidence = readCfxEvidence(row.evidence, row, checkpoints.slice(cursor, next));
      if (!evidence) throw new Error('invalid CFX review; inspect before resuming');
      const scope = chainScope(evidence.boundary);
      if (scope.first > first) {
        if (scope.first <= stop) {
          stop = scope.first;
          following = {hash: evidence.boundary.lower.at.hash, utc: evidence.boundary.utcFrom};
        }
        break;
      }
      if (scope.end >= first) {
        if (scope.first === first && previous && previous.hash !== evidence.boundary.lower.at.hash) {
          throw new Error('inconsistent existing CFX boundaries');
        }
        first = scope.end;
        previous = {hash: evidence.boundary.upper.at.hash, utc: evidence.boundary.utcTo};
      }
    }
    let end = first;
    for (const checkpoint of checkpoints) {
      const last = BigInt(checkpoint.last_epoch);
      if (last < end) continue;
      if (BigInt(checkpoint.first_epoch) > end || end >= stop || end - first >= 1024n) break;
      for (const contract of [checkpoint.scan_contract, checkpoint.final_scan_contract]) {
        const {method, filter, reverse, limit} = contract as CoreScanContract;
        if (method !== 'cfx_scanLogs' || reverse !== false || !Number.isInteger(limit) || limit < 1 || limit > 1000 ||
          !isCrossSpaceAddress(filter.address) ||
          BigInt(filter.fromEpoch) !== BigInt(checkpoint.first_epoch) || BigInt(filter.toEpoch) !== last ||
          Object.keys(filter).length !== 3) throw new Error('unexpected CFX scan contract');
      }
      end = last + 1n < stop ? last + 1n : stop;
    }
    const {rows: missing} = await client.query(`
      SELECT 1 FROM analytics.cfx_checkpoint c
      WHERE c.scan_completed AND c.last_epoch >= $1 AND c.first_epoch < $2 AND $1 < $2
        AND c.next_cursor->>'lastEvent' IS NOT NULL AND NOT EXISTS (
          SELECT 1 FROM analytics.cfx_raw_event e
          WHERE e.block_hash = split_part(c.next_cursor->>'lastEvent', ':', 1)
            AND e.log_index = split_part(c.next_cursor->>'lastEvent', ':', 2)::bigint
            AND e.epoch BETWEEN c.first_epoch AND c.last_epoch
        ) LIMIT 1`, [first, end]);
    if (missing.length) throw new Error('CFX terminal event missing from completed checkpoint');
    return {first, end, stop, previous, following};
  });
}

export async function verifyCfxSegment(pool: pg.Pool, core: Core, start: bigint, until?: bigint) {
  const target = until ?? core.finalizedEpoch;
  if (target > core.finalizedEpoch) throw new Error('CFX target not finalized');
  const {first, end, stop, previous, following} = await reviewGap(pool, start, target);
  if (first >= target) return null;
  const pivots = new Map<bigint, CorePivot>();
  async function pivot(epoch: bigint) {
    const block = pivots.get(epoch) ?? await core.pivotAt(epoch);
    pivots.set(epoch, block);
    return block;
  }
  async function anchor(epoch: bigint) {
    const block = await pivot(epoch);
    return {...block, epoch: epoch.toString(), timestamp: block.timestamp.toString()};
  }
  let closed = end;
  while (closed > first && (await pivot(closed - 1n)).timestamp === (await pivot(closed)).timestamp) closed--;
  if (until && end === until && closed !== until) throw new Error('CFX end splits a second');
  if (closed === first) {
    if (until) throw new Error('CFX range needs more completed checkpoints');
    return null;
  }
  const lower = {previous: await anchor(first - 1n), at: await anchor(first)};
  const upper = {previous: await anchor(closed - 1n), at: await anchor(closed)};
  if ((previous && previous.hash !== lower.at.hash) || (closed === stop && following && following.hash !== upper.at.hash)) {
    throw new Error('adjacent CFX verification anchors disagree');
  }
  const input = {lower, upper, utcFrom: previous?.utc ?? lower.at.timestamp,
    utcTo: closed === stop && following ? following.utc : upper.at.timestamp};
  const snapshot = await snapshotCfxVerification(pool, input);
  await recalculateCfx(snapshot.rows, pivot);
  const result = await registerCfxVerification(pool, input, snapshot.dataVersion,
    `A-06 completed scans, independent ABI and finalized pivots [${first},${closed})`, stableCfxReviewKind);
  return {first: first.toString(), end: closed.toString(), resolution: result.resolution, dataVersion: result.dataVersion};
}
