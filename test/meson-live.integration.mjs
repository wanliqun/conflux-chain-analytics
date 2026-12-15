import assert from 'node:assert/strict';
import pg from 'pg';
import { buildApp } from '../dist/src/app.js';
import { MESON_LOCK } from '../dist/src/meson/indexing.js';
import { runMesonCycle } from '../dist/src/meson/live.js';
import { MesonAnalyticsService } from '../dist/src/meson/service.js';
import { MESON_ESPACE_MAINNET_PROXY as PROXY, MESON_COMPLETION_TOPICS } from '../dist/src/meson/decoder.js';
import { ERC20_TRANSFER, hex, MESON_FIRST_BLOCK, MESON_END_BLOCK as START, MESON_FROM, MESON_TO, POD, USDT0, USDT0_IMPLEMENTATION } from '../dist/src/meson/window.js';
const owner = new pg.Pool({connectionString: process.env.CCA_TEST_MESON_OWNER});
const indexer = new pg.Pool({connectionString: process.env.CCA_TEST_MESON_INDEXER});
const verifier = new pg.Pool({connectionString: process.env.CCA_TEST_MESON_VERIFIER});
const reader = new pg.Pool({connectionString: process.env.CCA_TEST_MESON_HTTP});
const [db, registrar, denied] = await Promise.all([indexer.connect(), verifier.connect(), reader.connect()]);
const app = buildApp(() => reader.query('SELECT 1'), {meson: new MesonAnalyticsService(reader)});
const startTs = BigInt(Date.parse(MESON_TO) / 1000);
const hash = i => '0x' + i.toString(16).padStart(64, '0');
const oldEndHash = '0x6cada27ee2871f902b027ccfa56be68acbba58f16260d258951256ea6008ba3e';
const callback = i => i === 0n ? oldEndHash : hash(100n + i);
const format = n => new Date(Number(startTs + BigInt(n)) * 1000).toISOString();
const topics = Object.values(MESON_COMPLETION_TOPICS);
const release = '0x0104a817c800c80000000000eca06a900000000000006b10e8f301f72003c602';
const execute = '0x0106fc23ac00c800000000000e1fb63e0000000000006b10e6c923290201f720';
const amount = i => i !== 1n ? 20_000_000_000n : 30_000_000_000n;
let tip = START + 1n, detached = false, fault = false;
let logReads = 0, receiptReads = 0;
const fixtures = Array.from({length: 3}, (_, i) => {
  const n = BigInt(i), inbound = n !== 1n;
  const log = {address: PROXY, blockHash: callback(n), blockNumber: hex(START+n), blockTimestamp: hex(startTs+1n),
    transactionHash: hash(1000n+n), transactionIndex: '0x0', logIndex: '0x1', transactionLogIndex: '0x1', removed: false,
    data: '0x', topics: inbound ? [topics[0], release] : [topics[1], execute]};
  const toWord = address => `0x${'0'.repeat(24)}${address.slice(2)}`;
  const transfer = {...log, address: POD, logIndex:'0x0',transactionLogIndex:'0x0', data: hash(amount(n)),
    topics: [ERC20_TRANSFER, ...(inbound ? [toWord(PROXY),hash(999n)] : [hash(999n),toWord(PROXY)])]};
  return {log, receipt: {status: '0x1', logs: [transfer, log], transactionHash: log.transactionHash,
    blockHash: log.blockHash, blockNumber: log.blockNumber, transactionIndex: log.transactionIndex}};
});
const rpc = {async read(method, params) {
  if (method === 'eth_getBlockByNumber') {
    const n = params[0] === 'finalized' ? tip : BigInt(params[0]);
    const i = n-START;
    return {number: hex(n), hash: detached && i === 3n ? hash(333n) : callback(i),
      parentHash: callback(i-1n), timestamp: hex(startTs+(i < 3n ? 1n : 3n+i-3n)),
      transactions: i >= 0n && i < 3n ? [fixtures[Number(i)].log.transactionHash] : []};
  }
  if (method === 'eth_getLogs') {
    logReads++;
    if (fault) throw Error('injected transport interruption after freeze');
    const q = params[0];
    return fixtures.filter(e => BigInt(q.fromBlock) <= BigInt(e.log.blockNumber) &&
      BigInt(e.log.blockNumber) <= BigInt(q.toBlock)).map(e => e.log);
  }
  if (method === 'eth_getTransactionReceipt') {receiptReads++; return fixtures.find(e => e.log.transactionHash === params[0])?.receipt;}
  if (method === 'eth_call') return params[0].to === PROXY ? '0x'+'0'.repeat(24)+POD.slice(2) : hash(6n);
  if (method === 'eth_getStorageAt') return '0x'+'0'.repeat(24)+(params[0] === PROXY ?
    'b4e1a2f4622ae30e7b70b7bbc00467cde289b71b' : '98e7e5fac1ed4e1932a0c73559aee28ce72f7d9a');
  throw Error(`unexpected mock method ${method}`);
}};
const cfg = {start: START, blocks: 1n, minBlocks: 1n, pollMs: 1000, requests: 100, maxRuntimeMs: 60000};
const origin = await app.listen({host:'127.0.0.1',port:0});
const query = async (from, to) => {
  const response = await fetch(`${origin}/v1/cross-chain/meson/summary?${new URLSearchParams({from,to})}`);
  assert.equal(response.status,200);
  return response.json();
};
const historical = async () => {
  const body = await query(MESON_FROM, MESON_TO);
  assert.equal(body.status, 'complete');
  assert.deepEqual(body.metrics.map(m => m.count), ['56', '99']);
  assert.equal(body.quality.verification.segments.length, 23);
};

