import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { gunzipSync } from 'node:zlib';
import { CoreRpcError, CoreUnavailable, FinalizedCore, type CoreRpcOptions, type CoreRpcFailure,
  type CoreScanPage } from '../src/confura/core.js';
import { CROSS_SPACE_TOPICS, decodeCrossSpaceLog } from '../src/crossspace/decoder.js';

import { CfxPagePreparer } from '../src/crossspace/prepare-page.js';

interface Request {
  id: number;
  method: string;
  params: unknown[];
}

const endpoint = 'https://test.invalid/custom';
const genesis = '0xf6cec5af1ee95f56038fc30589bcfeb4b960075c3c76b8a0eaa6d36e8e623b50';
const captures = new Map(gunzipSync(readFileSync('docs/research/crossspace-cfx/i01-t02-mainnet-rpc.jsonl.gz'))
  .toString().trim().split('\n').map(line => {
    const row = JSON.parse(line);
    return [JSON.parse(row.request_body).id, {
      request: JSON.parse(row.request_body), response: JSON.parse(row.response_body),
    }];
  }));
const mainnetFirst = 0x9a9b9acn;
const mainnetLast = 0x9a9ba11n;
const mainnetIds = ['window-mid1', 'window-mid2', 'window-mid3', 'window-large-exhausted'];
const actualLogs = captures.get('window-large')!.response.result.logs;

async function collect(scan: AsyncIterable<CoreScanPage>) {
  const pages: CoreScanPage[] = [];
  for await (const page of scan) pages.push(page);
  return pages;
}

function service(handle: (request: Request) => unknown, options?: CoreRpcOptions, signal?: AbortSignal) {
  const requests: Request[] = [];
  const fetcher: typeof fetch = async (input, init) => {
    assert.equal(input, endpoint);
    assert.equal(init?.method, 'POST');
    const rpc = JSON.parse(init?.body as string);
    assert.equal(rpc.jsonrpc, '2.0');
    requests.push(rpc);
    const result = handle(rpc);
    if (result instanceof Response) return result;
    return Response.json({ jsonrpc: '2.0', id: rpc.id, result });
  };
  return { requests, connect: () => FinalizedCore.connect(endpoint, fetcher, signal, options) };
}

function block(epoch: bigint, timestamp: bigint) {
  const hash = (value: bigint) => '0x' + value.toString(16).padStart(64, 'f');
  return { epochNumber: '0x' + epoch.toString(16), timestamp: '0x' + timestamp.toString(16),
    hash: epoch === 0n ? genesis : hash(epoch), parentHash: epoch <= 1n ? genesis : hash(epoch - 1n) };
}

function coreResult(rpc: Request, last: bigint, times: (epoch: bigint) => bigint): unknown {
  if (rpc.method === 'cfx_getStatus') return captures.get('core-status')!.response.result;
  if (rpc.method === 'cfx_epochNumber') {
    assert.deepEqual(rpc.params, ['latest_finalized']);
    return '0x' + last.toString(16);
  }
  assert.equal(rpc.method, 'cfx_getBlockByEpochNumber');
  assert.equal(rpc.params[1], false);
  const epoch = BigInt(rpc.params[0] as string);
  assert.ok(epoch <= last);
  return block(epoch, times(epoch));
}

test('replays the captured ScanLogs pages, preserves cursors and reuses pivots across page boundaries', async () => {
  let index = 0;
  const fixture = service(rpc => {
    if (rpc.method !== 'cfx_scanLogs') {
      // These timestamps are synthetic for epochs without an archived pivot.
      return coreResult(rpc, mainnetLast, epoch => epoch + 20n);
    }
    const captured = captures.get(mainnetIds[index++])!;
    const params = structuredClone(captured.request.params);
    params[0].limit = 17; // the final empty page was captured with limit=64.
    assert.deepEqual(rpc.params, params);
    return captured.response.result;
  });
  const core = await fixture.connect();
  const pages = await collect(core.scan(mainnetFirst, mainnetLast, 17));
  const preparer = new CfxPagePreparer(core);
  const events = [];
  for (const page of pages) events.push(...(await preparer.prepare(page)).events);
  assert.deepEqual(pages.map(page => page.logs.length), [17, 17, 7, 0]);
  assert.deepEqual(pages.flatMap(page => page.logs), actualLogs);
  const facts = events.filter(event => event.state === 'resolved');
  assert.deepEqual(facts.map(event => event.fact.pivot.timestamp), [mainnetFirst + 20n, mainnetLast + 20n]);
  assert.deepEqual(fixture.requests.filter(rpc => rpc.method === 'cfx_getBlockByEpochNumber').map(rpc => rpc.params[0]),
    ['0x0', '0x9a9ba11', '0x9a9ba11', '0x9a9b9ac']);
});

