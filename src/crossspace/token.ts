import {createHash} from 'node:crypto';
import {chainScope, type CfxReviewInput} from '../analytics/cfx-verification.js';
import {coreMainnetHex} from './core-address.js';
import type {ScanLog} from './decoder.js';
import {verifyTokenScan} from './token-collection.js';

export const confluxSide = 'cfx:acfcrckktgx99scxwr6jtjx81yhm4ggsfatprwzb3x';
const bridge = coreMainnetHex(confluxSide);
export const tokenTopics = {
  CrossToEvm: '0x469bcb9134c524610c46c07ed7c3d823f14648f34d017b7c38374a972025ec88',
  WithdrawToEvm: '0xff676b503ffa89902ea306cf352f9488648fce55bbcfa0dc236194c92ec1a227',
  CrossFromEvm: '0xfe0d28219ef63ee77ddb4063e43622769b156f6ab6fee3975c47b7e6cee0d24e',
  WithdrawFromEvm: '0x41fe7916991bcfd814c1ac7159bbd7f85f8dbc4fd8f59a4ac2ac24797dc811fd',
} as const;

export type TokenEvent = keyof typeof tokenTopics;
type Log = Pick<ScanLog, 'address' | 'topics' | 'data'>;

function address(topic: string) {
  if (!/^0x0{24}[0-9a-fA-F]{40}$/.test(topic)) throw new Error('invalid indexed token bridge address');
  return '0x' + topic.slice(-40).toLowerCase();
}

export function decodeToken(log: Log, outcomeStatus: string) {
  if (coreMainnetHex(log.address) !== bridge) return null;
  const event = (Object.keys(tokenTopics) as TokenEvent[]).find(name => tokenTopics[name] === log.topics[0]?.toLowerCase());
  if (!event) return null;
  if (outcomeStatus !== '0x0') throw new Error('missing successful token completion receipt');
  if (log.topics.length !== 4 || !/^0x[0-9a-fA-F]{64}$/.test(log.data)) throw new Error('invalid token bridge ABI');
  const forward = event === 'CrossToEvm' || event === 'WithdrawToEvm';
  const space = event === 'CrossToEvm' || event === 'WithdrawFromEvm' ? 'core' : 'espace';
  const core = 'core:' + address(log.topics[2]);
  const espace = 'espace:' + address(log.topics[3]);
  return {
    event, asset: space + ':' + address(log.topics[1]), amountRaw: BigInt(log.data).toString(),
    source: forward ? core : espace, destination: forward ? espace : core,
    direction: forward ? 'core_to_espace' as const : 'espace_to_core' as const,
  };
}

export interface TokenObservation {
  log: ScanLog;
  receipt: {transactionHash: string; blockHash: string; epochNumber: string; outcomeStatus: string; logs: Log[]};
  pivot: {epoch: string; hash: string; timestamp: string};
  unit: {asset: string; epoch: string; pivotHash: string; result: string} | null;
}

export interface TokenWindow {
  network: 'conflux-mainnet';
  boundary: CfxReviewInput;
  finalizedEpoch: string;
  scan: {full: ScanLog[]; split: ScanLog[]};
  observations: TokenObservation[];
}

function quantity(value: string) {
  if (!/^0x(?:0|[1-9a-f][0-9a-f]*)$/i.test(value)) throw new Error('invalid log quantity');
  return BigInt(value).toString();
}

function hash(value: string) {
  if (!/^0x[0-9a-f]{64}$/i.test(value)) throw new Error('invalid chain hash');
  return value.toLowerCase();
}

function tokenFact({log, receipt, pivot, unit}: TokenObservation) {
  const fact = decodeToken(log, receipt.outcomeStatus);
  if (!fact) throw new Error('unexpected bridge completion');
  const epoch = quantity(log.epochNumber);
  const transactionHash = hash(log.transactionHash);
  const blockHash = hash(log.blockHash);
  const transactionLogIndex = quantity(log.transactionLogIndex);
  const event = receipt.logs[Number(transactionLogIndex)];
  if (hash(receipt.transactionHash) !== transactionHash || hash(receipt.blockHash) !== blockHash ||
    quantity(receipt.epochNumber) !== epoch || pivot.epoch !== epoch || !event ||
    coreMainnetHex(event.address) !== bridge || event.data.toLowerCase() !== log.data.toLowerCase() ||
    event.topics.length !== log.topics.length || event.topics.some((topic, index) => topic.toLowerCase() !== log.topics[index].toLowerCase())) {
    throw new Error('token receipt or pivot mismatch');
  }
  if (!/^(0|[1-9][0-9]*)$/.test(pivot.timestamp)) throw new Error('invalid pivot timestamp');
  if (unit && (unit.asset !== fact.asset || unit.epoch !== epoch || hash(unit.pivotHash) !== hash(pivot.hash) ||
      !/^0x0{62}[0-9a-f]{2}$/i.test(unit.result))) throw new Error('invalid historical token unit');
  return {
    ...fact, decimals: unit ? Number(BigInt(unit.result)) : null,
    epoch, blockHash, transactionHash, logIndex: quantity(log.logIndex), transactionLogIndex,
    timestamp: pivot.timestamp, pivotHash: hash(pivot.hash),
  };
}

export type TokenFact = ReturnType<typeof tokenFact>;

function digest(input: unknown) {
  const json = JSON.stringify(input, (_key, value) => value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]])) : value);
  return createHash('sha256').update(json).digest('hex');
}

export function prepareTokenWindow(input: TokenWindow) {
  const {first, end} = chainScope(input.boundary);
  if (input.network !== 'conflux-mainnet' || !/^(0|[1-9][0-9]*)$/.test(input.finalizedEpoch) ||
    BigInt(input.finalizedEpoch) < end) throw new Error('unfinalized or wrong network');
  const events = new Map<string, TokenFact>();
  const raw = new Set<string>();
  const positions = new Set<string>();
  const pivots = new Map<string, string>();
  const {lower, upper, utcFrom, utcTo} = input.boundary;
  for (const pivot of [lower.at, upper.previous]) {
    if (pivot) pivots.set(pivot.epoch, `${pivot.hash}:${pivot.timestamp}`);
  }
  for (const observation of input.observations) {
    const fact = tokenFact(observation);
    raw.add(digest(observation));
    if (BigInt(fact.epoch) < first || BigInt(fact.epoch) >= end || BigInt(fact.timestamp) < BigInt(utcFrom) ||
      BigInt(fact.timestamp) >= BigInt(utcTo)) throw new Error('token fact outside reviewed window');
    const pivot = `${fact.pivotHash}:${fact.timestamp}`;
    if (pivots.has(fact.epoch) && pivots.get(fact.epoch) !== pivot) throw new Error('conflicting token pivot');
    pivots.set(fact.epoch, pivot);
    const key = `${fact.blockHash}:${fact.logIndex}`;
    const position = `${fact.transactionHash}:${fact.transactionLogIndex}`;
    const previous = events.get(key);
    if (previous ? JSON.stringify(previous) !== JSON.stringify(fact) : positions.has(position)) throw new Error('conflicting token identity');
    events.set(key, fact);
    positions.add(position);
  }
  verifyTokenScan(input);
  const facts = [...events.entries()].sort(([left], [right]) => left.localeCompare(right)).map(([, fact]) => fact);
  const dataVersion = digest({kind: 'token-v1', network: input.network, boundary: input.boundary,
    finalizedThrough: end.toString(), scan: input.scan, observations: [...raw].sort(), facts});
  return {facts, dataVersion};
}
