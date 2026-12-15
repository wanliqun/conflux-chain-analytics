import { randomUUID } from 'node:crypto';
import { closeSync, fsyncSync, linkSync, openSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute } from 'node:path';
import { ESPACE_ARCHIVE, MesonRpcError, type ReadMethod } from './rpc.js';

type Phase = 'catchup' | 'continuous';
type Outcome = 'ok' | 'split' | 'transient' | 'rate_limit' | 'aborted' | 'fatal';
type Attempt = {id: number; method: ReadMethod; phase: Phase; at: number};
export type BudgetConfig = {startBlock: string; maxRequests: number; runtimeMs: number; prefixEnd?: string; usdt0Implementation?: string};
interface State {
  version: 1;
  endpoint: string;
  config: BudgetConfig;
  startedAt: number;
  deadline: number;
  updatedAt: number;
  phase: Phase;
  target: string | null;
  catchupCompleted: {checkpoint: string; at: number} | null;
  used: Record<Phase, number>;
  pending: Attempt | null;
  block: 'rate_limit' | 'fatal' | null;
  counts: Record<Outcome | 'unconfirmed', number>;
  last: (Attempt & {outcome: Outcome; status?: number; endedAt: number}) | null;
  stop: {reason: string; at: number} | null;
  acknowledged: {reason: string; at: number; note: string} | null;
}

export class MesonBudgetExhausted extends Error {}
export class MesonBudgetPaused extends Error {}

function integer(value: unknown, minimum = 0): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= minimum;
}
function sameConfig(a: BudgetConfig, b: BudgetConfig) {
  return a.startBlock === b.startBlock && a.maxRequests === b.maxRequests && a.runtimeMs === b.runtimeMs &&
    a.prefixEnd === b.prefixEnd && a.usdt0Implementation === b.usdt0Implementation;
}

export function writeState(file: string, state: object, create = false) {
  const temporary = `${file}.${randomUUID()}.tmp`;
  const fd = openSync(temporary, 'wx', 0o600);
  try {
    try { writeFileSync(fd, JSON.stringify(state, null, 2) + '\n'); fsyncSync(fd); }
    finally { closeSync(fd); }
    if (create) linkSync(temporary, file); // Neither a restart nor 'init' may replace an existing run.
    else renameSync(temporary, file);
    const dir = openSync(dirname(file), 'r');
    try { fsyncSync(dir); } finally { closeSync(dir); }
  } finally { rmSync(temporary, {force: true}); }
}

export function initializeMesonBudget(file: string, config: BudgetConfig, now = Date.now()) {
  if (!isAbsolute(file)) throw new Error('CCA_MESON_BUDGET_FILE must be an absolute path on persistent storage');
  if (!integer(config.maxRequests, 1) || !integer(config.runtimeMs, 1) || !/^[1-9]\d*$/.test(config.startBlock) ||
      !integer(now, 1) || !integer(now + config.runtimeMs, 1)) throw new Error('invalid Meson budget settings');
  writeState(file, {version: 1, endpoint: ESPACE_ARCHIVE, config, startedAt: now, deadline: now + config.runtimeMs,
    updatedAt: now, phase: 'catchup', target: null, catchupCompleted: null, used: {catchup: 0, continuous: 0}, pending: null, block: null,
    counts: {ok: 0, split: 0, transient: 0, rate_limit: 0, aborted: 0, fatal: 0, unconfirmed: 0},
    last: null, stop: null, acknowledged: null}, true);
}

export class DurableMesonBudget {
  private state: State;
  constructor(private readonly file: string, config: BudgetConfig, private readonly clock = Date.now) {
    if (!isAbsolute(file) || statSync(file).size > 16 * 1024) throw new Error('invalid Meson budget file path or size');
    const s = JSON.parse(readFileSync(file, 'utf8')) as State;
    const used = s.used?.catchup + s.used?.continuous;
    const completed = ['ok', 'split', 'transient', 'rate_limit', 'aborted', 'fatal', 'unconfirmed'] as const;
    if (s.version !== 1 || s.endpoint !== ESPACE_ARCHIVE || !s.config || !sameConfig(s.config, config) ||
      !integer(s.startedAt, 1) || s.deadline !== s.startedAt + config.runtimeMs || !integer(s.updatedAt, s.startedAt) ||
      !integer(s.used?.catchup) || !integer(s.used?.continuous) || used > config.maxRequests ||
      !completed.every(key => integer(s.counts?.[key])) || completed.reduce((a, key) => a + s.counts[key], 0) + Number(Boolean(s.pending)) !== used ||
      (s.phase !== 'catchup' && s.phase !== 'continuous') || (s.block !== null && s.block !== 'rate_limit' && s.block !== 'fatal') ||
      (s.target !== null && (typeof s.target !== 'string' || !/^\d+$/.test(s.target))) ||
      (s.phase === 'continuous' && (s.target === null || !s.catchupCompleted)) ||
      (s.pending && (s.pending.id !== used || s.pending.phase !== s.phase || !integer(s.pending.at, s.startedAt) || s.pending.at > s.updatedAt))) {
      throw new Error('Meson durable budget is invalid or differs from the approved run');
    }
    this.state = s;
  }

