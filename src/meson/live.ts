import { isDeepStrictEqual } from 'node:util';
import type pg from 'pg';
import { MesonDataConflict, saveMesonConflict } from './conflict.js';
import { MESON_COMPLETION_TOPICS, MESON_ESPACE_MAINNET_PROXY } from './decoder.js';
import { prepareSegment } from './indexing.js';
import { replayWitness, SegmentWitness, type Witness, witnessDigest } from './live-rpc.js';
import { reconcileMeson } from './reconcile.js';
import { ESPACE_ARCHIVE, type MesonRpc } from './rpc.js';
import { MesonStore, mesonDataVersion } from './store.js';
import { type CanonicalBlock, MESON_RULE, POD, readBlock } from './window.js';

const LIVE_MODE = 'meson-live-v1';
export const LIVE_METHOD = 'single-archive-independent-receipts-v1';
export type LiveConfig = {start: bigint; blocks: bigint; minBlocks: bigint; pollMs: number; requests: number; maxRuntimeMs: number};

export function readMesonLiveConfig(env: NodeJS.ProcessEnv): LiveConfig {
  function number(name: string, fallback: number | undefined, min: number, max: number) {
    const input = env[name] ?? fallback?.toString();
    const value = Number(input);
    if (!input || !/^\d+$/.test(input) || !Number.isSafeInteger(value) || value < min || value > max) {
      throw new Error(`${name} must be an integer in [${min}, ${max}]`);
    }
    return value;
  }
  const blocks = number('CCA_MESON_SEGMENT_BLOCKS', 256, 1, 2000);
  return {start: BigInt(number('CCA_MESON_START_BLOCK', undefined, 1, Number.MAX_SAFE_INTEGER)),
    blocks: BigInt(blocks), minBlocks: BigInt(number('CCA_MESON_MIN_SEGMENT_BLOCKS', Math.min(blocks, 64), 1, blocks)),
    pollMs: number('CCA_MESON_POLL_MS', 60_000, 1000, 3600_000),
    requests: number('CCA_MESON_MAX_REQUESTS', undefined, 1, 500_000),
    maxRuntimeMs: number('CCA_MESON_MAX_RUNTIME_MS', undefined, 1000, 7 * 86_400_000)};
}

interface Contract {
  mode: string;
  streamStart: string;
  lowerHash: string;
  lowerTime: string;
  upperHash: string;
  readFromTime: string;
  upperTime: string;
  endpoint: string;
  chainId: string;
  proxy: string;
  topics: string[];
  asset: string;
  rule: string;
}
interface Frozen {first_block: string; end_block: string; next_block: string; contract: Contract}
interface Tail {first_block: string; end_block: string; to_time: string; end_hash: string}
interface Pending {first_block: string; data_version: string; digest: string; requests: Witness[]}

function contract(config: LiveConfig, lower: CanonicalBlock, upper: CanonicalBlock, time: string): Contract {
  return {mode: LIVE_MODE, streamStart: config.start.toString(), lowerHash: lower.hash, lowerTime: BigInt(lower.timestamp).toString(), upperHash: upper.hash,
    readFromTime: time, upperTime: BigInt(upper.timestamp).toString(), endpoint: ESPACE_ARCHIVE, chainId: '0x406',
    proxy: MESON_ESPACE_MAINNET_PROXY, topics: Object.values(MESON_COMPLETION_TOPICS), asset: POD, rule: MESON_RULE};
}

async function checkAnchor(db: pg.PoolClient, affected: bigint, height: bigint, block: CanonicalBlock, hash: string, time?: string) {
  if (block.hash === hash && (time === undefined || time === BigInt(block.timestamp).toString())) return;
  const fault = new MesonDataConflict('Meson frozen canonical anchor changed', {height: height.toString(),
    expected: {hash, time}, observed: {hash: block.hash, time: BigInt(block.timestamp).toString()}}, 'canonical');
  await saveMesonConflict(db, affected, fault, height);
  throw fault;
}

