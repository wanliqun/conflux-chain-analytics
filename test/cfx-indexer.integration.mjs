import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import { test, after } from 'node:test';
import { gunzipSync } from 'node:zlib';
import pg from 'pg';

const dsn = (role, name) => `postgres://${role}:${name}@postgres:5432/analytics`;
const admin = new pg.Pool({ connectionString: dsn('analytics', 'local_analytics') });
const migrator = new pg.Pool({ connectionString: dsn('analytics_migrator', 'local_migrator') });
const first = 0x9a9b9acn;
const last = 0x9a9ba11n;
const hex = value => '0x' + value.toString(16);
const captured = new Map(
  gunzipSync(readFileSync('docs/research/crossspace-cfx/i01-t02-mainnet-rpc.jsonl.gz')).toString().trim()
    .split('\n').map(line => {
      const row = JSON.parse(line);
      return [JSON.parse(row.request_body).id, JSON.parse(row.response_body).result];
    }),
);
const canonical = captured.get('window-large').logs;
const blockNumbers = new Map();
for (const raw of canonical) {
  if (!blockNumbers.has(raw.blockHash)) blockNumbers.set(raw.blockHash, 1000n + BigInt(blockNumbers.size));
}
const cursorOf = raw => ({blockNumber: hex(blockNumbers.get(raw.blockHash)), logIndex: raw.logIndex});
const at = (raw, cursor) => {
  const logical = cursorOf(raw);
  return logical.blockNumber === cursor.blockNumber && logical.logIndex === cursor.logIndex;
};

async function waitFor(check, label, timeout = 6000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const value = await check();
    if (value) return value;
    await delay(20);
  }
  throw new Error('timed out waiting for ' + label);
}

function gate() {
  let release;
  const wait = new Promise(resolve => { release = resolve; });
  return {wait, release};
}

function pivot(epoch) {
  if (epoch === 0n) return captured.get('genesis');
  if (epoch === first) return captured.get('lower-pivot');
  if (epoch === last) return captured.get('upper-pivot');
  // With the real fact pivots above, only scan-boundary epochs need a synthetic pivot.
  const hash = value => '0x' + value.toString(16).padStart(64, '1');
  return { epochNumber: hex(epoch), timestamp: hex(1796716561n + epoch - first),
    hash: hash(epoch), parentHash: hash(epoch - 1n) };
}

