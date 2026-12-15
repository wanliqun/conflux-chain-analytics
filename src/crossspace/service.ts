import type pg from 'pg';
import {CfxAnalyticsService, partition, trustedFacts, type CfxQuery} from '../analytics/cfx-service.js';
import {readSnapshot} from '../analytics/snapshot.js';
import {DAY, NS, ceilSeconds, displayInterval, isoUtc, overlap, parseUtc, utcDay, type Interval} from '../analytics/time.js';
import type {TokenFact} from './token.js';

type Pool = Pick<pg.Pool, 'connect'>;

function interval(query: CfxQuery) {
  const request = {from: parseUtc(query.from), to: parseUtc(query.to)};
  if (request.from >= request.to) throw new RangeError('expected an increasing UTC interval');
  return request;
}

function contains(ranges: Interval[], timestamp: string) {
  const instant = BigInt(timestamp) * NS;
  return ranges.some(range => instant >= range.from && instant < range.to);
}

function amount(value: bigint, decimals: number | null) {
  if (decimals === null) return null;
  const digits = (value < 0n ? -value : value).toString().padStart(decimals + 1, '0');
  const split = digits.length - decimals;
  const fraction = digits.slice(split).replace(/0+$/, '');
  return {raw: value.toString(), display: (value < 0n ? '-' : '') + digits.slice(0, split) + (fraction ? '.' + fraction : ''), decimals};
}

function metrics(facts: TokenFact[], decimals: number | null) {
  let forward = 0n;
  let reverse = 0n;
  let forwardCount = 0;
  for (const fact of facts) {
    if (fact.direction === 'core_to_espace') {
      forwardCount++;
      forward += BigInt(fact.amountRaw);
    } else reverse += BigInt(fact.amountRaw);
  }
  return {
    coreToEspace: {count: String(forwardCount), amount: amount(forward, decimals)},
    espaceToCore: {count: String(facts.length - forwardCount), amount: amount(reverse, decimals)},
    netToEspace: amount(forward - reverse, decimals),
  };
}

export function tokenAssets(facts: TokenFact[], effective: Interval[]) {
  const days = new Map<bigint, Interval[]>();
  for (const range of effective) {
    for (let day = utcDay(range.from); day <= utcDay(range.to - 1n); day++) {
      const covered = overlap(range, {from: day * DAY, to: (day + 1n) * DAY})!;
      days.set(day, [...days.get(day) ?? [], covered]);
    }
  }
  const groups = Map.groupBy(facts, fact => fact.asset);
  return [...groups.keys()].sort().map(asset => {
    const rows = groups.get(asset)!;
    const units = new Set(rows.map(row => row.decimals));
    const decimals = units.size === 1 ? rows[0].decimals : null;
    const byDay = Map.groupBy(rows, row => utcDay(BigInt(row.timestamp) * NS));
    return {
      asset, amountStatus: units.has(null) ? 'missing_historical_unit' : units.size > 1 ? 'incompatible_units' : 'verified',
      metrics: metrics(rows, decimals),
      daily: [...days].map(([day, ranges]) => ({day: isoUtc(day * DAY).slice(0, 10), effective: ranges.map(displayInterval),
        ...metrics(byDay.get(day) ?? [], decimals)})),
      samples: rows.slice(0, 5).map(({timestamp, ...sample}) => ({...sample, eventTimestamp: isoUtc(BigInt(timestamp) * NS)})),
    };
  });
}

interface WindowRow {
  utc_from: string;
  utc_to: string;
  status: 'verified' | 'invalidated' | 'conflict';
  reference: string;
  data_version: string;
  facts: TokenFact[];
}

async function readTokens(client: pg.PoolClient, request: Interval) {
  const uncontested = `NOT EXISTS (
    SELECT 1 FROM analytics.token_window AS disputed WHERE disputed.status = 'conflict' AND (
      int8range(disputed.first_epoch, disputed.end_epoch) && int8range(candidate.first_epoch, candidate.end_epoch)
      OR int8range(disputed.utc_from, disputed.utc_to) && int8range(candidate.utc_from, candidate.utc_to)
    )
  )`;
  const {rows} = await client.query<WindowRow>(`
    SELECT utc_from, utc_to, status, reference, data_version, facts FROM analytics.token_window AS candidate
    WHERE utc_to > $1 AND utc_from < $2 AND (status <> 'verified' OR ${uncontested})
    ORDER BY utc_from, data_version
  `, [(request.from / NS).toString(), ceilSeconds(request.to)]);
  const {rows: [latest]} = await client.query<{utc_to: string; end_epoch: string}>(`
    SELECT utc_to, end_epoch FROM analytics.token_window AS candidate
    WHERE status = 'verified' AND ${uncontested} ORDER BY utc_to DESC LIMIT 1
  `);
  const covered: {interval: Interval}[] = [];
  const invalidated: {interval: Interval; reason: 'verification_invalidated' | 'canonical_conflict'}[] = [];
  const verification = [];
  const facts: TokenFact[] = [];
  for (const row of rows) {
    const span = overlap(request, {from: BigInt(row.utc_from) * NS, to: BigInt(row.utc_to) * NS});
    if (!span) continue;
    if (row.status !== 'verified') {
      invalidated.push({interval: span, reason: row.status === 'conflict' ? 'canonical_conflict' : 'verification_invalidated'});
      continue;
    }
    covered.push({interval: span});
    verification.push({...displayInterval(span), reference: row.reference, dataVersion: row.data_version});
    for (const fact of row.facts) if (contains([span], fact.timestamp)) facts.push(fact);
  }
  const {effective, gaps, status} = partition(request, covered, invalidated);
  const quality = {
    effective: effective.map(displayInterval), gaps: gaps.map(gap => ({...displayInterval(gap.interval), reason: gap.reason})),
    reviewMethod: 'owner_reviewed_window_v1', verification,
    resolution: {missingHistoricalUnits: String(facts.filter(fact => fact.decimals === null).length)},
    freshness: {asOf: new Date().toISOString(), verifiedThrough: latest ? {
      timestamp: isoUtc(BigInt(latest.utc_to) * NS), endEpochExclusive: latest.end_epoch,
    } : null},
  };
  return {effective, quality, status, facts};
}

