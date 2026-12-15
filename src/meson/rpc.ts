import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { setTimeout as wait } from 'node:timers/promises';

export const ESPACE_ARCHIVE = 'https://evm.confluxrpc.com';
const MAX_RESPONSE = 4 * 1024 * 1024;
export type ReadMethod = 'eth_chainId' | 'eth_getBlockByNumber' | 'eth_getLogs' |
  'eth_getTransactionReceipt' | 'eth_getTransactionByHash' | 'eth_call' | 'eth_getStorageAt' | 'eth_getCode' | 'trace_transaction';

export class MesonRpcError extends Error {
  constructor(readonly method: string, readonly code: number, message: string) {
    super(`${method} (${code}): ${message}`);
  }
}

const MAX_REQUESTS = 3000;
const MAX_WALL_MS = 75 * 60 * 1000;
type RpcParams = Array<string | boolean | object>;
interface Entry {
  started: number;
  method: ReadMethod;
  params: RpcParams;
  elapsedMs: number;
  bytes: number;
  status?: number;
  error?: {code: number; message: string};
  result?: unknown;
}
type RpcEnvelope = {id: number; jsonrpc: string; result?: unknown; error?: {code: number; message: string}};

export interface MesonRpc {
  read<T>(method: ReadMethod, params: RpcParams, fresh?: boolean): Promise<T>;
}

export function isRangeLimit(error: unknown): boolean {
  return error instanceof MesonRpcError && error.method === 'eth_getLogs' &&
    (error.code === 413 || /max_gap|exceeds? (?:the )?(?:max(?:imum)?|allowed) (?:log |block |result )?(?:range|limit|size)|result set exceeds|response size limit|too many (?:blocks|results|logs)|block range (?:is )?too (?:large|wide)/i.test(error.message));
}

// Durable acceptance ledger and fixed endpoint. Cache only successful immutable reads.
export class MeteredMesonRpc implements MesonRpc {
  private readonly entries: Entry[];
  private readonly cache = new Map<string, unknown>();
  private readonly started = performance.now();
  private pending = false;
  constructor(private readonly ledger: string, private readonly signal?: AbortSignal) {
    const text = existsSync(ledger) ? readFileSync(ledger, 'utf8').trim() : '';
    this.entries = text ? text.split('\n').map(line => JSON.parse(line) as Entry) : [];
    if (this.entries.some(e => e.status === 429 || e.error?.code === -32005)) {
      throw new Error('Meson RPC ledger contains a rate-limit stop; coordinate before resuming');
    }
    for (const entry of this.entries) {
      if ('result' in entry && immutable(entry.method, entry.params)) {
        this.cache.set(JSON.stringify([entry.method, entry.params]), entry.result);
      }
    }
  }

  async read<T>(method: ReadMethod, params: RpcParams, fresh = false): Promise<T> {
    const key = JSON.stringify([method, params]);
    this.signal?.throwIfAborted();
    if (!fresh && immutable(method, params) && this.cache.has(key)) return this.cache.get(key) as T;
    if (this.pending) throw new Error('Meson RPC requires serial calls');
    if (this.entries.length >= MAX_REQUESTS || performance.now() - this.started > MAX_WALL_MS - 10_000) {
      throw new Error('Meson RPC budget exhausted');
    }
    if (this.entries.at(-1)?.error?.code === -32005 || this.entries.at(-1)?.status === 429) {
      throw new Error('Meson RPC stopped at the rate limit');
    }
    this.pending = true;
    try {
      await wait(Math.max(0, (this.entries.at(-1)?.started ?? 0) + 1050 - Date.now()), undefined, {signal: this.signal});
      const id = this.entries.length + 1;
      const entry: Entry = {started: Date.now(), elapsedMs: 0, method, params, bytes: 0};
      const start = performance.now();
      const signal = AbortSignal.any([AbortSignal.timeout(8000), ...(this.signal ? [this.signal] : [])]);
      try {
        const response = await fetch(ESPACE_ARCHIVE, {method: 'POST', redirect: 'error', signal,
          headers: {'content-type': 'application/json'}, body: JSON.stringify({jsonrpc: '2.0', id, method, params})});
        entry.status = response.status;
        if (!response.ok) {
          await response.body?.cancel();
          throw new MesonRpcError(method, response.status, `HTTP ${response.status}`);
        }
        if (!response.body) throw new Error('missing RPC response body');
        const reader = response.body.getReader();
        const chunks: Uint8Array[] = [];
        for (;;) {
          const {done, value} = await reader.read();
          if (done) break;
          entry.bytes += value.length;
          if (entry.bytes > MAX_RESPONSE) {
            await reader.cancel();
            throw new MesonRpcError(method, 413, 'response size limit');
          }
          chunks.push(value);
        }
        const wire = JSON.parse(Buffer.concat(chunks).toString('utf8')) as RpcEnvelope;
        if (wire.jsonrpc !== '2.0' || wire.id !== id || ('result' in wire) === Boolean(wire.error)) {
          throw new Error('invalid RPC envelope');
        }
        if (wire.error) throw new MesonRpcError(method, wire.error.code, wire.error.message);
        entry.result = wire.result;
        if (immutable(method, params)) this.cache.set(key, wire.result);
        return wire.result as T;
      } catch (error) {
        entry.error = {code: error instanceof MesonRpcError ? error.code : -1,
          message: error instanceof Error ? error.message : String(error)};
        throw error;
      } finally {
        entry.elapsedMs = Math.round(performance.now() - start);
        appendFileSync(this.ledger, JSON.stringify(entry) + '\n', {mode: 0o600});
        this.entries.push(entry);
      }
    } finally {
      this.pending = false;
    }
  }
}

function immutable(method: ReadMethod, params: RpcParams): boolean {
  return method === 'eth_chainId' || method !== 'eth_getBlockByNumber' || params[0] !== 'finalized';
}
