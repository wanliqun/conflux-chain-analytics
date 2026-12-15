import {isDeepStrictEqual} from 'node:util';
import {chainScope} from '../analytics/cfx-verification.js';
import {coreMainnetHex} from './core-address.js';
import type {ScanLog} from './decoder.js';
import {confluxSide, decodeToken, prepareTokenWindow, tokenTopics, type TokenObservation, type TokenWindow} from './token.js';

const hex = (value: bigint) => `0x${value.toString(16)}`;
const position = (log: ScanLog) => `${log.transactionHash.toLowerCase()}:${BigInt(log.transactionLogIndex)}`;

export function verifyTokenScan(input: TokenWindow) {
  const {first, end} = chainScope(input.boundary);
  const {full, split} = input.scan;
  if (!isDeepStrictEqual(full, split)) throw new Error('token split scan mismatch');
  const inventory = new Map(full.map(log => [position(log), log]));
  if (inventory.size !== full.length) throw new Error('duplicate token scan position');
  const seen = new Set<string>();
  for (const {log, receipt} of input.observations) {
    if (BigInt(log.epochNumber) < first || BigInt(log.epochNumber) >= end || !isDeepStrictEqual(inventory.get(position(log)), log)) {
      throw new Error('token observation outside scan');
    }
    seen.add(position(log));
    for (const [index, item] of receipt.logs.entries()) {
      if (!Object.values(tokenTopics).some(topic => topic === item.topics[0]?.toLowerCase()) ||
        coreMainnetHex(item.address) !== coreMainnetHex(confluxSide)) continue;
      const key = `${receipt.transactionHash.toLowerCase()}:${index}`;
      if (!inventory.has(key)) throw new Error('missing token receipt event');
    }
    const witness = receipt.logs[Number(BigInt(log.transactionLogIndex))];
    if (!witness) throw new Error('missing token receipt log');
    const fact = decodeToken(log, receipt.outcomeStatus);
    const [signature, asset, core, espace] = witness.topics;
    const outbound = signature === tokenTopics.CrossToEvm || signature === tokenTopics.WithdrawToEvm;
    const native = signature === tokenTopics.CrossToEvm || signature === tokenTopics.WithdrawFromEvm;
    const endpoint = (space: string, word: string) => `${space}:0x${Buffer.from(word.slice(2), 'hex').subarray(12).toString('hex')}`;
    if (!fact || fact.amountRaw !== BigInt(witness.data).toString() || fact.asset !== endpoint(native ? 'core' : 'espace', asset) ||
      fact.source !== (outbound ? endpoint('core', core) : endpoint('espace', espace)) ||
      fact.destination !== (outbound ? endpoint('espace', espace) : endpoint('core', core))) {
      throw new Error('independent token receipt calculation differs');
    }
  }
  if (seen.size !== inventory.size) throw new Error('token receipt inventory incomplete');
}

export class TokenWindowTooDense extends Error {}

interface CoreReader {
  read<Result>(method: 'cfx_getStatus' | 'cfx_epochNumber' | 'cfx_getBlockByEpochNumber' | 'cfx_getLogs' | 'cfx_getTransactionReceipt',
    params: unknown[]): Promise<Result>;
}

export async function collectTokenWindow(reader: CoreReader, first: bigint, end: bigint,
  historicalUnit?: (log: ScanLog, pivot: TokenObservation['pivot']) => Promise<TokenObservation['unit']>) {
  if (first < 1n || end <= first || end - first > 2048n) throw new RangeError('expected 1–2048 Core epochs');
  const status = await reader.read<{chainId: string; networkId: string}>('cfx_getStatus', []);
  const pivots = new Map<bigint, TokenWindow['boundary']['lower']['at']>();
  async function pivot(epoch: bigint) {
    const cached = pivots.get(epoch);
    if (cached) return cached;
    const block = await reader.read<{height: string; hash: string; parentHash: string; timestamp: string}>(
      'cfx_getBlockByEpochNumber', [hex(epoch), false]);
    if (BigInt(block.height) !== epoch) throw new Error('unexpected Core pivot height');
    const result = {epoch: epoch.toString(), hash: block.hash, parentHash: block.parentHash, timestamp: BigInt(block.timestamp).toString()};
    pivots.set(epoch, result);
    return result;
  }
  if (status.chainId !== '0x405' || status.networkId !== '0x405' ||
    (await pivot(0n)).hash !== '0xf6cec5af1ee95f56038fc30589bcfeb4b960075c3c76b8a0eaa6d36e8e623b50') throw new Error('expected Core mainnet');
  const finalized = BigInt(await reader.read<string>('cfx_epochNumber', ['latest_finalized']));
  if (finalized < end) throw new Error('token upper boundary not finalized');
  const lower = {previous: await pivot(first - 1n), at: await pivot(first)};
  const upper = {previous: await pivot(end - 1n), at: await pivot(end)};
  const boundary = {lower, upper, utcFrom: lower.at.timestamp, utcTo: upper.at.timestamp};
  chainScope(boundary);
  async function scan(start: bigint, stop: bigint) {
    const logs = await reader.read<ScanLog[]>('cfx_getLogs', [{fromEpoch: hex(start), toEpoch: hex(stop - 1n),
      address: confluxSide, topics: [Object.values(tokenTopics)]}]);
    if (!Array.isArray(logs) || logs.some(log => BigInt(log.epochNumber) < start || BigInt(log.epochNumber) >= stop)) {
      throw new Error('unexpected token scan range');
    }
    return logs;
  }
  const full = await scan(first, end);
  if (full.length > 48) throw new TokenWindowTooDense('narrow token window to at most 48 events');
  const middle = (first + end) / 2n;
  const split = middle === first ? await scan(first, end) : [...await scan(first, middle), ...await scan(middle, end)];
  if (!isDeepStrictEqual(full, split)) throw new Error('token split scan mismatch');
  const observations: TokenObservation[] = [];
  for (const log of full) {
    const receipt = await reader.read<TokenObservation['receipt']>('cfx_getTransactionReceipt', [log.transactionHash]);
    const at = await pivot(BigInt(log.epochNumber));
    observations.push({log, receipt, pivot: at, unit: historicalUnit ? await historicalUnit(log, at) : null});
  }
  const window: TokenWindow = {network: 'conflux-mainnet', boundary, finalizedEpoch: finalized.toString(), scan: {full, split}, observations};
  prepareTokenWindow(window);
  return window;
}
