import {closeSync, openSync, readFileSync, statfsSync, unlinkSync} from 'node:fs';
import {isAbsolute, join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {writeState} from './meson/live-budget.js';

const caps = {cfx: 3000, token: 3000, meson: 4000, oft: 8000};
type Stream = keyof typeof caps;
type Counter = {attempts: number; failures: number; bytes: number; elapsedMs: number};
type State = {
  started: number; updated: number; review: string | null; stopped: string | null;
  pending: {stream: Stream; method: string} | null;
  counters: Record<Stream, Counter>;
  methods: Record<string, Counter>;
};
const streams = Object.keys(caps) as Stream[];
const reads = new Set(['cfx_getStatus', 'cfx_epochNumber', 'cfx_getBlockByEpochNumber', 'cfx_getBlockByBlockNumber',
  'cfx_scanLogs', 'cfx_getLogs', 'cfx_getTransactionByHash', 'cfx_getTransactionReceipt', 'cfx_call',
  'eth_chainId', 'eth_getBlockByNumber', 'eth_getLogs', 'eth_getTransactionByHash', 'eth_getTransactionReceipt',
  'eth_call', 'eth_getStorageAt', 'eth_getCode', 'trace_transaction']);
const counter = (): Counter => ({attempts: 0, failures: 0, bytes: 0, elapsedMs: 0});
const duration = 6 * 3600_000;
const checkpoint = 15 * 60_000;
const file = (directory: string) => join(directory, 'calibration.json');

export function checkCapacity(volume: {blocks: bigint; bavail: bigint; frsize: bigint}) {
  if (volume.frsize <= 0n || volume.blocks <= 0n || volume.blocks * volume.frsize > 5n * 1024n ** 3n || volume.bavail * volume.frsize < 64n * 1024n ** 2n) {
    throw new Error('calibration requires a dedicated volume capped at 5 GiB with at least 64 MiB free');
  }
}

export function checkVolume(directory: string) {
  checkCapacity(statfsSync(directory, {bigint: true}));
}

export function initCalibration(directory: string) {
  const now = Date.now();
  const state: State = {started: now, updated: now, review: null, stopped: null, pending: null,
    counters: {cfx: counter(), token: counter(), meson: counter(), oft: counter()}, methods: {}};
  writeState(file(directory), state, true);
}

function valid(value: number) { return Number.isSafeInteger(value) && value >= 0; }

export function calibrationStatus(directory: string): State {
  const state: State = JSON.parse(readFileSync(file(directory), 'utf8'));
  if (!valid(state.started) || !valid(state.updated) || state.updated < state.started ||
      !(state.review === null || typeof state.review === 'string' && state.review.trim()) ||
      !(state.stopped === null || typeof state.stopped === 'string' && state.stopped) || state.pending === undefined) {
    throw new Error('invalid calibration state');
  }
  for (const stream of streams) {
    const total = state.counters[stream];
    const methods = Object.entries(state.methods).filter(([key]) => key.startsWith(`${stream}:`));
    for (const field of Object.keys(counter()) as (keyof Counter)[]) {
      if (!valid(total[field]) || total[field] !== methods.reduce((sum, [, value]) => sum + value[field], 0)) {
        throw new Error('invalid calibration accounting');
      }
    }
    if (total.attempts > caps[stream] || total.failures > total.attempts) throw new Error('invalid calibration totals');
  }
  return state;
}

export class ReviewRequired extends Error {}

export async function checkCalibrationDate(first: bigint, end: bigint, timestamp: (height: bigint) => Promise<bigint>) {
  const start = BigInt(Date.parse('2026-12-14T00:00:00Z') / 1000);
  const lower = await timestamp(first);
  const last = first === end - 1n ? lower : await timestamp(end - 1n);
  const upper = await timestamp(end);
  if (lower < start || last < lower || upper <= last || upper > start + 86400n || await timestamp(first - 1n) >= lower) {
    throw new Error('calibration requires complete seconds in the approved UTC day');
  }
}

export class CalibrationMeter {
  private readonly state: State;
  private busy = false;
  private last = performance.now();
  private readonly origin = Date.now() - performance.now();

  constructor(private readonly directory: string, readonly stream: Stream, private readonly storage = checkVolume) {
    this.state = calibrationStatus(directory);
    if (this.state.pending || this.state.stopped) throw new Error('calibration paused: outstanding request or prior failure');
  }

  private persist() {
    this.state.updated = Math.max(this.state.updated, Date.now());
    writeState(file(this.directory), this.state);
  }

  stop(reason: string) {
    this.state.stopped ??= reason;
    this.persist();
  }

  review(note: string) {
    if (!note.trim() || note.length > 300 || this.state.review || Date.now() < this.state.started + checkpoint) {
      throw new Error('expected one review note after the first 15 minutes');
    }
    this.state.review = note;
    this.persist();
  }

  private check() {
    const state = this.state;
    const now = Math.max(Date.now(), Math.ceil(this.origin + performance.now()));
    const timeout = this.stream === 'oft' ? 10000 : 8000;
    if (state.stopped || Date.now() < state.updated || now + timeout > state.started + duration ||
        streams.some(stream => state.counters[stream].attempts >= caps[stream])) {
      throw new Error('calibration stopped: budget, clock or failure');
    }
    this.storage(this.directory);
    if (!state.review && now + timeout > state.started + checkpoint) throw new ReviewRequired('15 minute calibration review required');
  }

  async reserve(endpoint: string, method: string, signal?: AbortSignal) {
    if (this.busy || this.state.pending) throw new Error('calibration requests must be serial');
    this.busy = true;
    try {
      const expected = method.startsWith('cfx_') ? 'https://main.confluxrpc.com/' : 'https://evm.confluxrpc.com/';
      if (!reads.has(method) || new URL(endpoint).href !== expected) throw new Error('unapproved calibration endpoint or method');
      this.check();
      while (performance.now() - this.last < 1052) {
        await delay(Math.ceil(1052 - (performance.now() - this.last)), undefined, {signal});
      }
      signal?.throwIfAborted();
      this.check();
      const {counters, methods} = this.state;
      counters[this.stream].attempts++;
      (methods[`${this.stream}:${method}`] ??= counter()).attempts++;
      this.state.pending = {stream: this.stream, method};
      this.persist();
      if (Date.now() + (this.stream === 'oft' ? 10000 : 8000) > this.state.started + duration) {
        throw new Error('calibration deadline too close after reservation');
      }
      this.last = performance.now();
    } finally { this.busy = false; }
  }

  finish(bytes: number, failed: boolean, fatal = false) {
    const pending = this.state.pending;
    if (!pending || !valid(bytes)) throw new Error('invalid calibration outcome');
    const elapsed = Math.ceil(performance.now() - this.last);
    for (const record of [this.state.counters[this.stream], this.state.methods[`${this.stream}:${pending.method}`]]) {
      record.elapsedMs += elapsed;
      record.bytes += bytes;
      if (failed) record.failures++;
    }
    this.state.pending = null;
    if (fatal) this.state.stopped = 'RPC failure';
    this.persist();
    this.storage(this.directory);
  }
}

export let calibration: CalibrationMeter | undefined;

export async function withCalibration(directory: string, stream: Stream, work: (meter: CalibrationMeter) => Promise<void>, storage = checkVolume) {
  if (!isAbsolute(directory) || calibration) throw new Error('expected exclusive absolute calibration directory');
  const lock = join(directory, 'calibration.lock');
  closeSync(openSync(lock, 'wx', 0o600));
  try {
    calibration = new CalibrationMeter(directory, stream, storage);
    try {
      storage(directory);
      await work(calibration);
      if (process.exitCode) calibration.stop('worker failure');
    } catch (error) {
      if (!(error instanceof ReviewRequired)) calibration.stop('worker failure');
      throw error;
    }
  } finally {
    calibration = undefined;
    unlinkSync(lock);
  }
}
