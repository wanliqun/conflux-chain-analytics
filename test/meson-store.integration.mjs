import assert from 'node:assert/strict';
import pg from 'pg';
import { MesonStore, mesonDataVersion } from '../dist/src/meson/store.js';
import { reconcileMeson } from '../dist/src/meson/reconcile.js';
import { readMesonLedger } from '../dist/src/meson/ledger.js';
import { MESON_FIRST_BLOCK } from '../dist/src/meson/window.js';

const pool = new pg.Pool({connectionString: process.env.DATABASE_URL});
const client = await pool.connect();
const store = new MesonStore(client);
try {
  // Synthetic segment outside the real window. Failing the second insert must roll back all row types.
  const anchor = {firstHash: 'fake-first', endHash: 'fake-next'};
  const first = 1n + BigInt(Date.now() % 1_000_000);
  const end = first + 1n;
  const raw = {blockNumber: `0x${first.toString(16)}`, blockHash: `mock-${first}`, logIndex: '0x0', transactionHash: 'mock'};
  const mock = {id: `mock-${first}`, raw, timestamp: '1', direction: 'inbound', asset: null, reason: 'missing'};
  const segment = {first: first.toString(), end: end.toString(), fromTime: '0', toTime: '2', anchor, events: [mock]};
  assert.equal(await store.freeze(first, end, {test: true}), first);
  await assert.rejects(store.save(first, {...segment, events: [mock, mock]}), error => error.code === '23505');
  assert.equal(await store.freeze(first, end, {test: true}), first);
  assert.equal(await store.readSegment(first), null);
  // Keep the synthetic test isolated from production-window evidence and HTTP query dates.
  await store.save(first, segment);
  await store.save(first, segment);
  assert.equal(await store.freeze(first, end, {test: true}), end);
  await assert.rejects(store.save(first, {...segment, events: []}), /replay payload conflict/);
  await assert.rejects(client.query(`INSERT INTO analytics.meson_event
    (event_id,segment_first,block_number,block_hash,log_index,tx_hash,event_time,direction,document)
    VALUES ('late',$1,$1,'late',1,'late',1,'inbound','{}')`, [first]), /open checkpoint segment/);
  await assert.rejects(store.freeze(first, end, {test: false}), /contract changed/);
  const result = await store.readSegment(MESON_FIRST_BLOCK);
  assert.ok(result);
  const {rpc} = readMesonLedger(process.env.CCA_MESON_RPC_LEDGER);
  const summary = await reconcileMeson(result, rpc);
  assert.ok(summary.pod > 0);
  await store.save(MESON_FIRST_BLOCK, result);
  assert.equal(mesonDataVersion(await store.readSegment(MESON_FIRST_BLOCK)), mesonDataVersion(result));
  await assert.rejects(client.query('INSERT INTO analytics.meson_verification VALUES ($1,$2,$3)',
    [MESON_FIRST_BLOCK, mesonDataVersion(result), {}]), error => error.code === '42501');
  console.log(JSON.stringify({small: summary, version: mesonDataVersion(result), rollback: 'passed', replay: 'passed', role: 'passed'}));
} finally {
  client.release();
  await pool.end();
}
