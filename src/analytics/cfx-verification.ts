import { createHash } from 'node:crypto';
import type pg from 'pg';
import { readSnapshot } from './snapshot.js';

interface Pivot {
  epoch: string;
  timestamp: string;
  hash: string;
  parentHash: string;
}
interface Boundary {
  at: Pivot;
  previous: Pivot | null;
}

export interface CfxReviewInput {
  utcFrom: string;
  utcTo: string;
  lower: Boundary;
  upper: Boundary;
}

type DbReader = Pick<pg.PoolClient, 'query'>;

export interface Checkpoint {
  first_epoch: string;
  last_epoch: string;
  upper_pivot_hash: string;
  upper_pivot_timestamp: string;
  scan_contract: { sourceId: string };
  final_scan_contract: { sourceId: string };
}

interface ScanReference {
  firstEpoch: string;
  lastEpoch: string;
  upperPivotHash: string;
  upperPivotTimestamp: string;
  sourceId: string;
  finalSourceId: string;
  contractVersion: string;
}

export interface ReviewEvidence {
  kind: 'cfx-reviewed-v1';
  reference: string;
  dataVersion: string;
  boundary: CfxReviewInput;
  scans: ScanReference[];
  resolution: { resolved: number; rawOnly: number; unresolved: 0 };
}

const id = /^0x[0-9a-f]{64}$/;
const version = /^[0-9a-f]{64}$/;
const genesis = '0xf6cec5af1ee95f56038fc30589bcfeb4b960075c3c76b8a0eaa6d36e8e623b50';
const integer = (value: string) => {
  if (typeof value !== 'string' || !/^(0|[1-9][0-9]*)$/.test(value)) throw new RangeError('invalid chain quantity');
  return BigInt(value);
};

function validatePivot(pivot: Pivot) {
  const epoch = integer(pivot.epoch);
  integer(pivot.timestamp);
  if (!id.test(pivot.hash) || !id.test(pivot.parentHash)) throw new RangeError('invalid pivot hash');
  return epoch;
}

function boundaryAt(boundary: Boundary, target: bigint) {
  const epoch = validatePivot(boundary.at);
  if (BigInt(boundary.at.timestamp) < target) throw new RangeError('pivot precedes time boundary');
  if (boundary.previous) {
    if (validatePivot(boundary.previous) + 1n !== epoch || BigInt(boundary.previous.timestamp) >= target ||
        boundary.at.parentHash !== boundary.previous.hash) throw new RangeError('invalid pivot predecessor for lower bound');
  } else if (epoch !== 0n || boundary.at.hash !== genesis || boundary.at.timestamp !== '0') {
    throw new RangeError('boundary requires a pivot predecessor');
  }
  return epoch;
}

export function chainScope(input: CfxReviewInput) {
  const from = integer(input.utcFrom);
  const to = integer(input.utcTo);
  if (to <= from) throw new RangeError('invalid verified UTC interval');
  const first = boundaryAt(input.lower, from);
  const end = boundaryAt(input.upper, to);
  if (end < first) throw new RangeError('inconsistent pivot boundaries');
  const anchors = [input.lower.previous, input.lower.at, input.upper.previous, input.upper.at]
    .filter((anchor): anchor is Pivot => anchor !== null)
    .sort((a, b) => BigInt(a.epoch) < BigInt(b.epoch) ? -1 : a.epoch === b.epoch ? 0 : 1);
  for (let index = 1; index < anchors.length; index++) {
    const older = anchors[index - 1];
    const newer = anchors[index];
    if (BigInt(older.timestamp) > BigInt(newer.timestamp) ||
      (older.epoch === newer.epoch && (older.hash !== newer.hash || older.timestamp !== newer.timestamp ||
        older.parentHash !== newer.parentHash)) ||
      (BigInt(older.epoch) + 1n === BigInt(newer.epoch) && newer.parentHash !== older.hash)) {
      throw new RangeError('inconsistent pivot boundaries');
    }
  }
  // An empty window is proven by adjacent pivots. Link it to the completed predecessor position.
  const scanFirst = first === end && first > 0n ? first - 1n : first;
  const scanLast = end > 0n ? end - 1n : 0n;
  return { first, end, scanFirst, scanLast, proofFirst: first > 0n ? first - 1n : first, proofLast: end };
}

