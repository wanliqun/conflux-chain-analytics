import type pg from 'pg';
import { chainScope, completedCheckpoints, readCfxEvidence, type Checkpoint, type ReviewEvidence } from './cfx-verification.js';
import { readSnapshot } from './snapshot.js';
import { DAY, NS, ceilSeconds, displayInterval, isoUtc, overlap, parseUtc, utcDay, type Interval } from './time.js';

export interface CfxQuery {
  from: string;
  to: string;
}

type GapReason = 'missing_verification' | 'verification_invalidated' | 'canonical_conflict' | 'unresolved_events';
type Availability = 'complete' | 'partial' | 'unavailable';

interface VerificationRow {
  first_epoch: string;
  last_epoch: string;
  utc_from: string | null;
  utc_to: string | null;
  status: 'verified' | 'invalidated' | 'conflict';
  evidence: unknown;
}

interface Covered {
  interval: Interval;
  first: bigint;
  end: bigint;
  evidence: ReviewEvidence;
}

interface Gap {
  interval: Interval;
  reason: GapReason;
}

const priority: GapReason[] = ['canonical_conflict', 'unresolved_events', 'verification_invalidated', 'missing_verification'];

export const trustedFacts = `
  WITH trusted AS (
    SELECT f.*, e.epoch, e.tx_hash, e.tx_log_index
    FROM analytics.cfx_fact f JOIN analytics.cfx_raw_event e USING (block_hash, log_index)
    WHERE e.parse_status = 'resolved' AND EXISTS (
      SELECT 1 FROM jsonb_to_recordset($1::jsonb) AS v(from_s bigint, to_s bigint, first_epoch bigint, end_epoch bigint)
      WHERE f.event_timestamp >= v.from_s AND f.event_timestamp < v.to_s
        AND e.epoch >= v.first_epoch AND e.epoch < v.end_epoch
    )
  )
`;

interface Totals {
  day: string | null;
  forward_drip: string;
  reverse_drip: string;
  forward_count: string;
  reverse_count: string;
}
const zero: Totals = {day: null, forward_drip: '0', reverse_drip: '0', forward_count: '0', reverse_count: '0'};

function amount(drip: string) {
  const raw = BigInt(drip);
  const digits = (raw < 0n ? -raw : raw).toString().padStart(19, '0');
  const fraction = digits.slice(-18).replace(/0+$/, '');
  return {
    raw: raw.toString(), display: (raw < 0n ? '-' : '') + digits.slice(0, -18) + (fraction ? '.' + fraction : ''),
    unit: 'Drip' as const, decimals: 18 as const,
  };
}

function metrics(row: Totals) {
  return {
    coreToEspace: {amount: amount(row.forward_drip), count: row.forward_count},
    espaceToCore: {amount: amount(row.reverse_drip), count: row.reverse_count},
    netToEspace: amount((BigInt(row.forward_drip) - BigInt(row.reverse_drip)).toString()),
  };
}

function intersects(first: bigint, last: bigint, row: VerificationRow) {
  return BigInt(row.first_epoch) <= last && BigInt(row.last_epoch) >= first;
}

export function partition(request: Interval, covered: Pick<Covered, 'interval'>[], blocked: Gap[]) {
  const cuts = new Set([request.from, request.to]);
  for (const {interval} of [...covered, ...blocked]) {
    cuts.add(interval.from);
    cuts.add(interval.to);
  }
  const points = [...cuts].sort((a, b) => a < b ? -1 : a === b ? 0 : 1);
  const effective: Interval[] = [];
  const gaps: Gap[] = [];
  for (let index = 1; index < points.length; index++) {
    const interval = {from: points[index - 1], to: points[index]};
    if (covered.some(row => overlap(row.interval, interval))) {
      const last = effective.at(-1);
      if (last?.to === interval.from) last.to = interval.to;
      else effective.push(interval);
    } else {
      const reason = priority.find(reason => blocked.some(row => row.reason === reason && overlap(row.interval, interval)))
        ?? 'missing_verification';
      const last = gaps.at(-1);
      if (last?.interval.to === interval.from && last.reason === reason) last.interval.to = interval.to;
      else gaps.push({interval, reason});
    }
  }
  const status: Availability = effective.length === 0 ? 'unavailable' : gaps.length > 0 ? 'partial' : 'complete';
  return { effective, gaps, status };
}

