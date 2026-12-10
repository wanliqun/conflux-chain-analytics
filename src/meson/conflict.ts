import { createHash } from 'node:crypto';
import type pg from 'pg';

export class MesonDataConflict extends Error {
  constructor(message: string, readonly evidence: object = {}, readonly kind: 'canonical' | 'data_version' = 'data_version') {
    super(message);
  }
}

export async function saveMesonConflict(db: pg.PoolClient, first: bigint, error: MesonDataConflict, boundary?: bigint) {
  const evidence = {reason: error.message, details: error.evidence};
  const fingerprint = createHash('sha256').update(JSON.stringify(evidence)).digest('hex');
  // One SQL transaction records evidence and suppresses all published segments sharing the conflicting anchor.
  await db.query(`INSERT INTO analytics.meson_conflict (first_block, kind, fingerprint, evidence)
    SELECT first_block, $2, $3, $4 FROM (
      SELECT $1::bigint AS first_block
      UNION SELECT first_block FROM analytics.meson_segment WHERE first_block = $5 OR end_block = $5
    ) affected ON CONFLICT DO NOTHING`, [first, error.kind, fingerprint, evidence, boundary ?? null]);
}
