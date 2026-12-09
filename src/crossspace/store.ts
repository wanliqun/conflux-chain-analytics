import type pg from 'pg';
import { cursorAdvances, sameScanContract, type CoreScanContract, type ScanCursor } from '../confura/core.js';
import type { ScanLog } from './decoder.js';
import type { PreparedCfxEvent, PreparedCfxPage } from './prepare-page.js';

type RawRow = {
  raw_log: ScanLog;
  epoch: string;
  physical_timestamp: string | null;
  parse_status: PreparedCfxEvent['state'];
  parse_error: string | null;
};

type FactRow = {
  event_name: string;
  amount_drip: string;
  source_address: string;
  destination_address: string;
  pivot_hash: string;
  event_timestamp: string;
};

type CheckpointRow = {
  scan_contract: CoreScanContract;
  upper_pivot_hash: string;
  upper_pivot_timestamp: string;
  next_cursor: ScanCursor | null;
  scan_completed: boolean;
};

export interface CfxCheckpoint {
  contract: CoreScanContract;
  upperPivotHash: string;
  upperPivotTimestamp: bigint;
  cursor: ScanCursor | null;
  completed: boolean;
}

export class CfxPayloadConflict extends Error {
  constructor(
    readonly blockHash: string, readonly logIndex: string,
    readonly originalEpoch: string, readonly incomingEpoch: string,
    readonly evidence: object,
  ) {
    super(`canonical CFX payload conflict at ${blockHash}:${logIndex}`);
  }
}

function decodeCheckpoint(row: CheckpointRow): CfxCheckpoint {
  return {
    contract: row.scan_contract, upperPivotHash: row.upper_pivot_hash,
    upperPivotTimestamp: BigInt(row.upper_pivot_timestamp), cursor: row.next_cursor, completed: row.scan_completed,
  };
}

function sameCursor(left: ScanCursor | null, right: ScanCursor | null): boolean {
  if (left === null || right === null) return left === right;
  return left.blockNumber === right.blockNumber && left.logIndex === right.logIndex;
}

function sameLog(left: ScanLog, right: ScanLog): boolean {
  // Both emitters have already been validated as the stream's CrossSpaceCall address.
  return BigInt(left.epochNumber) === BigInt(right.epochNumber) &&
    left.transactionHash.toLowerCase() === right.transactionHash.toLowerCase() &&
    BigInt(left.transactionLogIndex) === BigInt(right.transactionLogIndex) &&
    left.data.toLowerCase() === right.data.toLowerCase() &&
    left.topics.length === right.topics.length &&
    left.topics.every((topic, index) => topic.toLowerCase() === right.topics[index].toLowerCase());
}

function validatePage(page: PreparedCfxPage) {
  const first = BigInt(page.contract.filter.fromEpoch);
  const last = BigInt(page.contract.filter.toEpoch);
  const terminal = page.logs.length === 0;
  if (last !== page.upperPivot.epoch || page.logs.length !== page.events.length ||
    page.events.some((event, index) => event.raw !== page.logs[index])) {
    throw new Error('prepared events do not match scan page');
  }
  if (terminal) {
    const end = page.endPivot;
    if (page.nextCursor || !end || end.epoch !== last || end.hash !== page.upperPivot.hash ||
      end.timestamp !== page.upperPivot.timestamp) throw new Error('terminal scan page lacks pivot recheck');
  } else if (page.endPivot || !page.nextCursor ||
    (page.previousCursor && !cursorAdvances(page.previousCursor, page.nextCursor))) {
    throw new Error('nonterminal scan page lacks advancing cursor');
  }
  return { first, last, terminal };
}

function advancesCheckpoint(checkpoint: CfxCheckpoint, page: PreparedCfxPage, terminal: boolean): boolean {
  if (!sameScanContract(checkpoint.contract, page.contract) ||
    checkpoint.upperPivotHash !== page.upperPivot.hash || checkpoint.upperPivotTimestamp !== page.upperPivot.timestamp) {
    throw new Error('checkpoint scan contract or upper pivot changed');
  }
  if (sameCursor(checkpoint.cursor, page.previousCursor)) {
    if (!checkpoint.completed) return true;
    if (terminal) return false;
  }
  // An older page may be checked again without modifying the stored coverage.
  if (checkpoint.cursor && !terminal && page.nextCursor && !cursorAdvances(checkpoint.cursor, page.nextCursor)) return false;
  throw new Error('page does not continue the checkpoint');
}

async function invalidate(client: pg.PoolClient, low: string, high: string) {
  await client.query(`
    UPDATE analytics.cfx_verification SET status = 'invalidated'
    WHERE status = 'verified' AND first_epoch <= $2 AND last_epoch >= $1
  `, [low, high]);
}