test('shares a fact pivot across pages and skips raw-only and unresolved epochs', async () => {
  const coreService = service(rpc => coreResult(rpc, mainnetLast, epoch => epoch));
  const core = await coreService.connect();
  const preparer = new CfxPagePreparer(core);
  const positive = actualLogs[2];
  const context = { contract: core.scanContract(mainnetFirst, mainnetLast, 17), previousCursor: null };
  const upperPivot = {epoch: mainnetLast, hash: genesis, parentHash: genesis, timestamp: mainnetLast};
  for (const logIndex of ['0x2', '0x3']) {
    const raw = { ...positive, logIndex };
    const [event] = (await preparer.prepare({ logs: [raw], upperPivot, ...context })).events;
    assert.equal(event.state, 'resolved');
  }
  const [unresolved] = (await preparer.prepare({
    logs: [{ ...positive, epochNumber: '0x9a9b9ad', data: '0x01' }], upperPivot, ...context,
  })).events;
  assert.equal(unresolved.state, 'unresolved');
  assert.deepEqual(coreService.requests.filter(rpc => rpc.method === 'cfx_getBlockByEpochNumber').map(rpc => rpc.params[0]),
    ['0x0', '0x9a9b9ac']);
});

test('carries raw Create and Outcome payloads through the page without business ABI validation', async () => {
  const captured = captures.get('small-3')!.response.result;
  const logs = [
    { ...captured.logs[0], topics: [CROSS_SPACE_TOPICS.create], data: '0x01' },
    { ...captured.logs[1], topics: [CROSS_SPACE_TOPICS.outcome], data: '0x01' },
    captured.logs[2],
  ];
  const pages = [{ ...captured, logs }, { logs: [] }];
  const fixture = service(rpc => rpc.method === 'cfx_scanLogs' ? pages.shift()
    : coreResult(rpc, mainnetFirst, epoch => epoch));
  const [page] = await collect((await fixture.connect()).scan(mainnetFirst, mainnetFirst, 3));
  assert.deepEqual(page.logs, logs);
  assert.deepEqual(page.logs.flatMap(log => decodeCrossSpaceLog(log)?.name ?? []), ['Withdraw']);
});

test('resumes after the saved cursor and rejects a range beyond finalized', async () => {
  const saved = captures.get('window-mid1')!.response.result.nextCursor;
  const fixture = service(rpc => {
    if (rpc.method !== 'cfx_scanLogs') return coreResult(rpc, mainnetLast, epoch => epoch);
    assert.deepEqual(rpc.params, captures.get('window-mid2')!.request.params);
    return captures.get('window-mid2')!.response.result;
  });
  const core = await fixture.connect();
  await assert.rejects(core.scan(mainnetFirst, mainnetLast + 1n, 17).next(), /outside finalized/);
  const upper = block(mainnetLast, mainnetLast);
  const resume = {cursor: saved, contract: core.scanContract(mainnetFirst, mainnetLast, 17),
    upperPivotHash: upper.hash, upperPivotTimestamp: mainnetLast};
  await assert.rejects(core.scan(mainnetFirst, mainnetLast, 17, { ...resume, upperPivotHash: genesis }).next(), /upper pivot changed/);
  await assert.rejects(core.scan(mainnetFirst, mainnetLast, 18, resume).next(), /contract changed/);
  const resumed = await core.scan(mainnetFirst, mainnetLast, 17, resume).next();
  assert.equal(resumed.value!.logs.length, 17);
  assert.equal(fixture.requests.filter(rpc => rpc.method === 'cfx_scanLogs').length, 1);
});

test('short and full last pages require an explicit empty page', async () => {
  for (const [id, limit, first, last] of [
    ['empty-scan', 1, mainnetFirst + 1n, mainnetFirst + 1n],
    ['small-3', 3, mainnetFirst, mainnetFirst],
    ['window-large', 64, mainnetFirst, mainnetLast],
  ] as const) {
    const results = [captures.get(id)!.response.result, { logs: [] }];
    const fixture = service(rpc => rpc.method === 'cfx_scanLogs' ? results.shift() : coreResult(rpc, mainnetLast, epoch => epoch));
    const pages = await collect((await fixture.connect()).scan(first, last, limit));
    assert.deepEqual(pages.map(page => page.logs.length), id === 'empty-scan' ? [0] : [id === 'small-3' ? 3 : 41, 0]);
  }
});

