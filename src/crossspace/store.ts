import type pg from 'pg';
import { cursorAdvances, sameScanContract, type CorePivot, type CoreScanContract, type ScanCursor } from '../confura/core.js';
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
  first_epoch: string;
  last_epoch: string;
  scan_contract: CoreScanContract;
  upper_pivot_hash: string;
  upper_pivot_timestamp: string;
  next_cursor: ScanCursor | SavedProgress | null;
  scan_completed: boolean;
};

// Legacy rows held a bare cursor. Keep the original cursor inside the progress document.
interface SavedProgress {
  cursor: ScanCursor | null;
  lastEvent: string | null;
  contract: CoreScanContract;
}

export interface CfxCheckpoint {
  first: bigint;
  last: bigint;
  lastEvent: string | null;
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
  const progress = row.next_cursor;
  const saved = progress && 'cursor' in progress ? progress : null;
  return {
    first: BigInt(row.first_epoch), last: BigInt(row.last_epoch), lastEvent: saved?.lastEvent ?? null,
    contract: saved?.contract ?? row.scan_contract, upperPivotHash: row.upper_pivot_hash,
    upperPivotTimestamp: BigInt(row.upper_pivot_timestamp),
    cursor: progress && 'cursor' in progress ? progress.cursor : progress,
    completed: row.scan_completed,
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

async function invalidateAfterInsert(client: pg.PoolClient, epoch: bigint) {
  // The proof includes adjacent pivot anchors. Inserting their logs only changes
  // a data version when the epoch is inside its reviewed half-open event range.
  await client.query(`
    UPDATE analytics.cfx_verification SET status = 'invalidated'
    WHERE status = 'verified' AND first_epoch <= $1 AND last_epoch >= $1
      AND CASE WHEN evidence->>'kind' IN ('cfx-reviewed-v1', 'cfx-reviewed-v2') THEN
        $1 >= (evidence #>> '{boundary,lower,at,epoch}')::bigint
        AND $1 < (evidence #>> '{boundary,upper,at,epoch}')::bigint
      ELSE true END
  `, [epoch]);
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

export function eventKey(log: Pick<ScanLog, 'blockHash' | 'logIndex'>): string {
  return `${log.blockHash.toLowerCase()}:${BigInt(log.logIndex)}`;
}

async function persistConflict(client: pg.PoolClient, first: bigint, last: bigint, evidence: object) {
  await invalidate(client, first.toString(), last.toString());
  await client.query(`
    INSERT INTO analytics.cfx_verification (first_epoch, last_epoch, status, evidence)
    VALUES ($1, $2, 'conflict', $3)
  `, [first, last, evidence]);
}

export class CfxStore {
  constructor(private readonly client: pg.PoolClient) {}

  async loadCheckpoint(first: bigint, last: bigint): Promise<CfxCheckpoint | null> {
    const { rows: [row] } = await this.client.query<CheckpointRow>(
      'SELECT * FROM analytics.cfx_checkpoint WHERE first_epoch = $1 AND last_epoch = $2', [first, last]);
    return row ? decodeCheckpoint(row) : null;
  }

  async checkpoints(): Promise<CfxCheckpoint[]> {
    const { rows } = await this.client.query<CheckpointRow>(
      'SELECT * FROM analytics.cfx_checkpoint ORDER BY first_epoch, last_epoch');
    return rows.map(decodeCheckpoint);
  }

  async freeze(contract: CoreScanContract, pivot: CorePivot) {
    await this.client.query(`
      INSERT INTO analytics.cfx_checkpoint
        (first_epoch, last_epoch, scan_contract, upper_pivot_hash, upper_pivot_timestamp)
      VALUES ($1, $2, $3, $4, $5) ON CONFLICT (first_epoch, last_epoch) DO NOTHING
    `, [BigInt(contract.filter.fromEpoch), BigInt(contract.filter.toEpoch), contract, pivot.hash, pivot.timestamp]);
  }

  async hasConflict(first: bigint, last: bigint): Promise<boolean> {
    const { rows } = await this.client.query(`
      SELECT 1 FROM analytics.cfx_verification
      WHERE status = 'conflict' AND first_epoch <= $2 AND last_epoch >= $1 LIMIT 1
    `, [first, last]);
    return rows.length > 0;
  }

  async recordConflict(first: bigint, last: bigint, evidence: object) {
    await this.transaction(() => persistConflict(this.client, first, last, evidence));
  }

  async committedEvents(first: bigint, last: bigint): Promise<Map<string, bigint>> {
    const { rows } = await this.client.query<{ block_hash: string; log_index: string; epoch: string }>(`
      SELECT block_hash, log_index, epoch FROM analytics.cfx_raw_event WHERE epoch BETWEEN $1 AND $2 ORDER BY epoch
    `, [first, last]);
    return new Map(rows.map(row => [eventKey({blockHash: row.block_hash, logIndex: row.log_index}), BigInt(row.epoch)]));
  }

  async compareCommitted(event: PreparedCfxEvent, checkpoint: CfxCheckpoint) {
    await saveEvent(this.client, event, false, checkpoint.first, checkpoint.last);
  }

  async commitPage(page: PreparedCfxPage, recovered?: CfxCheckpoint): Promise<void> {
    const { first, last, terminal } = validatePage(page);
    const client = this.client;
    let conflict: CfxPayloadConflict | undefined;
    await this.transaction(async () => {
      await client.query('SAVEPOINT page_write');
      await this.freeze(page.contract, page.upperPivot);
      const { rows: [current] } = await client.query<CheckpointRow>(`
        SELECT * FROM analytics.cfx_checkpoint WHERE first_epoch = $1 AND last_epoch = $2 FOR UPDATE
      `, [first, last]);
      const checkpoint = decodeCheckpoint(current);
      const advancing = recovered
        ? this.checkRecovery(checkpoint, recovered, page)
        : advancesCheckpoint(checkpoint, page, terminal);

      try {
        for (const event of page.events) {
          if (await saveEvent(client, event, advancing, first, last)) {
            await invalidateAfterInsert(client, BigInt(event.raw.epochNumber));
          }
        }
        if (advancing) {
          const endLog = page.logs.at(-1);
          const progress: SavedProgress = {
            cursor: page.nextCursor ?? page.previousCursor,
            lastEvent: endLog ? eventKey(endLog) : checkpoint.lastEvent,
            contract: page.contract,
          };
          await client.query(`
            UPDATE analytics.cfx_checkpoint SET next_cursor = $3, scan_completed = $4
            WHERE first_epoch = $1 AND last_epoch = $2
          `, [first, last, progress, terminal]);
        }
      } catch (error) {
        if (!(error instanceof CfxPayloadConflict)) throw error;
        await client.query('ROLLBACK TO SAVEPOINT page_write');
        const epochA = BigInt(error.originalEpoch);
        const epochB = BigInt(error.incomingEpoch);
        const [low, high] = epochA <= epochB ? [epochA, epochB] : [epochB, epochA];
        await persistConflict(client, low, high, { blockHash: error.blockHash, logIndex: error.logIndex, ...error.evidence });
        conflict = error;
      }
    });
    if (conflict) throw conflict;
  }

  // The runner has compared the committed prefix. Bind that proof to the same locked Checkpoint.
  private checkRecovery(current: CfxCheckpoint, saved: CfxCheckpoint, page: PreparedCfxPage): true {
    if (current.completed || current.first !== saved.first || current.last !== saved.last ||
      !sameCursor(current.cursor, saved.cursor) || current.lastEvent !== saved.lastEvent ||
      !sameScanContract(current.contract, saved.contract) ||
      current.upperPivotHash !== saved.upperPivotHash || current.upperPivotTimestamp !== saved.upperPivotTimestamp ||
      current.upperPivotHash !== page.upperPivot.hash || current.upperPivotTimestamp !== page.upperPivot.timestamp) {
      throw new Error('checkpoint changed during rescan');
    }
    return true;
  }

  private async transaction(work: () => Promise<void>) {
    await this.client.query('BEGIN');
    try {
      await work();
      await this.client.query('COMMIT');
    } catch (error) {
      await this.client.query('ROLLBACK').catch(() => undefined);
      throw error;
    }
  }
}