async function prefix() {
  const end = MESON_FIRST_BLOCK;
  const start = end - 3n;
  const config = {...cfg, start, prefixEnd: end, blocks: 2n, minBlocks: 2n, usdt0Units: true};
  const midnight = BigInt(Date.parse(MESON_FROM) / 1000);
  const blockHash = height => height === end ? '0x948af594f70fe306464be7a16e67829b86dbdc93e12a4092780f489c844dc3af' : hash(height);
  const time = height => midnight + height - end + (height === end ? 2n : 0n);
  const word = address => hash(BigInt(address));
  const operations = [start, end - 1n].map(height => {
    const tx = hash(height + 100n);
    const encoded = (BigInt(release) & ~(255n << 24n)) | (2n << 24n);
    const log = {...fixtures[0].log, blockNumber: hex(height), blockTimestamp: hex(time(height)), blockHash: blockHash(height),
      transactionHash: tx, topics: [topics[0], hash(encoded)]};
    const transfer = {...log, address: USDT0, logIndex: '0x0', transactionLogIndex: '0x0', data: hash(amount(0n) - 1n),
      topics: [ERC20_TRANSFER, word(PROXY), hash(999n)]};
    return {log, receipt: {...fixtures[0].receipt, blockHash: log.blockHash, blockNumber: log.blockNumber,
      transactionHash: tx, logs: [transfer, log]}};
  });
  const scans = [];
  const source = {async read(method, params) {
    if (method === 'eth_getBlockByNumber') {
      const height = params[0] === 'finalized' ? end : BigInt(params[0]);
      return {number: hex(height), hash: blockHash(height), timestamp: hex(time(height)), parentHash: blockHash(height - 1n),
        transactions: operations.filter(row => row.log.blockNumber === hex(height)).map(row => row.log.transactionHash)};
    }
    if (method === 'eth_getLogs') {
      const lower = BigInt(params[0].fromBlock), upper = BigInt(params[0].toBlock);
      scans.push([lower, upper]);
      return operations.map(row => row.log).filter(log => BigInt(log.blockNumber) >= lower && BigInt(log.blockNumber) <= upper);
    }
    if (method === 'eth_getTransactionReceipt') return operations.find(row => row.log.transactionHash === params[0]).receipt;
    if (method === 'eth_call') return params[0].to === PROXY ? word(USDT0) : hash(6n);
    if (method === 'eth_getStorageAt') {
      if (params[0] === PROXY) return word('0xb4e1a2f4622ae30e7b70b7bbc00467cde289b71b');
      return params[2] === hex(start) ? word(USDT0_IMPLEMENTATION) : hash(1n);
    }
    throw new Error(method);
  }};
  const first = await runMesonCycle(db, registrar, source, config);
  assert.equal(first.registered, true);
  assert.deepEqual(first.unresolved, []);
  await assert.rejects(runMesonCycle(db, registrar, source, {...config, start: start - 1n}), /stream start is fixed/);
  await assert.rejects(runMesonCycle(db, denied, source, config), error => error.code === '42501');
  const offline = {read() {throw Error('finished prefix must not poll or reacquire');}};
  assert.equal((await runMesonCycle(db, registrar, offline, config)).state, 'registered_pending');
  assert.deepEqual(await runMesonCycle(db, registrar, offline, config), {state: 'prefix_indexed', end: String(end)});
  assert.deepEqual(scans, [[start, start + 1n], [end - 1n, end - 1n]]);
  const queryStable = async (from, to) => {
    const utc = seconds => new Date(Number(seconds) * 1000).toISOString();
    const params = new URLSearchParams({from: utc(from), to: utc(to), asset: USDT0});
    const response = await fetch(`${origin}/v1/cross-chain/meson/assets/summary?${params}`);
    assert.equal(response.status, 200);
    return response.json();
  };
  const proved = await queryStable(time(start), midnight - 1n);
  assert.equal(proved.status, 'complete');
  assert.equal(proved.metrics[0].encodedGross.raw, String(amount(0n)));
  const changed = await queryStable(midnight - 1n, midnight);
  assert.equal(changed.status, 'partial');
  assert.equal(changed.metrics[0].encodedGross, null);
  assert.equal(changed.quality.resolution.unresolvedAmountCount, '1');
  assert.equal((await db.query('SELECT to_time FROM analytics.meson_segment WHERE end_block=$1', [end])).rows[0].to_time, String(midnight));
}
try {
  assert.equal((await db.query('SELECT pg_try_advisory_lock($1) AS acquired',[MESON_LOCK])).rows[0].acquired,true);
  await historical();
  await assert.rejects(runMesonCycle(db, registrar, rpc, {...cfg,start:START+1n}), /does not extend the existing tail/);
  await assert.rejects(runMesonCycle(db, denied, rpc, cfg), error => error.code === '42501');
  assert.equal((await db.query('SELECT count(*) FROM analytics.meson_live_evidence')).rows[0].count,'1');
  assert.equal((await query(format(1),format(2))).status,'unavailable');
  assert.deepEqual(await runMesonCycle(db, registrar, rpc, cfg), {state:'registered_pending'});
  assert.equal(logReads,1);
  await assert.rejects(runMesonCycle(db, registrar, rpc, {...cfg,start:START+1n}), /stream start is fixed/);
  assert.deepEqual(await runMesonCycle(db, registrar, rpc, cfg), {state:'waiting_finality'});

  tip = START + 2n;
  assert.deepEqual(await runMesonCycle(db, registrar, rpc, {...cfg,blocks:2n,minBlocks:2n}), {state:'waiting_finality'});
  fault = true;
  await assert.rejects(runMesonCycle(db, registrar, rpc, cfg), /injected transport interruption/);
  assert.equal((await db.query('SELECT next_block FROM analytics.meson_checkpoint WHERE first_block=$1',[START+1n])).rows[0].next_block,String(START+1n));
  tip = START + 3n; fault = false;
  const recovered = await runMesonCycle(db, registrar, rpc, {...cfg,blocks:2n});
  assert.equal(recovered.end,String(START+2n));
  assert.equal((await query(format(1),format(2))).status,'unavailable');
  const next = await runMesonCycle(db, registrar, rpc, cfg);
  assert.equal(next.end,String(START+3n));
  const midnight = await query(MESON_TO,format(1));
  assert.equal(midnight.status,'complete');
  assert.deepEqual(midnight.metrics.map(m => m.count),['0','0']);
  const sameSecond = await query(format(1),format(2));
  assert.equal(sameSecond.status,'complete');
  assert.deepEqual(sameSecond.metrics.map(m => m.count),['2','1']);
  assert.deepEqual(sameSecond.metrics.map(m => m.encodedGross.raw),['40000000000','30000000000']);
  assert.equal((await query(format(2),format(3))).metrics[0].count,'0');
  assert.equal((await query(format(3),format(4))).status,'unavailable');
  assert.equal((await db.query('SELECT count(*) FROM analytics.meson_verification')).rows[0].count,'26');
  assert.equal(receiptReads,3);
  await prefix();
  await historical();
  assert.equal((await runMesonCycle(db, registrar, rpc, cfg)).state, 'waiting_finality');

  const admin = await owner.connect();
  try {
    await admin.query('BEGIN');
    await admin.query(`UPDATE analytics.meson_event SET amount=amount+1 WHERE segment_first=$1`,[START+1n]);
    assert.equal((await query(format(1),format(2))).status,'complete','audit follows the same commit as the change');
    await admin.query('COMMIT');
  } finally {admin.release();}
  const invalid = await query(format(1),format(2));
  assert.equal(invalid.status,'unavailable');
  assert.equal(invalid.quality.coverage.gaps[0].reason,'verification_invalidated');
  assert.equal((await query(MESON_TO,format(3))).status,'partial');
  await historical();
  detached = true; tip = START+4n;
  await assert.rejects(runMesonCycle(db, registrar, rpc, cfg), /canonical anchor changed/);
  const conflict = await query(format(2),format(3));
  assert.equal(conflict.status,'unavailable');
  assert.equal(conflict.quality.coverage.gaps[0].reason,'canonical_conflict');
  assert.equal((await db.query('SELECT count(*) FROM analytics.meson_conflict')).rows[0].count,'2');
  await historical();
  console.log(JSON.stringify({historical:'complete: 23 segments, 56 in / 99 out', dynamic:'3 additional segments',
    sameSecond:'2 in / 1 out', registrationResume:'no reacquisition', frozenResume:recovered, invalidation:'transactional',
    canonicalConflict:'isolated', origin, logReads, receiptReads}));
} finally {
  await app.close(); db.release(true); registrar.release(); denied.release();
  await Promise.all([owner.end(),indexer.end(),verifier.end(),reader.end()]);
}