test('rejects missing, stalled, regressing, malformed and contradictory cursors', async () => {
  const first = captures.get('window-mid1')!.response.result;
  const second = captures.get('window-mid2')!.response.result;
  for (const [page, error] of [
    [{ logs: second.logs }, /cursor/],
    [{ ...second, nextCursor: first.nextCursor }, /did not advance/],
    [{ ...second, nextCursor: { ...first.nextCursor, blockNumber: '0x1' } }, /did not advance/],
    [{ ...second, nextCursor: { ...second.nextCursor, blockNumber: '0x00' } }, /cursor block/],
    [{ ...second, nextCursor: { ...second.nextCursor, logIndex: '0x99' } }, /does not match/],
    [{ logs: [], nextCursor: second.nextCursor }, /empty scan page/],
  ] as const) {
    const pages = [first, page];
    const fixture = service(rpc => rpc.method === 'cfx_scanLogs' ? pages.shift() : coreResult(rpc, mainnetLast, epoch => epoch));
    const scan = (await fixture.connect()).scan(mainnetFirst, mainnetLast, 17);
    await scan.next();
    await assert.rejects(scan.next(), error);
  }
});

test('rejects duplicate positions, out-of-range logs and a changed terminal pivot', async () => {
  for (const [logs, error] of [
    [[actualLogs[0], actualLogs[0]], /duplicate scan log/],
    [[{ ...actualLogs[0], epochNumber: '0x1' }], /outside forward range/],
  ] as const) {
    const fixture = service(rpc => rpc.method === 'cfx_scanLogs'
      ? { logs, nextCursor: { blockNumber: '0x1', logIndex: '0x0' } }
      : coreResult(rpc, mainnetLast, epoch => epoch));
    await assert.rejects((await fixture.connect()).scan(mainnetFirst, mainnetLast, 17).next(), error);
  }
  let reads = 0;
  const fixture = service(rpc => {
    if (rpc.method === 'cfx_scanLogs') return { logs: [] };
    if (rpc.params[0] === '0x9a9ba11' && ++reads === 2) {
      return { ...block(mainnetLast, mainnetLast), hash: genesis };
    }
    return coreResult(rpc, mainnetLast, epoch => epoch);
  });
  await assert.rejects((await fixture.connect()).scan(mainnetFirst, mainnetLast, 17).next(), /upper pivot changed/);
});

test('locates the first equal timestamps across midnight and proves an empty enclosed epoch range', async () => {
  const midnight = 1_796_774_400n;
  const times = [0n, midnight - 2n, midnight - 1n, midnight, midnight, midnight + 2n, midnight + 2n, midnight + 5n];
  let scanCalls = 0;
  const nonPivotLog = { ...actualLogs[2], epochNumber: '0x3', blockTimestamp: '0x' + (midnight - 1n).toString(16) };
  const fixture = service(rpc => {
    if (rpc.method !== 'cfx_scanLogs') return coreResult(rpc, 7n, epoch => times[Number(epoch)]);
    return scanCalls++ === 0
      ? { logs: [nonPivotLog], nextCursor: {blockNumber: '0x1', logIndex: nonPivotLog.logIndex} }
      : { logs: [] };
  });
  const core = await fixture.connect();
  const daily = await core.utcBounds(1n, 7n, midnight, midnight + 2n);
  assert.equal(daily.kind, 'bounded');
  assert.deepEqual([daily.beforeFrom?.epoch, daily.from.epoch, daily.beforeTo?.epoch, daily.to.epoch], [2n, 3n, 4n, 5n]);
  assert.notEqual(new Date(Number(daily.beforeFrom!.timestamp) * 1_000).getUTCDate(), new Date(Number(daily.from.timestamp) * 1_000).getUTCDate());
  const [page] = await collect(core.scan(daily.from.epoch, daily.to.epoch - 1n, 1));
  const [event] = (await new CfxPagePreparer(core).prepare(page)).events;
  assert.equal(event.state, 'resolved');
  assert.equal(event.fact.pivot.timestamp, midnight);
  assert.equal(BigInt(event.raw.blockTimestamp!), midnight - 1n);
  const empty = await core.utcBounds(1n, 7n, midnight + 3n, midnight + 5n);
  assert.equal(empty.kind, 'bounded');
  assert.equal(empty.from.epoch, empty.to.epoch);
  assert.deepEqual(await core.utcBounds(4n, 7n, midnight, midnight + 2n), {kind: 'left-bound-insufficient'});
  assert.deepEqual(await core.utcBounds(1n, 7n, midnight, midnight + 6n), {kind: 'finalized-upper-insufficient'});
});

