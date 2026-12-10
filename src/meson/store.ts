import { createHash } from 'node:crypto';
import type pg from 'pg';
import { MesonDataConflict } from './conflict.js';
import type { PreparedEvent } from './prepare.js';

export interface MesonSegment {
  first: string;
  end: string;
  fromTime: string;
  toTime: string;
  anchor: {firstHash: string; endHash: string};
  events: PreparedEvent[];
}
interface StoredSegment {
  first_block: string;
  end_block: string;
  from_time: string;
  to_time: string;
  anchor: MesonSegment['anchor'];
  data_version: string;
}

function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, field: unknown) => {
    if (field && typeof field === 'object' && !Array.isArray(field)) {
      return Object.fromEntries(Object.entries(field).sort(([a], [b]) => a < b ? -1 : a === b ? 0 : 1));
    }
    return field;
  });
}

export function mesonDataVersion(segment: MesonSegment): string {
  return createHash('sha256').update(canonical(segment)).digest('hex');
}

interface Checkpoint {
  first_block: string;
  end_block: string;
  next_block: string;
  contract: object;
}

export class MesonStore {
  constructor(private readonly db: pg.PoolClient) {}

  async freeze(first: bigint, end: bigint, contract: object): Promise<bigint> {
    await this.db.query(`INSERT INTO analytics.meson_checkpoint (first_block,end_block,next_block,contract)
      VALUES ($1,$2,$1,$3) ON CONFLICT (first_block) DO NOTHING`, [first, end, contract]);
    const {rows: [saved]} = await this.db.query<Checkpoint>(
      'SELECT * FROM analytics.meson_checkpoint WHERE first_block=$1', [first]);
    if (!saved || BigInt(saved.end_block) !== end || canonical(saved.contract) !== canonical(contract)) {
      throw new Error('Meson checkpoint acquisition contract changed');
    }
    return BigInt(saved.next_block);
  }

  async save(runFirst: bigint, segment: MesonSegment, persistWitness?: (dataVersion: string) => Promise<unknown>): Promise<void> {
    const version = mesonDataVersion(segment);
    await this.db.query('BEGIN');
    try {
      const {rows: [progress]} = await this.db.query<Checkpoint>(
        'SELECT * FROM analytics.meson_checkpoint WHERE first_block=$1 FOR UPDATE', [runFirst]);
      const first = BigInt(segment.first), end = BigInt(segment.end);
      if (!progress || first < runFirst || end > BigInt(progress.end_block) || first >= end) {
        throw new Error('Meson segment outside frozen checkpoint');
      }
      if (end <= BigInt(progress.next_block)) {
        const prior = await this.readSegment(first);
        if (!prior || mesonDataVersion(prior) !== version) throw new MesonDataConflict('Meson replay payload conflict', {first: segment.first, version});
      } else {
        if (first !== BigInt(progress.next_block)) throw new Error('Meson segment is not the next checkpoint');
        if (first > runFirst) {
          const {rows: [previous]} = await this.db.query<StoredSegment>(
            'SELECT * FROM analytics.meson_segment WHERE end_block=$1', [first]);
          if (!previous || previous.anchor.endHash !== segment.anchor.firstHash || previous.to_time !== segment.fromTime) {
            throw new Error('Meson segments have disjoint boundaries');
          }
        }
        await this.db.query(`INSERT INTO analytics.meson_segment VALUES ($1,$2,$3,$4,$5,$6)`,
          [first, end, segment.fromTime, segment.toTime, segment.anchor, version]);
        for (const event of segment.events) {
          const block = BigInt(event.raw.blockNumber), timestamp = BigInt(event.timestamp);
          // A suffix sharing the next segment's timestamp is still stored in its canonical block segment.
          if (block < first || block >= end || timestamp < BigInt(segment.fromTime) || timestamp > BigInt(segment.toTime)) {
            throw new Error('Meson log outside segment position or timestamp');
          }
          await this.db.query(`INSERT INTO analytics.meson_event
            (event_id,segment_first,block_number,block_hash,log_index,tx_hash,event_time,direction,asset,counterparty,amount,reason,document)
            VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
          [event.id, first, block, event.raw.blockHash, BigInt(event.raw.logIndex), event.raw.transactionHash,
            event.timestamp, event.direction, event.asset, event.counterparty, event.gross, event.reason, event]);
        }
        if (persistWitness) await persistWitness(version);
        await this.db.query('UPDATE analytics.meson_checkpoint SET next_block=$2 WHERE first_block=$1', [runFirst, end]);
      }
      await this.db.query('COMMIT');
    } catch (error) {
      await this.db.query('ROLLBACK');
      throw error;
    }
  }

  async readSegment(first: bigint): Promise<MesonSegment | null> {
    const {rows: [segment]} = await this.db.query<StoredSegment>(
      'SELECT * FROM analytics.meson_segment WHERE first_block=$1', [first]);
    if (!segment) return null;
    const {rows} = await this.db.query<{document: PreparedEvent}>(
      'SELECT document FROM analytics.meson_event WHERE segment_first=$1 ORDER BY block_number,log_index', [first]);
    const value = {first: segment.first_block, end: segment.end_block,
      fromTime: segment.from_time, toTime: segment.to_time, anchor: segment.anchor, events: rows.map(x => x.document)};
    if (mesonDataVersion(value) !== segment.data_version) throw new MesonDataConflict('Meson stored segment version mismatch', {first: first.toString(), expected: segment.data_version, observed: mesonDataVersion(value)});
    return value;
  }
}
