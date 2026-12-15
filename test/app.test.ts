import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildApp } from '../src/app.js';

test('real HTTP failures emit one safe error record each, not raw request or database details', async context => {
  const secret = 'private-test-value';
  const fail = async () => { throw new Error(`postgres://user:${secret}@localhost/db`); };
  const app = buildApp(fail, {
    analytics: {summary: fail},
    tokens: {summary: async () => ({amount: 1n})},
  });
  context.after(() => app.close());
  const stderr = context.mock.method(console, 'error', () => {});
  const base = await app.listen({host: '127.0.0.1', port: 0});
  const query = '?from=2026-12-08T00:00:00Z&to=2026-12-08T00:00:01Z';
  const headers = {authorization: `Bearer ${secret}`, 'request-id': secret};
  for (const [path, status] of [
    ['/healthz', 200], ['/v1/cross-space/cfx/summary', 400],
    [`/readyz?key=${secret}`, 503], [`/v1/cross-space/cfx/summary${query}`, 503],
    [`/v1/cross-space/users/summary${query}`, 503], [`/v1/cross-space/tokens/summary${query}`, 500],
  ] as const) {
    const response = await fetch(base + path, {headers});
    assert.equal(response.status, status);
    assert.ok(!(await response.text()).includes(secret));
  }
  const logs = stderr.mock.calls.map(call => {
    assert.equal(call.arguments.length, 1);
    const [line] = call.arguments;
    assert.ok(!line.includes(secret));
    const {requestId, ...record} = JSON.parse(line);
    assert.match(requestId, /^req-[0-9a-z]+$/);
    return record;
  });
  assert.deepEqual(logs, [
    {route: '/readyz', status: 503, reason: 'database_unavailable'},
    {route: '/v1/cross-space/cfx/summary', status: 503, reason: 'query_failed'},
    {route: '/v1/cross-space/users/summary', status: 503, reason: 'service_unconfigured'},
    {route: '/v1/cross-space/tokens/summary', status: 500, reason: 'internal_error'},
  ]);
});

test('reports live and ready when PostgreSQL is reachable', async (t) => {
  const app = buildApp(async () => {});
  t.after(() => app.close());

  const health = await app.inject('/healthz');
  const readiness = await app.inject('/readyz');
  assert.equal(health.statusCode, 200);
  assert.deepEqual(health.json(), { status: 'ok' });
  assert.equal(readiness.statusCode, 200);
  assert.deepEqual(readiness.json(), { status: 'ready' });
});

test('keeps liveness separate from database readiness', async (t) => {
  const app = buildApp(async () => { throw new Error('database unavailable'); });
  t.after(() => app.close());

  assert.equal((await app.inject('/healthz')).statusCode, 200);
  const readiness = await app.inject('/readyz');
  assert.equal(readiness.statusCode, 503);
  assert.deepEqual(readiness.json(), { status: 'unavailable' });
});

test('serves the OpenAPI contract and adapts analytics errors at the HTTP boundary', async (t) => {
  const app = buildApp(async () => {}, {
    analytics: {summary: async query => ({requested: query, status: 'unavailable' as const, quality: {}, metrics: null, daily: null, samples: []})},
  });
  t.after(() => app.close());

  const openapi = await app.inject('/openapi.json');
  assert.equal(openapi.statusCode, 200);
  assert.equal(openapi.json().openapi, '3.0.3');
  assert.equal(openapi.json().paths['/v1/cross-space/cfx/summary'].get.operationId, 'getCrossSpaceCfxSummary');

  const result = await app.inject('/v1/cross-space/cfx/summary?from=2026-12-08T00:00:00Z&to=2026-12-08T00:00:01Z');
  assert.equal(result.statusCode, 200);
  assert.equal(result.json().status, 'unavailable');
  assert.equal((await app.inject('/v1/cross-space/cfx/summary?from=2026-12-08T00:00:02Z&to=2026-12-08T00:00:01Z')).statusCode, 400);
  assert.equal((await app.inject('/v1/cross-space/cfx/summary?from=2026-12-08T00:00:00Z&to=2026-01-08T00:00:00Z')).statusCode, 400);
  assert.equal((await app.inject('/v1/cross-space/cfx/summary?from=2026-12-08T00:00:00Z')).statusCode, 400);
});