export class TokenAnalyticsService {
  constructor(private readonly pool: Pool) {}

  async summary(requested: CfxQuery) {
    const request = interval(requested);
    return readSnapshot(this.pool, async client => {
      const {effective, quality, status, facts} = await readTokens(client, request);
      return {protocol: 'ConfluxSide', network: 'conflux-mainnet', requested, quality, status,
        assets: effective.length ? tokenAssets(facts, effective) : null};
    });
  }
}

interface Endpoint {
  source: string | null;
  destination: string | null;
  timestamp: string;
  mappedSender?: string;
  direction: TokenFact['direction'];
}

export function activity(rows: Endpoint[], effective: Interval[]) {
  if (!effective.length) return null;
  const sources = new Set<string>();
  const destinations = new Set<string>();
  const initiators = new Set<string>();
  const forwardMapped = new Set<string>();
  const reverseMapped = new Set<string>();
  let unknownSources = 0;
  let unknownDestinations = 0;
  for (const row of rows) {
    if (!contains(effective, row.timestamp)) continue;
    if (row.source) sources.add(row.source);
    else unknownSources++;
    if (row.destination) destinations.add(row.destination);
    else unknownDestinations++;
    if (row.mappedSender && row.direction === 'core_to_espace') {
      forwardMapped.add(row.mappedSender);
      if (row.source) initiators.add(row.source);
    } else if (row.mappedSender) reverseMapped.add(row.mappedSender);
  }
  return {
    sources: String(sources.size), destinations: String(destinations.size), participants: String(new Set([...sources, ...destinations]).size),
    unknownSourceEvents: String(unknownSources), unknownDestinationEvents: String(unknownDestinations),
    cfxRoles: {coreInitiators: String(initiators.size), forwardMappedSenders: String(forwardMapped.size),
      reverseMappedSenders: String(reverseMapped.size)},
  };
}

interface CfxRoleRow {
  event_name: 'Call' | 'Withdraw'; source_address: string; destination_address: string; event_timestamp: string;
  origin: string | null; reference: string | null; data_version: string | null;
  tx_hash: string; block_hash: string; epoch: string; log_index: string; tx_log_index: string;
}

export function cfxEndpoint(row: CfxRoleRow): Endpoint {
  const forward = row.event_name === 'Call';
  const mappedSender = 'espace:' + row.source_address.toLowerCase();
  return {source: forward ? row.origin : mappedSender, mappedSender,
    destination: (forward ? 'espace:' : 'core:') + row.destination_address.toLowerCase(),
    timestamp: row.event_timestamp, direction: forward ? 'core_to_espace' : 'espace_to_core'};
}

export class CrossSpaceUserService {
  constructor(private readonly pool: Pool) {}

  async summary(requested: CfxQuery) {
    const request = interval(requested);
    return readSnapshot(this.pool, async client => {
      const cfx = await new CfxAnalyticsService(this.pool).coverage(client, request);
      const token = await readTokens(client, request);
      const {rows} = cfx.effective.length ? await client.query<CfxRoleRow>(trustedFacts + `
        SELECT event_name, source_address, destination_address, event_timestamp,
          origin, reference, data_version, tx_hash, block_hash, epoch, log_index, tx_log_index
        FROM trusted LEFT JOIN analytics.cfx_call_origin USING (block_hash, log_index, tx_hash, tx_log_index, epoch)
        ORDER BY event_timestamp DESC, block_hash, log_index
      `, [cfx.filter]) : {rows: []};
      const endpoints = rows.map(cfxEndpoint);
      const intersection = cfx.effective.flatMap(range => token.effective.flatMap(span => {
        const shared = overlap(range, span);
        return shared ? [{interval: shared}] : [];
      }));
      const {effective, status, gaps} = partition(request, intersection, []);
      return {
        protocol: 'cross_space', network: 'conflux-mainnet', requested,
        cfx: {status: cfx.status, quality: cfx.quality, metrics: activity(endpoints, cfx.effective),
          samples: rows.slice(0, 5).map(row => ({...cfxEndpoint(row), transactionHash: row.tx_hash, blockHash: row.block_hash,
            epoch: row.epoch, logIndex: row.log_index, transactionLogIndex: row.tx_log_index,
            originReference: row.reference, originDataVersion: row.data_version}))},
        tokens: {status: token.status, quality: token.quality, metrics: activity(token.facts, token.effective)},
        combined: {status, effective: effective.map(displayInterval), gaps: gaps.map(gap => displayInterval(gap.interval)),
          metrics: activity([...endpoints, ...token.facts], effective)},
      };
    });
  }
}
