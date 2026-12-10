import { MesonDataConflict } from './conflict.js';
import { MESON_COMPLETION_TOPICS, MESON_ESPACE_MAINNET_PROXY } from './decoder.js';
import type { CompletionLog, Receipt } from './prepare.js';
import { MesonRpcError, isRangeLimit, type MesonRpc } from './rpc.js';
import type { MesonSegment } from './store.js';
import { ERC20_TRANSFER, hex, IMPLEMENTATION_SLOT, POD, readBlock } from './window.js';

const PROXY = MESON_ESPACE_MAINNET_PROXY;
const PROXY_WORD = `0x${'0'.repeat(24)}${PROXY.slice(2)}`;
const UINT40 = (1n << 40n) - 1n;
const UINT16 = (1n << 16n) - 1n;
const UINT8 = 255n;
const ESPACE = 503n;

function payload(log: CompletionLog): unknown[] {
  return [log.address, log.blockHash.toLowerCase(), BigInt(log.blockNumber), log.transactionHash.toLowerCase(),
    BigInt(log.transactionIndex), BigInt(log.logIndex), log.data.toLowerCase(), ...log.topics.map(x => x.toLowerCase())];
}

function same(left: unknown[], right: unknown[]): boolean {
  return left.length === right.length && left.every((item, i) => item === right[i]);
}

function completion(log: CompletionLog) {
  return log.address === PROXY && (log.topics[0] === MESON_COMPLETION_TOPICS.SwapReleased ||
    log.topics[0] === MESON_COMPLETION_TOPICS.SwapExecuted);
}

export function summarizeMeson(segment: MesonSegment) {
  const groups = new Map<string, {direction: string; chain: string; count: string; raw: string; unknown: string}>();
  let unresolvedAssets = 0, unresolvedAmounts = 0, pod = 0;
  for (const event of segment.events) {
    if (!event.asset) unresolvedAssets++;
    if (event.asset !== POD) continue;
    pod++;
    if (event.gross === null) unresolvedAmounts++;
    const chain = event.counterparty;
    if (chain === null) throw new MesonDataConflict('known PoD asset has no counterparty chain');
    const key = `${event.direction}/${chain}`;
    const group = groups.get(key) ?? {direction: event.direction, chain, count: '0', raw: '0', unknown: '0'};
    group.count = (BigInt(group.count) + 1n).toString();
    group.raw = (BigInt(group.raw) + BigInt(event.gross ?? 0)).toString();
    group.unknown = (BigInt(group.unknown) + (event.gross === null ? 1n : 0n)).toString();
    groups.set(key, group);
  }
  return {events: segment.events.length, pod, unresolvedAssets, unresolvedAmounts,
    groups: [...groups.keys()].sort().map(key => groups.get(key)!)};
}

async function recordedLogs(rpc: MesonRpc, first: bigint, end: bigint): Promise<CompletionLog[]> {
  try {
    return await rpc.read<CompletionLog[]>('eth_getLogs', [{fromBlock: hex(first), toBlock: hex(end - 1n),
      address: PROXY, topics: [Object.values(MESON_COMPLETION_TOPICS)]}]);
  } catch (error) {
    if (!(error instanceof MesonRpcError) || !isRangeLimit(error) || end - first <= 1n) throw error;
    const middle = (first + end) / 2n;
    return [...await recordedLogs(rpc, first, middle), ...await recordedLogs(rpc, middle, end)];
  }
}

