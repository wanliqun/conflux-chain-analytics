import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync, writeFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import SwaggerParser from '@apidevtools/swagger-parser';
import Ajv from 'ajv';
import addFormats from 'ajv-formats';
import pg from 'pg';
import {registerCfxVerification} from '../dist/src/analytics/cfx-verification.js';
import {collectTokenWindow} from '../dist/src/crossspace/token-collection.js';
import {registerTokenWindow} from '../dist/src/crossspace/token-store.js';
import {indexMesonWindow} from '../dist/src/meson/indexing.js';
import {readMesonLedger} from '../dist/src/meson/ledger.js';
import {registerMesonWindow} from '../dist/src/meson/register.js';
import {MesonStore} from '../dist/src/meson/store.js';
import {registerPlasmaReview} from '../dist/src/oft/plasma.js';
import {storeOftWindow} from '../dist/src/oft/service.js';
import {digest} from '../dist/src/oft/window.js';

assert.equal(process.env.CCA_ISOLATED_PHASE3, '1', 'run via test/verify-phase3.sh only');
const connection = role => `postgres://analytics_${role}:local_${role}@127.0.0.1:5432/analytics`;
const owner = new pg.Pool({connectionString: connection('migrator')});
const writer = new pg.Client({connectionString: connection('indexer')});
const phase1 = 'docs/phases/01-foundation-vertical-slice/iterations';
const phase3 = 'docs/phases/03-delivery';
const unpack = path => gunzipSync(readFileSync(path)).toString();

async function crossSpace() {
  const fixed = JSON.parse(unpack(`${phase1}/03-cfx-indexing/i03-t05-mainnet-evidence.json.gz`)).fixed.db;
  for (const [table, rows, columns] of [
    ['cfx_checkpoint', fixed.checkpoints, 'first_epoch,last_epoch,scan_contract,upper_pivot_hash,upper_pivot_timestamp,next_cursor,scan_completed'],
    ['cfx_raw_event', fixed.raw, 'block_hash,log_index,epoch,tx_hash,tx_log_index,physical_timestamp,raw_log,parse_status,parse_error'],
    ['cfx_fact', fixed.facts, 'block_hash,log_index,event_name,amount_drip,source_address,destination_address,pivot_hash,event_timestamp'],
  ]) {
    await owner.query(`INSERT INTO analytics.${table} (${columns}) SELECT ${columns}
      FROM jsonb_populate_recordset(NULL::analytics.${table}, $1)`, [JSON.stringify(rows)]);
  }
  const scanned = inventory();
  assert.ok(scanned.allCompletedCfxEpochs.length > 0);
  assert.equal(scanned.cfx.effectiveSeconds, 0);
  const load = name => JSON.parse(readFileSync(`${phase1}/05-vertical-slice-acceptance/${name}.json`, 'utf8'));
  await registerCfxVerification(owner, load('core-reconciliation').review, load('prepare-evidence').prepared.dataVersion, 'Phase 1 I05');
  const token = unpack(`${phase3}/core-token.jsonl.gz`);
  assert.equal(digest(token), '317864cb2cdd40f9a71239f537beb35d1ff2bf30f2c1ab500cf125b42c327616');
  const rows = token.trim().split('\n').map(JSON.parse);
  const read = (method, params) => {
    const row = rows.find(item => item.method === method && JSON.stringify(item.params) === JSON.stringify(params));
    assert.ok(row, `missing Core evidence: ${method}`);
    return row.result;
  };
  const window = await collectTokenWindow({read}, 70683492n, 70683493n, (log, pivot) => ({
    asset: 'core:0x8413ff0697e5588e6012faf165a1e9baf4e211cf', epoch: pivot.epoch, pivotHash: pivot.hash,
    result: read('cfx_call', [{to: 'cfx:accbh92gw9wzvdxacn7tc3rb7g7tk2uv363s37tr30', data: '0x313ce567'}, log.epochNumber]),
  }));
  await registerTokenWindow(owner, window, '30d94ae2f928b18fd56ff9e7d7a6751f114a9eae11c61978674bc8cbac3c95fd', digest(token));
}

async function bridges() {
  const meson = '/tmp/meson.jsonl';
  const base = 'docs/phases/02-core-analytics-mvp/iterations/07-meson-single-asset/meson-full7-rpc.jsonl.gz';
  writeFileSync(meson, unpack(base).trimEnd() + '\n' + unpack(`${phase3}/meson-units.jsonl.gz`), {flag: 'wx'});
  await indexMesonWindow(new MesonStore(writer), readMesonLedger(meson).rpc, 'full', undefined, true);
  const reviewer = await owner.connect();
  try {
    const registered = await registerMesonWindow(reviewer, meson);
    assert.deepEqual([registered.registered, registered.usdt0Registered], [23, 23]);
    const plasma = '/tmp/plasma.jsonl';
    writeFileSync(plasma, unpack(`${phase3}/plasma-rpc.jsonl.gz`), {flag: 'wx'});
    const replay = JSON.parse(execFileSync(process.execPath, ['dist/src/oft/replay.js', plasma, '162170300', '162170426', '--proof']));
    assert.equal(replay.proof.samples.length, 2);
    await storeOftWindow(writer, replay.window);
    for (const direction of ['inbound', 'outbound']) {
      await registerPlasmaReview(reviewer, direction, '78d63dba5844cd26756b34c9b62073beb3e45b41607d701f9fa77e057ec5335f');
    }
  } finally {
    reviewer.release();
  }
}

