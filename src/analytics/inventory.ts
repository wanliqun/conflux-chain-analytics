import type pg from 'pg';
import {CrossSpaceUserService} from '../crossspace/service.js';
import {MesonAnalyticsService} from '../meson/service.js';
import {POD, USDT0} from '../meson/window.js';
import {OftAnalyticsService} from '../oft/service.js';
import {plasma} from '../oft/plasma.js';
import {DAY, isoUtc, NS, parseUtc} from './time.js';

type Span = {from: string; to: string};

export function inventoryWindow(to: string, days = '30') {
  if (!['3', '5', '7', '30'].includes(days)) throw new RangeError('expected 3, 5, 7 or 30 days');
  const end = parseUtc(to);
  if (end % NS !== 0n) throw new RangeError('expected a whole UTC second');
  return {from: isoUtc(end - BigInt(days) * DAY), to: isoUtc(end)};
}

export function inventoryRow(request: Span, status: string, coverage: {effective: Span[]; gaps: Span[]}) {
  let cursor = parseUtc(request.from);
  let covered = 0n;
  const spans = [...coverage.effective.map(span => ({span, verified: true})),
    ...coverage.gaps.map(span => ({span, verified: false}))];
  for (const {span, verified} of spans.sort((left, right) => left.span.from.localeCompare(right.span.from))) {
    const end = parseUtc(span.to);
    if (parseUtc(span.from) !== cursor || end <= cursor || end % NS !== 0n) throw new Error('invalid coverage partition');
    if (verified) covered += end - cursor;
    cursor = end;
  }
  if (cursor !== parseUtc(request.to)) throw new Error('incomplete coverage partition');
  return {status, effectiveSeconds: Number(covered / NS), gapSeconds: Number((cursor - parseUtc(request.from) - covered) / NS),
    gaps: coverage.gaps};
}

export async function inventory(pool: pg.Pool, to: string, days?: string) {
  const requested = inventoryWindow(to, days);
  const {rows: completedEpochs} = await pool.query(`
    SELECT lower(span) AS first, upper(span) AS "endExclusive" FROM (
      SELECT unnest(range_agg(int8range(first_epoch, last_epoch, '[]'))) AS span
      FROM analytics.cfx_checkpoint WHERE scan_completed
    ) completed ORDER BY lower(span)`);
  const {cfx, tokens, combined} = await new CrossSpaceUserService(pool).summary(requested);
  const meson = new MesonAnalyticsService(pool);
  async function assetRow(asset: string) {
    const result = await meson.summary({...requested, asset});
    return {...inventoryRow(requested, result.status, result.quality.coverage), ...result.quality.resolution,
      versions: result.quality.verification.segments};
  }
  const {routes} = await new OftAnalyticsService(pool).summary(requested);
  function directionRow(direction: 'inbound' | 'outbound') {
    const matches = routes.filter(route => route.direction === direction && route.counterpartyEid === plasma.eid &&
      route.counterpartyChainId === '9745' && route.peer === plasma.peer);
    if (matches.length > 1 || matches.some(route => route.localDecimals !== 6 || route.sharedDecimals !== 6)) {
      throw new Error('unexpected Plasma units');
    }
    const [route] = matches;
    if (!route) return inventoryRow(requested, 'unavailable', {effective: [], gaps: [requested]});
    return {...inventoryRow(requested, route.status, route.quality), versions: route.quality.verification};
  }
  return {requested, allCompletedCfxEpochs: completedEpochs,
    cfx: {...inventoryRow(requested, cfx.status, cfx.quality), resolution: cfx.quality.resolution,
      missingOrigins: cfx.metrics?.unknownSourceEvents ?? null, versions: cfx.quality.verification},
    tokens: {...inventoryRow(requested, tokens.status, tokens.quality), ...tokens.quality.resolution,
      versions: tokens.quality.verification},
    combined: inventoryRow(requested, combined.status, combined),
    meson: {pod: await assetRow(POD), usdt0: await assetRow(USDT0)},
    plasma: {inbound: directionRow('inbound'), outbound: directionRow('outbound')}};
}