export async function completedCheckpoints(db: DbReader) {
  const {rows} = await db.query<Checkpoint>(`
    SELECT first_epoch, last_epoch, upper_pivot_hash, upper_pivot_timestamp, scan_contract,
      COALESCE(next_cursor -> 'contract', scan_contract) AS final_scan_contract
    FROM analytics.cfx_checkpoint WHERE scan_completed ORDER BY first_epoch, last_epoch
  `);
  return rows;
}

function scanReference(row: Checkpoint): ScanReference {
  return {
    firstEpoch: row.first_epoch, lastEpoch: row.last_epoch,
    upperPivotHash: row.upper_pivot_hash, upperPivotTimestamp: row.upper_pivot_timestamp,
    sourceId: row.scan_contract.sourceId,
    finalSourceId: row.final_scan_contract.sourceId,
    contractVersion: createHash('sha256').update(JSON.stringify([row.scan_contract, row.final_scan_contract])).digest('hex'),
  };
}

function coveringScans(input: CfxReviewInput, checkpoints: Checkpoint[]) {
  const scope = chainScope(input);
  let pending = scope.scanFirst;
  const scans: ScanReference[] = [];
  const anchors = [input.lower.previous, input.lower.at, input.upper.previous, input.upper.at];
  for (const checkpoint of checkpoints) {
    const first = BigInt(checkpoint.first_epoch);
    const last = BigInt(checkpoint.last_epoch);
    for (const anchor of anchors) {
      if (anchor?.epoch === checkpoint.last_epoch &&
        (anchor.hash !== checkpoint.upper_pivot_hash || anchor.timestamp !== checkpoint.upper_pivot_timestamp)) {
        throw new Error('pivot boundary disagrees with completed Checkpoint');
      }
    }
    if (last >= pending && first <= pending && pending <= scope.scanLast) {
      if (!version.test(checkpoint.scan_contract.sourceId) || !version.test(checkpoint.final_scan_contract.sourceId)) {
        throw new Error('invalid Checkpoint source identity');
      }
      scans.push(scanReference(checkpoint));
      pending = last + 1n;
    }
  }
  if (pending <= scope.scanLast) throw new Error('verification needs continuous completed Checkpoints');
  return scans;
}

export function readCfxEvidence(
  input: unknown, row: {utc_from: string; utc_to: string; first_epoch: string; last_epoch: string},
  checkpoints: Checkpoint[],
): ReviewEvidence | null {
  const evidence = input as ReviewEvidence | null;
  if (!evidence || evidence.kind !== 'cfx-reviewed-v1' || !version.test(evidence.dataVersion) ||
    typeof evidence.reference !== 'string' || !evidence.reference.trim() || evidence.resolution?.unresolved !== 0 ||
    !Array.isArray(evidence.scans)) return null;
  try {
    const proof = evidence.boundary;
    const scope = chainScope(proof);
    if (proof.utcFrom !== row.utc_from || proof.utcTo !== row.utc_to ||
      scope.proofFirst !== BigInt(row.first_epoch) || scope.proofLast !== BigInt(row.last_epoch)) return null;
    const current = coveringScans(proof, checkpoints);
    if (current.length !== evidence.scans.length || current.some((scan, index) =>
      Object.entries(scan).some(([key, value]) => evidence.scans[index]?.[key as keyof ScanReference] !== value))) return null;
    return evidence;
  } catch {
    return null;
  }
}

