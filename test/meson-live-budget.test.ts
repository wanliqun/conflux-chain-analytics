import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, statSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { DurableMesonBudget, initializeMesonBudget, MesonBudgetExhausted, MesonBudgetPaused } from '../src/meson/live-budget.js';
import { LiveMesonRpc } from '../src/meson/live-rpc.js';
import { mesonBudgetConfig, readMesonLiveConfig } from '../src/meson/live.js';
import { MESON_FIRST_BLOCK, USDT0_IMPLEMENTATION } from '../src/meson/window.js';

const limits = {requests: 6, maxRuntimeMs: 60_000, timeoutMs: 1500, intervalMs: 1};
const config = {startBlock: '162160037', maxRequests: 6, runtimeMs: 60_000};

test('a prefix budget cannot start tail polling or silently disable historical checks', context => {
  const file = workspace(context);
  const env = {CCA_MESON_START_BLOCK: String(MESON_FIRST_BLOCK - 1n), CCA_MESON_MAX_REQUESTS: '80',
    CCA_MESON_MAX_RUNTIME_MS: '60000', CCA_MESON_USDT0_IMPLEMENTATION: USDT0_IMPLEMENTATION,
    CCA_MESON_PREFIX_END_BLOCK: String(MESON_FIRST_BLOCK)};
  const settings = mesonBudgetConfig(readMesonLiveConfig(env));
  initializeMesonBudget(file, settings);
  assert.equal(new DurableMesonBudget(file, settings).status().config.prefixEnd, String(MESON_FIRST_BLOCK));
  assert.throws(() => new DurableMesonBudget(file, {...settings, prefixEnd: undefined}), /approved run/);
  assert.throws(() => new DurableMesonBudget(file, {...settings, usdt0Implementation: undefined}), /approved run/);
  assert.throws(() => readMesonLiveConfig({...env, CCA_MESON_USDT0_IMPLEMENTATION: ''}), /multi-asset/);
  assert.throws(() => readMesonLiveConfig({...env, CCA_MESON_START_BLOCK: String(MESON_FIRST_BLOCK)}), /multi-asset/);
  assert.throws(() => readMesonLiveConfig({...env, CCA_MESON_PREFIX_END_BLOCK: String(MESON_FIRST_BLOCK + 1n)}), /multi-asset/);
});

function workspace(t: {after: (fn: () => void) => void}) {
  const dir = mkdtempSync(join(tmpdir(), 'meson-budget-'));
  t.after(() => rmSync(dir, {recursive: true, force: true}));
  return join(dir, 'budget.json');
}

async function endpoint(t: {after: (fn: () => void) => void}) {
  const seen: number[] = [];
  let received: (() => void) | undefined;
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', part => {body += part;});
    req.on('end', () => {
      const {id} = JSON.parse(body);
      seen.push(id);
      received?.();
      if (req.url === '/hang') return;
      if (req.url === '/http429') {res.statusCode = 429; res.end(); return;}
      if (req.url === '/temporary') {res.statusCode = 503; res.end(); return;}
      if (req.url === '/rpc32005') res.end(JSON.stringify({jsonrpc: '2.0', id, error: {code: -32005, message: 'limit'}}));
      else res.end(JSON.stringify({jsonrpc: '2.0', id, result: '0x406'}));
    });
  });
  t.after(() => {server.closeAllConnections(); server.close();});
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  return {url: (path: string) => new URL(`http://127.0.0.1:${addr.port}${path}`), seen,
    nextRequest: () => new Promise<void>(resolve => {received = resolve;})};
}

test('SIGKILL after dispatch leaves an already charged request and original UTC expiry on disk', {timeout: 6000}, async t => {
  const file = workspace(t);
  const mock = await endpoint(t);
  initializeMesonBudget(file, config);
  assert.throws(() => initializeMesonBudget(file, config), {code: 'EEXIST'});
  assert.equal(statSync(file).mode & 0o777, 0o600);
  const before = new DurableMesonBudget(file, config).status();
  const code = `import {LiveMesonRpc} from ${JSON.stringify(new URL('../src/meson/live-rpc.js', import.meta.url).href)};
    import {DurableMesonBudget} from ${JSON.stringify(new URL('../src/meson/live-budget.js', import.meta.url).href)};
    const budget = new DurableMesonBudget(${JSON.stringify(file)}, ${JSON.stringify(config)});
    await new LiveMesonRpc({...${JSON.stringify(limits)},timeoutMs:4000}, undefined,
      new URL(${JSON.stringify(mock.url('/hang').href)}), budget).read('eth_chainId',[]);`;
  const accepted = mock.nextRequest();
  const child = spawn(process.execPath, ['--input-type=module', '-e', code], {stdio:'ignore'});
  const exited = once(child, 'exit');
  t.after(() => child.kill('SIGKILL'));
  await accepted;
  assert.equal(new DurableMesonBudget(file, config).status().pending?.id, 1);
  child.kill('SIGKILL');
  assert.deepEqual(await exited, [null, 'SIGKILL']);
  const recovered = new DurableMesonBudget(file, config);
  assert.equal(recovered.status().remainingRequests, 5);
  assert.equal(recovered.status().deadline, before.deadline);
  const blocked = new LiveMesonRpc(limits, undefined, mock.url('/ok'), recovered);
  await assert.rejects(blocked.read('eth_chainId', []), MesonBudgetPaused);
  assert.deepEqual(mock.seen, [1]);
  recovered.acknowledge('mock transport checked after child crash');
  assert.equal(recovered.status().counts.unconfirmed, 1);
  assert.equal(recovered.status().remainingRequests, 5);
  assert.equal(await blocked.read('eth_chainId', []), '0x406');
  assert.deepEqual(mock.seen, [1, 2]);
});

