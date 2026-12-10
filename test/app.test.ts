import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildApp } from '../src/app.js';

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
