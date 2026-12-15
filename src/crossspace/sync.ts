import {isDeepStrictEqual} from 'node:util';
import type pg from 'pg';
import type {CoreRpc} from '../confura/core.js';
import {coreMainnetAddress, coreMainnetHex} from './core-address.js';
import {collectTokenWindow, TokenWindowTooDense} from './token-collection.js';
import {prepareOrigin, registerOrigin, registerTokenWindow, type OriginEvidence} from './token-store.js';
import {decodeToken, prepareTokenWindow, type TokenWindow} from './token.js';

type Reader = Pick<CoreRpc, 'call'>;
type Writer = Pick<pg.Pool, 'query'>;
const hex = (epoch: bigint) => `0x${epoch.toString(16)}`;

export async function fillOrigins(db: Writer, rpc: Reader, start: bigint, end: bigint) {
  const {rows} = await db.query<{tx_hash: string; log_index: string; tx_log_index: string}>(`
    SELECT e.tx_hash, e.log_index, e.tx_log_index
    FROM analytics.cfx_raw_event e JOIN analytics.cfx_fact f USING (block_hash,log_index)
    LEFT JOIN analytics.cfx_call_origin o USING (block_hash,log_index)
    WHERE e.epoch >= $1 AND e.epoch < $2 AND e.parse_status = 'resolved'
      AND f.event_name = 'Call' AND o.block_hash IS NULL
    ORDER BY e.epoch, e.block_hash, e.log_index LIMIT 48`, [start.toString(), end.toString()]);
  const transactions = new Map<string, Pick<OriginEvidence, 'transaction' | 'receipt'>>();
  for (const row of rows) {
    let evidence = transactions.get(row.tx_hash);
    if (!evidence) {
      const transaction = await rpc.call('cfx_getTransactionByHash', [row.tx_hash]) as OriginEvidence['transaction'];
      const receipt = await rpc.call('cfx_getTransactionReceipt', [row.tx_hash]) as OriginEvidence['receipt'] & {from: string; index: string};
      if (transaction.hash.toLowerCase() !== row.tx_hash || coreMainnetHex(transaction.from) !== coreMainnetHex(receipt.from) ||
          receipt.index !== transaction.transactionIndex) throw new Error('CFX transaction and receipt disagree');
      evidence = {transaction, receipt};
      transactions.set(row.tx_hash, evidence);
    }
    const input = {...evidence, logIndex: hex(BigInt(row.log_index)), transactionLogIndex: hex(BigInt(row.tx_log_index))};
    await registerOrigin(db, input, prepareOrigin(input).dataVersion, `Core transaction and receipt: ${row.tx_hash}`);
  }
  return rows.length;
}

type Segment = {first_epoch: string; end_epoch: string; status: string;
  lower: TokenWindow['boundary']['lower']; upper: TokenWindow['boundary']['upper']};

export function nextGap(rows: Segment[], start: bigint, stop: bigint) {
  let first = start;
  let previous: Segment['upper'] | undefined;
  for (const row of rows) {
    const next = BigInt(row.first_epoch);
    if (next > first) return {first, stop: next < stop ? next : stop, previous, following: row.lower};
    if (row.status !== 'verified' || (previous && !isDeepStrictEqual(previous, row.lower))) {
      throw new Error('disputed Token segment or inconsistent adjacent anchors');
    }
    first = BigInt(row.end_epoch);
    previous = row.upper;
  }
  return {first, stop, previous};
}

export async function syncToken(db: Writer, core: Reader, espace: Reader, start: bigint, finalized: bigint, follow = false) {
  const {rows} = await db.query<Segment>(`
    SELECT first_epoch, end_epoch, status, evidence #> '{boundary,lower}' AS lower, evidence #> '{boundary,upper}' AS upper
    FROM analytics.token_window WHERE end_epoch >= $1 AND first_epoch <= $2 AND status IN ('verified','conflict')
    ORDER BY first_epoch`, [start.toString(), finalized.toString()]);
  const {first, stop, previous, following} = nextGap(rows, start, finalized);
  if (first >= stop) return null;
  const blocks = new Map<bigint, {timestamp: string}>();
  async function timestamp(epoch: bigint) {
    const cached = blocks.get(epoch);
    if (cached) return BigInt(cached.timestamp);
    const block = await core.call('cfx_getBlockByEpochNumber', [hex(epoch), false]) as {height: string; timestamp: string};
    if (BigInt(block.height) !== epoch) throw new Error('unexpected Token pivot');
    blocks.set(epoch, block);
    return BigInt(block.timestamp);
  }
  const reader = {async read<Result>(method: Parameters<Reader['call']>[0], params: unknown[]) {
    if (method === 'cfx_getBlockByEpochNumber') {
      const cached = blocks.get(BigInt(String(params[0])));
      if (cached) return cached as Result;
    }
    return await core.call(method, params) as Result;
  }};
  let end = first + 2048n < stop ? first + 2048n : stop;
  let shrinking = false;
  let espaceHead: bigint | undefined;
  while (end > first) {
    while (end > first && await timestamp(end - 1n) === await timestamp(end)) end--;
    if (end === first) {
      if (follow && !shrinking && stop === finalized && finalized - first < 2048n) return null;
      throw new Error('cannot split Token window at a complete second');
    }
    let window: TokenWindow;
    try {
      window = await collectTokenWindow(reader, first, end, async (log, pivot) => {
        const {asset} = decodeToken(log, '0x0')!;
        const [space, address] = asset.split(':');
        const epoch = hex(BigInt(pivot.epoch));
        const data = '0x313ce567';
        let result: unknown;
        if (space === 'core') {
          result = await core.call('cfx_call', [{to: coreMainnetAddress(address), data}, epoch]);
        } else {
          if (espaceHead === undefined) {
            const head = await espace.call('eth_getBlockByNumber', ['finalized', false]) as {number: string};
            espaceHead = BigInt(head.number);
          }
          if (espaceHead < BigInt(epoch)) throw new Error('eSpace token unit is not finalized');
          const block = await espace.call('eth_getBlockByNumber', [epoch, false]) as {hash: string; number: string; timestamp: string};
          if (block.number !== epoch || block.hash !== pivot.hash || BigInt(block.timestamp).toString() !== pivot.timestamp) {
            throw new Error('eSpace block differs from Core pivot');
          }
          result = await espace.call('eth_call', [{to: address, data}, epoch]);
        }
        if (typeof result !== 'string') throw new Error('missing Token historical unit');
        return {asset, epoch: pivot.epoch, pivotHash: pivot.hash, result};
      });
    } catch (error) {
      if (!(error instanceof TokenWindowTooDense)) throw error;
      shrinking = true;
      let candidate = (first + end) / 2n;
      const firstSecond = await timestamp(first);
      while (candidate < end && await timestamp(candidate) === firstSecond) candidate++;
      if (candidate === end) throw new Error('Token event limit exceeded within one second');
      end = candidate;
      continue;
    }
    if ((previous && !isDeepStrictEqual(previous, window.boundary.lower)) ||
        (end === stop && following && !isDeepStrictEqual(following, window.boundary.upper))) {
      throw new Error('Token window conflicts with adjacent anchors');
    }
    const {dataVersion} = prepareTokenWindow(window);
    const review = await registerTokenWindow(db, window, dataVersion, `Core split scan, receipts and decimals: [${first},${end})`);
    return {...review, first: first.toString(), end: end.toString()};
  }
  throw new Error('Token event limit exceeded within one epoch');
}
