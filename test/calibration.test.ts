import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {EventEmitter} from 'node:events';
import {mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import https, {request as httpsRequest} from 'node:https';
import {syncBuiltinESMExports} from 'node:module';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test, {type TestContext} from 'node:test';
import {calibrationStatus, checkCalibrationDate, checkCapacity, initCalibration, ReviewRequired, withCalibration} from '../src/calibration.js';
import {CoreRpc} from '../src/confura/core.js';
import {LiveMesonRpc} from '../src/meson/live-rpc.js';
import {DurableMesonBudget, initializeMesonBudget} from '../src/meson/live-budget.js';
import {calibrationBudgetPath} from '../src/oft/calibration-budget.js';

test('OFT calibration refuses direct runs and a second init with an extended end', context => {
  const directory = mkdtempSync(join(tmpdir(), 'oft-init-'));
  context.after(() => rmSync(directory, {recursive: true, force: true}));
  const sync = (mode: string, end: string) => execFileSync(process.execPath, ['dist/src/oft/sync.js', mode], {
    stdio: 'pipe', env: {CCA_OFT_DIRECTORY: directory, CCA_CALIBRATION_DIRECTORY: directory,
      CCA_OFT_START_BLOCK: '100', CCA_OFT_END_BLOCK: end, CCA_OFT_MAX_REQUESTS: '10', CCA_OFT_RUNTIME_MS: '60000'},
  });
  sync('init', '200');
  assert.throws(() => sync('init', '300'), /do not reinitialize/);
  assert.throws(() => sync('run', '300'), /use run-calibration/);
});

test('extending OFT calibration preserves the original deadline, usage and pending reservation', context => {
  const directory = mkdtempSync(join(tmpdir(), 'oft-budget-'));
  context.after(() => rmSync(directory, {recursive: true, force: true}));
  const config = {startBlock: '100', maxRequests: 10, runtimeMs: 60000};
  const resume = () => calibrationBudgetPath(directory, config, 300n);
  assert.throws(resume, /original bounded/);
  const original = calibrationBudgetPath(directory, config, 200n, true);
  initializeMesonBudget(original, config);
  const budget = new DurableMesonBudget(original, config);
  budget.finish(budget.reserve('eth_chainId', 10000), 'ok');
  assert.equal(resume(), original);
  const resumed = new DurableMesonBudget(resume(), config);
  assert.equal(resumed.status().totalUsed, 1);
  assert.equal(resumed.status().deadline, budget.status().deadline);
  assert.throws(() => calibrationBudgetPath(directory, config, 300n, true), /reinitialize/);
  assert.throws(() => calibrationBudgetPath(directory, config, 199n), /original bounded/);
  assert.throws(() => calibrationBudgetPath(directory, {...config, maxRequests: 11}, 300n), /differs/);
  resumed.reserve('eth_chainId', 10000);
  assert.throws(resume, /paused/);
  initializeMesonBudget(join(directory, 'oft-300.budget.json'), config);
  assert.throws(resume, /original bounded/);
});

const core = 'https://main.confluxrpc.com';
const evm = 'https://evm.confluxrpc.com';
const local = () => {};

test('volume limits use allocation fragments, not the VirtioFS preferred transfer size', () => {
  const volume = {blocks: 1144822n, bavail: 1139665n, bsize: 2097152n, frsize: 4096n};
  checkCapacity(volume);
  checkCapacity({...volume, blocks: 1310720n, bavail: 16384n});
  assert.throws(() => checkCapacity({...volume, blocks: 1310721n}), /5 GiB/);
  assert.throws(() => checkCapacity({...volume, bavail: 16383n}), /64 MiB/);
  assert.throws(() => checkCapacity({...volume, frsize: 0n}), /5 GiB/);
});

test('exclusive calibration anchor may reach midnight but never cross it or split a second', async () => {
  const midnight = BigInt(Date.parse('2026-12-15T00:00:00Z') / 1000);
  const check = (upper: bigint) => {
    const seen = new Set<bigint>();
    return checkCalibrationDate(1n, 3n, async height => {
      assert.ok(!seen.has(height));
      seen.add(height);
      return height === 3n ? upper : midnight - 3n + height;
    });
  };
  await check(midnight);
  await assert.rejects(check(midnight + 2n), /complete seconds/);
  await assert.rejects(check(midnight - 1n), /complete seconds/);
});

function workspace(context: TestContext) {
  const directory = mkdtempSync(join(tmpdir(), 'calibration-'));
  context.after(() => rmSync(directory, {recursive: true, force: true}));
  initCalibration(directory);
  return directory;
}

test('Core attempts, retries and Token eSpace reads use shared durable counters and spacing', async context => {
  const directory = workspace(context);
  const times: number[] = [];
  const request: typeof fetch = async () => {
    times.push(performance.now());
    if (times.length === 1) return new Response('unavailable', {status: 503});
    return Response.json({jsonrpc: '2.0', id: 1, result: '0x406'});
  };
  await withCalibration(directory, 'token', async () => {
    await new CoreRpc(core, request).call('cfx_getStatus', []);
    await new CoreRpc(evm, request).call('eth_chainId', []);
  }, local);
  assert.equal(times.length, 3);
  assert.ok(times[1] - times[0] >= 1050 && times[2] - times[1] >= 1050);
  assert.throws(() => initCalibration(directory), {code: 'EEXIST'});
  const state = calibrationStatus(directory);
  assert.equal(state.counters.token.attempts, 3);
  assert.equal(state.counters.token.failures, 1);
  assert.equal(state.methods['token:eth_chainId'].attempts, 1);
  assert.ok(state.counters.token.bytes > 11);
  assert.equal(state.counters.cfx.attempts, 0);
  await withCalibration(directory, 'oft', async () => {
    assert.equal(calibrationStatus(directory).started, state.started);
    assert.equal(calibrationStatus(directory).counters.token.attempts, 3);
    const url = new URL('../src/calibration.js', import.meta.url).href;
    const code = `import {withCalibration} from '${url}'; import assert from 'node:assert/strict';
      await assert.rejects(withCalibration(process.argv[1], 'meson', async () => {}, () => {}), {code: 'EEXIST'});`;
    execFileSync(process.execPath, ['--input-type=module', '-e', code, directory]);
  }, local);
});

test('live eSpace transport counts a successful read and the rate-limited response without dispatching', async context => {
  const directory = workspace(context);
  const mocked = context.mock.method(https, 'request', (_target: URL, _options: object, callback: (response: EventEmitter) => void) => {
    return Object.assign(new EventEmitter(), {destroy() {}, end(payload: string) {
      const {id} = JSON.parse(payload);
      const response = Object.assign(new EventEmitter(), {statusCode: 200});
      callback(response);
      const outcome = id === 1 ? {result: '0x406'} : {error: {code: -32005, message: 'rate limited'}};
      response.emit('data', Buffer.from(JSON.stringify({jsonrpc: '2.0', id, ...outcome})));
      response.emit('end');
    }});
  });
  syncBuiltinESMExports();
  context.after(() => {mocked.mock.restore(); syncBuiltinESMExports();});
  assert.equal(httpsRequest, mocked);
  await assert.rejects(withCalibration(directory, 'oft', async () => {
    const client = new LiveMesonRpc({requests: 8, maxRuntimeMs: 30000, timeoutMs: 10000, intervalMs: 1050});
    assert.equal(await client.read('eth_chainId', []), '0x406');
    await client.read('eth_getBlockByNumber', ['finalized', false]);
  }, local), /rate limited/);
  const state = calibrationStatus(directory);
  assert.equal(state.counters.oft.attempts, 2);
  assert.equal(state.counters.oft.failures, 1);
  assert.ok(state.methods['oft:eth_getBlockByNumber'].bytes > 0);
  assert.equal(state.stopped, 'RPC failure');
});

test('rate limit and unanswered reservations cannot be reset by restarting a different stream', async context => {
  const directory = workspace(context);
  await assert.rejects(withCalibration(directory, 'cfx', async () => {
    await new CoreRpc(core, async () => new Response('', {status: 429})).call('cfx_getStatus', []);
  }, local), /429/);
  assert.equal(calibrationStatus(directory).counters.cfx.failures, 1);
  await assert.rejects(withCalibration(directory, 'meson', async () => {}, local), /paused/);
  const interrupted = workspace(context);
  await withCalibration(interrupted, 'oft', async meter => {
    await meter.reserve(evm, 'eth_getLogs');
    await assert.rejects(meter.reserve(evm, 'eth_getLogs'), /serial/);
  }, local);
  assert.equal(calibrationStatus(interrupted).counters.oft.attempts, 1);
  await assert.rejects(withCalibration(interrupted, 'cfx', async () => {}, local), /paused/);
});

test('per-stream exhaustion, clock rollback, deadline, storage, corrupt state and wrong endpoint fail closed', async context => {
  for (const reason of ['cap', 'deadline', 'rollback', 'invalid', 'storage', 'endpoint']) {
    const directory = workspace(context);
    const state = calibrationStatus(directory);
    if (reason === 'cap' || reason === 'invalid') {
      state.counters.meson.attempts = 4000;
      if (reason === 'cap') state.methods['meson:eth_getLogs'] = state.counters.meson;
    }
    if (reason === 'deadline') state.started -= 6 * 3600_000;
    if (reason === 'rollback') state.updated += 100000;
    writeFileSync(join(directory, 'calibration.json'), JSON.stringify(state));
    let called = false;
    await assert.rejects(withCalibration(directory, 'cfx', async () => {
      const request: typeof fetch = async () => { called = true; return new Response(); };
      await new CoreRpc(reason === 'endpoint' ? 'https://example.invalid' : core, request).call('cfx_getStatus', []);
    }, reason === 'storage' ? () => {throw new Error('disk full');} : local));
    assert.equal(called, false, reason);
  }
  const directory = workspace(context);
  await assert.rejects(withCalibration(directory, 'oft', async () => {
    const client = new LiveMesonRpc({requests: 1, intervalMs: 1, timeoutMs: 10000, maxRuntimeMs: 30000},
      undefined, new URL('http://127.0.0.1:1'));
    await client.read('eth_chainId', []);
  }, local), /unapproved/);
  assert.equal(calibrationStatus(directory).counters.oft.attempts, 0);
});

test('15 minute review does not grant another six hours or replenish requests', async context => {
  const directory = workspace(context);
  const state = calibrationStatus(directory);
  state.started -= 15 * 60_000;
  state.counters.oft.attempts = 7;
  state.methods['oft:eth_getLogs'] = state.counters.oft;
  writeFileSync(join(directory, 'calibration.json'), JSON.stringify(state));
  await assert.rejects(withCalibration(directory, 'oft', async meter => meter.reserve(evm, 'eth_getLogs'), local), ReviewRequired);
  await withCalibration(directory, 'oft', async meter => meter.review('checked'), local);
  const reviewed = calibrationStatus(directory);
  assert.equal(reviewed.started, state.started);
  assert.equal(reviewed.counters.oft.attempts, 7);
  assert.equal(reviewed.stopped, null);
});
