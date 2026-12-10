import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test, after } from 'node:test';
import { gunzipSync } from 'node:zlib';
import pg from 'pg';
import { FinalizedCore } from '../dist/src/confura/core.js';
import { CROSS_SPACE_CORE_ADDRESS, CROSS_SPACE_TOPICS } from '../dist/src/crossspace/decoder.js';
import { CfxPagePreparer } from '../dist/src/crossspace/prepare-page.js';
import { CfxPayloadConflict, CfxStore } from '../dist/src/crossspace/store.js';

const connection = (role) => new pg.Pool({ connectionString: `postgres://analytics_${role}:local_${role}@postgres:5432/analytics` });
const migrator = connection('migrator');
const indexer = connection('indexer');
const http = connection('http');
const session = await indexer.connect();
after(() => {
  session.release();
  return Promise.all([migrator.end(), indexer.end(), http.end()]);
});
const store = new CfxStore(session);
const from = 0x9a9b9acn;
const to = 0x9a9ba11n;
const endpoint = 'https://fixture.invalid/core';
const readArchive = (name) => gunzipSync(readFileSync(`docs/research/crossspace-cfx/${name}`)).toString();
const rpc = new Map(readArchive('i01-t02-mainnet-rpc.jsonl.gz').trim().split('\n').map(line => {
  const capture = JSON.parse(line);
  const request = JSON.parse(capture.request_body);
  return [request.id, { request, result: JSON.parse(capture.response_body).result }];
}));
const expected = rpc.get('window-large').result.logs;
const small = rpc.get('small-3').result;
const runtimeCalls = [];
const pivotReads = new Map([
  ['0x0', 'genesis'],
  ['0x9a9b9ac', 'lower-pivot'],
  ['0x9a9ba11', 'upper-pivot'],
]);
const scanIds = ['window-mid1', 'window-mid2', 'window-mid3', 'window-large-exhausted'];
const fixtureFetch = async (url, init) => {
  assert.equal(url, endpoint);
  const request = JSON.parse(init.body);
  runtimeCalls.push(request);
  let result;
  switch (request.method) {
    case 'cfx_getStatus':
      result = rpc.get('core-status').result;
      break;
    case 'cfx_epochNumber':
      assert.deepEqual(request.params, ['latest_finalized']);
      result = rpc.get('finalized-tag').result;
      break;
    case 'cfx_getBlockByEpochNumber':
      result = rpc.get(pivotReads.get(request.params[0])).result;
      break;
    case 'cfx_scanLogs': {
      const cursor = request.params[0].cursor;
      const capture = scanIds.map(id => rpc.get(id)).find(({request: entry}) => {
        const archived = entry.params[0].cursor;
        return archived?.blockNumber === cursor?.blockNumber && archived?.logIndex === cursor?.logIndex;
      });
      assert.ok(capture);
      assert.deepEqual({ ...capture.request.params[0], limit: 17 }, request.params[0]);
      result = capture.result;
      break;
    }
    default: assert.fail(request.method);
  }
  return Response.json({ jsonrpc: '2.0', id: request.id, result });
};

const connect = () => FinalizedCore.connect(endpoint, fixtureFetch);
const count = async table => Number((await http.query(`SELECT count(*) FROM analytics.${table}`)).rows[0].count);

