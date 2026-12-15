import { createHash } from 'node:crypto';
import { calibration } from '../calibration.js';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import timers from 'node:timers/promises';
import { type DurableMesonBudget, MesonBudgetExhausted, rpcStatus, transientMesonError } from './live-budget.js';
import { ESPACE_ARCHIVE, isRangeLimit, MesonRpcError, type MesonRpc, type ReadMethod } from './rpc.js';

type Params = Array<string | boolean | object>;
type Query = {method: ReadMethod; params: Params};
export type Witness = Query & ({result: unknown} | {error: {code: number; message: string}});
type Limits = {requests: number; maxRuntimeMs: number; timeoutMs: number; intervalMs: number};
const BODY_LIMIT = 4 * 1024 * 1024;
const WITNESS_LIMIT = 8 * 1024 * 1024;
const WITNESS_ENTRIES = 1024;

export class MesonRequestTimeout extends Error {
  constructor(readonly phase: 'headers' | 'body', readonly observedMs: number) {
    super(`Meson RPC timed out waiting for ${phase} after ${observedMs} ms`);
  }
}

export function requestMeson(endpoint: URL, id: number, query: Query, timeoutMs: number, signal?: AbortSignal,
  received?: (bytes: number) => void) {
  signal?.throwIfAborted();
  const start = performance.now();
  const payload = JSON.stringify({jsonrpc: '2.0', id, ...query});
  return new Promise<{result: unknown; bytes: number}>((resolve, reject) => {
    let phase: 'headers' | 'body' = 'headers';
    let settled = false;
    const request = endpoint.protocol === 'https:' ? httpsRequest : httpRequest;
    const timeout = () => new MesonRequestTimeout(phase, Math.round(performance.now() - start));
    const req = request(endpoint, {agent: false, method: 'POST', headers: {
      'content-type': 'application/json', 'content-length': Buffer.byteLength(payload),
    }}, response => {
      if (response.statusCode !== 200) {
        finish(new MesonRpcError(query.method, response.statusCode ?? 0, `HTTP ${response.statusCode}`));
        return;
      }
      phase = 'body';
      const chunks: Buffer[] = [];
      let bytes = 0;
      response.on('data', (chunk: Buffer) => {
        bytes += chunk.length;
        received?.(bytes);
        if (bytes > BODY_LIMIT) finish(new MesonRpcError(query.method, 413, 'response size limit'));
        else chunks.push(chunk);
      });
      response.once('error', finish);
      response.once('end', () => {
        if (performance.now() - start >= timeoutMs) return finish(timeout());
        try {
          const wire = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
            id: number; jsonrpc: string; result?: unknown; error?: {code: number; message: string};
          };
          if (wire.jsonrpc !== '2.0' || wire.id !== id || ('result' in wire) === Boolean(wire.error)) {
            throw new Error('invalid Meson RPC envelope');
          }
          if (wire.error) throw new MesonRpcError(query.method, wire.error.code, wire.error.message);
          finish(undefined, {result: wire.result, bytes});
        } catch (error) { finish(error); }
      });
    });
    const abort = () => finish(signal?.reason ?? new Error('Meson RPC aborted'));
    const timer = setTimeout(() => finish(timeout()), timeoutMs);
    function finish(error?: unknown, value?: {result: unknown; bytes: number}) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      if (value) resolve(value);
      else {req.destroy(); reject(error);}
    }
    req.on('error', finish);
    signal?.addEventListener('abort', abort, {once: true});
    if (signal?.aborted) abort();
    else req.end(payload);
  });
}

export class MesonRunLimit extends Error {}

export class LiveMesonRpc implements MesonRpc {
  private readonly start = performance.now();
  private last = this.start;
  private sent = 0;
  private pending = false;
  private stopped = false;
  private readonly stats = new Map<ReadMethod, {requests: number; failures: number; bytes: number; milliseconds: number}>();
  constructor(private readonly limits: Limits, private readonly signal?: AbortSignal,
    private readonly endpoint = new URL(ESPACE_ARCHIVE), private readonly budget?: DurableMesonBudget) {}

  snapshot() { return {requests: this.sent, methods: Object.fromEntries(this.stats)}; }

  private remainingRuntimeMs() {
    const sessionRemaining = this.start + this.limits.maxRuntimeMs - performance.now();
    return Math.min(sessionRemaining, this.budget?.status().remainingMs ?? Infinity);
  }

  checkBudget() {
    this.signal?.throwIfAborted();
    this.budget?.check();
    if (this.stopped) throw new Error('Meson RPC paused; coordinate before restart');
    if (this.sent >= this.limits.requests || this.remainingRuntimeMs() <= 0) {
      throw new MesonRunLimit('Meson session reached its approved request or wall-time limit');
    }
  }

  async waitForFinality(pollMs: number) {
    this.checkBudget();
    const delayMs = Math.min(pollMs, Math.ceil(this.remainingRuntimeMs()));
    await timers.setTimeout(delayMs, undefined, {signal: this.signal});
    this.checkBudget();
  }

