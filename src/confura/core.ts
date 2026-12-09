import { createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { CROSS_SPACE_CORE_ADDRESS, isCrossSpaceAddress, type ScanLog } from '../crossspace/decoder.js';

const MAINNET_ID = 1029n;
const MAINNET_GENESIS = '0xf6cec5af1ee95f56038fc30589bcfeb4b960075c3c76b8a0eaa6d36e8e623b50';
const MAX_ATTEMPTS = 3;

type JsonObject = Record<string, unknown>;

function object(value: unknown, label: string): JsonObject {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`invalid ${label} object`);
  }
  return value as JsonObject;
}

function hex(value: unknown, pattern: RegExp, label: string): string {
  if (typeof value !== 'string' || !pattern.test(value)) throw new Error(`invalid ${label}`);
  return value;
}

const isHash = /^0x[0-9a-fA-F]{64}$/;
const isQuantity = /^0x(?:0|[1-9a-fA-F][0-9a-fA-F]*)$/;
const isBytes = /^0x(?:[0-9a-fA-F]{2})*$/;
const quantity = (value: unknown, label: string) => BigInt(hex(value, isQuantity, label));
const encode = (value: bigint) => `0x${value.toString(16)}`;

export class CoreRpcError extends Error {
  constructor(readonly method: string, readonly code: number, readonly rpcMessage: string) {
    super(`${method} returned JSON-RPC error ${code}`);
  }
}

export class CoreUnavailable extends Error {}

class CoreRpc {
  private id = 0;
  private readonly endpoint: string;
  readonly sourceId: string;

  constructor(endpoint: string, private readonly request: typeof fetch, private readonly signal?: AbortSignal) {
    const url = new URL(endpoint);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('invalid Confura endpoint protocol');
    this.endpoint = url.href;
    this.sourceId = createHash('sha256').update(this.endpoint).digest('hex');
  }

  async call(method: string, params: unknown[]): Promise<unknown> {
    const id = ++this.id;
    const body = JSON.stringify({ jsonrpc: '2.0', id, method, params });
    for (let attempt = 1; ; attempt++) {
      this.signal?.throwIfAborted();
      let response: Response;
      let raw: string;
      try {
        response = await this.request(this.endpoint, {
          method: 'POST', headers: { 'content-type': 'application/json' }, body,
          redirect: 'manual', signal: this.signal
            ? AbortSignal.any([this.signal, AbortSignal.timeout(8_000)]) : AbortSignal.timeout(8_000),
        });
        raw = await response.text();
      } catch {
        this.signal?.throwIfAborted();
        if (attempt === MAX_ATTEMPTS) throw new CoreUnavailable(`${method} transport failed after ${attempt} attempts`);
        await delay(100 * attempt, undefined, {signal: this.signal});
        continue;
      }

      if (!response.ok) {
        const retryable = response.status === 408 || response.status === 429 || response.status >= 500;
        if (!retryable) throw new Error(`${method} HTTP ${response.status}`);
        if (attempt === MAX_ATTEMPTS) throw new CoreUnavailable(`${method} HTTP ${response.status}`);
        await delay(100 * attempt, undefined, {signal: this.signal});
        continue;
      }

      let payload: unknown;
      try {
        payload = JSON.parse(raw);
      } catch {
        throw new Error(`${method} returned invalid JSON`);
      }
      const envelope = object(payload, method);
      const hasError = Object.hasOwn(envelope, 'error');
      if (envelope.jsonrpc !== '2.0' || envelope.id !== id || hasError === Object.hasOwn(envelope, 'result')) {
        throw new Error(`invalid ${method} JSON-RPC envelope`);
      }
      if (!hasError) return envelope.result;
      const error = object(envelope.error, 'JSON-RPC error');
      if (typeof error.code !== 'number' || !Number.isInteger(error.code) || typeof error.message !== 'string') {
        throw new Error(`invalid ${method} JSON-RPC error`);
      }
      throw new CoreRpcError(method, error.code, error.message);
    }
  }
}

export interface CorePivot {
  epoch: bigint;
  hash: string;
  parentHash: string;
  timestamp: bigint;
}

async function readPivot(rpc: CoreRpc, epoch: bigint): Promise<CorePivot> {
  const block = object(await rpc.call('cfx_getBlockByEpochNumber', [encode(epoch), false]), 'pivot block');
  if (quantity(block.epochNumber, 'pivot epoch') !== epoch) throw new Error('pivot epoch does not match request');
  return {
    epoch,
    hash: hex(block.hash, isHash, 'pivot hash').toLowerCase(),
    parentHash: hex(block.parentHash, isHash, 'pivot parent hash').toLowerCase(),
    timestamp: quantity(block.timestamp, 'pivot timestamp'),
  };
}

export interface ScanCursor {
  readonly blockNumber: string;
  readonly logIndex: string;
}

function readCursor(value: unknown): ScanCursor {
  const cursor = object(value, 'scan cursor');
  if (Object.keys(cursor).length !== 2) throw new Error('invalid scan cursor fields');
  hex(cursor.blockNumber, isQuantity, 'cursor block number');
  hex(cursor.logIndex, isQuantity, 'cursor log index');
  return cursor as unknown as ScanCursor;
}