function freshness(checkpoints: Checkpoint[], verifiedThrough: bigint | null, now: bigint) {
  let last: Checkpoint | undefined;
  const origin = checkpoints[0]?.first_epoch;
  for (const row of checkpoints) {
    if (last && BigInt(last.last_epoch) + 1n !== BigInt(row.first_epoch)) break;
    last = row;
  }
  const indexedTimestamp = last ? BigInt(last.upper_pivot_timestamp) * NS : null;
  const lag = (timestamp: bigint | null) => timestamp === null ? null : (now > timestamp ? (now - timestamp) / NS : 0n).toString();
  return {
    indexedThrough: last ? {
      firstEpoch: origin,
      lastEpoch: last.last_epoch,
      pivotHash: last.upper_pivot_hash,
      timestamp: isoUtc(indexedTimestamp!),
    } : null,
    indexingLagSeconds: lag(indexedTimestamp),
    verifiedThrough: verifiedThrough === null ? null : {timestamp: isoUtc(verifiedThrough)},
    verificationLagSeconds: lag(verifiedThrough),
    asOf: isoUtc(now),
  };
}

function daily(effective: Interval[], totals: Totals[]) {
  const byDay = new Map(totals.filter(row => row.day !== null).map(row => [BigInt(row.day!), row]));
  const spans = new Map<bigint, Interval[]>();
  for (const interval of effective) {
    for (let day = utcDay(interval.from); day <= utcDay(interval.to - 1n); day++) {
      const clipped = overlap(interval, {from: day * DAY, to: (day + 1n) * DAY})!;
      const previous = spans.get(day) ?? [];
      previous.push(clipped);
      spans.set(day, previous);
    }
  }
  return [...spans].map(([day, ranges]) => ({
    day: isoUtc(day * DAY).slice(0, 10), effective: ranges.map(displayInterval), ...metrics(byDay.get(day) ?? zero),
  }));
}

export class CfxAnalyticsService {
  constructor(private readonly pool: Pick<pg.Pool, 'connect'>, private readonly now = Date.now) {}

  async coverage(client: pg.PoolClient, request: Interval) {
      const checkpoints = await completedCheckpoints(client);
      const {rows: source} = await client.query<VerificationRow>(`
        SELECT * FROM analytics.cfx_verification
      `);
      const {rows: unresolved} = await client.query<{epoch: string}>(`
        SELECT DISTINCT epoch FROM analytics.cfx_raw_event WHERE parse_status = 'unresolved' ORDER BY epoch
      `);
      const {rows: [observed]} = await client.query<{first: string | null; last: string | null}>(`
        SELECT min(f.event_timestamp)::text AS first, max(f.event_timestamp)::text AS last
        FROM analytics.cfx_fact f JOIN analytics.cfx_raw_event e USING (block_hash, log_index)
        WHERE e.parse_status = 'resolved' AND f.event_timestamp >= $1 AND f.event_timestamp < $2
      `, [ceilSeconds(request.from), ceilSeconds(request.to)]);
      const covered: Covered[] = [];
      const blocked: Gap[] = [];
      const knownUnresolvedEpochs = new Set<string>();
      let hasKnownResolutionScope = false;
      let verifiedThrough: bigint | null = null;
      for (const row of source) {
        if (row.utc_from === null || row.utc_to === null) continue;
        const evidence = readCfxEvidence(row.evidence, { ...row, utc_from: row.utc_from, utc_to: row.utc_to }, checkpoints);
        if (!evidence) continue;
        const scope = chainScope(evidence.boundary);
        const conflict = source.some(record => record.status === 'conflict' && intersects(scope.proofFirst, scope.proofLast, record));
        const affected = unresolved.filter(record => BigInt(record.epoch) >= scope.first && BigInt(record.epoch) < scope.end);
        if (row.status === 'verified' && !conflict && affected.length === 0) {
          const end = BigInt(row.utc_to) * NS;
          verifiedThrough = verifiedThrough === null || end > verifiedThrough ? end : verifiedThrough;
        }
        const interval = overlap(request, {from: BigInt(row.utc_from) * NS, to: BigInt(row.utc_to) * NS});
        if (!interval) continue;
        hasKnownResolutionScope = true;
        for (const event of affected) knownUnresolvedEpochs.add(event.epoch);
        if (conflict || affected.length || row.status !== 'verified') {
          blocked.push({interval, reason: conflict ? 'canonical_conflict'
            : affected.length > 0 ? 'unresolved_events' : 'verification_invalidated'});
          continue;
        }
        covered.push({interval, first: scope.first, end: scope.end, evidence});
      }
      const {status, effective, gaps} = partition(request, covered, blocked);
      const resolutionUnknown = unresolved.length > knownUnresolvedEpochs.size || !hasKnownResolutionScope && unresolved.length > 0;
      const quality = {
        observedTimeRange: observed.first === null || observed.last === null ? null : {
          min: isoUtc(BigInt(observed.first) * NS), max: isoUtc(BigInt(observed.last) * NS),
        },
        effective: effective.map(displayInterval),
        gaps: gaps.map(gap => ({...displayInterval(gap.interval), reason: gap.reason})),
        verification: covered.map(row => ({...displayInterval(row.interval),
          reference: row.evidence.reference, dataVersion: row.evidence.dataVersion})),
        resolution: {unresolvedEpochs: [...knownUnresolvedEpochs], unknown: resolutionUnknown},
        freshness: freshness(checkpoints, verifiedThrough, BigInt(this.now()) * 1_000_000n),
      };
      const filter = JSON.stringify(covered.map(row => ({
        from_s: ceilSeconds(row.interval.from), to_s: ceilSeconds(row.interval.to),
        first_epoch: row.first.toString(), end_epoch: row.end.toString(),
      })));
      return {status, quality, filter, effective};
  }