// Uses the recorded source responses, but reconstructs positions, layout and resolved units independently of the Decoder.
export async function reconcileMeson(segment: MesonSegment, rpc: MesonRpc) {
  const first = BigInt(segment.first), end = BigInt(segment.end);
  const lower = await readBlock(rpc, first), upper = await readBlock(rpc, end);
  if (lower.hash !== segment.anchor.firstHash || upper.hash !== segment.anchor.endHash) {
    throw new MesonDataConflict(`Meson reconciliation anchor mismatch at ${first}`);
  }
  const inventory = await recordedLogs(rpc, first, end);
  if (inventory.length !== segment.events.length ||
    !inventory.every((log, i) => same(payload(log), payload(segment.events[i].raw)))) {
    throw new MesonDataConflict(`Meson stored events differ from recorded acquisition at ${first}`);
  }
  const receipts = new Map<string, Receipt>();
  const expectedKeys = new Set<string>();
  for (const event of segment.events) {
    const raw = event.raw, n = BigInt(raw.blockNumber), logIndex = BigInt(raw.logIndex);
    const tx = raw.transactionHash;
    const block = await readBlock(rpc, n);
    const receipt = await rpc.read<Receipt>('eth_getTransactionReceipt', [tx]);
    receipts.set(tx, receipt);
    const witness = receipt.logs.find(item => BigInt(item.logIndex) === logIndex);
    const id = `espace:1030:meson:${PROXY}:${tx}:${logIndex}`;
    if (n < first || n >= end || !completion(raw) || raw.removed || raw.topics.length !== 2 || raw.data !== '0x' ||
      block.hash !== raw.blockHash || block.transactions[Number(BigInt(raw.transactionIndex))] !== tx ||
      BigInt(block.timestamp).toString() !== event.timestamp || receipt.status !== '0x1' ||
      receipt.transactionHash !== tx || receipt.blockHash !== block.hash || BigInt(receipt.blockNumber) !== n ||
      BigInt(receipt.transactionIndex) !== BigInt(raw.transactionIndex) || !witness || !same(payload(witness), payload(raw)) ||
      id !== event.id || expectedKeys.has(id)) throw new MesonDataConflict(`Meson independent receipt or identity mismatch: ${id}`);
    expectedKeys.add(id);

    const word = BigInt(witness.topics[1]);
    const inbound = witness.topics[0] === MESON_COMPLETION_TOPICS.SwapReleased;
    const direction = inbound ? 'inbound' : 'outbound';
    const version = Number(word >> 248n);
    if (event.version !== version || event.direction !== direction) throw new MesonDataConflict(`Meson direction/version mismatch: ${id}`);
    if (version !== 1) {
      if (event.asset !== null || event.gross !== null || event.reason !== 'unsupported_version') {
        throw new MesonDataConflict(`Meson unsupported version published: ${id}`);
      }
      continue;
    }
    const [inChain, outChain] = [(word >> 8n) & UINT16, (word >> 32n) & UINT16];
    const partner = inbound ? inChain : outChain;
    const counterparty = `0x${partner.toString(16).padStart(4, '0')}`;
    const token = Number(inbound ? (word >> 24n) & UINT8 : word & UINT8);
    const gross = (word >> 208n) & UINT40;
    if ((inbound ? outChain : inChain) !== ESPACE || partner === ESPACE ||
      token !== event.index || counterparty !== event.counterparty || gross.toString() !== event.encoded) {
      throw new MesonDataConflict(`Meson independently decoded layouts differ: ${id}`);
    }
    const tag = hex(n);
    const registry = await rpc.read<string>('eth_call', [{to: PROXY, data: `0xff378719${token.toString(16).padStart(64, '0')}`}, tag]);
    const mapped = /^0x0{24}[0-9a-f]{40}$/.test(registry) && BigInt(registry) !== 0n ? `0x${registry.slice(-40)}` : null;
    const transfers = receipt.logs.filter(item => item.topics[0] === ERC20_TRANSFER && item.topics.length === 3 &&
      /^0x[0-9a-f]{64}$/.test(item.data) && item.topics[inbound ? 1 : 2] === PROXY_WORD);
    const local = receipt.logs.filter(completion).length === 1 && transfers.length === 1 && transfers[0].address === mapped
      ? transfers[0] : undefined;
    if ((local?.address ?? null) !== event.asset) throw new MesonDataConflict(`Meson asset attribution differs: ${id}`);
    if (event.asset !== POD) {
      if (event.gross !== null) throw new MesonDataConflict(`non-PoD event has a published amount: ${id}`);
      continue;
    }
    const decimal = await rpc.read<string>('eth_call', [{to: POD, data: '0x313ce567'}, tag]);
    const meson = await rpc.read<string>('eth_getStorageAt', [PROXY, IMPLEMENTATION_SLOT, tag]);
    const tokenImpl = await rpc.read<string>('eth_getStorageAt', [POD, IMPLEMENTATION_SLOT, tag]);
    const proved = BigInt(decimal) === 6n && meson.endsWith('b4e1a2f4622ae30e7b70b7bbc00467cde289b71b') &&
      tokenImpl.endsWith('98e7e5fac1ed4e1932a0c73559aee28ce72f7d9a') && BigInt(local!.data) === gross;
    if ((proved ? gross.toString() : null) !== event.gross || (proved ? 6 : null) !== event.decimals) {
      throw new MesonDataConflict(`Meson PoD amount differs from independent receipt calculation: ${id}`);
    }
  }
  // A receipt can reveal a completion omitted by the log response for a transaction already observed.
  for (const receipt of receipts.values()) {
    for (const log of receipt.logs.filter(completion)) {
      const id = `espace:1030:meson:${PROXY}:${receipt.transactionHash}:${BigInt(log.logIndex)}`;
      if (!expectedKeys.has(id)) throw new MesonDataConflict(`Meson acquisition omitted a completion from a known receipt: ${id}`);
    }
  }
  return summarizeMeson(segment);
}
