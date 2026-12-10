import type pg from 'pg';
import { isDeepStrictEqual } from 'node:util';
import { readMesonLedger } from './ledger.js';
import { reconcileMeson } from './reconcile.js';
import { MesonStore, mesonDataVersion } from './store.js';
import { checkWindow, MESON_END_BLOCK, MESON_FIRST_BLOCK, MESON_FROM, MESON_RULE, MESON_TO, POD } from './window.js';

interface SegmentRow {first_block: string; end_block: string; data_version: string}

export async function registerMesonWindow(db: pg.PoolClient, ledgerPath: string) {
  const {rpc, sha256} = readMesonLedger(ledgerPath);
  const window = await checkWindow(rpc);
  const store = new MesonStore(db);
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ');
  try {
    const {rows: [checkpoint]} = await db.query<{next_block: string; end_block: string; contract: {rule: string; asset: string; from: string; to: string; lowerHash: string; upperHash: string}}>(
      'SELECT next_block, end_block, contract FROM analytics.meson_checkpoint WHERE first_block=$1', [MESON_FIRST_BLOCK]);
    if (!checkpoint || BigInt(checkpoint.end_block) !== MESON_END_BLOCK || checkpoint.contract.rule !== MESON_RULE ||
      checkpoint.contract.asset !== POD || checkpoint.contract.from !== MESON_FROM || checkpoint.contract.to !== MESON_TO ||
      checkpoint.contract.lowerHash !== window.lower.hash || checkpoint.contract.upperHash !== window.upper.hash) throw new Error('Meson registration lacks the approved acquisition contract');
    const {rows: segments} = await db.query<SegmentRow>(
      'SELECT * FROM analytics.meson_segment WHERE first_block >= $1 AND end_block <= $2 ORDER BY first_block',
      [MESON_FIRST_BLOCK, MESON_END_BLOCK]);
    let next = MESON_FIRST_BLOCK, registered = 0;
    const details: Array<{first: string; end: string; dataVersion: string; summary: Awaited<ReturnType<typeof reconcileMeson>>}> = [];
    for (const row of segments) {
      if (BigInt(row.first_block) !== next) throw new Error(`Meson registration found a checkpoint gap at ${next}`);
      const segment = await store.readSegment(next);
      if (!segment) throw new Error(`missing Meson segment at ${next}`);
      const dataVersion = mesonDataVersion(segment);
      if (dataVersion !== row.data_version) throw new Error(`Meson registration data version changed at ${next}`);
      const summary = await reconcileMeson(segment, rpc);
      const {rows: groups} = await db.query<{direction: string; chain: string; count: string; raw: string; unknown: string}>(`
        SELECT direction, counterparty AS chain, count(*)::text AS count, coalesce(sum(amount),0)::text AS raw,
          count(*) FILTER (WHERE amount IS NULL)::text AS unknown
        FROM analytics.meson_event WHERE segment_first=$1 AND asset=$2
        GROUP BY direction,counterparty ORDER BY direction,counterparty`, [next, POD]);
      if (!isDeepStrictEqual(groups, summary.groups)) throw new Error(`Meson stored aggregate differs at ${next}`);
      details.push({first: row.first_block, end: row.end_block, dataVersion, summary});
      if (summary.unresolvedAssets === 0) {
        const evidence = {rule: MESON_RULE, asset: POD, method: 'single-archive-independent-receipts-v1', ledgerSha256: sha256,
          operations: summary.pod, unresolvedAmounts: summary.unresolvedAmounts};
        await db.query(`INSERT INTO analytics.meson_verification(first_block,data_version,evidence) VALUES ($1,$2,$3)
          ON CONFLICT (first_block) DO NOTHING`, [next, dataVersion, evidence]);
        const {rows: [verified]} = await db.query<{data_version: string; evidence: typeof evidence}>(
          'SELECT data_version,evidence FROM analytics.meson_verification WHERE first_block=$1', [next]);
        if (verified?.data_version !== dataVersion || verified.evidence.rule !== MESON_RULE || verified.evidence.asset !== POD ||
          verified.evidence.method !== evidence.method || verified.evidence.operations !== evidence.operations ||
          verified.evidence.unresolvedAmounts !== evidence.unresolvedAmounts) throw new Error(`Meson prior verification differs at ${next}`);
        registered++;
      }
      next = BigInt(row.end_block);
    }
    if (next !== BigInt(checkpoint.next_block)) throw new Error('Meson checkpoint does not bind the reconciled segments');
    await db.query('COMMIT');
    return {ledgerSha256: sha256, next: next.toString(), registered, details};
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  }
}