async function registerPending(db: pg.PoolClient, registrar: pg.PoolClient, streamStart: bigint) {
  const {rows: [pending]} = await registrar.query<Pending>(`
    SELECT w.* FROM analytics.meson_live_evidence w
    JOIN analytics.meson_checkpoint p ON p.first_block=w.first_block AND p.next_block=p.end_block
    JOIN analytics.meson_segment s ON s.first_block=w.first_block
    LEFT JOIN analytics.meson_verification v ON v.first_block=w.first_block AND v.data_version=s.data_version
      AND v.evidence->>'asset'=$1 AND v.evidence->>'rule'=$2 AND v.evidence->>'method'=$3 AND v.evidence->>'ledgerSha256'=w.digest
    WHERE p.contract->>'mode'=$4 AND p.contract->>'streamStart'=$5 AND v.first_block IS NULL
      AND NOT EXISTS (SELECT FROM analytics.meson_conflict c WHERE c.first_block=w.first_block)
      AND NOT EXISTS (SELECT FROM analytics.meson_event e WHERE e.segment_first=w.first_block AND e.asset IS NULL)
    ORDER BY w.first_block LIMIT 1`, [POD, MESON_RULE, LIVE_METHOD, LIVE_MODE, streamStart.toString()]);
  if (!pending) return false;
  const first = BigInt(pending.first_block);
  await registrar.query('BEGIN ISOLATION LEVEL REPEATABLE READ');
  try {
    const segment = await new MesonStore(registrar).readSegment(first);
    if (!segment || pending.digest !== witnessDigest(pending.requests) || mesonDataVersion(segment) !== pending.data_version) {
      throw new MesonDataConflict('Meson live witness and stored data version differ', {first: pending.first_block, expected: pending.data_version});
    }
    const summary = await reconcileMeson(segment, replayWitness(pending.requests));
    const {rows: groups} = await registrar.query(`SELECT direction,counterparty AS chain,count(*)::text AS count,
      coalesce(sum(amount),0)::text AS raw,count(*) FILTER (WHERE amount IS NULL)::text AS unknown
      FROM analytics.meson_event WHERE segment_first=$1 AND asset=$2
      GROUP BY direction,counterparty ORDER BY direction,counterparty`, [first, POD]);
    if (!isDeepStrictEqual(groups, summary.groups)) throw new MesonDataConflict('Meson live stored rollup differs from receipt calculation');
    if (summary.unresolvedAssets === 0) {
      const evidence = {method: LIVE_METHOD, rule: MESON_RULE, asset: POD, ledgerSha256: pending.digest,
        operations: summary.pod, unresolvedAmounts: summary.unresolvedAmounts};
      const result = await registrar.query(`INSERT INTO analytics.meson_verification(first_block,data_version,evidence)
        SELECT $1,$2,$3 WHERE NOT EXISTS (SELECT FROM analytics.meson_conflict WHERE first_block=$1)
        ON CONFLICT DO NOTHING`, [first, pending.data_version, evidence]);
      if (result.rowCount !== 1) throw new MesonDataConflict('Meson live registration conflicts with prior evidence');
    }
    await registrar.query('COMMIT');
    return true;
  } catch (error) {
    await registrar.query('ROLLBACK');
    if (error instanceof MesonDataConflict) await saveMesonConflict(db, first, error);
    throw error;
  }
}

export function checkMesonColdStart(prior: CanonicalBlock, lower: CanonicalBlock) {
  if (lower.parentHash !== prior.hash || BigInt(lower.timestamp) <= BigInt(prior.timestamp)) {
    throw new Error('Meson initial start needs a linked predecessor before the first covered second');
  }
}

