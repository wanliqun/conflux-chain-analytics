import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { after, test } from 'node:test';
import { gunzipSync } from 'node:zlib';
import pg from 'pg';
import { readSnapshot } from '../dist/src/analytics/snapshot.js';
import { CfxAnalyticsService } from '../dist/src/analytics/cfx-service.js';
import { verifyCfxSegment } from '../dist/src/analytics/cfx-auto-review.js';
import {
  prepareCfxVerification, registerCfxVerification, snapshotCfxVerification, stableCfxReviewKind,
} from '../dist/src/analytics/cfx-verification.js';

const dsn = role => `postgres://analytics_${role}:local_${role}@postgres:5432/analytics`;
const pool = role => new pg.Pool({connectionString: dsn(role)});
const migrator = pool('migrator');
const reader = pool('http');
const indexer = pool('indexer');
after(() => Promise.all([reader.end(), indexer.end(), migrator.end()]));
const analytics = new CfxAnalyticsService(reader, () => Date.parse('2026-12-10T00:00:00Z'));
const fixture = JSON.parse(gunzipSync(readFileSync('test/i03-t05-mainnet-evidence.json.gz'))).fixed.db;
const oracle = JSON.parse(readFileSync('test/i01-cfx-expected.json', 'utf8')).statistics;
const boundary = JSON.parse(readFileSync('test/i03-mainnet-utc.json', 'utf8')).utcBounds;
const hex = value => '0x' + BigInt(value).toString(16);
const hash = value => '0x' + BigInt(value).toString(16).padStart(64, '0');
const utc = value => new Date(Number(value) * 1000).toISOString().replace('.000', '');
const timestamp = text => BigInt(Date.parse(text) / 1000);
const maximum = (1n << 256n) - 1n;

function pivot(input) {
  return input && {...input, epoch: BigInt(input.epoch).toString(), timestamp: BigInt(input.timestamp).toString()};
}

const historical = {
  utcFrom: '1796716561', utcTo: '1796716849',
  lower: {at: pivot(boundary.from), previous: pivot(boundary.beforeFrom)},
  upper: {at: pivot(boundary.to), previous: pivot(boundary.beforeTo)},
};
const historicalQuery = {from: utc(historical.utcFrom), to: utc(historical.utcTo)};

async function reset() {
  await migrator.query('TRUNCATE analytics.cfx_fact, analytics.cfx_raw_event, analytics.cfx_checkpoint, analytics.cfx_verification');
}

async function saveRaw(raw) {
  await migrator.query(`
    INSERT INTO analytics.cfx_raw_event
      (block_hash, log_index, epoch, tx_hash, tx_log_index, physical_timestamp, raw_log, parse_status, parse_error)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
  `, [raw.block_hash, raw.log_index, raw.epoch, raw.tx_hash, raw.tx_log_index, raw.physical_timestamp,
    raw.raw_log, raw.parse_status, raw.parse_error]);
}

async function saveFact(fact) {
  await migrator.query(`
    INSERT INTO analytics.cfx_fact
      (block_hash, log_index, event_name, amount_drip, source_address, destination_address, pivot_hash, event_timestamp)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
  `, [fact.block_hash, fact.log_index, fact.event_name, fact.amount_drip, fact.source_address,
    fact.destination_address, fact.pivot_hash, fact.event_timestamp]);
}

async function checkpoint(row) {
  await migrator.query(`
    INSERT INTO analytics.cfx_checkpoint
      (first_epoch, last_epoch, scan_contract, upper_pivot_hash, upper_pivot_timestamp, next_cursor, scan_completed)
    VALUES ($1,$2,$3,$4,$5,$6,$7)
  `, [row.first_epoch, row.last_epoch, row.scan_contract, row.upper_pivot_hash, row.upper_pivot_timestamp,
    row.next_cursor, row.scan_completed]);
}

async function fixed() {
  for (const row of fixture.checkpoints) await checkpoint(row);
  for (const row of fixture.raw) await saveRaw(row);
  for (const row of fixture.facts) await saveFact(row);
}

async function approved(input, reference = 'test-only: isolated PostgreSQL fixture') {
  const prepared = await prepareCfxVerification(reader, input);
  return registerCfxVerification(migrator, input, prepared.dataVersion, reference);
}