async function saveEvent(client: pg.PoolClient, event: PreparedCfxEvent, advancing: boolean, first: bigint, last: bigint) {
  const raw = event.raw;
  const epoch = BigInt(raw.epochNumber);
  if (epoch < first || epoch > last) throw new Error('event is outside checkpoint range');
  const blockHash = raw.blockHash.toLowerCase();
  const logIndex = BigInt(raw.logIndex).toString();
  const key = [blockHash, logIndex];
  const physical = raw.blockTimestamp === undefined ? null : BigInt(raw.blockTimestamp).toString();
  const reason = event.state === 'unresolved' ? event.reason : null;

  // A repeated key is always followed by an explicit payload and parse-state comparison.
  const written = advancing && (await client.query(`
    INSERT INTO analytics.cfx_raw_event
      (block_hash, log_index, epoch, tx_hash, tx_log_index, physical_timestamp, raw_log, parse_status, parse_error)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
    ON CONFLICT (block_hash, log_index) DO NOTHING RETURNING block_hash
  `, [...key, epoch, raw.transactionHash.toLowerCase(), BigInt(raw.transactionLogIndex),
    physical, raw, event.state, reason])).rowCount === 1;

  if (written) {
    if (event.state === 'resolved') {
      const { fact } = event;
      if (fact.pivot.epoch !== epoch) throw new Error('fact pivot belongs to a different epoch');
      await client.query(`
        INSERT INTO analytics.cfx_fact
          (block_hash, log_index, event_name, amount_drip, source_address, destination_address, pivot_hash, event_timestamp)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
      `, [...key, fact.name, fact.amount, fact.source, fact.destination, fact.pivot.hash, fact.pivot.timestamp]);
    }
    return true;
  }

  const { rows: [original] } = await client.query<RawRow>(
    'SELECT * FROM analytics.cfx_raw_event WHERE block_hash = $1 AND log_index = $2', key);
  if (!original) throw new Error('replayed page contains an event absent from storage');
  const conflict = (details: object) => new CfxPayloadConflict(blockHash, logIndex, original.epoch, epoch.toString(),
    { stored: original, received: { raw, state: event.state, reason }, ...details });
  if (!sameLog(original.raw_log, raw) || (physical !== null && original.physical_timestamp !== null &&
    original.physical_timestamp !== physical) || original.parse_status !== event.state || original.parse_error !== reason) {
    throw conflict({});
  }
  if (event.state === 'resolved') {
    const { fact } = event;
    const { rows: [old] } = await client.query<FactRow>(
      'SELECT * FROM analytics.cfx_fact WHERE block_hash = $1 AND log_index = $2', key);
    const next = {
      event_name: fact.name, amount_drip: fact.amount.toString(), source_address: fact.source,
      destination_address: fact.destination, pivot_hash: fact.pivot.hash, event_timestamp: fact.pivot.timestamp.toString(),
    };
    if (fact.pivot.epoch !== epoch || !old || Object.entries(next).some(([key, value]) => old[key as keyof FactRow] !== value)) {
      throw conflict({ storedFact: old, receivedFact: next });
    }
  }
  return false;
}

export class CfxStore {
  constructor(private readonly pool: pg.Pool) {}

  async loadCheckpoint(first: bigint, last: bigint): Promise<CfxCheckpoint | null> {
    const { rows: [row] } = await this.pool.query<CheckpointRow>(
      'SELECT * FROM analytics.cfx_checkpoint WHERE first_epoch = $1 AND last_epoch = $2', [first, last]);
    return row ? decodeCheckpoint(row) : null;
  }

  async commitPage(page: PreparedCfxPage): Promise<void> {
    const { first, last, terminal } = validatePage(page);
    const client = await this.pool.connect();
    let discard = false;
    let conflict: CfxPayloadConflict | undefined;
    try {
      await client.query('BEGIN');
      await client.query('SAVEPOINT page_write');
      await client.query(`
        INSERT INTO analytics.cfx_checkpoint
          (first_epoch, last_epoch, scan_contract, upper_pivot_hash, upper_pivot_timestamp)
        VALUES ($1, $2, $3, $4, $5) ON CONFLICT (first_epoch, last_epoch) DO NOTHING
      `, [first, last, page.contract, page.upperPivot.hash, page.upperPivot.timestamp]);
      const { rows: [current] } = await client.query<CheckpointRow>(`
        SELECT * FROM analytics.cfx_checkpoint WHERE first_epoch = $1 AND last_epoch = $2 FOR UPDATE
      `, [first, last]);
      const advancing = advancesCheckpoint(decodeCheckpoint(current), page, terminal);

      try {
        for (const event of page.events) {
          if (await saveEvent(client, event, advancing, first, last)) {
            const epoch = BigInt(event.raw.epochNumber).toString();
            await invalidate(client, epoch, epoch);
          }
        }
        if (advancing) {
          await client.query(`
            UPDATE analytics.cfx_checkpoint SET next_cursor = $3, scan_completed = $4
            WHERE first_epoch = $1 AND last_epoch = $2
          `, [first, last, page.nextCursor ?? page.previousCursor, terminal]);
        }
      } catch (error) {
        if (!(error instanceof CfxPayloadConflict)) throw error;
        await client.query('ROLLBACK TO SAVEPOINT page_write');
        const epochA = BigInt(error.originalEpoch);
        const epochB = BigInt(error.incomingEpoch);
        const [low, high] = epochA <= epochB ? [epochA, epochB] : [epochB, epochA];
        await invalidate(client, low.toString(), high.toString());
        await client.query(`
          INSERT INTO analytics.cfx_verification (first_epoch, last_epoch, status, evidence)
          VALUES ($1, $2, 'conflict', $3)
        `, [low, high, { blockHash: error.blockHash, logIndex: error.logIndex, ...error.evidence }]);
        conflict = error;
      }
      await client.query('COMMIT');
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
    if (conflict) throw conflict;
  }
}
