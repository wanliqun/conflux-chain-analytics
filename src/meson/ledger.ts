import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { MesonRpcError, type MesonRpc, type ReadMethod } from './rpc.js';

// Verification uses the already acquired public evidence and cannot make a live RPC.
export function readMesonLedger(path: string) {
  const input = readFileSync(path);
  const values = new Map<string, unknown>();
  const errors = new Map<string, {code: number; message: string}>();
  for (const line of input.toString().trimEnd().split('\n')) {
    const row = JSON.parse(line) as {method: string; params: unknown[]; result?: unknown; error?: {code: number; message: string}};
    const key = JSON.stringify([row.method, row.params]);
    if ('result' in row) values.set(key, row.result);
    else if (row.error) errors.set(key, row.error);
  }
  const rpc: MesonRpc = {
    async read<T>(method: ReadMethod, params: Array<string | boolean | object>) {
      const key = JSON.stringify([method, params]);
      if (values.has(key)) return values.get(key) as T;
      const error = errors.get(key);
      if (error) throw new MesonRpcError(method, error.code, error.message);
      throw new Error(`Meson independent evidence missing ${method} for ${JSON.stringify(params)}`);
    },
  };
  return {rpc, sha256: createHash('sha256').update(input).digest('hex')};
}