test('both HTTP and JSON-RPC limits durably pause across new worker instances', async t => {
  const mock = await endpoint(t);
  for (const path of ['/http429', '/rpc32005']) {
    const file = workspace(t);
    initializeMesonBudget(file, config);
    const worker = new LiveMesonRpc(limits, undefined, mock.url(path), new DurableMesonBudget(file, config));
    await assert.rejects(worker.read('eth_chainId', []), /429|-32005/);
    const resumed = new DurableMesonBudget(file, config);
    assert.equal(resumed.status().block, 'rate_limit');
    assert.equal(resumed.status().remainingRequests, 5);
    const before = mock.seen.length;
    await assert.rejects(new LiveMesonRpc(limits, undefined, mock.url('/ok'), resumed).read('eth_chainId', []), MesonBudgetPaused);
    assert.equal(mock.seen.length, before);
    resumed.acknowledge('mock limit window reviewed');
    assert.equal(resumed.status().remainingRequests, 5);
  }
});

test('transient failure is charged and restart cannot move the deadline or reset the configuration', async t => {
  const file = workspace(t);
  const mock = await endpoint(t);
  initializeMesonBudget(file, config);
  const first = new DurableMesonBudget(file, config);
  const worker = new LiveMesonRpc(limits, undefined, mock.url('/temporary'), first);
  await assert.rejects(worker.read('eth_chainId', []), /HTTP 503/);
  assert.equal(first.status().counts.transient, 1);
  assert.throws(() => new DurableMesonBudget(file, {...config, maxRequests: 7}), /differs from the approved run/);
  const fakeClock = () => first.status().deadline;
  const later = new DurableMesonBudget(file, config, fakeClock);
  assert.throws(() => later.check(), MesonBudgetExhausted);
  assert.equal(later.status().remainingRequests, 5);
  assert.equal(new DurableMesonBudget(file, config, () => 1).status().clockBehind, true);
  assert.throws(() => new DurableMesonBudget(file, config, () => 1).check(), MesonBudgetPaused);
});

test('a resumed worker stops both polling and request pacing at the original UTC deadline', {timeout: 1000}, async t => {
  const file = workspace(t);
  const start = 100_000;
  const deadline = start + config.runtimeMs;
  initializeMesonBudget(file, config, start);
  let now = deadline - 50;
  t.mock.method(performance, 'now', () => now - start);
  t.mock.timers.enable({apis: ['setTimeout']});
  const budget = new DurableMesonBudget(file, config, () => now);
  const worker = new LiveMesonRpc({...limits, intervalMs: 1050}, t.signal, undefined, budget);

  const polling = assert.rejects(worker.waitForFinality(120_000), MesonBudgetExhausted);
  const pacing = assert.rejects(worker.read('eth_chainId', []), MesonBudgetExhausted);
  now = deadline;
  t.mock.timers.tick(50);
  await Promise.all([polling, pacing]);
  assert.equal(worker.snapshot().requests, 0);
  assert.equal(new DurableMesonBudget(file, config, () => now).status().totalUsed, 0);
});

test('catch-up target and capped count distinguish one stream reaching its initial finalized anchor', t => {
  const file = workspace(t);
  const small = {...config, maxRequests: 2};
  let time = 100_000;
  initializeMesonBudget(file, small, time);
  const first = new DurableMesonBudget(file, small, () => time);
  const id = first.reserve('eth_getBlockByNumber', 100);
  first.finish(id, 'ok', undefined, '0x9aa7fff');
  first.observeCheckpoint(162160037n);
  assert.equal(first.status().phase, 'catchup');
  const restored = new DurableMesonBudget(file, small, () => ++time);
  restored.observeCheckpoint(BigInt('0x9aa7fff'));
  assert.equal(restored.status().phase, 'continuous');
  assert.equal(restored.status().catchupCompleted?.checkpoint, BigInt('0x9aa7fff').toString());
  const second = restored.reserve('eth_chainId', 100);
  restored.finish(second, 'ok');
  assert.throws(() => new DurableMesonBudget(file, small, () => time).reserve('eth_chainId', 100), MesonBudgetExhausted);
  assert.deepEqual(restored.status().used, {catchup: 1, continuous: 1});
});
