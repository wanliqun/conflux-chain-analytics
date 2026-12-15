import assert from 'node:assert/strict';

const origin = 'http://127.0.0.1:3000';
async function get(path) {
  const response = await fetch(origin + path, {signal: AbortSignal.timeout(5000)});
  assert.equal(response.status, 200, path);
  return response.json();
}
await get('/healthz');
await get('/readyz');
const api = await get('/openapi.json');
async function query(route, status, extra = {}) {
  const path = `/v1/${route}/summary`;
  assert.ok(api.paths[path].get.operationId);
  const params = new URLSearchParams({from: '2026-12-03T00:00:00Z', to: '2026-12-10T00:00:00Z', ...extra});
  const body = await get(`${path}?${params}`);
  assert.equal(body.status ?? body.combined.status, status, path);
  console.log(path, status);
  return body;
}
assert.equal((await query('cross-space/cfx', 'unavailable')).metrics, null);
assert.equal((await query('cross-space/tokens', 'unavailable')).assets, null);
assert.equal((await query('cross-space/users', 'unavailable')).combined.metrics, null);
const pod = await query('cross-chain/meson', 'complete');
assert.deepEqual(pod.metrics.map(item => item.count), ['56', '99']);
const assets = await query('cross-chain/meson/assets', 'complete', {asset: '0xaf37e8b6c9ed7f6318979f56fc287d76c30847ff'});
assert.deepEqual(assets.metrics.map(item => item.encodedGross.raw), ['50581176161', '56812405826']);
assert.equal(assets.users.participants, '24');
const oft = await query('cross-chain/usdt0', 'complete', {from: '2026-12-10T09:11:50Z', to: '2026-12-10T09:18:09Z'});
assert.deepEqual(oft.routes.map(route => [route.direction, route.metrics.amount.raw]), [['inbound', '499998000'], ['outbound', '500540000']]);