async function fixture() {
  const state = { finalized: last, logs: canonical, scans: [], requests: [], failures: [], hold: null, pivotOverride: null,
    rejectCursor: false, unreachable: false, legacyBlockReads: 0, continuationFailures: 0 };
  const server = createServer(async (req, res) => {
    try {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const {id, method, params} = JSON.parse(Buffer.concat(chunks));
      state.requests.push(method);
      if (state.unreachable) {
        res.writeHead(503);
        res.end();
        return;
      }
      let result;
      let error;
      switch (method) {
        case 'cfx_getStatus':
          result = captured.get('core-status');
          break;
        case 'cfx_epochNumber':
          assert.deepEqual(params, ['latest_finalized']);
          result = hex(state.finalized);
          break;
        case 'cfx_getBlockByEpochNumber': {
          const epoch = BigInt(params[0]);
          assert.ok(epoch <= state.finalized);
          result = state.pivotOverride?.(epoch) ?? pivot(epoch);
          break;
        }
        case 'cfx_getBlockByBlockNumber': {
          state.legacyBlockReads++;
          const raw = canonical.find(log => cursorOf(log).blockNumber === params[0]);
          assert.ok(raw);
          result = { hash: raw.blockHash, blockNumber: params[0], epochNumber: raw.epochNumber };
          break;
        }
        case 'cfx_scanLogs': {
          const [request] = params;
          assert.match(request.filter.fromEpoch, /^0x/);
          assert.match(request.filter.toEpoch, /^0x/);
          assert.equal(request.reverse, false);
          const start = BigInt(request.filter.fromEpoch);
          const end = BigInt(request.filter.toEpoch);
          assert.ok(end <= state.finalized);
          const scan = { ...request, path: req.url };
          state.scans.push(scan);
          const hold = state.hold?.(scan);
          if (hold) await hold;
          const logs = state.logs.filter(raw => {
            const epoch = BigInt(raw.epochNumber);
            return epoch >= start && epoch <= end;
          });
          const cursor = request.cursor;
          const index = cursor ? logs.findIndex(raw => at(raw, cursor)) : -1;
          if (cursor && state.continuationFailures > 0) {
            state.continuationFailures--;
            res.setHeader('x-request-id', 'edge-fixture');
            error = {code: -32000, message: 'failed to resolve epoch tag latest_state: Internal error',
              data: {reason: 'fixture', token: 'not-for-logs'}};
          } else if (cursor && (index < 0 || state.rejectCursor)) {
            state.rejectCursor = false;
            error = { code: -32000, message: 'invalid scan logs cursor: test fixture rejection' };
          } else {
            const page = logs.slice(index + 1, index + 1 + request.limit);
            result = { logs: page, ...(page.length > 0 && { nextCursor: cursorOf(page.at(-1)) }) };
          }
          break;
        }
        default: assert.fail(`unexpected RPC ${method}`);
      }
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({jsonrpc: '2.0', id, ...(error ? {error} : {result})}));
    } catch (error) {
      state.failures.push(error);
      res.writeHead(500);
      res.end();
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  state.base = `http://127.0.0.1:${server.address().port}`;
  state.close = async () => {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    assert.deepEqual(state.failures, []);
    assert.ok(!state.requests.includes('cfx_getLogs'), 'normal indexing uses only ScanLogs');
  };
  return state;
}

const processes = new Set();
function child(entry, env) {
  const processHandle = spawn(process.execPath, [`dist/src/${entry}.js`], {
    env: {...process.env, ...env}, stdio: ['ignore', 'pipe', 'pipe'],
  });
  const running = { handle: processHandle, log: '' };
  processes.add(running);
  for (const stream of [processHandle.stdout, processHandle.stderr]) {
    stream.on('data', chunk => { running.log += chunk.toString(); });
  }
  running.exit = once(processHandle, 'close').then(([code, signal]) => {
    processes.delete(running);
    return {code, signal};
  });
  return running;
}

function worker(rpc, options = {}) {
  return child('indexer', {
    DATABASE_URL: dsn('analytics_indexer', 'local_indexer'), CCA_CONFURA_ENDPOINT: rpc.base + '/core',
    CCA_CFX_START_EPOCH: first.toString(), CCA_CFX_BATCH_EPOCHS: '102',
    CCA_CFX_PAGE_SIZE: '17', CCA_CFX_POLL_MS: '150', ...options,
  });
}

async function stop(worker, signal = 'SIGTERM') {
  worker.handle.kill(signal);
  try {
    return await waitFor(async () => Promise.race([worker.exit, delay(2, false)]), 'child exit');
  } catch (error) {
    worker.handle.kill('SIGKILL');
    throw new Error(worker.log, {cause: error});
  }
}

async function checkpoints() {
  return (await admin.query('SELECT * FROM analytics.cfx_checkpoint ORDER BY first_epoch')).rows;
}

async function completed(end = last) {
  return waitFor(async () => {
    const rows = await checkpoints();
    return rows.at(-1)?.scan_completed && BigInt(rows.at(-1).last_epoch) === end && rows;
  }, 'completed Checkpoint');
}

async function cursorSaved() {
  return waitFor(async () => (await checkpoints())[0]?.next_cursor?.cursor, 'committed cursor');
}

async function count(table) {
  return Number((await admin.query(`SELECT count(*) FROM analytics.${table}`)).rows[0].count);
}

async function snapshot() {
  const events = (await admin.query(
    'SELECT * FROM analytics.cfx_raw_event ORDER BY epoch, block_hash, log_index')).rows;
  const facts = (await admin.query(
    'SELECT * FROM analytics.cfx_fact ORDER BY block_hash, log_index')).rows;
  const { rows: [totals] } = await admin.query(`
    SELECT count(*) AS facts, sum(CASE WHEN event_name = 'Call' THEN amount_drip
      ELSE -amount_drip END) AS net FROM analytics.cfx_fact
  `);
  return { events, facts, totals };
}

async function clean() {
  await migrator.query('TRUNCATE analytics.cfx_fact, analytics.cfx_raw_event, analytics.cfx_checkpoint, analytics.cfx_verification');
}

async function isolated(work) {
  await clean();
  const rpc = await fixture();
  try {
    await work(rpc);
  } catch (error) {
    const logs = [...processes].map(worker => worker.log).join('\n');
    if (logs) process.stderr.write(logs);
    throw error;
  } finally {
    for (const processHandle of [...processes]) await stop(processHandle);
    await rpc.close();
  }
}

async function lockHolder() {
  return (await admin.query(`
    SELECT a.pid, a.wait_event FROM pg_locks l JOIN pg_stat_activity a ON a.pid = l.pid
    WHERE l.locktype = 'advisory' AND l.granted AND a.application_name = 'cca-indexer'
  `)).rows[0];
}

async function seedVerification(affectedEpoch) {
  await migrator.query(`
    INSERT INTO analytics.cfx_verification (first_epoch, last_epoch, status, utc_from, utc_to, evidence)
    VALUES ($1, $1, 'verified', 1, 2, '{"fixture":"affected"}'), ($2, $2, 'verified', 1, 2, '{"fixture":"unrelated"}')
  `, [affectedEpoch, last + 1n]);
}

async function verification() {
  return (await admin.query(
    'SELECT first_epoch, last_epoch, status, evidence FROM analytics.cfx_verification ORDER BY status, first_epoch')).rows;
}

after(async () => {
  for (const processHandle of [...processes]) processHandle.handle.kill('SIGKILL');
  await Promise.all([admin.end(), migrator.end()]);
});

test('I03-T04 process recovery on PostgreSQL', {timeout: 120_000}, async t => {
  let baseline;
  let terminal;

  await t.test('full window baseline and HTTP reads after graceful Indexer stop', async () => isolated(async rpc => {
    const index = worker(rpc);
    const reader = child('http', { DATABASE_URL: dsn('analytics_http', 'local_http'), HOST: '127.0.0.1', PORT: '0' });
    [terminal] = await completed();
    baseline = await snapshot();
    assert.equal(baseline.events.length, 41);
    assert.deepEqual(baseline.totals, {facts: '2', net: '-549999580000000000000'});
    assert.deepEqual(await stop(index), {code: 0, signal: null});
    assert.equal(await lockHolder(), undefined);
    const address = await waitFor(() => reader.log.match(/HTTP listening at (http:\/\/\S+)/)?.[1], 'HTTP listen');
    assert.equal((await fetch(address + '/readyz')).status, 200);
    assert.equal((await fetch(address + '/healthz')).status, 200);
  }));

  await t.test('two processes contend, terminated leader stops, standby acquires and writes', async () => isolated(async rpc => {
    const hold = gate();
    let paused = false;
    rpc.hold = () => {
      if (!paused) { paused = true; return hold.wait; }
    };
    const a = worker(rpc);
    const b = worker(rpc);
    try {
      await waitFor(() => rpc.scans.length === 1 && (a.log.includes('waiting for') || b.log.includes('waiting for')), 'single active process');
      const leader = a.log.includes('acquired the') ? a : b;
      const standby = leader === a ? b : a;
      assert.ok(!standby.log.includes('acquired the'));
      assert.equal(await count('cfx_raw_event'), 0);
      const old = await lockHolder();
      assert.ok(old);
      assert.equal((await admin.query('SELECT pg_terminate_backend($1) AS killed', [old.pid])).rows[0].killed, true);
      const outcome = await waitFor(async () => Promise.race([leader.exit, delay(2, false)]), 'failed leader exit');
      assert.deepEqual(outcome, {code: 1, signal: null});
      assert.match(leader.log, /session lost/);
      await completed();
      assert.match(standby.log, /acquired/);
      assert.notEqual((await lockHolder()).pid, old.pid);
      assert.deepEqual(await snapshot(), baseline);
    } finally {
      hold.release();
    }
  }));

  await t.test('kill before commit rolls back invisible raw/facts and leaves the frozen range intact', async () => isolated(async rpc => {
    const blocker = await admin.connect();
    try {
      await blocker.query('SELECT pg_advisory_lock(616161)');
      // Stop specifically at the progress update, after the raw and fact inserts.
      await migrator.query(`
        CREATE FUNCTION analytics.test_pause_cfx() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN PERFORM pg_advisory_xact_lock(616161); RETURN NEW; END;
        $$;
        CREATE TRIGGER test_pause_cfx BEFORE UPDATE ON analytics.cfx_checkpoint
        FOR EACH ROW EXECUTE FUNCTION analytics.test_pause_cfx()
      `);
      const index = worker(rpc);
      const holder = await waitFor(async () => {
        const value = await lockHolder();
        return value?.wait_event === 'advisory' && value;
      }, 'page blocked at the Checkpoint write');
      assert.equal(await count('cfx_raw_event'), 0);
      assert.equal(await count('cfx_fact'), 0);
      assert.equal((await checkpoints())[0].next_cursor, null);
      assert.deepEqual(await stop(index, 'SIGKILL'), {code: null, signal: 'SIGKILL'});
      await blocker.query('SELECT pg_advisory_unlock(616161)');
      await waitFor(async () => (await lockHolder())?.pid !== holder.pid, 'dead backend rollback');
      assert.equal(await count('cfx_raw_event'), 0);
      assert.equal(await count('cfx_fact'), 0);
      assert.equal((await checkpoints())[0].next_cursor, null);
    } finally {
      blocker.release(true);
      await migrator.query(`
        DROP TRIGGER IF EXISTS test_pause_cfx ON analytics.cfx_checkpoint;
        DROP FUNCTION IF EXISTS analytics.test_pause_cfx()
      `);
    }
    worker(rpc, {CCA_CFX_BATCH_EPOCHS: '1'});
    const [end] = await completed();
    assert.equal(end.last_epoch, terminal.last_epoch);
    assert.equal(end.upper_pivot_hash, terminal.upper_pivot_hash);
    assert.deepEqual(await snapshot(), baseline);
  }));

  async function interruptAfterCommit(rpc) {
    const pause = gate();
    rpc.hold = scan => scan.cursor && pause.wait;
    const processHandle = worker(rpc);
    try {
      const cursor = await cursorSaved();
      await waitFor(() => rpc.scans.some(scan => scan.cursor), 'second page in flight');
      assert.equal(await count('cfx_raw_event'), 17);
      assert.equal(await count('cfx_fact'), 1);
      assert.deepEqual(await stop(processHandle, 'SIGKILL'), {code: null, signal: 'SIGKILL'});
      assert.equal((await checkpoints())[0].scan_completed, false);
      return cursor;
    } finally {
      rpc.hold = null;
      pause.release();
    }
  }

  await t.test('kill after commit resumes at the persisted cursor and matches full execution', async () => isolated(async rpc => {
    const saved = await interruptAfterCommit(rpc);
    rpc.scans.length = 0;
    worker(rpc);
    const [end] = await completed();
    assert.deepEqual(rpc.scans[0].cursor, saved);
    assert.deepEqual(end.next_cursor.cursor, terminal.next_cursor.cursor);
    assert.equal(end.next_cursor.lastEvent, terminal.next_cursor.lastEvent);
    assert.deepEqual(await snapshot(), baseline);
  }));

  await t.test('persistent latest_state errors wait at the saved cursor and the same worker finishes without duplicates', async () => isolated(async rpc => {
    rpc.continuationFailures = 3;
    const index = worker(rpc, {CCA_CFX_POLL_MS: '1000'});
    await waitFor(() => index.log.includes('Indexer waiting after temporary RPC failure'), 'three transient attempts exhausted');
    const [saved] = await checkpoints();
    assert.equal(index.handle.exitCode, null);
    assert.equal(saved.scan_completed, false);
    assert.equal(await count('cfx_raw_event'), 17);
    assert.equal((await verification()).length, 0);
    assert.deepEqual(rpc.scans.slice(1, 4), Array(3).fill(rpc.scans[1]));
    assert.deepEqual(rpc.scans[1].cursor, saved.next_cursor.cursor);
    const failures = index.log.split('\n').filter(line => line.startsWith('{"event":"cfx_rpc_failure"')).map(line => JSON.parse(line));
    assert.deepEqual(failures.map(entry => [entry.attempt, entry.action]), [[1, 'retry'], [2, 'retry'], [3, 'wait']]);
    for (const entry of failures) {
      assert.equal(entry.method, 'cfx_scanLogs');
      assert.equal(entry.httpStatus, 200);
      assert.equal(entry.code, -32000);
      assert.equal(entry.message, 'failed to resolve epoch tag latest_state: Internal error');
      assert.equal(entry.category, 'transient');
      assert.ok(entry.elapsedMs >= 0);
      assert.equal(entry.correlationIds['x-request-id'], 'edge-fixture');
      assert.deepEqual(entry.cursor, saved.next_cursor.cursor);
      const {filter, limit, reverse, cursor} = rpc.scans[1];
      assert.deepEqual(entry.params, [{filter, limit, reverse, cursor}]);
      assert.deepEqual(entry.checkpoint, {nextEpoch: first.toString(), indexedThrough: null,
        frozenThrough: last.toString(), savedCursor: saved.next_cursor.cursor});
    }
    assert.ok(failures.every(entry => Number.isInteger(entry.id) && entry.id === failures[0].id));
    assert.match(failures[0].data, /fixture/);
    assert.doesNotMatch(index.log, /not-for-logs/);
    await completed();
    assert.deepEqual(rpc.scans[4], rpc.scans[1]);
    assert.deepEqual(await snapshot(), baseline);
  }));

  await t.test('invalid saved cursor rescans the same frozen range with no duplicate facts', async () => isolated(async rpc => {
    const saved = await interruptAfterCommit(rpc);
    // Exercise the T03 representation without a stored last-event marker.
    await migrator.query('UPDATE analytics.cfx_checkpoint SET next_cursor = $1', [saved]);
    rpc.scans.length = 0;
    rpc.rejectCursor = true;
    const index = worker(rpc);
    const [end] = await completed();
    assert.deepEqual(rpc.scans[0].cursor, saved);
    assert.equal(rpc.scans[1].cursor, undefined);
    assert.equal(rpc.legacyBlockReads, 1);
    assert.ok(rpc.scans.every(scan => scan.filter.fromEpoch === hex(first) && scan.filter.toEpoch === hex(last)));
    assert.match(index.log, /invalid cursor/);
    assert.deepEqual(end.next_cursor.cursor, terminal.next_cursor.cursor);
    assert.equal(end.next_cursor.lastEvent, terminal.next_cursor.lastEvent);
    assert.deepEqual(await snapshot(), baseline);
  }));

  for (const change of ['endpoint', 'page size']) {
    await t.test(`changed ${change} restarts the frozen range without the stale cursor`, async () => isolated(async rpc => {
      await interruptAfterCommit(rpc);
      rpc.scans.length = 0;
      const path = change === 'endpoint' ? '/other' : '/core';
      const limit = change === 'page size' ? 23 : 17;
      worker(rpc, {CCA_CONFURA_ENDPOINT: rpc.base + path, CCA_CFX_PAGE_SIZE: String(limit)});
      const [end] = await completed();
      assert.equal(rpc.scans[0].cursor, undefined);
      assert.ok(rpc.scans.every(scan => scan.path === path && scan.limit === limit && scan.filter.toEpoch === hex(last)));
      assert.equal(end.next_cursor.contract.limit, limit);
      assert.equal(end.next_cursor.contract.sourceId === end.scan_contract.sourceId, change === 'page size');
      assert.deepEqual(await snapshot(), baseline);
    }));
  }

  await t.test('continuous windows match the full scan and an empty next epoch advances coverage', async () => isolated(async rpc => {
    const index = worker(rpc, {CCA_CFX_BATCH_EPOCHS: '51'});
    const spans = await completed();
    assert.deepEqual(spans.map(row => [BigInt(row.first_epoch), BigInt(row.last_epoch), row.scan_completed]),
      [[first, first + 50n, true], [first + 51n, last, true]]);
    assert.equal(spans.at(-1).upper_pivot_hash, terminal.upper_pivot_hash);
    assert.deepEqual(spans.at(-1).next_cursor.cursor, terminal.next_cursor.cursor);
    assert.deepEqual(await snapshot(), baseline);
    rpc.scans.length = 0;
    rpc.finalized = last + 1n;
    const advanced = await completed(last + 1n);
    assert.deepEqual(rpc.scans.map(scan => [scan.filter.fromEpoch, scan.filter.toEpoch]), [[hex(last + 1n), hex(last + 1n)]]);
    assert.equal(advanced.at(-1).next_cursor.cursor, null);
    assert.equal((await verification()).length, 0);
    assert.deepEqual(await snapshot(), baseline);
    assert.deepEqual(await stop(index), {code: 0, signal: null});
  }));

  for (const kind of ['missing', 'extra', 'payload', 'finalized-pivot']) {
    await t.test(`rescan ${kind} conflict halts progress and invalidates only affected verification`, async () => isolated(async rpc => {
      const saved = await interruptAfterCommit(rpc);
      const before = await snapshot();
      const affected = kind === 'finalized-pivot' ? last : first;
      await seedVerification(affected);
      const old = canonical[0];
      if (kind === 'missing') rpc.logs = canonical.slice(1);
      if (kind === 'extra') {
        const index = canonical.findIndex(log => log.blockHash !== old.blockHash);
        rpc.logs = [...canonical.slice(0, index), {...old, logIndex: '0xff'}, ...canonical.slice(index)];
      }
      if (kind === 'payload') rpc.logs = [{ ...old, data: '0x01' }, ...canonical.slice(1)];
      if (kind === 'finalized-pivot') rpc.pivotOverride = epoch => epoch === last
        ? {...pivot(last), hash: '0x' + '7'.repeat(64)} : undefined;
      const index = worker(rpc, {CCA_CFX_PAGE_SIZE: '23'});
      const end = await waitFor(async () => Promise.race([index.exit, delay(2, false)]), 'conflict stop');
      assert.deepEqual(end, {code: 1, signal: null});
      assert.deepEqual(await snapshot(), before);
      const [checkpoint] = await checkpoints();
      assert.deepEqual(checkpoint.next_cursor.cursor, saved);
      assert.equal(checkpoint.scan_completed, false);
      const [conflict, invalidated, unrelated] = await verification();
      assert.equal(conflict.status, 'conflict');
      assert.equal(conflict.evidence.kind, kind);
      assert.equal(invalidated.status, 'invalidated');
      assert.equal(invalidated.evidence.fixture, 'affected');
      assert.equal(unrelated.status, 'verified');
      assert.equal(unrelated.evidence.fixture, 'unrelated');
      const previousScans = rpc.scans.length;
      const again = worker(rpc);
      await waitFor(() => again.log.includes('unresolved canonical conflict'), 'blocked restart');
      assert.equal(rpc.scans.length, previousScans);
    }));
  }

  await t.test('a missing saved marker is reported as missing when the scan reaches new suffix events', async () => isolated(async rpc => {
    await interruptAfterCommit(rpc);
    const missing = canonical[16];
    rpc.logs = canonical.filter(log => log !== missing);
    const index = worker(rpc, {CCA_CFX_PAGE_SIZE: '23'});
    assert.deepEqual(await waitFor(async () => Promise.race([index.exit, delay(2, false)]), 'missing cursor marker'),
      {code: 1, signal: null});
    const [conflict] = await verification();
    assert.equal(conflict.evidence.kind, 'missing');
    assert.equal(conflict.evidence.eventKey, `${missing.blockHash}:${BigInt(missing.logIndex)}`);
    assert.equal(await count('cfx_raw_event'), 17);
    assert.equal((await checkpoints())[0].scan_completed, false);
  }));

  await t.test('a checkpoint gap stops the scheduler before any RPC or progress', async () => isolated(async rpc => {
    const end = pivot(last);
    await migrator.query(`
      INSERT INTO analytics.cfx_checkpoint
        (first_epoch, last_epoch, scan_contract, upper_pivot_hash, upper_pivot_timestamp, scan_completed)
      VALUES ($1, $2, '{}', $3, $4, true)
    `, [first + 1n, last, end.hash, BigInt(end.timestamp)]);
    const index = worker(rpc);
    assert.deepEqual(await waitFor(async () => Promise.race([index.exit, delay(2, false)]), 'gap rejected'),
      {code: 1, signal: null});
    assert.match(index.log, /not contiguous/);
    assert.equal(rpc.requests.length, 0);
    assert.equal(await count('cfx_raw_event'), 0);
    assert.equal((await checkpoints()).length, 1);
  }));

  await t.test('temporary HTTP failures leave independent verification intact', async () => isolated(async rpc => {
    await seedVerification(first);
    rpc.unreachable = true;
    const index = worker(rpc);
    await waitFor(() => index.log.includes('temporary RPC failure'), 'bounded transient retry');
    assert.ok(rpc.requests.length >= 3 && rpc.requests.every(method => method === 'cfx_getStatus'));
    assert.deepEqual((await verification()).map(row => row.status), ['verified', 'verified']);
    assert.deepEqual(await checkpoints(), []);
    assert.deepEqual(await stop(index), {code: 0, signal: null});
  }));
});
