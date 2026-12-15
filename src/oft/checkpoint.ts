import type pg from 'pg';
import {decodeOft} from './decoder.js';
import {plasma} from './plasma.js';
import {replaySegment, type Segment} from './segment.js';
import {storeOftWindow} from './service.js';
import type {OftWindow} from './window.js';

type Client = pg.Client | pg.PoolClient;
const route = [plasma.peer, plasma.samples.inbound, plasma.samples.outbound];
const matches = `r.eid=30383 AND r.chain_id='9745' AND r.peer=$1 AND r.local_decimals=6 AND r.shared_decimals=6
  AND r.sample_tx=CASE WHEN r.direction='inbound' THEN $2 ELSE $3 END`;

export async function requireSeed(client: Client) {
  const result = await client.query(`SELECT 1 FROM analytics.oft_review r WHERE ${matches}
    AND r.data_version=$4 AND r.evidence=$5 AND NOT EXISTS (SELECT FROM analytics.oft_window w
      WHERE w.data_version<>$4 AND w.first_block<162170426 AND w.end_block>162170300)`,
  [...route, plasma.version, plasma.evidence]);
  if (result.rowCount !== 2) throw new Error('missing or conflicting fixed Plasma reviews');
}

export async function nextGap(client: Client, start: bigint, end?: bigint) {
  const {rows} = await client.query<{payload: string; reviewed: boolean}>(`SELECT w.payload,
    (SELECT count(*)=2 AND count(DISTINCT r.evidence)=1 FROM analytics.oft_review r WHERE r.data_version=w.data_version
      AND ${matches}) AS reviewed FROM analytics.oft_window w
    WHERE w.end_block >= $4 AND ($5::bigint IS NULL OR w.first_block < $5) ORDER BY w.first_block`,
  [...route, start, end ?? null]);
  let first = start;
  let previous: OftWindow | undefined;
  for (const row of rows) {
    const window = JSON.parse(row.payload) as OftWindow;
    if (BigInt(window.first) > first) return {first, limit: BigInt(window.first)};
    if (!row.reviewed || window.rule !== 'usdt0-local-v1') throw new Error('unreviewed OFT checkpoint');
    if (previous && (previous.end !== window.first || previous.endHash !== window.startHash || previous.to !== window.from)) {
      throw new Error('conflicting OFT checkpoint');
    }
    previous = window;
    first = BigInt(window.end);
  }
  return {first, limit: end};
}

async function checkNeighbors(client: Client, window: OftWindow, version: string) {
  const {rows} = await client.query<{payload: string}>(`SELECT payload FROM analytics.oft_window
    WHERE data_version <> $1 AND first_block <= $3 AND end_block >= $2`, [version, window.first, window.end]);
  for (const row of rows) {
    const other = JSON.parse(row.payload) as OftWindow;
    if (other.end === window.first && other.endHash === window.startHash && other.to === window.from) continue;
    if (other.first === window.end && other.startHash === window.endHash && other.from === window.to) continue;
    throw new Error('overlapping or disconnected OFT segment');
  }
  const guids = window.events.map(({log}) => decodeOft(log)!).filter(event => event.counterpartyEid === plasma.eid)
    .map(event => event.guid);
  if (guids.length) {
    const duplicate = await client.query(`SELECT 1 FROM analytics.oft_window w,
      jsonb_array_elements(w.payload::jsonb->'events') event WHERE w.data_version <> $1
      AND event #>> '{log,topics,1}' = ANY($2::text[]) LIMIT 1`, [version, guids]);
    if (duplicate.rowCount) throw new Error('repeated Plasma GUID across windows');
  }
}

export async function publishSegment(writer: Client, verifier: Client, segment: Segment) {
  const {window, version, evidence} = await replaySegment(segment);
  await requireSeed(verifier);
  await checkNeighbors(verifier, window, version);
  await storeOftWindow(writer, window);
  await verifier.query('BEGIN');
  try {
    await verifier.query('LOCK TABLE analytics.oft_window IN SHARE MODE');
    await requireSeed(verifier);
    await checkNeighbors(verifier, window, version);
    const params = [...route, version, evidence];
    await verifier.query(`INSERT INTO analytics.oft_review(data_version,direction,eid,chain_id,peer,
      local_decimals,shared_decimals,sample_tx,evidence) VALUES
      ($4,'inbound',30383,'9745',$1,6,6,$2,$5),($4,'outbound',30383,'9745',$1,6,6,$3,$5)
      ON CONFLICT DO NOTHING`, params);
    const result = await verifier.query(`SELECT 1 FROM analytics.oft_review r WHERE ${matches}
      AND r.data_version=$4 AND r.evidence=$5`, params);
    if (result.rowCount !== 2) throw new Error('conflicting Plasma segment review');
    await verifier.query('COMMIT');
    return {first: window.first, end: window.end, version, evidence};
  } catch (error) {
    await verifier.query('ROLLBACK');
    throw error;
  }
}
