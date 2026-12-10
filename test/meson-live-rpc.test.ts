import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { LiveMesonRpc, MesonRequestTimeout, MesonRunLimit, requestMeson, SegmentWitness, replayWitness } from '../src/meson/live-rpc.js';

import { checkMesonColdStart } from '../src/meson/live.js';

const query = {method: 'eth_chainId' as const, params: []};

async function server() {
  const mock = createServer((req, res) => {
    req.on('data', () => undefined);
    req.on('end', () => {
      const id = 1;
      if (req.url === '/body') { res.writeHead(200); res.write('{"jsonrpc":'); }
      if (req.url === '/large') res.end('1'.repeat(4 * 1024 * 1024 + 1));
      if (req.url === '/limit') { res.statusCode = 429; res.end(); }
      if (req.url === '/rpc-limit') res.end(JSON.stringify({jsonrpc: '2.0', id, error: {code: -32005, message: 'busy'}}));
      if (req.url === '/success') res.end(JSON.stringify({jsonrpc: '2.0', id, result: '0x406'}));
    });
  });
  const sockets = new Set();
  mock.on('connection', socket => {sockets.add(socket); socket.once('close', () => sockets.delete(socket));});
  mock.listen(0, '127.0.0.1');
  await once(mock, 'listening');
  const address = mock.address();
  assert.ok(address && typeof address === 'object');
  return {url: `http://127.0.0.1:${address.port}`, connected: () => sockets.size, close: () => {mock.closeAllConnections(); mock.close();}};
}

test('eight-second deadline includes delayed headers and a stalled response body and destroys both sockets', async () => {
  const mock = await server();
  try {
    const durations = await Promise.all((['headers', 'body'] as const).map(async phase => {
      let elapsed = 0;
      await assert.rejects(requestMeson(new URL(`/${phase}`, mock.url), 1, query, 8000), error => {
        assert.ok(error instanceof MesonRequestTimeout);
        assert.equal(error.phase, phase);
        elapsed = error.observedMs;
        assert.ok(elapsed >= 7950 && elapsed < 11_000, `${phase} elapsed ${elapsed}`);
        return true;
      });
      return [phase, elapsed];
    }));
    await delay(50);
    assert.equal(mock.connected(), 0);
    console.log(JSON.stringify({rpcDeadlineMs: durations}));
  } finally {mock.close();}
});

test('abort destroys a stalled body and the calling process exits after an unfinished response', async () => {
  const mock = await server();
  try {
    const controller = new AbortController();
    const call = requestMeson(new URL('/body', mock.url), 1, query, 8000, controller.signal);
    const check = assert.rejects(call, {message: 'test stop'});
    await delay(100);
    controller.abort(new Error('test stop'));
    await check;
    const source = new URL('../src/meson/live-rpc.js', import.meta.url).href;
    const program = `import {requestMeson} from ${JSON.stringify(source)};
      try {await requestMeson(new URL(${JSON.stringify(`${mock.url}/body`)}),1,{method:'eth_chainId',params:[]},75);}
      catch(e){if(e.phase!=='body')process.exitCode=1;}`;
    const child = spawn(process.execPath, ['--input-type=module', '-e', program], {stdio: 'ignore'});
    const timer = setTimeout(() => child.kill('SIGKILL'), 2500);
    try { assert.deepEqual(await once(child, 'exit'), [0, null]); } finally { clearTimeout(timer); }
  } finally {mock.close();}
});

test('a deliberately stalled JS scheduler cannot turn a late payload into a success', async () => {
  const mock = await server();
  try {
    const result = requestMeson(new URL('/success', mock.url), 1, query, 20);
    const check = assert.rejects(result, MesonRequestTimeout);
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
    await check;
  } finally {mock.close();}
});

test('oversize results, approved run limits, and HTTP/RPC rate limits stop without consuming new requests', async () => {
  const mock = await server();
  try {
    await assert.rejects(requestMeson(new URL('/large', mock.url), 1, query, 2000), /response size limit/);
    const limits = {requests: 1, timeoutMs: 100, maxRuntimeMs: 2000, intervalMs: 1};
    const limited = new LiveMesonRpc(limits, undefined, new URL('/success', mock.url));
    assert.equal(await limited.read('eth_chainId', []), '0x406');
    await assert.rejects(limited.read('eth_chainId', []), MesonRunLimit);
    assert.equal(limited.snapshot().requests, 1);
    for (const path of ['/limit', '/rpc-limit']) {
      const rpc = new LiveMesonRpc({...limits, requests: 10}, undefined, new URL(path, mock.url));
      await assert.rejects(rpc.read('eth_chainId', []), /429|-32005/);
      await assert.rejects(rpc.read('eth_chainId', []), /paused/);
      assert.equal(rpc.snapshot().requests, 1);
    }
  } finally {mock.close();}
});

test('finality polling respects the poll interval and the remaining session budget', {timeout: 1000}, async t => {
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  t.mock.timers.enable({apis: ['setTimeout']});
  const rpc = new LiveMesonRpc({requests: 10, timeoutMs: 100, maxRuntimeMs: 10_000, intervalMs: 1}, t.signal);

  const nextPoll = rpc.waitForFinality(1000);
  now = 1000;
  t.mock.timers.tick(1000);
  await nextPoll;

  const deadline = assert.rejects(rpc.waitForFinality(3_600_000), MesonRunLimit);
  now = 10_000;
  t.mock.timers.tick(9000);
  await deadline;
  assert.equal(rpc.snapshot().requests, 0);
});

test('an abort interrupts finality polling', async () => {
  const stop = new AbortController();
  const rpc = new LiveMesonRpc({requests: 10, timeoutMs: 100, maxRuntimeMs: 10_000, intervalMs: 1}, stop.signal);
  const interrupted = assert.rejects(rpc.waitForFinality(1000), {code: 'ABORT_ERR'});
  stop.abort();
  await interrupted;
});

test('segment witness reuse is local, deterministic after JSONB key ordering, and capped', async () => {
  let calls = 0;
  const rpc = new SegmentWitness({async read<T>() {calls++; return '0x406' as T;}});
  assert.equal(await rpc.read('eth_chainId', []), '0x406');
  assert.equal(await rpc.read('eth_chainId', []), '0x406');
  assert.equal(calls, 1);
  await rpc.read('eth_getLogs', [{toBlock: '0x2', fromBlock: '0x1'}]);
  assert.equal(await replayWitness(rpc.records).read('eth_getLogs', [{fromBlock: '0x1', toBlock: '0x2'}]), '0x406');
  for (let i = 0; i < 1022; i++) await rpc.read('eth_getBlockByNumber', [`0x${i.toString(16)}`, false]);
  await assert.rejects(rpc.read('eth_getBlockByNumber', ['0xffffff', false]), /evidence limit/);
  assert.equal(rpc.records.length, 1024);
});

test('a cold stream can open coverage only at the first block of its UTC second', () => {
  const prior = {number:'0x1', hash:'a', timestamp:'0x42', parentHash:'z', transactions:[]};
  const lower = {number:'0x2', hash:'b', timestamp:'0x43', parentHash:'a', transactions:[]};
  checkMesonColdStart(prior, lower);
  assert.throws(() => checkMesonColdStart(prior, {...lower, timestamp:prior.timestamp}), /first covered second/);
  assert.throws(() => checkMesonColdStart(prior, {...lower, parentHash:'wrong'}), /linked predecessor/);
});
