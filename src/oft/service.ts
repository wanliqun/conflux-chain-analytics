import type pg from 'pg';
import { readSnapshot } from '../analytics/snapshot.js';
import { displayInterval, isoUtc, NS, overlap, parseUtc, type Interval } from '../analytics/time.js';
import { decodeOft, OFT, uniqueOftLogs, USDT0, type OftEvent } from './decoder.js';
import { canonicalJson, digest, type OftWindow } from './window.js';

export async function storeOftWindow(client: Pick<pg.Client, 'query'>, window: OftWindow) {
  const payload = canonicalJson(window);
  const version = digest(payload);
  await client.query(`INSERT INTO analytics.oft_window(data_version,first_block,end_block,payload)
    VALUES ($1,$2,$3,$4) ON CONFLICT (data_version) DO NOTHING`, [version, window.first, window.end, payload]);
  return version;
}

export interface Review {
  data_version: string; direction: OftEvent['direction']; eid: string; chain_id: string; peer: string;
  local_decimals: number; shared_decimals: number; sample_tx: string; evidence: string;
  payload: string; conflict: boolean;
}

function amount(total: bigint, decimals: number, direction: Review['direction']) {
  const raw = total.toString();
  const digits = raw.padStart(decimals + 1, '0');
  const split = digits.length - decimals;
  const fraction = digits.slice(split).replace(/0+$/, '');
  return {raw, display: digits.slice(0, split) + (fraction ? `.${fraction}` : ''), decimals, unit: 'USDT0',
    stage: direction === 'outbound' ? 'localSentLD' : 'localReceivedLD'};
}

function summarizeRoute(request: Interval, reviews: Review[]) {
  const [route] = reviews;
  const effective = [], gaps = [], verification = [];
  const samples: (OftEvent & {timestamp: string})[] = [];
  const guids = new Set<string>();
  let total = 0n, count = 0n, cursor = request.from;
  let cutoff = null;
  let hasSample = false;
  for (const review of reviews) {
    const window = JSON.parse(review.payload) as OftWindow;
    if (window.rule !== 'usdt0-local-v1' || digest(review.payload) !== review.data_version || review.conflict) continue;
    const bounds = {from: BigInt(window.from) * NS, to: BigInt(window.to) * NS};
    const range = overlap(request, bounds);
    if (range && range.from < cursor) throw new Error('overlapping OFT coverage');
    const logs = window.events.map(entry => entry.log);
    if (uniqueOftLogs(logs).length !== logs.length) throw new Error('unexpected duplicate or unsupported OFT event');
    for (const {log, timestamp} of window.events) {
      const event = decodeOft(log)!;
      if (event.direction !== route.direction || event.counterpartyEid !== Number(route.eid)) continue;
      if (guids.has(event.guid)) throw new Error('repeated OFT GUID across windows');
      guids.add(event.guid);
      const time = BigInt(timestamp) * NS;
      if (time < bounds.from || time >= bounds.to || BigInt(event.blockNumber) < BigInt(window.first) ||
          BigInt(event.blockNumber) >= BigInt(window.end)) throw new Error('event outside OFT window');
      if (event.transactionHash === review.sample_tx) hasSample = true;
      if (!range || time < range.from || time >= range.to) continue;
      total += BigInt(event.amountLD);
      count++;
      if (!samples.length) samples.push({...event, timestamp: isoUtc(time)});
    }
    cutoff = {blockExclusive: window.end, blockHash: window.endHash, timestamp: isoUtc(bounds.to)};
    if (!range) continue;
    if (cursor < range.from) gaps.push(displayInterval({from: cursor, to: range.from}));
    cursor = range.to;
    effective.push(displayInterval(range));
    verification.push({...displayInterval(range), dataVersion: review.data_version, evidence: review.evidence});
  }
  if (!hasSample) return null;
  if (cursor < request.to) gaps.push(displayInterval({from: cursor, to: request.to}));
  return {direction: route.direction, counterpartyEid: Number(route.eid), counterpartyChainId: route.chain_id,
    peer: route.peer, localDecimals: route.local_decimals, sharedDecimals: route.shared_decimals,
    status: !effective.length ? 'unavailable' : gaps.length ? 'partial' : 'complete',
    metrics: effective.length ? {count: String(count), amount: amount(total, route.local_decimals, route.direction)} : null,
    samples, quality: {effective, gaps, verification, verifiedThrough: cutoff}};
}

export function summarizeOft(query: {from: string; to: string}, reviews: Review[]) {
  const request = {from: parseUtc(query.from), to: parseUtc(query.to)};
  if (request.from >= request.to) throw new RangeError('from must precede to');
  const groups = Map.groupBy(reviews, review => [review.direction, review.eid, review.chain_id, review.peer,
    review.local_decimals, review.shared_decimals].join(':'));
  const routes = [...groups.values()].map(group => summarizeRoute(request, group)).filter(route => route !== null);
  const status = routes.every(route => route.status === 'unavailable') ? 'unavailable' :
    routes.every(route => route.status === 'complete') ? 'complete' : 'partial';
  return {requested: displayInterval(request), status, protocol: 'LayerZero V2', asset: {symbol: 'USDT0', chainId: '1030',
    eid: 30212, token: USDT0, oft: OFT}, scope: 'reviewed_route_directions_only', routes,
    reason: routes.length ? null : 'no_verified_route'};
}

export class OftAnalyticsService {
  constructor(private readonly pool: Pick<pg.Pool, 'connect'>) {}
  summary(query: {from: string; to: string}) {
    return readSnapshot(this.pool, async client => {
      const {rows} = await client.query<Review>(`SELECT r.*, w.payload, EXISTS (
        SELECT 1 FROM analytics.oft_window other WHERE other.data_version <> w.data_version
          AND other.first_block < w.end_block AND other.end_block > w.first_block
        ) AS conflict FROM analytics.oft_review r JOIN analytics.oft_window w USING (data_version)
        ORDER BY r.eid, r.direction, w.first_block`);
      return summarizeOft(query, rows);
    });
  }
}