async function checkHttp() {
  const origin = 'http://127.0.0.1:3000';
  assert.equal((await fetch(origin + '/readyz')).status, 200);
  const api = await SwaggerParser.validate(await (await fetch(origin + '/openapi.json')).json());
  const ajv = addFormats(new Ajv({strict: false}));
  async function query(name, from, to, extra = {}, expected = 'complete') {
    const path = `/v1/${name}/summary`;
    const response = await fetch(`${origin}${path}?${new URLSearchParams({from, to, ...extra})}`);
    assert.equal(response.status, 200, path);
    const result = await response.json();
    const validate = ajv.compile(api.paths[path].get.responses['200'].content['application/json'].schema);
    assert.ok(validate(result), JSON.stringify(validate.errors));
    assert.equal(result.status ?? result.combined.status, expected, path);
    console.log(path, result.status ?? result.combined.status);
    return result;
  }
  const cfx = await query('cross-space/cfx', '2026-12-08T07:56:01Z', '2026-12-08T08:00:49Z');
  assert.equal(cfx.metrics.coreToEspace.amount.raw, '50000000000000000000');
  assert.equal(cfx.metrics.espaceToCore.amount.raw, '599999580000000000000');
  const tokenRange = ['2023-05-05T06:57:12Z', '2023-05-05T06:57:14Z'];
  const tokens = await query('cross-space/tokens', ...tokenRange);
  assert.equal(tokens.assets[0].metrics.netToEspace.display, '2');
  const users = await query('cross-space/users', ...tokenRange, {}, 'unavailable');
  assert.equal(users.tokens.metrics.participants, '2');
  assert.equal(users.combined.status, 'unavailable');
  assert.equal(users.combined.metrics, null);
  const week = ['2026-12-03T00:00:00Z', '2026-12-10T00:00:00Z'];
  const pod = await query('cross-chain/meson', ...week);
  assert.deepEqual(pod.metrics.map(item => item.count), ['56', '99']);
  const stable = await query('cross-chain/meson/assets', ...week, {asset: '0xaf37e8b6c9ed7f6318979f56fc287d76c30847ff'});
  assert.deepEqual(stable.metrics.map(item => item.encodedGross.raw), ['50581176161', '56812405826']);
  assert.equal(stable.users.participants, '24');
  const oft = await query('cross-chain/usdt0', '2026-12-10T09:11:50Z', '2026-12-10T09:18:09Z');
  assert.deepEqual(oft.routes.map(route => [route.direction, route.metrics.amount.raw]), [['inbound', '499998000'], ['outbound', '500540000']]);
  const month = ['2026-11-15T00:00:00Z', '2026-12-15T00:00:00Z'];
  const asset = {asset: stable.asset.address};
  for (const [name, extra] of [['cross-space/cfx', {}], ['cross-chain/meson', {}], ['cross-chain/meson/assets', asset]]) {
    const body = await query(name, ...month, extra, 'partial');
    const coverage = body.quality.coverage ?? body.quality;
    assert.ok(coverage.gaps.length > 0);
  }
  const routes = await query('cross-chain/usdt0', ...month, {}, 'partial');
  assert.deepEqual(routes.routes.map(route => route.metrics), oft.routes.map(route => route.metrics));
  assert.ok(routes.routes.every(route => route.quality.gaps.length === 2));
  const missing = await query('cross-space/tokens', ...month, {}, 'unavailable');
  assert.equal(missing.assets, null);
  const roles = await query('cross-space/users', ...month, {}, 'unavailable');
  assert.equal(roles.cfx.status, 'partial');
  assert.equal(roles.tokens.metrics, null);
  assert.equal(roles.combined.metrics, null);
}

function inventory() {
  return JSON.parse(execFileSync(process.execPath, ['dist/src/analytics/run-inventory.js', '2026-12-15T00:00:00Z'],
    {env: {...process.env, DATABASE_URL: connection('http')}}));
}

try {
  await writer.connect();
  for (const table of ['cfx_checkpoint', 'cfx_raw_event', 'token_window', 'meson_checkpoint', 'oft_window']) {
    assert.equal((await owner.query(`SELECT 1 FROM analytics.${table} LIMIT 1`)).rowCount, 0, 'requires an empty test database');
  }
  const empty = inventory();
  assert.deepEqual(empty.allCompletedCfxEpochs, []);
  assert.equal(empty.cfx.missingOrigins, null);
  assert.equal(empty.plasma.inbound.gapSeconds, 2592000);
  await crossSpace();
  await bridges();
  const report = inventory();
  assert.ok(report.allCompletedCfxEpochs.length > 0);
  assert.equal(report.cfx.effectiveSeconds, 288);
  assert.equal(report.cfx.missingOrigins, '1');
  assert.equal(report.tokens.effectiveSeconds, 0);
  assert.equal(report.combined.gapSeconds, 2592000);
  for (const asset of Object.values(report.meson)) {
    assert.equal(asset.effectiveSeconds, 604800);
    assert.equal(asset.versions.length, 23);
  }
  for (const route of Object.values(report.plasma)) assert.equal(route.effectiveSeconds, 379);
  await checkHttp();
} finally {
  await writer.end();
  await owner.end();
}
