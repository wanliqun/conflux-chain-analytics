import type pg from 'pg';
import { readSnapshot } from '../analytics/snapshot.js';
import { ceilSeconds, displayInterval, isoUtc, NS, overlap, parseUtc, type Interval } from '../analytics/time.js';
import { POD, USDT0, USDT0_RULE } from './window.js';
import { LIVE_METHOD } from './live.js';
import { mesonActivity, type ActivityRow } from './activity.js';

interface ReviewedSegment {
  first_block: string;
  end_block: string;
  from_time: string;
  to_time: string;
  end_hash: string;
  data_version: string;
  ledger: string | null;
  unresolved_assets: boolean;
  conflict: string | null;
  stale_version: boolean;
}
interface GroupRow {direction: 'inbound' | 'outbound'; counterparty: string; count: string; raw: string; unresolved: string}
interface EventRow {
  segment_first: string; block_number: string; block_hash: string; tx_hash: string; log_index: string;
  event_time: string; direction: 'inbound' | 'outbound'; counterparty: string; amount: string | null;
}

function encodedGross(raw: bigint, unit: string) {
  const digits = raw.toString().padStart(7, '0');
  const fraction = digits.slice(-6).replace(/0+$/, '');
  return {raw: raw.toString(), display: digits.slice(0, -6) + (fraction ? `.${fraction}` : ''), decimals: 6,
    unit, stage: 'encodedGross'};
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

function rollup(groups: GroupRow[], gross: (raw: bigint) => ReturnType<typeof encodedGross>) {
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

  async summary(query: {from: string; to: string; asset?: string}) {
    const asset = query.asset ?? POD;
    if (asset !== POD && asset !== USDT0) throw new RangeError('unsupported Meson eSpace token address');
    const symbol = asset === POD ? 'PoD' : 'USDT0';
    const gross = (raw: bigint) => encodedGross(raw, symbol);
    const review = asset === POD ? 'analytics.meson_reviewed_segment' : `(
      SELECT s.first_block,s.end_block,s.from_time,s.to_time,s.end_hash,s.data_version,s.conflict,s.stale_version,
        CASE WHEN v.evidence->'usdt0'->>'asset'='${USDT0}' AND v.evidence->'usdt0'->>'rule'='${USDT0_RULE}'
          THEN s.ledger END AS ledger
      FROM analytics.meson_reviewed_segment s LEFT JOIN analytics.meson_verification v USING (first_block,data_version))`;
    const request = {from: parseUtc(query.from), to: parseUtc(query.to)};
    const now = this.now();
    return readSnapshot(this.pool, async db => {
      const {rows: [indexed]} = await db.query<ReviewedSegment & {stream_start: string}>(`
        SELECT s.*,(SELECT min(from_time) FROM analytics.meson_reviewed_segment) AS stream_start
        FROM analytics.meson_reviewed_segment s ORDER BY end_block DESC LIMIT 1`);
      const {rows: segments} = await db.query<ReviewedSegment>(`
        SELECT s.*, EXISTS (SELECT FROM analytics.meson_event e WHERE e.segment_first=s.first_block AND e.asset IS NULL) AS unresolved_assets
        FROM ${review} s WHERE s.to_time >= $1 AND s.from_time <= $2 ORDER BY s.first_block`,
      [(BigInt(ceilSeconds(request.from)) - 1n).toString(), ceilSeconds(request.to)]);
      const blockedSeconds = new Set(segments.filter(segment => !segment.ledger).map(segment => segment.to_time));
      const reviewed = segments.flatMap(segment => {
        if (!segment.ledger) return [];
        // A timestamp equal to a prior segment's upper anchor may include logs on either side, even across empty-time segments.
        const from = (BigInt(segment.from_time) + (blockedSeconds.has(segment.from_time) ? 1n : 0n)) * NS;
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
        FROM analytics.meson_event e WHERE event_time >= $2 AND event_time < $3
          AND EXISTS (SELECT FROM analytics.meson_reviewed_segment s WHERE s.first_block=e.segment_first)`,
      [asset, ceilSeconds(request.from), ceilSeconds(request.to)]);
      let metrics: ReturnType<typeof rollup> | null = null;
      let activity: ReturnType<typeof mesonActivity> | null = null;
      let samples: Array<{blockNumber: string; blockHash: string; transactionHash: string; logIndex: string;
        timestamp: string; direction: string; counterpartyChain: string; encodedGross: ReturnType<typeof gross> | null}> = [];
      if (effective.length) {
        const bounds = effective.map(range => ({from: ceilSeconds(range.from), to: ceilSeconds(range.to)}));
        const filter = `asset=$1 AND segment_first=ANY($2::bigint[]) AND EXISTS (
          SELECT FROM jsonb_to_recordset($3::jsonb) AS r("from" bigint,"to" bigint)
          WHERE event_time >= r."from" AND event_time < r."to")`;
        const params = [asset, ids, JSON.stringify(bounds)];
        const {rows: groups} = await db.query<GroupRow>(`
          SELECT direction,counterparty,count(*)::text AS count,coalesce(sum(amount),0)::text AS raw,
            count(*) FILTER (WHERE amount IS NULL)::text AS unresolved
          FROM analytics.meson_event WHERE ${filter} GROUP BY direction,counterparty ORDER BY direction,counterparty`, params);
        metrics = rollup(groups, gross);
        const {rows: operations} = await db.query<ActivityRow>(`
          SELECT direction,event_time,amount,document FROM analytics.meson_event WHERE ${filter}`, params);
        activity = mesonActivity(operations, effective, gross);
        const {rows} = await db.query<EventRow>(`
          SELECT * FROM (SELECT segment_first,block_number,block_hash,tx_hash,log_index,event_time,direction,counterparty,amount,
              row_number() OVER (PARTITION BY direction ORDER BY block_number DESC,log_index DESC) AS sample_rank
            FROM analytics.meson_event WHERE ${filter}) samples WHERE sample_rank<=3
          ORDER BY block_number DESC,log_index DESC`, params);
        samples = rows.map(x => ({blockNumber: x.block_number, blockHash: x.block_hash, transactionHash: x.tx_hash,
          logIndex: x.log_index, timestamp: isoUtc(BigInt(x.event_time) * NS), direction: x.direction,
          counterpartyChain: x.counterparty, encodedGross: x.amount === null ? null : gross(BigInt(x.amount))}));
      }
      const {rows: [latestVerification]} = await db.query<{to_time: string}>(`
        SELECT s.to_time FROM ${review} s WHERE s.ledger IS NOT NULL AND s.to_time > s.from_time +
          CASE WHEN EXISTS (SELECT FROM ${review} previous WHERE previous.ledger IS NULL
            AND previous.to_time=s.from_time) THEN 1 ELSE 0 END
        ORDER BY s.end_block DESC LIMIT 1`);
      const verifiedThrough = latestVerification ? isoUtc(BigInt(latestVerification.to_time) * NS) : null;
      const indexedThrough = indexed ? {blockExclusive: indexed.end_block, blockHash: indexed.end_hash,
        timestamp: isoUtc(BigInt(indexed.to_time) * NS)} : null;
      const observed = indexed ? {from: BigInt(indexed.stream_start) * NS, to: BigInt(indexed.to_time) * NS} : null;
      const gaps = missingRanges.flatMap(range => {
        const inside = observed && overlap(range, observed);
        if (!inside) return [{...displayInterval(range), reason: 'outside_supported_window'}];
        const result = [];
        if (range.from < inside.from) result.push({...displayInterval({from: range.from, to: inside.from}), reason: 'outside_supported_window'});
        const affected = segments.filter(segment => !segment.ledger && overlap(inside,
          {from: BigInt(segment.from_time) * NS, to: (BigInt(segment.to_time) + 1n) * NS}));
        const reason = affected.some(s => s.conflict === 'canonical') ? 'canonical_conflict' :
          affected.some(s => s.conflict || s.stale_version) ? 'verification_invalidated' :
          affected.some(s => s.unresolved_assets) ? 'unresolved_events' : 'missing_verification';
        result.push({...displayInterval(inside), reason});
        if (inside.to < range.to) result.push({...displayInterval({from: inside.to, to: range.to}), reason: 'outside_supported_window'});
        return result;
      });
      const lag = (through: string | null) => through === null ? null : ((now > parseUtc(through) ? now - parseUtc(through) : 0n) / NS).toString();
      return {requested: displayInterval(request), asset: {network: 'conflux-espace-mainnet', address: asset, symbol},
        status: effective.length === 0 ? 'unavailable' : gaps.length || metrics?.some(x => x.encodedGross === null) ? 'partial' : 'complete',
        metrics, users: activity?.users ?? null, daily: activity?.daily ?? null, samples,
        quality: {coverage: {effective: effective.map(displayInterval), gaps},
          resolution: {unresolvedAssetCount: unresolved.unknown_assets, unresolvedAmountCount: unresolved.unknown_amounts},
          observedTimeRange: unresolved.first === null || unresolved.last === null ? null :
            {min: isoUtc(BigInt(unresolved.first) * NS), max: isoUtc(BigInt(unresolved.last) * NS)},
          verification: {method: LIVE_METHOD, segments: reviewed.flatMap(range => {
            const intersection = overlap(request, range);
            return intersection ? [{...displayInterval(intersection), dataVersion: range.segment.data_version,
              evidence: range.segment.ledger}] : [];
          })}, freshness: {indexedThrough, verifiedThrough, asOf: isoUtc(now),
            indexingLagSeconds: lag(indexedThrough?.timestamp ?? null), verificationLagSeconds: lag(verifiedThrough)}}};
    });
  }
}
