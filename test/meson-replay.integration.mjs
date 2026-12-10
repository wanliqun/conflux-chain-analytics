import assert from 'node:assert/strict';
import pg from 'pg';
import { indexMesonWindow } from '../dist/src/meson/indexing.js';
import { readMesonLedger } from '../dist/src/meson/ledger.js';
import { mesonDataVersion, MesonStore } from '../dist/src/meson/store.js';
import { MESON_END_BLOCK, MESON_FIRST_BLOCK } from '../dist/src/meson/window.js';

const original = new pg.Pool({connectionString: process.env.DATABASE_URL});
const replay = new pg.Pool({connectionString: process.env.CCA_MESON_REPLAY_DATABASE_URL});
const originalClient = await original.connect();
const replayClient = await replay.connect();
try {
  const initial = await replayClient.query('SELECT count(*)::text AS count FROM analytics.meson_segment');
  assert.equal(initial.rows[0].count, '0', 'replay requires a fresh migrated isolated database');
  const {rpc} = readMesonLedger(process.env.CCA_MESON_RPC_LEDGER);
  const left = new MesonStore(originalClient), right = new MesonStore(replayClient);
  await indexMesonWindow(right, rpc, 'full');
  let next = MESON_FIRST_BLOCK, segments = 0, events = 0;
  while (next < MESON_END_BLOCK) {
    const a = await left.readSegment(next);
    const b = await right.readSegment(next);
    assert.ok(a && b, `missing ${next}`);
    assert.equal(mesonDataVersion(a), mesonDataVersion(b));
    next = BigInt(a.end);
    segments++;
    events += a.events.length;
  }
  const checkpoints = await Promise.all([originalClient, replayClient].map(c => c.query(
    'SELECT * FROM analytics.meson_checkpoint WHERE first_block=$1', [MESON_FIRST_BLOCK])));
  assert.deepEqual(checkpoints[0].rows, checkpoints[1].rows);
  console.log(JSON.stringify({offlineReplay: 'passed', segments, events, checkpoint: next.toString()}));
} finally {
  originalClient.release(); replayClient.release();
  await original.end(); await replay.end();
}