  private time() {
    const now = this.clock();
    if (!integer(now, this.state.updatedAt)) throw new MesonBudgetPaused('wall clock precedes the last persisted Meson activity');
    return now;
  }
  private commit(next: State, now = this.time()) {
    next.updatedAt = now;
    writeState(this.file, next);
    this.state = next;
  }

  status() {
    const used = this.state.used.catchup + this.state.used.continuous;
    const now = this.clock();
    return {...this.state, totalUsed: used, remainingRequests: this.state.config.maxRequests - used,
      remainingMs: Math.max(0, this.state.deadline - now), clockBehind: now < this.state.updatedAt};
  }

  check(timeoutMs = 0) {
    const now = this.time();
    if (this.state.block || this.state.pending) {
      throw new MesonBudgetPaused(`Meson budget is paused: ${this.state.block ?? 'previous request has no recorded outcome'}`);
    }
    const {remainingRequests} = this.status();
    if (!remainingRequests || now >= this.state.deadline || now + timeoutMs > this.state.deadline) {
      throw new MesonBudgetExhausted('Meson durable request or UTC deadline budget exhausted');
    }
  }

  reserve(method: ReadMethod, timeoutMs: number): number {
    this.check(timeoutMs);
    const now = this.time();
    const {phase, used} = this.state;
    const id = used.catchup + used.continuous + 1;
    this.commit({...this.state, stop: null, used: {...used, [phase]: used[phase] + 1}, pending: {id, method, phase, at: now}}, now);
    return id;
  }

  finish(id: number, outcome: Outcome, status?: number, finalized?: string) {
    const pending = this.state.pending;
    if (pending?.id !== id) throw new Error('Meson RPC outcome has no matching durable reservation');
    const now = this.time();
    const target = this.state.target ?? (outcome === 'ok' && finalized && /^0x[0-9a-f]+$/i.test(finalized)
      ? BigInt(finalized).toString() : null);
    const block = outcome === 'rate_limit' || outcome === 'fatal' ? outcome : this.state.block;
    this.commit({...this.state, pending: null, block, target, counts: {...this.state.counts, [outcome]: this.state.counts[outcome] + 1},
      last: {...pending, outcome, status, endedAt: now}}, now);
  }

  observeCheckpoint(nextBlock: bigint) {
    if (this.state.phase === 'catchup' && this.state.target !== null && nextBlock >= BigInt(this.state.target)) {
      this.commit({...this.state, phase: 'continuous', catchupCompleted: {checkpoint: nextBlock.toString(), at: this.time()}});
    }
  }

  stop(reason: 'signal' | 'budget' | 'transient' | 'rate_limit' | 'blocked' | 'fatal' | 'prefix_indexed') {
    this.commit({...this.state, block: reason === 'fatal' ? this.state.block ?? 'fatal' : this.state.block,
      stop: {reason, at: this.time()}});
  }

  acknowledge(note: string) {
    if (!this.state.block && !this.state.pending) throw new Error('no persisted Meson pause to acknowledge');
    if (!note.trim() || note.length > 500) throw new Error('provide a brief operator reconciliation note');
    const reason = this.state.block ?? `unconfirmed attempt ${this.state.pending?.id}`;
    this.commit({...this.state, block: null, pending: null, counts: {...this.state.counts,
      unconfirmed: this.state.counts.unconfirmed + Number(Boolean(this.state.pending))},
      acknowledged: {reason, at: this.time(), note: note.trim()}});
  }
}

export function rpcStatus(error: unknown): number | undefined {
  return error instanceof MesonRpcError ? error.code : undefined;
}

export function transientMesonError(error: unknown): boolean {
  const code = rpcStatus(error);
  if (code !== undefined) return [408, 500, 502, 503, 504].includes(code) ||
    (code === -32000 && error instanceof Error && /\b(timeout|timed out)\b/i.test(error.message));
  return error instanceof Error && ['ECONNRESET', 'ECONNREFUSED', 'EPIPE', 'ETIMEDOUT', 'EAI_AGAIN', 'ENETUNREACH',
    'EHOSTUNREACH', 'ERR_STREAM_PREMATURE_CLOSE'].includes(String((error as NodeJS.ErrnoException).code));
}
