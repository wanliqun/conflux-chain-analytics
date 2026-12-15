import { MesonDataConflict } from './conflict.js';
import { decodeMesonCompletion, MESON_COMPLETION_TOPICS, MESON_ESPACE_MAINNET_PROXY, type MesonLog } from './decoder.js';
import { isRangeLimit, type MesonRpc } from './rpc.js';
import { ERC20_TRANSFER, hex, IMPLEMENTATION_SLOT, POD, readBlock, USDT0, USDT0_IMPLEMENTATION } from './window.js';

const PROXY = MESON_ESPACE_MAINNET_PROXY;
const TOPICS = Object.values(MESON_COMPLETION_TOPICS);
const ADDRESS_WORD = /^0x0{24}([0-9a-f]{40})$/;

export interface CompletionLog extends MesonLog {
  transactionIndex: string;
  blockTimestamp?: string;
  transactionLogIndex?: string;
  removed: boolean;
}
export interface Receipt {
  status: string;
  transactionHash: string;
  blockHash: string;
  blockNumber: string;
  transactionIndex: string;
  logs: CompletionLog[];
}
export interface PreparedEvent {
  id: string;
  raw: CompletionLog;
  timestamp: string;
  direction: 'inbound' | 'outbound';
  version: number;
  index: number | null;
  counterparty: string | null;
  encoded: string | null;
  asset: string | null;
  gross: string | null;
  decimals: number | null;
  reason: string | null;
  evidence: {
    registry?: string | null;
    mesonImplementation?: string | null;
    tokenImplementation?: string | null;
    transferIndex?: string;
    decimals?: number | null;
    // Retain the witness used by the independent calculation.
    receipt: Receipt;
  };
}

export async function fetchLogs(rpc: MesonRpc, first: bigint, end: bigint): Promise<CompletionLog[]> {
  if (first >= end) throw new Error('empty Meson log segment');
  try {
    const logs = await rpc.read<CompletionLog[]>('eth_getLogs', [{fromBlock: hex(first), toBlock: hex(end - 1n),
      address: PROXY, topics: [TOPICS]}]);
    if (!Array.isArray(logs)) throw new Error('invalid Meson log result');
    let previousBlock = first, previousIndex = -1n;
    for (const log of logs) {
      const block = BigInt(log.blockNumber), index = BigInt(log.logIndex);
      if (block < previousBlock || block >= end || (block === previousBlock && index <= previousIndex) ||
        log.removed !== false || log.address !== PROXY || !TOPICS.some(topic => topic === log.topics[0])) {
        throw new Error('Meson log filter, order or uniqueness mismatch');
      }
      previousBlock = block;
      previousIndex = index;
    }
    return logs;
  } catch (error) {
    if (!isRangeLimit(error) || end - first <= 1n) throw error;
    const middle = first + (end - first) / 2n;
    return [...await fetchLogs(rpc, first, middle), ...await fetchLogs(rpc, middle, end)];
  }
}

export function sameCompletion(left: CompletionLog, right: CompletionLog): boolean {
  return left.address === right.address && left.blockHash === right.blockHash &&
    BigInt(left.blockNumber) === BigInt(right.blockNumber) && left.transactionHash === right.transactionHash &&
    BigInt(left.transactionIndex) === BigInt(right.transactionIndex) && BigInt(left.logIndex) === BigInt(right.logIndex) &&
    (left.transactionLogIndex === undefined || right.transactionLogIndex === undefined ||
      BigInt(left.transactionLogIndex) === BigInt(right.transactionLogIndex)) &&
    !left.removed && !right.removed && left.data === right.data && left.topics.length === right.topics.length &&
    left.topics.every((topic, i) => topic === right.topics[i]);
}

function decodeAddress(word: string): string | null {
  const value = ADDRESS_WORD.exec(word)?.[1];
  return value && !/^0{40}$/.test(value) ? `0x${value}` : null;
}

export function localTransfers(receipt: Receipt, direction: PreparedEvent['direction']): CompletionLog[] {
  const proxyWord = `0x${'0'.repeat(24)}${PROXY.slice(2)}`;
  return receipt.logs.filter(log => log.topics[0] === ERC20_TRANSFER && log.topics.length === 3 &&
    /^0x[0-9a-f]{64}$/.test(log.data) &&
    (direction === 'inbound' ? log.topics[1] === proxyWord : log.topics[2] === proxyWord));
}

const MESON_IMPLEMENTATION = '0xb4e1a2f4622ae30e7b70b7bbc00467cde289b71b';
const POD_IMPLEMENTATION = '0x98e7e5fac1ed4e1932a0c73559aee28ce72f7d9a';

async function call<T>(rpc: MesonRpc, address: string, data: string, block: string): Promise<T> {
  return rpc.read<T>('eth_call', [{to: address, data}, block]);
}

