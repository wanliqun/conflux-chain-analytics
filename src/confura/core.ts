import { createHash } from 'node:crypto';
import { calibration } from '../calibration.js';
import { setTimeout as delay } from 'node:timers/promises';
import { CROSS_SPACE_CORE_ADDRESS, isCrossSpaceAddress, type ScanLog } from '../crossspace/decoder.js';

const MAINNET_ID = 1029n;
const MAINNET_GENESIS = '0xf6cec5af1ee95f56038fc30589bcfeb4b960075c3c76b8a0eaa6d36e8e623b50';
const MAX_ATTEMPTS = 3;
const RETRY_BACKOFF_MS = [1_000, 2_000] as const;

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

type Failure = 'transient' | 'unknown' | 'cursor' | 'rate-limit' | 'permanent' | 'canonical';
type CoreReadMethod = 'cfx_getStatus' | 'cfx_epochNumber' | 'cfx_getBlockByEpochNumber' |
  'cfx_scanLogs' | 'cfx_getBlockByBlockNumber' | 'cfx_getTransactionByHash' | 'cfx_getTransactionReceipt' |
  'cfx_getLogs' | 'cfx_call' | 'eth_call' | 'eth_getBlockByNumber' | 'eth_chainId';

export interface CoreRpcAttempt {
  method: string;
  params: unknown[];
  id: number;
  attempt: number;
  cursor?: ScanCursor;
}

export interface CoreRpcFailure extends CoreRpcAttempt {
  category: Failure;
  httpStatus?: number;
  code?: number;
  message: string;
  data?: string;
  elapsedMs: number;
  correlationIds?: Record<string, string>;
}

export interface CoreRpcOptions {
  beforeAttempt?: (attempt: CoreRpcAttempt, signal?: AbortSignal) => void | Promise<void>;
  onFailure?: (failure: CoreRpcFailure, retry: boolean) => void;
}

export class CoreRpcError extends Error {
  constructor(readonly details: CoreRpcFailure) {
    super(details.code === undefined ? `${details.method} ${details.message}` :
      `${details.method} returned JSON-RPC error ${details.code}`);
  }

  get method() { return this.details.method; }
  get code() { return this.details.code; }
  get rpcMessage() { return this.details.message; }
}

export class CoreUnavailable extends CoreRpcError {}

function rpcCategory(method: string, code: number, message: string): Failure {
  if (code === -32005 || /(?:request rate exceeded|daily request count exceeded|too many requests|rate limit(?:ed| exceeded)?)/i.test(message)) {
    return 'rate-limit';
  }
  if (method === 'cfx_scanLogs' && code === -32000 && /^invalid scan logs cursor(?:$|:)/i.test(message)) return 'cursor';
  if (/inconsistent canonical views|pivot assumption failed|canonical (?:conflict|mismatch)|genesis mismatch|chain (?:id|identity) mismatch/i.test(message)) return 'canonical';
  if (code !== -32000 && code !== -32603 ||
    /invalid (?:parameters?|params|scan logs|epoch range|filter|api key)|access forbidden|unauthori[sz]ed|not (?:found|supported|configured|available)|api key.*expired|exceeds|too (?:large|many logs)|pruned/i.test(message)) return 'permanent';
  if (code === -32603 ? /^internal error$/i.test(message.trim()) : /\binternal error\b/i.test(message)) return 'transient';
  if (/server is too busy|no full node available|bad full node connection|context deadline exceeded|\b(?:timed out|timeout)\b|\b50[234] (?:bad gateway|service unavailable|gateway timeout)\b/i.test(message)) return 'transient';
  return 'unknown';
}

function diagnosticParams(params: unknown[]): Pick<CoreRpcAttempt, 'params' | 'cursor'> {
  const safeQuantity = (value: unknown) => typeof value === 'string' && value.length <= 18 && isQuantity.test(value)
    ? value : '[redacted]';
  const scan = params[0] as {filter?: JsonObject; cursor?: JsonObject; limit?: number; reverse?: boolean} | undefined;
  if (scan?.filter) {
    const cursor = scan.cursor && {blockNumber: safeQuantity(scan.cursor.blockNumber), logIndex: safeQuantity(scan.cursor.logIndex)};
    return { params: [{filter: {fromEpoch: safeQuantity(scan.filter.fromEpoch), toEpoch: safeQuantity(scan.filter.toEpoch),
      address: scan.filter.address === CROSS_SPACE_CORE_ADDRESS ? CROSS_SPACE_CORE_ADDRESS : '[redacted]'},
    limit: Number.isSafeInteger(scan.limit) ? scan.limit : undefined, reverse: scan.reverse === true, ...(cursor && {cursor})}], cursor };
  }
  return {params: params.map(value => typeof value === 'boolean' || value === 'latest_finalized' ? value : safeQuantity(value))};
}