test('rejects a detached boundary and validates the endpoint network', async () => {
  const fixture = service(rpc => rpc.params[0] === '0x3'
    ? { ...block(3n, 3n), parentHash: genesis }
    : coreResult(rpc, 5n, epoch => epoch));
  await assert.rejects((await fixture.connect()).utcBounds(0n, 5n, 3n, 4n), /inconsistent finalized pivot boundary/);
  await assert.rejects(service(() => ({chainId: '0x1', networkId: '0x1'})).connect(), /not Core mainnet/);
  await assert.rejects(FinalizedCore.connect('file:///tmp/confura'), /endpoint protocol/);
});

test('retries transient errors with the same RPC request, capped at three attempts', async () => {
  let attempt = 0;
  const fixture = service(rpc => {
    if (rpc.method === 'cfx_getStatus') {
      if (++attempt === 1) throw new TypeError('transport disconnected');
      if (attempt === 2) return new Response('', {status: 503});
    }
    return coreResult(rpc, 5n, epoch => epoch);
  });
  assert.equal((await fixture.connect()).finalizedEpoch, 5n);
  assert.deepEqual(fixture.requests.slice(0, 3), Array(3).fill(fixture.requests[0]));
  const unavailable = service(() => new Response('', {status: 503}));
  await assert.rejects(unavailable.connect(), /HTTP 503/);
  assert.equal(unavailable.requests.length, 3);
});

function rpcError(request: Request, code: number, message: string, data?: unknown, status = 200) {
  return Response.json({jsonrpc: '2.0', id: request.id, error: {code, message, data}},
    {status, headers: {'x-request-id': 'edge-fixture-01'}});
}

test('recovers from HTTP 200 getStatus Internal error and exhausts persistent errors as unavailable', async () => {
  const failures: {details: CoreRpcFailure; retry: boolean}[] = [];
  const options: CoreRpcOptions = {onFailure: (details, retry) => failures.push({details, retry})};
  let firstStatus = true;
  const recovered = service(request => {
    if (request.method === 'cfx_getStatus' && firstStatus) {
      firstStatus = false;
      return rpcError(request, -32603, 'Internal error');
    }
    return coreResult(request, 5n, epoch => epoch);
  }, options);
  assert.equal((await recovered.connect()).finalizedEpoch, 5n);
  assert.deepEqual(recovered.requests[0], recovered.requests[1]);
  const starts: number[] = [];
  const persistent = service(request => {
    starts.push(performance.now());
    return rpcError(request, -32603, 'Internal error');
  }, options);
  await assert.rejects(persistent.connect(), error => error instanceof CoreUnavailable &&
    error.code === -32603 && error.details.attempt === 3);
  assert.deepEqual(persistent.requests, Array(3).fill(persistent.requests[0]));
  assert.ok(starts[1] - starts[0] >= 950);
  assert.ok(starts[2] - starts[1] >= 1950);
  assert.deepEqual(failures.map(({details, retry}) => [details.category, details.httpStatus, details.code, retry]),
    [['transient', 200, -32603, true], ['transient', 200, -32603, true],
      ['transient', 200, -32603, true], ['transient', 200, -32603, false]]);
});

test('recovers from the ScanLogs latest_state error with the same cursor and redacts diagnostics', async () => {
  const failures: CoreRpcFailure[] = [];
  const scans: Request[] = [];
  const fixture = service(request => {
    if (request.method !== 'cfx_scanLogs') return coreResult(request, mainnetLast, epoch => epoch);
    scans.push(request);
    if (scans.length === 1) return captures.get('window-mid1')!.response.result;
    if (scans.length === 2) return rpcError(request, -32000, 'failed to resolve epoch tag latest_state: Internal error',
      {reason: 'https://internal.invalid/private?token=secret-value token=abc123 ' + 'x'.repeat(650), token: 'nested-secret'});
    return {logs: []};
  }, {onFailure: details => failures.push(details)});
  const pages = await collect((await fixture.connect()).scan(mainnetFirst, mainnetLast, 17));
  assert.deepEqual(pages.map(page => page.logs.length), [17, 0]);
  assert.deepEqual(scans[1], scans[2]);
  const [failure] = failures;
  assert.equal(failure.method, 'cfx_scanLogs');
  assert.equal(failure.id, scans[1].id);
  assert.equal(failure.attempt, 1);
  assert.equal(failure.httpStatus, 200);
  assert.equal(failure.code, -32000);
  assert.deepEqual(failure.params, scans[1].params);
  assert.deepEqual(failure.cursor, pages[0].nextCursor);
  assert.deepEqual(failure.correlationIds, {'x-request-id': 'edge-fixture-01'});
  assert.ok(failure.elapsedMs >= 0);
  assert.equal(failure.category, 'transient');
  assert.equal(failure.message, 'failed to resolve epoch tag latest_state: Internal error');
  assert.ok(failure.data && failure.data.length <= 512);
  assert.match(failure.data, /\[url\]/);
  assert.match(failure.data, /\[redacted\]/);
  assert.doesNotMatch(JSON.stringify(failure), /internal\.invalid|secret-value|abc123|nested-secret/);
});

