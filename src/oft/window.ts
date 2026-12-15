import { createHash } from 'node:crypto';
import { decodeOft, hash, OFT, RECEIVED, SENT, uniqueOftLogs, type OftLog } from './decoder.js';

interface Block {number: string; hash: string; parentHash: string; timestamp: string; transactions: string[]}
interface Receipt {status: string; blockHash: string; transactionHash: string; logs: OftLog[]}
interface Transaction {hash: string; blockHash: string}
type Method = 'eth_chainId' | 'eth_getBlockByNumber' | 'eth_getLogs' | 'eth_getTransactionReceipt' | 'eth_getTransactionByHash';
export interface OftReader {
  read<Result>(method: Method, params: unknown[]): Promise<Result>;
}

const hex = (number: bigint) => `0x${number.toString(16)}`;
const genesis = '0xf6cec5af1ee95f56038fc30589bcfeb4b960075c3c76b8a0eaa6d36e8e623b50';
export const digest = (payload: string) => createHash('sha256').update(payload).digest('hex');

export function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_key, field) => field && typeof field === 'object' && !Array.isArray(field)
    ? Object.fromEntries(Object.keys(field).sort().map(key => [key, field[key]])) : field);
}

function checkReceipt(receipt: Receipt, log: OftLog) {
  if (receipt.status !== '0x1' || receipt.transactionHash !== log.transactionHash || receipt.blockHash !== log.blockHash) {
    throw new Error('OFT receipt is unsuccessful or not canonical');
  }
  const matches = receipt.logs.filter(item => item.logIndex === log.logIndex);
  const [item] = matches;
  if (matches.length !== 1 || item.removed || item.address !== OFT || item.transactionHash !== log.transactionHash ||
      item.blockHash !== log.blockHash || item.blockNumber !== log.blockNumber || item.topics.join() !== log.topics.join() ||
      item.data !== log.data) throw new Error('OFT receipt payload mismatch');
  const words = Buffer.from(item.data.slice(2), 'hex');
  return {direction: item.topics[0] === SENT ? 'outbound' : 'inbound', counterpartyEid: words.readUInt32BE(28),
    amountLD: BigInt(`0x${words.subarray(32, 64).toString('hex')}`).toString()};
}

export class OftWindowLimit extends Error {}

export async function collectOftWindow(reader: OftReader, first: bigint, end: bigint) {
  if (first <= 0n || end <= first || end - first > 500n) throw new Error('expected 1–500 OFT blocks');
  const blocks = new Map<bigint, Block>();
  async function block(number: bigint) {
    const cached = blocks.get(number);
    if (cached) return cached;
    const result = await reader.read<Block>('eth_getBlockByNumber', [hex(number), false]);
    if (!result || result.number !== hex(number) || !hash.test(result.hash) || !hash.test(result.parentHash) ||
        !/^0x[0-9a-f]+$/.test(result.timestamp)) throw new Error('invalid OFT block');
    blocks.set(number, result);
    return result;
  }
  if (await reader.read<string>('eth_chainId', []) !== '0x406' || (await block(0n)).hash !== genesis) {
    throw new Error('expected eSpace mainnet');
  }
  const finalized = await reader.read<Block>('eth_getBlockByNumber', ['finalized', false]);
  if (!hash.test(finalized.hash) || BigInt(finalized.number) < end) throw new Error('unfinalized OFT boundary');
  const previous = await block(first - 1n), start = await block(first), last = await block(end - 1n), stop = await block(end);
  if (BigInt(finalized.number) === end && finalized.hash !== stop.hash) throw new Error('OFT finalized boundary hash mismatch');
  if (start.parentHash !== previous.hash || stop.parentHash !== last.hash || BigInt(previous.timestamp) >= BigInt(start.timestamp) ||
      BigInt(last.timestamp) >= BigInt(stop.timestamp) || BigInt(start.timestamp) > BigInt(last.timestamp)) {
    throw new Error('OFT boundaries do not isolate complete UTC seconds');
  }
  async function scan(lower: bigint, upper: bigint) {
    const logs = await reader.read<OftLog[]>('eth_getLogs', [{address: OFT, topics: [[SENT, RECEIVED]],
      fromBlock: hex(lower), toBlock: hex(upper - 1n)}]);
    if (logs.some(log => !decodeOft(log) || BigInt(log.blockNumber) < lower || BigInt(log.blockNumber) >= upper)) {
      throw new Error('out-of-scope OFT log');
    }
    return uniqueOftLogs(logs);
  }
  const logs = await scan(first, end);
  if (logs.length > 8) throw new OftWindowLimit('reduce OFT window to eight or fewer events');
  if (end - first > 1n) {
    const middle = (end + first) / 2n;
    const split = [...await scan(first, middle), ...await scan(middle, end)];
    if (split.length !== logs.length || uniqueOftLogs([...split, ...logs]).length !== logs.length) {
      throw new Error('OFT split scan mismatch');
    }
  }
  const events = [];
  for (const log of logs) {
    const header = await block(BigInt(log.blockNumber));
    const transaction = await reader.read<Transaction>('eth_getTransactionByHash', [log.transactionHash]);
    if (header.hash !== log.blockHash || !header.transactions.includes(log.transactionHash) || transaction.hash !== log.transactionHash ||
        transaction.blockHash !== header.hash || BigInt(header.timestamp) < BigInt(start.timestamp) ||
        BigInt(header.timestamp) >= BigInt(stop.timestamp)) throw new Error('OFT transaction or timestamp mismatch');
    const receipt = await reader.read<Receipt>('eth_getTransactionReceipt', [log.transactionHash]);
    const independent = checkReceipt(receipt, log);
    const event = decodeOft(log)!;
    if (event.direction !== independent.direction || event.counterpartyEid !== independent.counterpartyEid ||
        event.amountLD !== independent.amountLD) throw new Error('OFT receipt calculation mismatch');
    for (const other of receipt.logs) {
      if (other.address !== OFT || ![SENT, RECEIVED].includes(other.topics[0])) continue;
      if (!logs.some(candidate => candidate.transactionHash === log.transactionHash && candidate.logIndex === other.logIndex)) {
        throw new Error('unlisted OFT event in receipt');
      }
    }
    events.push({timestamp: BigInt(header.timestamp).toString(), log, receiptDigest: digest(canonicalJson(receipt)),
      transactionDigest: digest(canonicalJson(transaction))});
  }
  return {rule: 'usdt0-local-v1', first: first.toString(), end: end.toString(), startHash: start.hash, endHash: stop.hash,
    from: BigInt(start.timestamp).toString(), to: BigInt(stop.timestamp).toString(), events};
}

export type OftWindow = Awaited<ReturnType<typeof collectOftWindow>>;