  async read<T>(method: ReadMethod, params: Params): Promise<T> {
    this.checkBudget();
    if (this.pending) throw new Error('Meson RPC requires serial requests');
    this.pending = true;
    let measure: {requests: number; failures: number; bytes: number; milliseconds: number} | undefined;
    try {
      // The first call also waits so a restart cannot instantly send after its predecessor.
      while (performance.now() < this.last + this.limits.intervalMs) {
        const pacingDelay = this.last + this.limits.intervalMs - performance.now();
        const delayMs = Math.ceil(Math.min(pacingDelay, this.remainingRuntimeMs()));
        await timers.setTimeout(delayMs, undefined, {signal: this.signal});
        this.checkBudget();
      }
      const remaining = Math.floor(this.remainingRuntimeMs());
      if (remaining < this.limits.timeoutMs) throw new MesonRunLimit('insufficient approved wall time for another Meson request');
      await calibration?.reserve(this.endpoint.href, method, this.signal);
      const id = this.budget?.reserve(method, this.limits.timeoutMs) ?? this.sent + 1;
      this.sent++;
      if (this.budget && this.budget.status().remainingMs < this.limits.timeoutMs) {
        this.budget.finish(id, 'aborted');
        throw new MesonBudgetExhausted('Meson deadline too close after persisting the reservation');
      }
      measure = this.stats.get(method) ?? {requests: 0, failures: 0, bytes: 0, milliseconds: 0};
      this.stats.set(method, measure);
      measure.requests++;
      this.last = performance.now();
      let response: Awaited<ReturnType<typeof requestMeson>>;
      let received = 0;
      try {
        response = await requestMeson(this.endpoint, id, {method, params}, this.limits.timeoutMs, this.signal,
          calibration ? bytes => {received = bytes;} : undefined);
      } catch (error) {
        measure.failures++;
        const status = rpcStatus(error);
        const outcome = status === 429 || status === -32005 ? 'rate_limit' : this.signal?.aborted ? 'aborted' :
          isRangeLimit(error) ? 'split' : error instanceof MesonRequestTimeout || transientMesonError(error) ? 'transient' : 'fatal';
        if (outcome === 'rate_limit') this.stopped = true;
        calibration?.finish(received, true, outcome !== 'split');
        this.budget?.finish(id, outcome, status);
        throw error;
      }
      const finalized = method === 'eth_getBlockByNumber' && params[0] === 'finalized' && response.result &&
        typeof response.result === 'object' && 'number' in response.result && typeof response.result.number === 'string'
        ? response.result.number : undefined;
      calibration?.finish(response.bytes, false);
      this.budget?.finish(id, 'ok', undefined, finalized);
      measure.bytes += response.bytes;
      return response.result as T;
    } finally {
      if (measure) measure.milliseconds += Math.round(performance.now() - this.last);
      this.pending = false;
    }
  }
}

function ordered(_key: string, item: unknown) {
  return item && typeof item === 'object' && !Array.isArray(item)
    ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a < b ? -1 : a === b ? 0 : 1)) : item;
}

export function witnessDigest(responses: Witness[]): string {
  return createHash('sha256').update(JSON.stringify(responses, ordered)).digest('hex');
}

function requestKey(method: ReadMethod, params: Params) {
  return JSON.stringify([method, params], ordered);
}

export class SegmentWitness implements MesonRpc {
  readonly records: Witness[] = [];
  private readonly byRequest = new Map<string, Witness>();
  private bytes = 0;
  constructor(private readonly source: MesonRpc) {}

  private add(entry: Witness) {
    const size = Buffer.byteLength(JSON.stringify(entry));
    if (this.records.length >= WITNESS_ENTRIES || this.bytes + size > WITNESS_LIMIT) {
      throw new Error('Meson frozen segment exceeded the recorded evidence limit');
    }
    this.records.push(entry);
    this.bytes += size;
    this.byRequest.set(requestKey(entry.method, entry.params), entry);
  }

  async read<T>(method: ReadMethod, params: Params, fresh = false): Promise<T> {
    const prior = this.byRequest.get(requestKey(method, params));
    if (!fresh && prior) return unwrap(prior) as T;
    try {
      const result = await this.source.read<T>(method, params, fresh);
      this.add({method, params, result});
      return result;
    } catch (error) {
      if (error instanceof MesonRpcError && isRangeLimit(error)) {
        this.add({method, params, error: {code: error.code, message: error.message}});
      }
      throw error;
    }
  }
}

function unwrap(entry: Witness) {
  if ('error' in entry) throw new MesonRpcError(entry.method, entry.error.code, entry.error.message);
  return entry.result;
}

export function replayWitness(records: Witness[]): MesonRpc {
  if (records.length > WITNESS_ENTRIES || Buffer.byteLength(JSON.stringify(records)) > WITNESS_LIMIT + WITNESS_ENTRIES + 1) {
    throw new Error('Meson stored witness exceeds the evidence limit');
  }
  const byRequest = new Map(records.map(entry => [requestKey(entry.method, entry.params), entry]));
  return {async read<T>(method: ReadMethod, params: Params) {
    const entry = byRequest.get(requestKey(method, params));
    if (!entry) throw new Error(`Meson witness missing ${method}`);
    return unwrap(entry) as T;
  }};
}
