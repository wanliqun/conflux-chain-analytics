import type pg from 'pg';
import { readSnapshot } from '../analytics/snapshot.js';
import { ceilSeconds, displayInterval, isoUtc, NS, overlap, parseUtc, type Interval } from '../analytics/time.js';
import { MESON_FIRST_BLOCK, MESON_FROM, MESON_RULE, MESON_TO, POD } from './window.js';

interface ReviewedSegment {
  first_block: string;
  end_block: string;
  from_time: string;
  to_time: string;
  end_hash: string;
  data_version: string;
  ledger: string | null;
  unresolved_assets: boolean;
}
interface GroupRow {direction: 'inbound' | 'outbound'; counterparty: string; count: string; raw: string; unresolved: string}
interface EventRow {
  segment_first: string; block_number: string; block_hash: string; tx_hash: string; log_index: string;
  event_time: string; direction: 'inbound' | 'outbound'; counterparty: string; amount: string | null;
}

function gross(raw: bigint) {
  const digits = raw.toString().padStart(7, '0');
  const fraction = digits.slice(-6).replace(/0+$/, '');
  return {raw: raw.toString(), display: digits.slice(0, -6) + (fraction ? `.${fraction}` : ''), decimals: 6,
    unit: 'PoD', stage: 'encodedGross'};
}

function union(ranges: Interval[]): Interval[] {
  const result: Interval[] = [];
  for (const range of ranges) {
    const last = result.at(-1);
    if (last && last.to >= range.from) {
      if (last.to < range.to) last.to = range.to;
    } else result.push({...range});
  }
  return result;
}

function missing(request: Interval, effective: Interval[]) {
  const gaps = [];
  let from = request.from;
  for (const range of effective) {
    if (from < range.from) gaps.push({from, to: range.from});
    from = range.to;
  }
  if (from < request.to) gaps.push({from, to: request.to});
  return gaps;
}

function rollup(groups: GroupRow[]) {
  return (['inbound', 'outbound'] as const).map(direction => {
    const items = groups.filter(group => group.direction === direction);
    let count = 0n, raw = 0n, unknown = 0n;
    for (const item of items) {
      count += BigInt(item.count); raw += BigInt(item.raw); unknown += BigInt(item.unresolved);
    }
    return {direction, count: count.toString(), encodedGross: unknown ? null : gross(raw), amountUnresolved: unknown.toString(),
      counterparties: items.map(item => ({chain: item.counterparty, count: item.count,
        encodedGross: BigInt(item.unresolved) ? null : gross(BigInt(item.raw)), amountUnresolved: item.unresolved}))};
  });
}

export class MesonAnalyticsService {
  constructor(private readonly pool: pg.Pool, private readonly now = () => BigInt(Date.now()) * 1_000_000n) {}