test('versioned CFX migration, atomic writes, replay, resume, verification and role boundaries', async t => {
  const version = (await migrator.query("SELECT current_setting('server_version') AS version")).rows[0].version;
  t.diagnostic(`PostgreSQL ${version}, Node ${process.version}`);
  const ledger = await migrator.query('SELECT name FROM analytics_migrations.pgmigrations ORDER BY id');
  assert.deepEqual(ledger.rows.map(row => row.name), ['001_create_analytics_schema', '002_create_cfx_index', '003_restrict_cfx_verification']);

  const core = await connect();
  const scan = core.scan(from, to, 17);
  const firstPage = await new CfxPagePreparer(core).prepare((await scan.next()).value);
  await scan.return();

  await t.test('raw, fact and checkpoint write failures each roll back the entire page', async () => {
    await migrator.query(`
      CREATE FUNCTION analytics.fail_cfx_test_write() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'fixture write failure'; END;
      $$
    `);
    try {
      for (const [table, operation] of [['cfx_raw_event', 'INSERT'], ['cfx_fact', 'INSERT'], ['cfx_checkpoint', 'UPDATE']]) {
        await migrator.query(`CREATE TRIGGER fail_test BEFORE ${operation} ON analytics.${table}
          FOR EACH ROW EXECUTE FUNCTION analytics.fail_cfx_test_write()`);
        try {
          await assert.rejects(store.commitPage(firstPage), /fixture write failure/);
          assert.equal(await count('cfx_raw_event'), 0);
          assert.equal(await count('cfx_fact'), 0);
          assert.equal(await store.loadCheckpoint(from, to), null);
        } finally {
          await migrator.query(`DROP TRIGGER fail_test ON analytics.${table}`);
        }
      }
    } finally {
      await migrator.query('DROP FUNCTION analytics.fail_cfx_test_write()');
    }
  });

  await t.test('committed page resumes using the original contract, pivot and cursor', async () => {
    await store.commitPage(firstPage);
    await store.commitPage(firstPage);
    assert.equal(await count('cfx_raw_event'), 17);
    assert.equal(await count('cfx_fact'), 1);
    const checkpoint = await store.loadCheckpoint(from, to);
    assert.equal(checkpoint.completed, false);
    assert.deepEqual(checkpoint.cursor, firstPage.nextCursor);
    assert.deepEqual(checkpoint.contract, firstPage.contract);

    const resumedCore = await connect();
    const preparer = new CfxPagePreparer(resumedCore);
    const resume = resumedCore.scan(from, to, checkpoint.contract.limit, checkpoint);
    for (const count of [17, 7]) {
      const page = (await resume.next()).value;
      assert.equal(page.logs.length, count);
      if (count === 17) assert.deepEqual(page.previousCursor, checkpoint.cursor);
      await store.commitPage(await preparer.prepare(page));
    }
    const span = await store.loadCheckpoint(from, to);
    assert.equal(span.completed, false);
    const end = await preparer.prepare((await resume.next()).value);
    assert.equal(end.logs.length, 0);
    assert.deepEqual(end.upperPivot, end.endPivot);
    await assert.rejects(store.commitPage({ ...end, endPivot: undefined }), /lacks pivot recheck/);
    assert.equal((await store.loadCheckpoint(from, to)).completed, false);
    await store.commitPage(end);
    assert.equal((await store.loadCheckpoint(from, to)).completed, true);
    await resume.return();
    assert.equal(await count('cfx_verification'), 0);
  });

  await t.test('41 raw logs, 2 exact facts, unchanged stats on replay and metadata variation', async () => {
    const preparer = new CfxPagePreparer(core);
    for await (const page of core.scan(from, to, 17)) await store.commitPage(await preparer.prepare(page));
    const {rows: raw} = await http.query('SELECT raw_log, physical_timestamp, parse_status FROM analytics.cfx_raw_event');
    const key = log => `${log.blockHash}:${log.logIndex}`;
    const archived = new Map(expected.map(log => [key(log), log]));
    assert.equal(raw.length, 41);
    assert.equal(raw.filter(row => row.raw_log.topics[0] === CROSS_SPACE_TOPICS.outcome && row.parse_status === 'raw-only').length, 20);
    for (const row of raw) {
      assert.deepEqual(row.raw_log, archived.get(key(row.raw_log)));
      assert.equal(row.physical_timestamp, BigInt(row.raw_log.blockTimestamp).toString());
    }
    const {rows: [result]} = await http.query(`
      SELECT count(*) AS facts, sum(amount_drip) FILTER (WHERE event_name = 'Call') AS forward,
        sum(amount_drip) FILTER (WHERE event_name = 'Withdraw') AS reverse,
        sum(CASE WHEN event_name = 'Call' THEN amount_drip ELSE -amount_drip END) AS net
      FROM analytics.cfx_fact
    `);
    assert.deepEqual(result, { facts: '2', forward: '50000000000000000000', reverse: '599999580000000000000',
      net: '-549999580000000000000' });
    const {rows: timestamp} = await http.query('SELECT event_timestamp FROM analytics.cfx_fact ORDER BY event_timestamp');
    assert.deepEqual(timestamp.map(row => row.event_timestamp), ['1796716561', '1796716848']);
    const changedIndex = firstPage.logs.map(raw => ({ ...raw, transactionIndex: '0xff' }));
    await store.commitPage(await new CfxPagePreparer(core).prepare({ ...firstPage, logs: changedIndex }));
    assert.equal(await count('cfx_raw_event'), 41);
    assert.equal(await count('cfx_fact'), 2);
    assert.equal(await count('cfx_verification'), 0);
  });

  await t.test('canonical content conflicts retain both payloads and invalidate prior verification', async () => {
    const before = await store.loadCheckpoint(from, to);
    await migrator.query(`
      INSERT INTO analytics.cfx_verification (first_epoch, last_epoch, status, utc_from, utc_to, evidence)
      VALUES ($1, $2, 'verified', 1796716561, 1796716849, '{"fixture":true}')
    `, [from, to]);
    const changed = [...firstPage.logs];
    changed[0] = { ...changed[0], data: changed[0].data + '00' };
    const page = await new CfxPagePreparer(core).prepare({ ...firstPage, logs: changed });
    await assert.rejects(store.commitPage(page), CfxPayloadConflict);
    assert.deepEqual(await store.loadCheckpoint(from, to), before);
    assert.equal(await count('cfx_raw_event'), 41);
    assert.equal(await count('cfx_fact'), 2);
    const {rows: [conflict, previous]} = await http.query(
      'SELECT status, evidence FROM analytics.cfx_verification ORDER BY status');
    assert.equal(conflict.status, 'conflict');
    assert.deepEqual(conflict.evidence.stored.raw_log, firstPage.logs[0]);
    assert.deepEqual(conflict.evidence.received.raw, changed[0]);
    assert.equal(previous.status, 'invalidated');
  });

  await t.test('an advancing page conflict discards preceding writes and its new checkpoint', async () => {
    const contract = core.scanContract(from, from, 17);
    const upperPivot = (await core.pivotAt(from));
    const previouslyKnown = firstPage.logs[0];
    const newLog = { ...previouslyKnown, logIndex: '0x77' };
    const conflictingLog = { ...previouslyKnown, data: '0x' };
    const page = await new CfxPagePreparer(core).prepare({
      contract, previousCursor: null, upperPivot, nextCursor: {blockNumber: '0x1', logIndex: previouslyKnown.logIndex},
      logs: [newLog, conflictingLog],
    });
    await assert.rejects(store.commitPage(page), CfxPayloadConflict);
    assert.equal(await count('cfx_raw_event'), 41);
    assert.equal(await count('cfx_fact'), 2);
    assert.equal(await store.loadCheckpoint(from, from), null);
    assert.equal(await count('cfx_verification'), 3);
  });

  await t.test('Create and failed ABI stay raw, and maximum uint256 keeps its distinct pivot timestamp', async () => {
    const create = JSON.parse(readArchive('i01-t03-evidence.json.gz')).local_dev.results
      .find(result => result.name === 'create_success').canonical[0];
    const blockHash = '0x' + '12'.repeat(32);
    const epoch = to + 1n;
    const epochNumber = '0x' + epoch.toString(16);
    const rawCreate = { ...create, address: CROSS_SPACE_CORE_ADDRESS, epochNumber, blockHash };
    const invalid = { ...small.logs[0], blockHash, epochNumber, logIndex: '0x1', data: '0x01' };
    const clock = {epoch, hash: '0x' + '13'.repeat(32), parentHash: firstPage.upperPivot.hash, timestamp: 1796716851n};
    const contract = core.scanContract(epoch, epoch, 17);
    const positive = { ...small.logs[2], blockHash, epochNumber, logIndex: '0x2',
      data: '0x' + 'f'.repeat(64) + small.logs[2].data.slice(66) };
    const nextCursor = {blockNumber: '0x1779ed58', logIndex: '0x2'};
    const page = await new CfxPagePreparer(core).prepare({
      contract, previousCursor: null, upperPivot: clock, nextCursor, logs: [rawCreate, invalid, positive],
    });
    await store.commitPage(page);
    const {rows} = await http.query(
      'SELECT raw_log, parse_status, parse_error FROM analytics.cfx_raw_event WHERE block_hash = $1 ORDER BY log_index', [blockHash]);
    assert.deepEqual(rows.map(row => row.raw_log), page.logs);
    assert.deepEqual(rows.map(row => row.parse_status), ['raw-only', 'unresolved', 'resolved']);
    assert.match(rows[1].parse_error, /dynamic event head/);
    assert.equal(await count('cfx_fact'), 3);
    const {rows: [fact]} = await http.query(`
      SELECT amount_drip, physical_timestamp, event_timestamp
      FROM analytics.cfx_fact JOIN analytics.cfx_raw_event USING (block_hash, log_index)
      WHERE block_hash = $1
    `, [blockHash]);
    assert.deepEqual(fact, {amount_drip: ((1n << 256n) - 1n).toString(),
      physical_timestamp: BigInt(positive.blockTimestamp).toString(), event_timestamp: clock.timestamp.toString()});
    assert.notEqual(fact.physical_timestamp, fact.event_timestamp);
    assert.equal((await store.loadCheckpoint(epoch, epoch)).completed, false);
    await store.commitPage({ ...page, previousCursor: nextCursor, nextCursor: undefined, events: [], logs: [], endPivot: clock });
    assert.equal((await store.loadCheckpoint(epoch, epoch)).completed, true);
    assert.equal(await count('cfx_verification'), 3);
  });

  await t.test('HTTP has SELECT only and Indexer has write grants without DDL', async () => {
    for (const table of ['cfx_raw_event', 'cfx_fact', 'cfx_checkpoint', 'cfx_verification']) {
      await http.query(`SELECT * FROM analytics.${table} LIMIT 0`);
      await assert.rejects(http.query(`DELETE FROM analytics.${table}`), {code: '42501'});
      await assert.rejects(http.query(`INSERT INTO analytics.${table} DEFAULT VALUES`), {code: '42501'});
      await assert.rejects(indexer.query(`ALTER TABLE analytics.${table} ADD COLUMN forbidden text`), {code: '42501'});
      await assert.rejects(indexer.query(`DELETE FROM analytics.${table}`), {code: '42501'});
    }
    await assert.rejects(indexer.query('UPDATE analytics.cfx_checkpoint SET upper_pivot_hash = \'altered\''), {code: '42501'});
  });

  await t.test('v1 and v2 distinguish event inserts from canonical conflicts at proof anchors', async () => {
    await migrator.query('TRUNCATE analytics.cfx_fact, analytics.cfx_raw_event, analytics.cfx_checkpoint, analytics.cfx_verification');
    for (const kind of ['cfx-reviewed-v1', 'cfx-reviewed-v2']) {
      for (const [label, first] of [['upper-anchor', from - 1n], ['event', from], ['lower-predecessor', from + 1n]]) {
        const end = first + 1n;
        const evidence = {kind, label, boundary: {lower: {at: {epoch: String(first)}}, upper: {at: {epoch: String(end)}}}};
        await migrator.query(`INSERT INTO analytics.cfx_verification (first_epoch, last_epoch, status, utc_from, utc_to, evidence)
          VALUES ($1, $2, 'verified', 1, 2, $3)`, [first - 1n, end, evidence]);
      }
    }
    const contract = core.scanContract(from, from, 17);
    const upperPivot = await core.pivotAt(from);
    const raw = {...firstPage.logs.find(log => log.topics[0] === CROSS_SPACE_TOPICS.outcome), epochNumber: `0x${from.toString(16)}`};
    const page = await new CfxPagePreparer(core).prepare({contract, previousCursor: null, upperPivot,
      nextCursor: {blockNumber: '0x1', logIndex: raw.logIndex}, logs: [raw]});
    await store.commitPage(page);
    const summaries = async () => (await http.query(`SELECT evidence->>'kind' AS kind, evidence->>'label' AS label, status
      FROM analytics.cfx_verification WHERE status <> 'conflict' ORDER BY kind, label`)).rows;
    assert.deepEqual(await summaries(), ['cfx-reviewed-v1', 'cfx-reviewed-v2'].flatMap(kind => [
      {kind, label: 'event', status: 'invalidated'},
      {kind, label: 'lower-predecessor', status: 'verified'},
      {kind, label: 'upper-anchor', status: 'verified'},
    ]));
    await store.recordConflict(from, from, {kind: 'finalized-pivot'});
    assert((await summaries()).every(row => row.status === 'invalidated'));
  });
});