test('does not retry limits, permanent parameters, or server-reported canonical conflicts', async () => {
  for (const [category, reply] of [
    ['rate-limit', () => new Response('', {status: 429})],
    ['rate-limit', (request: Request) => rpcError(request, -32005, 'Internal error')],
    ['rate-limit', (request: Request) => rpcError(request, -32000, 'request rate exceeded: Internal error')],
    ['rate-limit', (request: Request) => rpcError(request, -32005, 'request rate exceeded', undefined, 503)],
    ['permanent', (request: Request) => rpcError(request, -32602, 'Invalid params')],
    ['permanent', (request: Request) => rpcError(request, -32000, 'invalid scan logs params: Internal error')],
    ['permanent', (request: Request) => rpcError(request, -32000, 'invalid filter: this query results in too many logs')],
    ['canonical', (request: Request) => rpcError(request, -32000, 'inconsistent canonical views: Internal error')],
  ] as const) {
    const fixture = service(reply);
    await assert.rejects(fixture.connect(), error => error instanceof CoreRpcError && error.details.category === category);
    assert.equal(fixture.requests.length, 1);
  }
});

test('counts each attempted dispatch and propagates a budget refusal without sending again', async () => {
  const charges: [number, number][] = [];
  const budget = new Error('approved RPC budget exhausted');
  const fixture = service(request => rpcError(request, -32603, 'Internal error'), {
    beforeAttempt(request) {
      if (charges.length >= 2) throw budget;
      charges.push([request.id, request.attempt]);
    },
  });
  await assert.rejects(fixture.connect(), error => error === budget);
  assert.deepEqual(charges, [[fixture.requests[0].id, 1], [fixture.requests[0].id, 2]]);
  assert.deepEqual(fixture.requests, Array(2).fill(fixture.requests[0]));
});

test('an unknown server error still pauses after one probe', async () => {
  const fixture = service(request => rpcError(request, -32000, 'Unclassified backend failure'));
  await assert.rejects(fixture.connect(), error => error instanceof CoreRpcError && !(error instanceof CoreUnavailable) &&
    error.details.category === 'unknown' && error.details.attempt === 2);
  assert.deepEqual(fixture.requests, Array(2).fill(fixture.requests[0]));
});

test('the run deadline aborts the retry backoff without charging or dispatching again', async () => {
  const stop = new AbortController();
  const charges: number[] = [];
  const fixture = service(request => rpcError(request, -32603, 'Internal error'), {
    beforeAttempt: attempt => { charges.push(attempt.attempt); },
    onFailure: () => { setTimeout(() => stop.abort(), 20); },
  }, stop.signal);
  await assert.rejects(fixture.connect(), {name: 'AbortError'});
  assert.deepEqual(charges, [1]);
  assert.equal(fixture.requests.length, 1);
});

test('preserves JSON-RPC cursor errors and rejects malformed envelopes without retries', async () => {
  const fixture = service(rpc => rpc.method === 'cfx_scanLogs'
    ? rpcError(rpc, -32000, 'invalid scan logs cursor: Internal error')
    : coreResult(rpc, mainnetLast, epoch => epoch));
  await assert.rejects((await fixture.connect()).scan(mainnetFirst, mainnetLast, 17).next(),
    error => error instanceof CoreRpcError && error.code === -32000 && error.details.category === 'cursor');
  assert.equal(fixture.requests.filter(rpc => rpc.method === 'cfx_scanLogs').length, 1);
  for (const result of [
    () => new Response('{'),
    (rpc: Request) => Response.json({jsonrpc: '2.0', id: rpc.id + 1, result: {}}),
    (rpc: Request) => Response.json({jsonrpc: '2.0', id: rpc.id, result: {}, error: {code: -1, message: 'ambiguous'}}),
  ]) {
    const malformed = service(result);
    await assert.rejects(malformed.connect(), /invalid/);
    assert.equal(malformed.requests.length, 1);
  }
});
