import {SegmentWitness, type Witness, replayWitness} from '../meson/live-rpc.js';
import {isRangeLimit, type MesonRpc} from '../meson/rpc.js';
import {decodeOft, hash, OFT, USDT0, type OftLog} from './decoder.js';
import {plasma} from './plasma.js';
import {checkRouteProof} from './proof.js';
import {canonicalJson, collectOftWindow, digest, OftWindowLimit, type OftWindow} from './window.js';

const changes = ['0xbc7cd75a20ee27fd9adebab32041f755214dbc6bffa90cc0225b39da2e5c2d3b',
  '0x238399d427b947898edb290f5ff0f9109849b1c3ba196a42e35f00c50a54b98b'];
const transfer = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const hex = (height: bigint) => `0x${height.toString(16)}`;

async function verifyPlasma(reader: MesonRpc, window: OftWindow) {
  for (const address of [OFT, USDT0]) {
    const logs = await reader.read<unknown[]>('eth_getLogs', [{address, fromBlock: hex(BigInt(window.first)),
      toBlock: hex(BigInt(window.end) - 1n), topics: [changes]}]);
    if (!Array.isArray(logs) || logs.length) throw new Error('OFT upgrade or peer change requires review');
  }
  await checkRouteProof(window, plasma, (method, params) => reader.read(method, params));
  const used = new Set<string>();
  for (const {log} of window.events) {
    const event = decodeOft(log)!;
    if (event.counterpartyEid !== plasma.eid) continue;
    const receipt = await reader.read<{logs: OftLog[]}>('eth_getTransactionReceipt', [event.transactionHash]);
    const inbound = event.direction === 'inbound';
    const matches = receipt.logs.filter(item => item.address === USDT0 && !item.removed && item.topics.length === 3 &&
      item.topics[0] === transfer && item.transactionHash === log.transactionHash && item.blockHash === log.blockHash &&
      item.blockNumber === log.blockNumber && item.topics[inbound ? 1 : 2] === `0x${'0'.repeat(64)}` &&
      item.topics[inbound ? 2 : 1] === log.topics[2] && hash.test(item.data) && BigInt(item.data).toString() === event.amountLD);
    if (matches.length !== 1) throw new Error('missing or ambiguous Plasma mint/burn');
    const key = `${log.transactionHash}:${matches[0].logIndex}`;
    if (used.has(key)) throw new Error('repeated Plasma mint/burn');
    used.add(key);
  }
}

export type Segment = {first: string; end: string; records: Witness[]};

export async function replaySegment(segment: Segment) {
  const reader = replayWitness(segment.records);
  const window = await collectOftWindow(reader, BigInt(segment.first), BigInt(segment.end));
  await verifyPlasma(reader, window);
  const version = digest(canonicalJson(window));
  const evidence = digest(canonicalJson({seed: plasma.evidence, version, segment}));
  return {window, version, evidence};
}

export async function collectSegment(source: MesonRpc, first: bigint, limit = first + 500n): Promise<Segment | null> {
  const reader = new SegmentWitness(source);
  const head = await reader.read<{number: string}>('eth_getBlockByNumber', ['finalized', false]);
  const finalized = BigInt(head.number);
  if (finalized <= first) return null;
  let end = [limit, finalized, first + 500n].reduce((left, right) => left < right ? left : right);
  async function timestamp(height: bigint) {
    const header = await reader.read<{timestamp: string}>('eth_getBlockByNumber', [hex(height), false]);
    return BigInt(header.timestamp);
  }
  while (end > first) {
    if (await timestamp(end) === await timestamp(end - 1n)) {
      end--;
      continue;
    }
    try {
      const window = await collectOftWindow(reader, first, end);
      await verifyPlasma(reader, window);
      return {first: window.first, end: window.end, records: reader.records};
    } catch (error) {
      if (!(error instanceof OftWindowLimit || isRangeLimit(error)) || end - first === 1n) throw error;
      end = (end + first) / 2n;
    }
  }
  if (limit > finalized && finalized < first + 500n) return null;
  throw new Error('no complete OFT second within segment bounds');
}