function safeText(text: string, limit: number) {
  return text.slice(0, limit * 4)
    .replace(/\b(?:https?|wss?):\/\/[^\s"'<>]+/gi, '[url]')
    .replace(/\b(?:authorization|cookie|set-cookie)\s*[:=][^\r\n]*/gi, '[redacted]')
    .replace(/\b(?:bearer|basic)\s+[\w./+~=-]+/gi, '[redacted]')
    .replace(/\b(?:api[ _-]?key|access[ _-]?token|token|password|secret)\b["']?\s*[:=]\s*(?:"[^"]*"|'[^']*'|[^\s,;}&]+)/gi, '[redacted]')
    .replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, limit);
}

function safeData(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  if (value === null || typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (typeof value === 'string') return safeText(value, 512);
  if (typeof value !== 'object' || Array.isArray(value)) return '[redacted]';
  const data = value as JsonObject;
  const safe: JsonObject = {};
  for (const key of ['code', 'message', 'reason', 'retryAfter', 'retryAfterMs']) {
    const field = data[key];
    if (typeof field === 'string') safe[key] = safeText(field, 160);
    else if (typeof field === 'number' || typeof field === 'boolean') safe[key] = field;
  }
  return safeText(JSON.stringify(safe), 512);
}

function correlationIds(headers: Headers) {
  const ids: Record<string, string> = {};
  for (const name of ['x-request-id', 'x-correlation-id', 'traceparent', 'cf-ray']) {
    const value = headers.get(name);
    if (value && /^[\w.:-]{1,128}$/.test(value)) ids[name] = value;
  }
  return Object.keys(ids).length ? ids : undefined;
}

function rpcEnvelope(raw: string, method: string, id: number) {
  const envelope = object(JSON.parse(raw), method);
  const hasError = Object.hasOwn(envelope, 'error');
  if (envelope.jsonrpc !== '2.0' || envelope.id !== id || hasError === Object.hasOwn(envelope, 'result')) {
    throw new Error('invalid JSON-RPC envelope');
  }
  if (!hasError) return {result: envelope.result};
  const error = object(envelope.error, 'JSON-RPC error');
  if (typeof error.code !== 'number' || !Number.isInteger(error.code) || typeof error.message !== 'string') {
    throw new Error('invalid JSON-RPC error');
  }
  return {failure: {category: rpcCategory(method, error.code, error.message), code: error.code,
    message: safeText(error.message, 512), data: safeData(error.data)}};
}

export class CoreRpc {
  private id = 0;
  private readonly endpoint: string;
  readonly sourceId: string;

  constructor(endpoint: string, private readonly request: typeof fetch, private readonly signal?: AbortSignal,
    private readonly options: CoreRpcOptions = {}) {
    const url = new URL(endpoint);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('invalid Confura endpoint protocol');
    this.endpoint = url.href;
    this.sourceId = createHash('sha256').update(this.endpoint).digest('hex');
  }

  async call(method: CoreReadMethod, params: unknown[]): Promise<unknown> {
    const id = ++this.id;
    const body = JSON.stringify({ jsonrpc: '2.0', id, method, params });
    const diagnostic = diagnosticParams(params);
    let triedUnknown = false;
    for (let attempt = 1; ; attempt++) {
      this.signal?.throwIfAborted();
      const fields = {method, id, attempt, ...diagnostic};
      await this.options.beforeAttempt?.(fields, this.signal);
      this.signal?.throwIfAborted();
      await calibration?.reserve(this.endpoint, method, this.signal);
      const started = performance.now();
      let response: Response | undefined;
      let raw: string | undefined;
      let failure: Pick<CoreRpcFailure, 'category' | 'message' | 'code' | 'data'>;
      try {
        response = await this.request(this.endpoint, {
          method: 'POST', headers: { 'content-type': 'application/json' }, body,
          redirect: 'manual', signal: this.signal
            ? AbortSignal.any([this.signal, AbortSignal.timeout(8_000)]) : AbortSignal.timeout(8_000),
        });
        raw = await response.text();
      } catch {
        this.signal?.throwIfAborted();
      }
      let decoded: ReturnType<typeof rpcEnvelope> | undefined;
      if (raw !== undefined) {
        try { decoded = rpcEnvelope(raw, method, id); } catch { decoded = undefined; }
      }
      const rpcFailure = decoded?.failure;
      if (response?.status === 429) {
        failure = {...(rpcFailure ?? {message: 'HTTP 429'}), category: 'rate-limit'};
      } else if (response && !response.ok) {
        const retryable = [408, 500, 502, 503, 504].includes(response.status);
        const restrict = rpcFailure && ['permanent', 'rate-limit', 'canonical', 'cursor'].includes(rpcFailure.category);
        failure = restrict ? {...rpcFailure, category: rpcFailure.category === 'cursor' ? 'permanent' : rpcFailure.category} :
          {...(rpcFailure ?? {message: `HTTP ${response.status}`}), category: retryable ? 'transient' : 'permanent'};
      } else if (raw === undefined) {
        failure = {category: 'transient', message: 'transport failed'};
      } else if (rpcFailure) {
        failure = rpcFailure;
      } else if (decoded) {
        calibration?.finish(Buffer.byteLength(raw), false);
        return decoded.result;
      } else {
        failure = {category: 'permanent', message: 'returned invalid JSON-RPC response'};
      }
      const details = {...fields, ...failure, httpStatus: response?.status,
        elapsedMs: Math.round(performance.now() - started), correlationIds: response && correlationIds(response.headers)};
      const retry = attempt < MAX_ATTEMPTS && (failure.category === 'transient' || failure.category === 'unknown' && !triedUnknown);
      calibration?.finish(Buffer.byteLength(raw ?? ''), true, !retry && failure.category !== 'cursor');
      this.options.onFailure?.(details, retry);
      if (!retry) throw failure.category === 'transient' ? new CoreUnavailable(details) : new CoreRpcError(details);
      triedUnknown ||= failure.category === 'unknown';
      await delay(RETRY_BACKOFF_MS[attempt - 1], undefined, {signal: this.signal});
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

  static async connect(endpoint: string, request: typeof fetch = fetch, signal?: AbortSignal, options?: CoreRpcOptions): Promise<FinalizedCore> {
    const rpc = new CoreRpc(endpoint, request, signal, options);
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