const midnight = timestamp('2026-12-09T00:00:00Z');
const start = 162150100n;
const pattern = [midnight - 1n, midnight, midnight, midnight + 2n, midnight + 6n, midnight + 86400n, midnight + 86401n];
function simulatedPivot(epoch) {
  return {epoch: epoch.toString(), hash: hash(epoch), parentHash: hash(epoch - 1n),
    timestamp: pattern[Number(epoch - start + 1n)].toString()};
}

function proof(from, to) {
  const firstEpoch = start - 1n + BigInt(pattern.findIndex(ts => ts >= from));
  const endEpoch = start - 1n + BigInt(pattern.findIndex(ts => ts >= to));
  const bound = epoch => ({at: simulatedPivot(epoch), previous: simulatedPivot(epoch - 1n)});
  return {utcFrom: from.toString(), utcTo: to.toString(), lower: bound(firstEpoch), upper: bound(endEpoch)};
}

async function simulatedRaw(epoch, index, state = 'resolved') {
  const blockHash = hash(epoch + 10000n);
  const tx = hash(BigInt(index) + epoch * 1000n);
  const physical = BigInt(simulatedPivot(epoch).timestamp) - 1n;
  const log = {
    blockHash, logIndex: hex(index), epochNumber: hex(epoch), transactionHash: tx, transactionLogIndex: '0x0',
    blockTimestamp: hex(physical), transactionIndex: hex(index),
  };
  await saveRaw({block_hash: blockHash, log_index: String(index), epoch: epoch.toString(), tx_hash: tx,
    tx_log_index: '0', physical_timestamp: physical.toString(), raw_log: log, parse_status: state,
    parse_error: state === 'unresolved' ? 'test ABI error' : null});
  return {block_hash: blockHash, log_index: String(index)};
}

async function simulatedFact(epoch, index, amount, event = 'Call') {
  const key = await simulatedRaw(epoch, index);
  const p = simulatedPivot(epoch);
  await saveFact({...key,event_name: event, amount_drip: amount.toString(), pivot_hash: p.hash,
    event_timestamp: p.timestamp, source_address: 'source-fixture', destination_address: 'destination-fixture'});
}

async function simulated() {
  const tip = simulatedPivot(start + 4n);
  await checkpoint({first_epoch: (start - 1n).toString(), last_epoch: tip.epoch,
    upper_pivot_hash: tip.hash, upper_pivot_timestamp: tip.timestamp, scan_contract: {sourceId: 'a'.repeat(64)},
    next_cursor: null, scan_completed: true});
  for (let index = 0; index < 10; index++) await simulatedFact(start + BigInt(index % 2), index, maximum);
  await simulatedFact(start + 2n, 0, 999n);
  await simulatedRaw(start + 3n, 0, 'raw-only');
  await simulatedFact(start + 4n, 0, 7n, 'Withdraw');
}