  async summary(query: {from: string; to: string}) {
    const request = {from: parseUtc(query.from), to: parseUtc(query.to)};
    const now = this.now();
    return readSnapshot(this.pool, async db => {
      const {rows: [checkpoint]} = await db.query<{next_block: string}>(
        'SELECT next_block FROM analytics.meson_checkpoint WHERE first_block=$1', [MESON_FIRST_BLOCK]);
      const {rows: segments} = await db.query<ReviewedSegment>(`
        SELECT s.first_block,s.end_block,s.from_time,s.to_time,s.anchor->>'endHash' AS end_hash,s.data_version,
          v.evidence->>'ledgerSha256' AS ledger, EXISTS (
            SELECT FROM analytics.meson_event e WHERE e.segment_first=s.first_block AND e.asset IS NULL
          ) AS unresolved_assets
        FROM analytics.meson_segment s
        LEFT JOIN analytics.meson_verification v ON s.first_block=v.first_block AND s.data_version=v.data_version
          AND v.evidence->>'asset'=$3 AND v.evidence->>'rule'=$4
          AND v.evidence->>'method'='single-archive-independent-receipts-v1'
        WHERE s.first_block >= $1 AND s.end_block <= $2 ORDER BY s.first_block`,
      [MESON_FIRST_BLOCK, checkpoint?.next_block ?? MESON_FIRST_BLOCK, POD, MESON_RULE]);
      const reviewed = segments.flatMap((segment, i) => {
        if (!segment.ledger) return [];
        // An unchecked preceding segment could contain events at the same second as this segment's first block.
        const from = (BigInt(segment.from_time) + (i > 0 && !segments[i - 1].ledger ? 1n : 0n)) * NS;
        const to = BigInt(segment.to_time) * NS;
        return from < to ? [{segment, from, to}] : [];
      });
      const effective = union(reviewed.flatMap(range => overlap(request, range) ?? []));
      const missingRanges = missing(request, effective);
      const ids = segments.filter(x => x.ledger).map(x => x.first_block);
      const {rows: [unresolved]} = await db.query<{unknown_assets: string; unknown_amounts: string; first: string | null; last: string | null}>(`
        SELECT count(*) FILTER (WHERE asset IS NULL)::text AS unknown_assets,
          count(*) FILTER (WHERE asset=$1 AND amount IS NULL)::text AS unknown_amounts,
          min(event_time) FILTER (WHERE asset=$1)::text AS first,max(event_time) FILTER (WHERE asset=$1)::text AS last
        FROM analytics.meson_event WHERE block_number >= $4 AND event_time >= $2 AND event_time < $3`,
      [POD, ceilSeconds(request.from), ceilSeconds(request.to), MESON_FIRST_BLOCK]);
      let metrics: ReturnType<typeof rollup> | null = null;
      let samples: Array<{blockNumber: string; blockHash: string; transactionHash: string; logIndex: string;
        timestamp: string; direction: string; counterpartyChain: string; encodedGross: ReturnType<typeof gross> | null}> = [];
      if (effective.length) {
        const bounds = effective.map(range => ({from: ceilSeconds(range.from), to: ceilSeconds(range.to)}));
        const filter = `asset=$1 AND segment_first=ANY($2::bigint[]) AND EXISTS (
          SELECT FROM jsonb_to_recordset($3::jsonb) AS r("from" bigint,"to" bigint)
          WHERE event_time >= r."from" AND event_time < r."to")`;
        const params = [POD, ids, JSON.stringify(bounds)];
        const {rows: groups} = await db.query<GroupRow>(`
          SELECT direction,counterparty,count(*)::text AS count,coalesce(sum(amount),0)::text AS raw,
            count(*) FILTER (WHERE amount IS NULL)::text AS unresolved
          FROM analytics.meson_event WHERE ${filter} GROUP BY direction,counterparty ORDER BY direction,counterparty`, params);
        metrics = rollup(groups);
        const {rows} = await db.query<EventRow>(`
          SELECT * FROM (SELECT segment_first,block_number,block_hash,tx_hash,log_index,event_time,direction,counterparty,amount,
              row_number() OVER (PARTITION BY direction ORDER BY block_number DESC,log_index DESC) AS sample_rank
            FROM analytics.meson_event WHERE ${filter}) samples WHERE sample_rank<=3
          ORDER BY block_number DESC,log_index DESC`, params);
        samples = rows.map(x => ({blockNumber: x.block_number, blockHash: x.block_hash, transactionHash: x.tx_hash,
          logIndex: x.log_index, timestamp: isoUtc(BigInt(x.event_time) * NS), direction: x.direction,
          counterpartyChain: x.counterparty, encodedGross: x.amount === null ? null : gross(BigInt(x.amount))}));
      }
      const indexed = segments.at(-1), verified = reviewed.at(-1);
      const verifiedThrough = verified ? isoUtc(verified.to) : null;
      const indexedThrough = indexed ? {blockExclusive: indexed.end_block, blockHash: indexed.end_hash,
        timestamp: isoUtc(BigInt(indexed.to_time) * NS)} : null;
      const approved = {from: parseUtc(MESON_FROM), to: parseUtc(MESON_TO)};
      const gaps = missingRanges.flatMap(range => {
        const inside = overlap(range, approved);
        if (!inside) return [{...displayInterval(range), reason: 'outside_supported_window'}];
        const result = [];
        if (range.from < inside.from) result.push({...displayInterval({from: range.from, to: inside.from}), reason: 'outside_supported_window'});
        const unresolvedSegment = segments.some(segment => segment.unresolved_assets &&
          overlap(inside, {from: BigInt(segment.from_time) * NS, to: BigInt(segment.to_time) * NS}));
        result.push({...displayInterval(inside), reason: unresolvedSegment ? 'unresolved_events' : 'missing_verification'});
        if (inside.to < range.to) result.push({...displayInterval({from: inside.to, to: range.to}), reason: 'outside_supported_window'});
        return result;
      });
      const lag = (through: string | null) => through === null ? null : ((now > parseUtc(through) ? now - parseUtc(through) : 0n) / NS).toString();
      return {requested: displayInterval(request), asset: {network: 'conflux-espace-mainnet', address: POD, symbol: 'PoD'},
        status: effective.length === 0 ? 'unavailable' : gaps.length || metrics?.some(x => x.encodedGross === null) ? 'partial' : 'complete',
        metrics, samples, quality: {coverage: {effective: effective.map(displayInterval), gaps},
          resolution: {unresolvedAssetCount: unresolved.unknown_assets, unresolvedAmountCount: unresolved.unknown_amounts},
          observedTimeRange: unresolved.first === null || unresolved.last === null ? null :
            {min: isoUtc(BigInt(unresolved.first) * NS), max: isoUtc(BigInt(unresolved.last) * NS)},
          verification: {method: 'single-archive-independent-receipts-v1', segments: reviewed.flatMap(range => {
            const intersection = overlap(request, range);
            return intersection ? [{...displayInterval(intersection), dataVersion: range.segment.data_version,
              evidence: range.segment.ledger}] : [];
          })}, freshness: {indexedThrough, verifiedThrough, asOf: isoUtc(now),
            indexingLagSeconds: lag(indexedThrough?.timestamp ?? null), verificationLagSeconds: lag(verifiedThrough)}}};
    });
  }
}