export function cursorAdvances(previous: ScanCursor, next: ScanCursor): boolean {
  const oldBlock = BigInt(previous.blockNumber);
  const newBlock = BigInt(next.blockNumber);
  return newBlock > oldBlock || (newBlock === oldBlock && BigInt(next.logIndex) > BigInt(previous.logIndex));
}

function readLog(value: unknown): ScanLog {
  const log = object(value, 'scan log');
  if (typeof log.address !== 'string' || !isCrossSpaceAddress(log.address)) throw new Error('unexpected CrossSpaceCall emitter');
  if (!Array.isArray(log.topics)) throw new Error('invalid log topics');
  for (const topic of log.topics) hex(topic, isHash, 'log topic');
  hex(log.data, isBytes, 'log data');
  hex(log.blockHash, isHash, 'log block hash');
  hex(log.transactionHash, isHash, 'transaction hash');
  for (const field of ['epochNumber', 'logIndex', 'transactionIndex', 'transactionLogIndex']) {
    hex(log[field], isQuantity, field);
  }
  if (log.blockTimestamp !== undefined) hex(log.blockTimestamp, isQuantity, 'physical block timestamp');
  return log as unknown as ScanLog;
}

export interface CoreScanContract {
  sourceId: string;
  method: 'cfx_scanLogs';
  filter: { fromEpoch: string; toEpoch: string; address: typeof CROSS_SPACE_CORE_ADDRESS };
  limit: number;
  reverse: false;
}

export function sameScanContract(left: CoreScanContract, right: CoreScanContract): boolean {
  return left.sourceId === right.sourceId && left.method === right.method &&
    left.filter.fromEpoch === right.filter.fromEpoch && left.filter.toEpoch === right.filter.toEpoch &&
    left.filter.address === right.filter.address && left.limit === right.limit && left.reverse === right.reverse;
}

export interface CoreScanResume {
  contract: CoreScanContract;
  cursor: ScanCursor | null;
  upperPivotHash: string;
  upperPivotTimestamp: bigint;
}

export class FinalizedPivotConflict extends Error {
  constructor(readonly expected: Pick<CorePivot, 'hash' | 'timestamp'>, readonly observed: CorePivot) {
    super('finalized scan upper pivot changed');
  }
}

function checkPivot(expected: Pick<CorePivot, 'hash' | 'timestamp'>, observed: CorePivot) {
  if (expected.hash !== observed.hash || expected.timestamp !== observed.timestamp) {
    throw new FinalizedPivotConflict(expected, observed);
  }
}

export interface CoreScanPage {
  contract: CoreScanContract;
  previousCursor: ScanCursor | null;
  logs: ScanLog[];
  upperPivot: CorePivot;
  nextCursor?: ScanCursor;
  endPivot?: CorePivot;
}

export type UtcEpochBounds =
  | { kind: 'left-bound-insufficient' | 'finalized-upper-insufficient' }
  | { kind: 'bounded'; from: CorePivot; to: CorePivot; beforeFrom: CorePivot | null; beforeTo: CorePivot | null };

async function lowerBound(
  first: bigint, last: bigint, target: bigint, pivot: (epoch: bigint) => Promise<CorePivot>,
): Promise<{ at: CorePivot; previous: CorePivot | null }> {
  let lo = first;
  let hi = last;
  while (lo < hi) {
    const mid = (lo + hi) / 2n;
    if ((await pivot(mid)).timestamp >= target) hi = mid;
    else lo = mid + 1n;
  }
  const at = await pivot(lo);
  const previous = lo === 0n ? null : await pivot(lo - 1n);
  if (at.timestamp < target || (previous && (previous.timestamp >= target || at.parentHash !== previous.hash))) {
    throw new Error('inconsistent finalized pivot boundary');
  }
  return { at, previous };
}

export class FinalizedCore {
  private constructor(private readonly rpc: CoreRpc, readonly finalizedEpoch: bigint) {}

  static async connect(endpoint: string, request: typeof fetch = fetch, signal?: AbortSignal): Promise<FinalizedCore> {
    const rpc = new CoreRpc(endpoint, request, signal);
    const status = object(await rpc.call('cfx_getStatus', []), 'Core status');
    if (quantity(status.chainId, 'chain ID') !== MAINNET_ID || quantity(status.networkId, 'network ID') !== MAINNET_ID
      || (await readPivot(rpc, 0n)).hash !== MAINNET_GENESIS) {
      throw new Error('Confura endpoint is not Core mainnet');
    }
    const finalized = await rpc.call('cfx_epochNumber', ['latest_finalized']);
    return new FinalizedCore(rpc, quantity(finalized, 'latest_finalized'));
  }