async function implementation(rpc: MesonRpc, address: string, block: string): Promise<string | null> {
  return decodeAddress(await rpc.read<string>('eth_getStorageAt', [address, IMPLEMENTATION_SLOT, block]));
}

interface TraceEntry {
  type: string;
  valid?: boolean;
  error?: string;
  action: {callType?: string; from?: string; to?: string};
}

export async function prepareEvent(rpc: MesonRpc, log: CompletionLog, usdt0Units = false): Promise<PreparedEvent> {
  const operation = decodeMesonCompletion(log);
  if (!operation) throw new Error('malformed or unexpected known Meson completion');
  const block = await readBlock(rpc, operation.position.blockNumber);
  const receipt = await rpc.read<Receipt | null>('eth_getTransactionReceipt', [operation.position.transactionHash]);
  if (block.hash !== operation.position.blockHash ||
    block.transactions[Number(operation.position.transactionIndex)] !== operation.position.transactionHash ||
    (log.blockTimestamp !== undefined && BigInt(log.blockTimestamp) !== BigInt(block.timestamp)) || !receipt ||
    receipt.status !== '0x1' || receipt.blockHash !== block.hash || receipt.transactionHash !== log.transactionHash ||
    BigInt(receipt.transactionIndex) !== BigInt(log.transactionIndex) ||
    !receipt.logs.some(candidate => sameCompletion(log, candidate))) {
    throw new MesonDataConflict(`canonical Meson receipt differs for ${operation.id}`, {log, block: {hash: block.hash, timestamp: block.timestamp}, receipt}, 'canonical');
  }
  const evidence: PreparedEvent['evidence'] = {receipt};
  const fact: PreparedEvent = {id: operation.id, raw: log, timestamp: BigInt(block.timestamp).toString(),
    direction: operation.direction, version: operation.version, index: null, counterparty: null,
    encoded: null, asset: null, gross: null, decimals: null, reason: null, evidence};
  if (operation.resolution === 'unsupported-version') return {...fact, reason: 'unsupported_version'};

  fact.index = operation.localTokenIndex;
  fact.counterparty = operation.counterpartyChain;
  fact.encoded = operation.grossEncodedRaw.toString();
  const blockTag = hex(operation.position.blockNumber);
  // Historical requests are reused only after readBlock verified the canonical block hash.
  evidence.registry = decodeAddress(await call<string>(rpc, PROXY, `0xff378719${fact.index.toString(16).padStart(64, '0')}`, blockTag));
  const transfers = localTransfers(receipt, fact.direction);
  const completions = receipt.logs.filter(event => event.address === PROXY && TOPICS.some(topic => topic === event.topics[0]));
  const transfer = completions.length === 1 && transfers.length === 1 && transfers[0].address === evidence.registry
    ? transfers[0] : undefined;
  if (!evidence.registry || !transfer) {
    // Trace is useful evidence when the receipt cannot join the registry and local flow uniquely.
    // It does not assign a token to a particular log when the transaction contains multiple operations.
    await rpc.read<TraceEntry[] | null>('trace_transaction', [log.transactionHash]);
    return {...fact, reason: evidence.registry ? 'ambiguous_local_asset' : 'unknown_registry_asset'};
  }
  evidence.transferIndex = BigInt(transfer.logIndex).toString();
  fact.asset = evidence.registry;
  const asset = fact.asset;
  if (asset !== POD && (asset !== USDT0 || !usdt0Units)) return fact;

  const precision = await call<string>(rpc, asset, '0x313ce567', blockTag);
  evidence.decimals = /^0x[0-9a-f]{64}$/.test(precision) && BigInt(precision) <= 255n ? Number(BigInt(precision)) : null;
  evidence.mesonImplementation = await implementation(rpc, PROXY, blockTag);
  evidence.tokenImplementation = await implementation(rpc, asset, blockTag);
  const supported = asset === POD
    ? evidence.tokenImplementation === POD_IMPLEMENTATION && BigInt(transfer.data) === operation.grossEncodedRaw
    : fact.index === 2 && evidence.tokenImplementation === USDT0_IMPLEMENTATION && (fact.direction === 'inbound'
      ? BigInt(transfer.data) <= operation.grossEncodedRaw : BigInt(transfer.data) === operation.grossEncodedRaw);
  if (evidence.decimals !== 6 || evidence.mesonImplementation !== MESON_IMPLEMENTATION || !supported) {
    return {...fact, reason: asset === POD ? 'unproven_pod_amount' : 'unproven_usdt0_amount'};
  }
  const resolved = decodeMesonCompletion(log, () => ({tokenIndex: operation.localTokenIndex,
    asset: {kind: 'token', address: asset}, unit: {decimals: 6, assetRawPerEncodedUnit: 1n}}));
  if (resolved?.resolution !== 'resolved') throw new Error('failed to apply verified Meson units');
  return {...fact, gross: resolved.grossAssetRaw.toString(), decimals: resolved.decimals};
}