  async summary(query: CfxQuery) {
    const requested = {from: query.from, to: query.to};
    const request = {from: parseUtc(requested.from), to: parseUtc(requested.to)};
    if (request.from >= request.to) throw new RangeError('expected an increasing UTC interval');
    return readSnapshot(this.pool, async client => {
      const {status, quality, filter, effective} = await this.coverage(client, request);
      if (status === 'unavailable') return {requested, status, quality, metrics: null, daily: null, samples: []};
      const {rows: totals} = await client.query<Totals>(trustedFacts + `
        SELECT (event_timestamp / 86400)::text AS day,
          COALESCE(sum(amount_drip) FILTER (WHERE event_name = 'Call'), 0)::text AS forward_drip,
          COALESCE(sum(amount_drip) FILTER (WHERE event_name = 'Withdraw'), 0)::text AS reverse_drip,
          count(*) FILTER (WHERE event_name = 'Call')::text AS forward_count,
          count(*) FILTER (WHERE event_name = 'Withdraw')::text AS reverse_count
        FROM trusted GROUP BY GROUPING SETS ((event_timestamp / 86400), ())
      `, [filter]);
      const {rows: samples} = await client.query<{
        tx_hash: string; block_hash: string; log_index: string; tx_log_index: string; epoch: string;
        pivot_hash: string; event_name: 'Call' | 'Withdraw'; event_timestamp: string; amount_drip: string;
      }>(trustedFacts + `
        SELECT tx_hash, block_hash, log_index, tx_log_index, epoch, pivot_hash, event_name, event_timestamp, amount_drip
        FROM trusted ORDER BY event_timestamp DESC, epoch DESC, block_hash, log_index LIMIT 5
      `, [filter]);
      return {
        requested, status, quality, metrics: metrics(totals.find(row => row.day === null) ?? zero),
        daily: daily(effective, totals),
        samples: samples.map(row => ({
          network: 'conflux-mainnet' as const, space: 'core' as const,
          transactionHash: row.tx_hash, blockHash: row.block_hash, logIndex: row.log_index,
          transactionLogIndex: row.tx_log_index, epoch: row.epoch, pivotHash: row.pivot_hash,
          event: row.event_name, eventTimestamp: isoUtc(BigInt(row.event_timestamp) * NS), amount: amount(row.amount_drip),
        })),
      };
    });
  }
}