async function review(db: DbReader, input: CfxReviewInput) {
  const scope = chainScope(input);
  const scans = coveringScans(input, await completedCheckpoints(db));
  const conflict = await db.query(`
    SELECT 1 FROM analytics.cfx_verification WHERE status = 'conflict'
    AND first_epoch <= $2 AND last_epoch >= $1 LIMIT 1
  `, [scope.proofFirst, scope.proofLast]);
  if (conflict.rowCount) throw new Error('verification intersects an unresolved canonical conflict');

  const {rows} = await db.query<{
    epoch: string; parse_status: string; fact: {event_timestamp: string; pivot_hash: string} | null;
  }>(`
    SELECT e.*, CASE WHEN f.block_hash IS NOT NULL THEN
      to_jsonb(f) || jsonb_build_object('event_timestamp', f.event_timestamp::text, 'amount_drip', f.amount_drip::text)
      ELSE NULL END AS fact
    FROM analytics.cfx_raw_event e LEFT JOIN analytics.cfx_fact f USING (block_hash, log_index)
    WHERE e.epoch >= $1 AND e.epoch < $2 ORDER BY e.epoch, e.block_hash, e.log_index
  `, [scope.first, scope.end]);
  let resolved = 0;
  for (const row of rows) {
    if (row.parse_status === 'unresolved') throw new Error('verification contains unresolved CFX events');
    if ((row.parse_status === 'resolved') !== (row.fact !== null)) throw new Error('CFX resolution and fact disagree');
    if (row.fact) {
      const timestamp = BigInt(row.fact.event_timestamp);
      if (timestamp < BigInt(input.utcFrom) || timestamp >= BigInt(input.utcTo) ||
        (row.epoch === input.lower.at.epoch && (row.fact.pivot_hash !== input.lower.at.hash ||
          row.fact.event_timestamp !== input.lower.at.timestamp))) {
        throw new Error('fact time disagrees with verification bounds');
      }
      resolved++;
    }
  }
  // Bind exact facts and raw/parse state to the reviewed interval and the completed scan identities.
  const dataVersion = createHash('sha256').update(JSON.stringify({
    kind: 'cfx-reviewed-v1', input, scans, rows,
  })).digest('hex');
  return {scope, scans, dataVersion, resolution: {resolved, rawOnly: rows.length - resolved, unresolved: 0 as const}};
}

export async function prepareCfxVerification(pool: Pick<pg.Pool, 'connect'>, input: CfxReviewInput) {
  const {scope: _scope, ...reviewed} = await readSnapshot(pool, client => review(client, input));
  return reviewed;
}

// Run after independent evidence has been reviewed, using an authorized database owner.
export async function registerCfxVerification(
  pool: Pick<pg.Pool, 'connect'>, input: CfxReviewInput, expectedVersion: string, reference: string,
) {
  if (!version.test(expectedVersion) || !reference.trim()) throw new RangeError('review version and evidence reference are required');
  const client = await pool.connect();
  let discard = false;
  try {
    await client.query('BEGIN');
    await client.query(`
      LOCK TABLE analytics.cfx_checkpoint, analytics.cfx_raw_event, analytics.cfx_fact, analytics.cfx_verification
      IN SHARE ROW EXCLUSIVE MODE
    `);
    const {scope, scans, dataVersion, resolution} = await review(client, input);
    if (dataVersion !== expectedVersion) throw new Error('data version changed after review');
    const evidence: ReviewEvidence = {kind: 'cfx-reviewed-v1', dataVersion, reference, boundary: input, scans, resolution};
    await client.query(`
      INSERT INTO analytics.cfx_verification (first_epoch, last_epoch, status, utc_from, utc_to, evidence)
      SELECT $1, $2, 'verified', $3, $4, $5::jsonb
      WHERE NOT EXISTS (
        SELECT 1 FROM analytics.cfx_verification WHERE status = 'verified' AND evidence = $5::jsonb
      )
    `, [scope.proofFirst, scope.proofLast, input.utcFrom, input.utcTo, evidence]);
    await client.query('COMMIT');
    return evidence;
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch {
      discard = true;
    }
    throw error;
  } finally {
    client.release(discard);
  }
}