test('I04-T01 Analytics and controlled verification on PostgreSQL', {timeout: 30000}, async t => {
  const {rows: [env]} = await reader.query('SHOW server_version');
  t.diagnostic(`PostgreSQL ${env.server_version}, Node ${process.version}`);

  await t.test('automatic stable review recomputes I03 from raw events and skips completed segments', async () => {
    await reset();
    const first = BigInt(historical.lower.at.epoch);
    const end = BigInt(historical.upper.at.epoch);
    const anchors = [...Object.values(historical.lower), ...Object.values(historical.upper)];
    const core = {finalizedEpoch: end, async pivotAt(epoch) {
      const value = anchors.find(item => BigInt(item.epoch) === epoch);
      assert.ok(value);
      return {...value, epoch, timestamp: BigInt(value.timestamp)};
    }};
    assert.equal(await verifyCfxSegment(migrator, core, first), null);
    await assert.rejects(verifyCfxSegment(migrator, core, first, end), /completed checkpoints/);
    await fixed();
    await assert.rejects(verifyCfxSegment(migrator, core, first, end + 1n), /not finalized/);
    await migrator.query(`UPDATE analytics.cfx_checkpoint SET next_cursor = jsonb_set(next_cursor, '{lastEvent}', '"missing:9"')`);
    await assert.rejects(verifyCfxSegment(migrator, core, first, end), /terminal event/);
    for (const [start, stop] of [[first + 1n, end], [first, end - 1n], [first + 1n, end - 1n]]) {
      await assert.rejects(verifyCfxSegment(migrator, core, start, stop), /terminal event/);
    }
    assert.equal((await reader.query('SELECT count(*) FROM analytics.cfx_verification')).rows[0].count, '0');
    await migrator.query('UPDATE analytics.cfx_checkpoint SET next_cursor = $1', [fixture.checkpoints[0].next_cursor]);
    await migrator.query('UPDATE analytics.cfx_fact SET amount_drip = amount_drip + 1');
    await assert.rejects(verifyCfxSegment(migrator, core, first, end), /independent CFX calculation/);
    assert.equal((await analytics.summary(historicalQuery)).status, 'unavailable');
    await migrator.query('UPDATE analytics.cfx_fact SET amount_drip = amount_drip - 1');
    const result = await verifyCfxSegment(migrator, core, first, end);
    assert.deepEqual(result.resolution, {resolved: 2, rawOnly: 39, unresolved: 0});
    assert.equal((await analytics.summary(historicalQuery)).status, 'complete');
    assert.equal(await verifyCfxSegment(migrator, {finalizedEpoch: end}, first, end), null);
    assert.equal((await reader.query('SELECT count(*) FROM analytics.cfx_verification')).rows[0].count, '1');
  });

  await t.test('I01/I03 facts produce exact negative net, pivot day and traceable samples only after verification', async () => {
    await reset();
    await fixed();
    const before = await analytics.summary(historicalQuery);
    assert.equal(before.status, 'unavailable');
    assert.equal(before.metrics, null);
    assert.equal(before.daily, null);
    assert.deepEqual(before.samples, []);
    assert.deepEqual(before.quality.observedTimeRange, {min: '2026-12-08T07:56:01Z', max: '2026-12-08T08:00:48Z'});
    assert.equal(before.quality.freshness.verifiedThrough, null);
    assert.equal(before.quality.freshness.verificationLagSeconds, null);
    assert.equal(before.quality.freshness.indexedThrough.lastEpoch, fixture.checkpoints.at(-1).last_epoch);
    assert.equal(before.quality.freshness.indexingLagSeconds, '143952');
    const evidence = await approved(historical);
    assert.equal(evidence.resolution.rawOnly, 39);
    await approved(historical);
    assert.equal((await reader.query('SELECT count(*) FROM analytics.cfx_verification')).rows[0].count, '1');
    await approved(historical, 'test-only: overlapping review');
    const result = await analytics.summary(historicalQuery);
    const day = oracle.daily_utc['2026-12-08'];
    assert.equal(result.status, 'complete');
    assert.equal(result.metrics.coreToEspace.amount.raw, day.call_drip);
    assert.equal(result.metrics.espaceToCore.amount.raw, day.withdraw_drip);
    assert.equal(result.metrics.coreToEspace.count, String(day.call_count));
    assert.equal(result.metrics.espaceToCore.count, String(day.withdraw_count));
    assert.deepEqual(result.metrics.netToEspace, {raw: day.net_drip, display: '-549.99958', unit: 'Drip', decimals: 18});
    assert.equal(result.daily.length, 1);
    assert.equal(result.daily[0].day, '2026-12-08');
    assert.deepEqual(result.quality.freshness.indexedThrough, before.quality.freshness.indexedThrough);
    assert.equal(result.quality.freshness.indexingLagSeconds, before.quality.freshness.indexingLagSeconds);
    assert.equal(result.quality.freshness.verifiedThrough.timestamp, historicalQuery.to);
    assert.equal(result.quality.freshness.verificationLagSeconds, '143951');
    assert.equal(result.quality.verification[0].dataVersion, evidence.dataVersion);
    assert.deepEqual(result.samples.map(sample => sample.transactionHash).sort(), fixture.facts.map(fact => fact.tx_hash).sort());
    for (const sample of result.samples) {
      const row = fixture.facts.find(fact => fact.tx_hash === sample.transactionHash);
      assert.equal(sample.logIndex, row.log_index);
      assert.equal(sample.eventTimestamp, utc(row.event_timestamp));
      assert.equal(sample.epoch, row.epoch);
    }
    const boundaryOnly = await analytics.summary({from: '2026-12-08T07:56:01.000000001Z', to: '2026-12-08T08:00:48.000000001Z'});
    assert.equal(boundaryOnly.status, 'complete');
    assert.equal(boundaryOnly.metrics.netToEspace.display, '50');
    assert.equal(boundaryOnly.samples.length, 1);
    assert.deepEqual(boundaryOnly.quality.freshness, result.quality.freshness);
    const outside = await analytics.summary({from: '2026-12-07T00:00:00Z', to: '2026-12-07T00:00:01Z'});
    assert.equal(outside.status, 'unavailable');
    assert.deepEqual(outside.quality.freshness, result.quality.freshness);
    assert.equal((await analytics.summary({from: historicalQuery.from, to: '2026-12-08T08:00:48Z'})).samples[0].event, 'Withdraw');
  });

  await t.test('closed PostgreSQL snapshot keeps facts, quality and samples consistent through concurrent revocation', async () => {
    let signalWriter = false;
    const bridged = { connect: async () => {
      const client = await reader.connect();
      return new Proxy(client, {get(target, prop) {
        if (prop !== 'query') return typeof target[prop] === 'function' ? target[prop].bind(target) : target[prop];
        return async (...args) => {
          const result = await target.query(...args);
          if (!signalWriter && args[0].includes('FROM analytics.cfx_checkpoint')) {
            signalWriter = true;
            const {rows: [settings]} = await target.query(
              "SELECT current_setting('transaction_isolation') AS isolation, current_setting('transaction_read_only') AS read_only");
            assert.deepEqual(settings, {isolation: 'repeatable read', read_only: 'on'});
            await migrator.query(`
              BEGIN;
              UPDATE analytics.cfx_fact SET amount_drip = 1 WHERE event_name = 'Call';
              UPDATE analytics.cfx_verification SET status = 'invalidated' WHERE status = 'verified';
              COMMIT;
            `);
          }
          return result;
        };
      }});
    }};
    const snapshot = await new CfxAnalyticsService(bridged).summary(historicalQuery);
    assert.ok(signalWriter);
    assert.equal(snapshot.status, 'complete');
    assert.equal(snapshot.metrics.coreToEspace.amount.display, '50');
    assert.equal(snapshot.samples.find(sample => sample.event === 'Call').amount.display, '50');
    const newSnapshot = await analytics.summary(historicalQuery);
    assert.equal(newSnapshot.status, 'unavailable');
    assert.equal(newSnapshot.metrics, null);
    assert.equal(newSnapshot.quality.gaps[0].reason, 'verification_invalidated');
    assert.equal(newSnapshot.quality.freshness.verifiedThrough, null);
    assert.deepEqual(newSnapshot.quality.observedTimeRange, snapshot.quality.observedTimeRange);
  });

  await t.test('non-contiguous effective spans exclude unverified facts and preserve exact 79-digit UTC totals', async () => {
    await reset();
    await simulated();
    await approved(proof(midnight, midnight + 2n), 'test-only: synthetic early interval');
    await approved(proof(midnight + 6n, midnight + 86401n), 'test-only: synthetic late interval');
    const requested = {from: utc(midnight - 1n), to: utc(midnight + 86401n)};
    const result = await analytics.summary(requested);
    assert.equal(result.status, 'partial');
    assert.deepEqual(result.requested, requested);
    assert.deepEqual(result.quality.effective, [
      {from: utc(midnight), to: utc(midnight + 2n)},
      {from: utc(midnight + 6n), to: utc(midnight + 86401n)},
    ]);
    assert.deepEqual(result.quality.gaps, [
      {from: utc(midnight - 1n), to: utc(midnight), reason: 'missing_verification'},
      {from: utc(midnight + 2n), to: utc(midnight + 6n), reason: 'missing_verification'},
    ]);
    assert.equal(result.metrics.coreToEspace.amount.raw, (maximum * 10n).toString());
    assert.equal(result.metrics.coreToEspace.amount.raw.length, 79);
    assert.equal(result.metrics.coreToEspace.count, '10');
    assert.equal(result.metrics.espaceToCore.count, '1');
    assert.equal(result.metrics.netToEspace.raw, (maximum * 10n - 7n).toString());
    assert.equal(result.metrics.netToEspace.display,
      (maximum * 10n - 7n).toString().slice(0, -18) + '.' + (maximum * 10n - 7n).toString().slice(-18));
    assert.deepEqual(result.daily.map(day => [day.day, day.coreToEspace.count, day.espaceToCore.count]),
      [['2026-12-09','10','0'], ['2026-12-10','0','1']]);
    assert.equal(result.samples.length, 5);
    const maximumDrip = maximum.toString();
    assert.ok(result.samples.some(sample => sample.amount.raw === maximumDrip &&
      sample.amount.display === maximumDrip.slice(0, -18) + '.' + maximumDrip.slice(-18)));
    assert.ok(result.samples.every(sample => sample.amount.raw !== '999'));
  });

  await t.test('zero follows verified empty time or resolved no-activity epochs', async () => {
    const empty = proof(midnight + 3n, midnight + 5n);
    assert.equal(empty.lower.at.epoch, empty.upper.at.epoch);
    const args = {from: utc(empty.utcFrom), to: utc(empty.utcTo)};
    const earlier = await analytics.summary(args);
    assert.equal(earlier.status, 'unavailable');
    assert.equal(earlier.quality.observedTimeRange, null);
    await approved(empty, 'test-only: synthetic no-epoch gap');
    const now = await analytics.summary(args);
    assert.equal(now.status, 'complete');
    assert.equal(now.metrics.netToEspace.raw, '0');
    assert.equal(now.daily[0].netToEspace.display, '0');
    assert.deepEqual(now.samples, []);
    const rawOnly = await analytics.summary({from: utc(midnight + 6n), to: utc(midnight + 7n)});
    assert.equal(rawOnly.status, 'complete');
    assert.equal(rawOnly.metrics.coreToEspace.count, '0');
    assert.equal(rawOnly.quality.observedTimeRange, null);

    await indexer.query(`INSERT INTO analytics.cfx_verification (first_epoch, last_epoch, status, evidence)
      VALUES ($1, $1, 'conflict', '{}')`, [String(start + 4n)]);
    const afterConflict = await analytics.summary({from: utc(midnight), to: utc(midnight + 2n)});
    assert.equal(afterConflict.status, 'complete');
    assert.equal(afterConflict.quality.freshness.verifiedThrough.timestamp, utc(midnight + 5n));
  });

  await t.test('PostgreSQL cancels an over-budget statement and the read transaction rolls back', async () => {
    await assert.rejects(readSnapshot(reader, async client => {
      const {rows: [settings]} = await client.query('SHOW statement_timeout');
      assert.equal(settings.statement_timeout, '2s');
      await client.query('SELECT pg_sleep(4)');
    }), {code: '57014'});
    await reader.query('SELECT 1');
  });

  await t.test('resolution reports unknown when an unresolved event cannot be mapped to the request time', async () => {
    await reset();
    await simulated();
    await simulatedRaw(start + 1n, 77, 'unresolved');
    const result = await analytics.summary({from: utc(midnight), to: utc(midnight + 2n)});
    assert.deepEqual(result.quality.resolution, {unresolvedEpochs: [], unknown: true});
  });

  await t.test('resolution keeps unresolved epochs visible for an invalidated known scope', async () => {
    await reset();
    await simulated();
    const input = proof(midnight, midnight + 2n);
    await approved(input, 'test-only: known invalidated scope');
    await simulatedRaw(start, 78, 'unresolved');
    await migrator.query("UPDATE analytics.cfx_verification SET status = 'invalidated'");
    const result = await analytics.summary({from: utc(midnight), to: utc(midnight + 2n)});
    assert.deepEqual(result.quality.resolution, {unresolvedEpochs: [start.toString()], unknown: false});
  });

  await t.test('manual registration rejects malformed anchors, stale versions, conflicts, unresolved events and missing scans', async () => {
    await reset();
    const input = proof(midnight, midnight + 2n);
    await assert.rejects(prepareCfxVerification(reader, input), /continuous completed/);
    await simulated();
    await assert.rejects(prepareCfxVerification(reader, {
      ...input, lower: {...input.lower, previous: null},
    }), /predecessor/);
    await assert.rejects(prepareCfxVerification(reader, {
      ...input, upper: {...input.upper, previous: {...input.upper.previous, parentHash: hash(5)}},
    }), /inconsistent pivot boundaries/);
    const reviewed = await prepareCfxVerification(reader, input);
    await simulatedFact(start, 99, 123n);
    await assert.rejects(registerCfxVerification(migrator, input, reviewed.dataVersion, 'test-only'), /version changed/);
    await simulatedRaw(start, 100, 'unresolved');
    await assert.rejects(prepareCfxVerification(reader, input), /unresolved CFX/);
    await migrator.query("DELETE FROM analytics.cfx_raw_event WHERE parse_status = 'unresolved'");
    await indexer.query(`
      INSERT INTO analytics.cfx_verification (first_epoch, last_epoch, status, evidence)
      VALUES ($1, $1, 'conflict', '{}')
    `, [start]);
    await assert.rejects(prepareCfxVerification(reader, input), /unresolved canonical conflict/);
    await assert.rejects(indexer.query(`
      INSERT INTO analytics.cfx_verification (first_epoch, last_epoch, status, utc_from, utc_to, evidence)
      VALUES ($1, $1, 'verified', 1, 2, '{}')
    `, [start]), {code:'42501'});
    assert.equal((await indexer.query("UPDATE analytics.cfx_verification SET status = 'verified' WHERE status = 'conflict'")).rowCount, 0);
  });

  await t.test('stopping the Indexer process leaves verified history available to the read-only role', async () => {
    await reset();
    await fixed();
    await approved(historical);
    const child = spawn(process.execPath, ['dist/src/indexer.js'], {
      env: {...process.env, DATABASE_URL: dsn('indexer'), CCA_CONFURA_ENDPOINT: '', CCA_CFX_START_EPOCH: ''},
      stdio: ['ignore','pipe','pipe'],
    });
    const stopped = once(child, 'close');
    try {
      const [message] = await once(child.stdout, 'data');
      assert.match(message.toString(), /started with database connectivity/);
    } finally {
      child.kill('SIGTERM');
    }
    assert.deepEqual(await stopped, [0, null]);
    const history = await analytics.summary(historicalQuery);
    assert.equal(history.status, 'complete');
    assert.equal(history.metrics.netToEspace.display, '-549.99958');
  });

  await t.test('legacy approval and stable JSONB replay coexist with idempotence and transactional invalidation', async () => {
    await reset();
    await fixed();
    const formPivot = ({epoch, timestamp, hash, parentHash}) => ({epoch, timestamp, hash, parentHash});
    const form = (bound) => ({at: formPivot(bound.at), previous: formPivot(bound.previous)});
    const input = {...historical, lower: form(historical.lower), upper: form(historical.upper)};
    const legacy = await prepareCfxVerification(reader, input);
    assert.equal(legacy.dataVersion, '7e0b9c9a6d4465ec2804a8d0cfbb8b48312e67542d7df798329a6e49a367bec3');
    await registerCfxVerification(migrator, input, legacy.dataVersion, 'test-only: Phase 1 legacy version');
    const prepared = await snapshotCfxVerification(reader, input);
    const {rows: [{form: jsonbInput}]} = await reader.query('SELECT $1::jsonb AS form', [input]);
    assert.notEqual(JSON.stringify(jsonbInput), JSON.stringify(input));
    assert.deepEqual(await snapshotCfxVerification(reader, jsonbInput), prepared);
    assert.notEqual(prepared.dataVersion, legacy.dataVersion);
    const reference = 'test-only: stable approval';
    const stable = await registerCfxVerification(migrator, jsonbInput, prepared.dataVersion, reference, stableCfxReviewKind);
    const repeated = await registerCfxVerification(migrator, input, prepared.dataVersion, 'test-only: second replay', stableCfxReviewKind);
    assert.deepEqual(repeated, stable);
    const verified = await analytics.summary(historicalQuery);
    assert.equal(verified.status, 'complete');
    assert.equal(verified.metrics.coreToEspace.count, '1');
    assert.deepEqual(verified.quality.verification.map(row => row.dataVersion).sort(),
      [legacy.dataVersion, prepared.dataVersion].sort());
    await assert.rejects(snapshotCfxVerification(reader, {...input, upper: {...input.upper, previous: null}}), /predecessor/);
    await migrator.query(`
      BEGIN;
      UPDATE analytics.cfx_fact SET amount_drip = 1 WHERE event_name = 'Call';
      UPDATE analytics.cfx_verification SET status = 'invalidated' WHERE status = 'verified';
      COMMIT;
    `);
    await assert.rejects(registerCfxVerification(migrator, input, prepared.dataVersion, reference, stableCfxReviewKind), /version changed/);
    const invalidated = await analytics.summary(historicalQuery);
    assert.equal(invalidated.status, 'unavailable');
    assert.equal(invalidated.quality.gaps[0].reason, 'verification_invalidated');
    assert.equal((await reader.query("SELECT count(*) FROM analytics.cfx_verification WHERE status = 'verified'")).rows[0].count, '0');
  });
});
