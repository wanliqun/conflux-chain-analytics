import {createHash} from 'node:crypto';
import type pg from 'pg';
import {chainScope} from '../analytics/cfx-verification.js';
import {coreMainnetHex} from './core-address.js';
import {CROSS_SPACE_TOPICS, isCrossSpaceAddress, type ScanLog} from './decoder.js';
import {prepareTokenWindow, type TokenWindow} from './token.js';

type Writer = Pick<pg.Pool, 'query'>;

export async function registerTokenWindow(db: Writer, input: TokenWindow, expectedVersion: string, reference: string) {
  const {facts, dataVersion} = prepareTokenWindow(input);
  if (dataVersion !== expectedVersion || !reference.trim()) throw new Error('token review version or reference mismatch');
  const {first, end} = chainScope(input.boundary);
  const {utcFrom, utcTo} = input.boundary;
  const {rows} = await db.query(`
    INSERT INTO analytics.token_window AS current_window
      (data_version, utc_from, utc_to, first_epoch, end_epoch, reference, evidence, facts, status)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'verified')
    ON CONFLICT (data_version) DO UPDATE SET data_version = excluded.data_version
    WHERE current_window.status = 'verified' AND current_window.facts = excluded.facts
    RETURNING reference
  `, [dataVersion, utcFrom, utcTo, first.toString(), end.toString(), reference, input, JSON.stringify(facts)]);
  if (!rows.length) throw new Error('token window invalidated or in conflict');
  return {dataVersion, reference: rows[0].reference, count: facts.length};
}

export interface OriginEvidence {
  transaction: {hash: string; blockHash: string; transactionIndex: string; from: string; status: string};
  receipt: {transactionHash: string; blockHash: string; epochNumber: string; outcomeStatus: string;
    logs: Pick<ScanLog, 'address' | 'topics' | 'data'>[]};
  logIndex: string;
  transactionLogIndex: string;
}

export function prepareOrigin(input: OriginEvidence) {
  const {transaction, receipt, logIndex, transactionLogIndex} = input;
  if (transaction.status !== '0x0' || ![transaction.hash, transaction.blockHash].every(value => /^0x[0-9a-f]{64}$/i.test(value)) ||
    receipt.outcomeStatus !== '0x0' || receipt.transactionHash.toLowerCase() !== transaction.hash.toLowerCase() ||
    receipt.blockHash.toLowerCase() !== transaction.blockHash.toLowerCase() ||
    ![receipt.epochNumber, transaction.transactionIndex, logIndex, transactionLogIndex].every(value => /^0x(?:0|[1-9a-f][0-9a-f]*)$/i.test(value))) {
    throw new Error('invalid Core origin evidence');
  }
  const event = receipt.logs[Number(BigInt(transactionLogIndex))];
  if (!event || !isCrossSpaceAddress(event.address) || event.topics[0]?.toLowerCase() !== CROSS_SPACE_TOPICS.call) {
    throw new Error('origin receipt position does not contain a Call');
  }
  const evidence = {
    blockHash: transaction.blockHash.toLowerCase(), txHash: transaction.hash.toLowerCase(),
    epoch: BigInt(receipt.epochNumber).toString(), transactionIndex: transaction.transactionIndex.toLowerCase(),
    topics: event.topics.map(topic => topic.toLowerCase()), data: event.data.toLowerCase(),
    logIndex: BigInt(logIndex).toString(), txLogIndex: BigInt(transactionLogIndex).toString(),
    origin: 'core:' + coreMainnetHex(transaction.from),
  };
  return {...evidence, dataVersion: createHash('sha256').update(JSON.stringify(evidence)).digest('hex')};
}

export async function registerOrigin(db: Writer, input: OriginEvidence, expectedVersion: string, reference: string) {
  const evidence = prepareOrigin(input);
  if (expectedVersion !== evidence.dataVersion || !reference.trim()) throw new Error('origin review version or reference mismatch');
  const {rows} = await db.query(`
    INSERT INTO analytics.cfx_call_origin AS current_origin
      (block_hash, log_index, tx_hash, tx_log_index, epoch, origin, reference, data_version)
    SELECT e.block_hash, e.log_index, e.tx_hash, e.tx_log_index, e.epoch, $7, $8, $9
    FROM analytics.cfx_raw_event e JOIN analytics.cfx_fact f USING (block_hash, log_index)
    WHERE e.block_hash = $1 AND e.log_index = $2 AND e.tx_hash = $3 AND e.tx_log_index = $4
      AND e.epoch = $5 AND lower(e.raw_log->>'transactionIndex') = $6
      AND lower(e.raw_log->>'data') = $10 AND lower((e.raw_log->'topics')::text)::jsonb = $11::jsonb
      AND e.parse_status = 'resolved' AND f.event_name = 'Call'
    ON CONFLICT (block_hash, log_index) DO UPDATE SET data_version = excluded.data_version
    WHERE current_origin.data_version = excluded.data_version RETURNING reference
  `, [evidence.blockHash, evidence.logIndex, evidence.txHash, evidence.txLogIndex, evidence.epoch, evidence.transactionIndex,
    evidence.origin, reference, expectedVersion, evidence.data, JSON.stringify(evidence.topics)]);
  if (!rows.length) throw new Error('origin does not match a resolved Call or prior evidence');
  return {dataVersion: expectedVersion, reference: rows[0].reference};
}
