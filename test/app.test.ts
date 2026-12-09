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