  scanContract(first: bigint, last: bigint, limit: number): CoreScanContract {
    this.requireRange(first, last);
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1_000) throw new RangeError('invalid scan limit');
    return {
      sourceId: this.rpc.sourceId, method: 'cfx_scanLogs',
      filter: { fromEpoch: encode(first), toEpoch: encode(last), address: CROSS_SPACE_CORE_ADDRESS },
      limit, reverse: false,
    };
  }

  async *scan(first: bigint, last: bigint, limit: number, resume?: CoreScanResume): AsyncGenerator<CoreScanPage> {
    const contract = this.scanContract(first, last, limit);
    if (resume && !sameScanContract(contract, resume.contract)) throw new Error('resumed scan contract changed');
    const upperPivot = await readPivot(this.rpc, last);
    let cursor = resume?.cursor ? readCursor(resume.cursor) : null;
    if (resume) checkPivot({hash: resume.upperPivotHash, timestamp: resume.upperPivotTimestamp}, upperPivot);
    let lastLogEpoch: bigint | undefined;
    const positions = new Map<string, bigint>();
    for (;;) {
      const page = object(await this.rpc.call('cfx_scanLogs', [{ filter: contract.filter, limit, reverse: contract.reverse, ...(cursor && { cursor }) }]), 'scan page');
      if (!Array.isArray(page.logs) || page.logs.length > limit) throw new Error('invalid scan page logs');
      if (page.logs.length === 0) {
        if (Object.hasOwn(page, 'nextCursor')) throw new Error('empty scan page has a cursor');
        const end = await readPivot(this.rpc, last);
        checkPivot(upperPivot, end);
        yield { logs: [], upperPivot, endPivot: end, contract, previousCursor: cursor };
        return;
      }
      const nextCursor = readCursor(page.nextCursor);
      if (cursor && !cursorAdvances(cursor, nextCursor)) throw new Error('scan cursor did not advance');
      const logs: CoreScanPage['logs'] = [];
      for (const value of page.logs) {
        const raw = readLog(value);
        const epoch = BigInt(raw.epochNumber);
        if (epoch < first || epoch > last || (lastLogEpoch !== undefined && epoch < lastLogEpoch)) {
          throw new Error('scan log epoch outside forward range');
        }
        if (lastLogEpoch !== epoch) {
          lastLogEpoch = epoch;
          positions.clear();
        }
        const block = raw.blockHash.toLowerCase();
        const index = BigInt(raw.logIndex);
        const previous = positions.get(block);
        if (index === previous) throw new Error('duplicate scan log position');
        if (previous !== undefined && index < previous) throw new Error('scan log order regressed within block');
        positions.set(block, index);
        logs.push(raw);
      }
      if (BigInt(nextCursor.logIndex) !== BigInt(logs[logs.length - 1].logIndex)) {
        throw new Error('scan cursor does not match final log index');
      }
      const previousCursor = cursor;
      cursor = nextCursor;
      yield { logs, nextCursor, upperPivot, contract, previousCursor };
    }
  }

  pivotAt(epoch: bigint): Promise<CorePivot> {
    this.requireRange(epoch, epoch);
    return readPivot(this.rpc, epoch);
  }

  async verifyPivot(epoch: bigint, expected: Pick<CorePivot, 'hash' | 'timestamp'>) {
    checkPivot(expected, await this.pivotAt(epoch));
  }

  // T03 checkpoints stored just the raw cursor. Resolve its block once if such a checkpoint needs a rescan.
  async legacyCursorBlock(cursor: ScanCursor, first: bigint, last: bigint): Promise<string> {
    this.requireRange(first, last);
    const block = object(await this.rpc.call('cfx_getBlockByBlockNumber', [cursor.blockNumber, false]), 'cursor block');
    const epoch = quantity(block.epochNumber, 'cursor block epoch');
    if (epoch < first || epoch > last || quantity(block.blockNumber, 'cursor block number') !== BigInt(cursor.blockNumber)) {
      throw new Error('cursor block is outside the frozen range');
    }
    return hex(block.hash, isHash, 'cursor block hash').toLowerCase();
  }

  // Boundaries describe the enclosed epochs [from.epoch, to.epoch). Event completeness is checked separately.
  async utcBounds(first: bigint, last: bigint, from: bigint, to: bigint): Promise<UtcEpochBounds> {
    this.requireRange(first, last);
    if (from < 0n || to <= from) throw new RangeError('invalid UTC half-open interval');
    const pivots = new Map<bigint, CorePivot>();
    const pivot = async (epoch: bigint) => {
      const cached = pivots.get(epoch);
      if (cached) return cached;
      const result = await readPivot(this.rpc, epoch);
      pivots.set(epoch, result);
      return result;
    };
    if ((await pivot(last)).timestamp < to) return { kind: 'finalized-upper-insufficient' };
    if (first > 0n && (await pivot(first - 1n)).timestamp >= from) return { kind: 'left-bound-insufficient' };
    const lower = await lowerBound(first, last, from, pivot);
    const upper = await lowerBound(lower.at.epoch, last, to, pivot);
    return { kind: 'bounded', from: lower.at, to: upper.at, beforeFrom: lower.previous, beforeTo: upper.previous };
  }

  private requireRange(first: bigint, last: bigint) {
    if (first < 0n || last < first || last > this.finalizedEpoch) throw new RangeError('epoch range is outside finalized bounds');
  }
}