// The caller holds the existing Meson advisory lock across polling, acquisition and registration.
export async function runMesonCycle(db: pg.PoolClient, registrar: pg.PoolClient, rpc: MesonRpc, config: LiveConfig) {
  const {rows: [frozen]} = await db.query<Frozen>(`SELECT * FROM analytics.meson_checkpoint
    WHERE contract->>'mode'=$1 ORDER BY first_block DESC LIMIT 1`, [LIVE_MODE]);
  if (frozen && frozen.contract.streamStart !== config.start.toString()) {
    throw new Error(`Meson stream start is fixed at ${frozen.contract.streamStart}`);
  }
  const {rows: [tail]} = await db.query<Tail>(`SELECT s.first_block,s.end_block,s.to_time,s.anchor->>'endHash' AS end_hash
    FROM analytics.meson_segment s WHERE EXISTS (SELECT FROM analytics.meson_checkpoint p
      WHERE p.first_block<=s.first_block AND p.next_block>=s.end_block AND p.contract->>'asset'=$1 AND p.contract->>'rule'=$2)
    ORDER BY s.end_block DESC LIMIT 1`, [POD, MESON_RULE]);
  const current = frozen ? BigInt(frozen.next_block) : config.start;
  const priorEnd = tail ? BigInt(tail.end_block) : null;
  if (priorEnd !== null && priorEnd !== current) throw new Error(`Meson live checkpoint does not extend the existing tail ${priorEnd}`);
  const finalized = await readBlock(rpc, 'finalized', true);
  const frozenEnd = frozen && current < BigInt(frozen.end_block) ? BigInt(frozen.end_block) : null;
  if (BigInt(finalized.number) < (frozenEnd ?? current)) return {state: 'waiting_finality' as const};
  if (tail) {
    const boundary = await readBlock(rpc, current, true);
    await checkAnchor(db, BigInt(tail.first_block), current, boundary, tail.end_hash);
  }
  // Do not reread old successful verification or acquire new work before resuming a committed segment's verification.
  if (await registerPending(db, registrar, config.start)) return {state: 'registered_pending' as const};
  if (frozenEnd === null && BigInt(finalized.number) - current < config.minBlocks) return {state: 'waiting_finality' as const};
  const end = frozenEnd ?? (current + config.blocks < BigInt(finalized.number) ? current + config.blocks : BigInt(finalized.number));
  const {rows: [quarantined]} = await db.query('SELECT 1 FROM analytics.meson_conflict WHERE first_block=$1 LIMIT 1', [current]);
  if (quarantined) throw new Error(`Meson frozen start ${current} has an open conflict`);
  const store = new MesonStore(db);
  const witness = new SegmentWitness(rpc);
  const lower = await readBlock(witness, current);
  const upper = await readBlock(witness, end);
  const predecessor = await readBlock(witness, end - 1n);
  const policy = contract(config, lower, upper, tail?.to_time ?? BigInt(lower.timestamp).toString());
  if (tail) await checkAnchor(db, BigInt(tail.first_block), current, lower, tail.end_hash);
  else checkMesonColdStart(await readBlock(witness, current - 1n), lower);
  if (frozenEnd !== null && frozen) {
    await checkAnchor(db, current, current, lower, frozen.contract.lowerHash, frozen.contract.lowerTime);
    await checkAnchor(db, current, end, upper, frozen.contract.upperHash, frozen.contract.upperTime);
    if (!isDeepStrictEqual(policy, frozen.contract)) throw new Error('Meson live frozen acquisition contract changed');
  }
  if (upper.parentHash !== predecessor.hash || BigInt(upper.timestamp) < BigInt(predecessor.timestamp) ||
    BigInt(lower.timestamp) < BigInt(policy.readFromTime) || BigInt(upper.timestamp) < BigInt(lower.timestamp)) {
    const fault = new MesonDataConflict('Meson live boundary is detached or has inconsistent time', {lower, predecessor, upper}, 'canonical');
    await saveMesonConflict(db, current, fault);
    throw fault;
  }
  await store.freeze(current, end, policy);
  try {
    const segment = await prepareSegment(witness, current, end, false, BigInt(policy.readFromTime));
    const freshEnd = await readBlock(rpc, end, true);
    await checkAnchor(db, current, end, freshEnd, upper.hash, policy.upperTime);
    const digest = witnessDigest(witness.records);
    await store.save(current, segment, version => db.query(`INSERT INTO analytics.meson_live_evidence
      (first_block,data_version,digest,requests) VALUES($1,$2,$3,$4)`, [current, version, digest, JSON.stringify(witness.records)]));
    const registered = await registerPending(db, registrar, config.start);
    return {state: 'indexed' as const, first: current.toString(), end: end.toString(), events: segment.events.length, registered};
  } catch (error) {
    if (error instanceof MesonDataConflict) await saveMesonConflict(db, current, error);
    throw error;
  }
}
