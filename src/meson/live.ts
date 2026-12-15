import { isDeepStrictEqual } from 'node:util';
import type pg from 'pg';
import { MesonDataConflict, saveMesonConflict } from './conflict.js';
import { MESON_COMPLETION_TOPICS, MESON_ESPACE_MAINNET_PROXY } from './decoder.js';
import { prepareSegment } from './indexing.js';
import { replayWitness, SegmentWitness, type Witness, witnessDigest } from './live-rpc.js';
import { reconcileMeson, verifyStoredGroups } from './reconcile.js';
import { ESPACE_ARCHIVE, type MesonRpc } from './rpc.js';
import { MesonStore, mesonDataVersion } from './store.js';
import { type CanonicalBlock, MESON_FIRST_BLOCK, MESON_FROM, MESON_RULE, POD, readBlock, readUsdt0Units, USDT0_IMPLEMENTATION } from './window.js';

const LIVE_MODE = 'meson-live-v1';
export const LIVE_METHOD = 'single-archive-independent-receipts-v1';
export type LiveConfig = {start: bigint; blocks: bigint; minBlocks: bigint; pollMs: number; requests: number; maxRuntimeMs: number; usdt0Units?: boolean; prefixEnd?: bigint; calibrationEnd?: bigint};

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
  const start = BigInt(number('CCA_MESON_START_BLOCK', undefined, 1, Number.MAX_SAFE_INTEGER));
  const usdt0Units = readUsdt0Units(env);
  const prefixEnd = env.CCA_MESON_PREFIX_END_BLOCK;
  if (prefixEnd !== undefined && (prefixEnd !== String(MESON_FIRST_BLOCK) || start >= MESON_FIRST_BLOCK || !usdt0Units)) {
    throw new Error('CCA_MESON_PREFIX_END_BLOCK requires a multi-asset prefix before the I07 window');
  }
  return {start, usdt0Units, ...(prefixEnd ? {prefixEnd: MESON_FIRST_BLOCK} : {}),
    blocks: BigInt(blocks), minBlocks: BigInt(number('CCA_MESON_MIN_SEGMENT_BLOCKS', Math.min(blocks, 64), 1, blocks)),
    pollMs: number('CCA_MESON_POLL_MS', 60_000, 1000, 3600_000),
    requests: number('CCA_MESON_MAX_REQUESTS', undefined, 1, 500_000),
    maxRuntimeMs: number('CCA_MESON_MAX_RUNTIME_MS', undefined, 1000, 7 * 86_400_000)};
}

export function mesonBudgetConfig(config: LiveConfig) {
  return {startBlock: String(config.start), maxRequests: config.requests, runtimeMs: config.maxRuntimeMs,
    ...(config.prefixEnd ? {prefixEnd: String(config.prefixEnd)} : {}),
    ...(config.usdt0Units ? {usdt0Implementation: USDT0_IMPLEMENTATION} : {})};
}

interface Contract {
  mode: string;
  streamStart: string;
  prefixEnd?: string;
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
  usdt0Implementation?: string;
}
interface Frozen {first_block: string; end_block: string; next_block: string; contract: Contract}
interface Tail {first_block: string; end_block: string; to_time: string; end_hash: string}
interface Pending {first_block: string; data_version: string; digest: string; requests: Witness[]; contract: Contract}

function contract(config: LiveConfig, lower: CanonicalBlock, upper: CanonicalBlock, time: string): Contract {
  return {mode: LIVE_MODE, streamStart: config.start.toString(), lowerHash: lower.hash, lowerTime: BigInt(lower.timestamp).toString(), upperHash: upper.hash,
    ...(config.prefixEnd ? {prefixEnd: String(config.prefixEnd)} : {}),
    readFromTime: time, upperTime: BigInt(upper.timestamp).toString(), endpoint: ESPACE_ARCHIVE, chainId: '0x406',
    proxy: MESON_ESPACE_MAINNET_PROXY, topics: Object.values(MESON_COMPLETION_TOPICS), asset: POD, rule: MESON_RULE,
    ...(config.usdt0Units ? {usdt0Implementation: USDT0_IMPLEMENTATION} : {})};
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
    SELECT w.*,p.contract FROM analytics.meson_live_evidence w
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
    const summary = await reconcileMeson(segment, replayWitness(pending.requests), pending.contract.usdt0Implementation === USDT0_IMPLEMENTATION);
    await verifyStoredGroups(registrar, first, summary);
    if (summary.unresolvedAssets === 0) {
      const evidence = {method: LIVE_METHOD, rule: MESON_RULE, asset: POD, ledgerSha256: pending.digest,
        operations: summary.pod, unresolvedAmounts: summary.unresolvedAmounts, usdt0: summary.usdt0};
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
    WHERE contract->>'mode'=$1 AND (contract->>'prefixEnd') IS NOT DISTINCT FROM $2
    ORDER BY first_block DESC LIMIT 1`, [LIVE_MODE, config.prefixEnd]);
  if (frozen && frozen.contract.streamStart !== config.start.toString()) {
    throw new Error(`Meson stream start is fixed at ${frozen.contract.streamStart}`);
  }
  if (frozen?.contract.usdt0Implementation && !config.usdt0Units) throw new Error('cannot disable Meson USDT0 historical checks');
  const current = frozen ? BigInt(frozen.next_block) : config.start;
  const prefixEnd = config.prefixEnd;
  let joinHash: string | undefined;
  const joinTime = BigInt(Date.parse(MESON_FROM) / 1000);
  if (prefixEnd !== undefined) {
    const {rows: [existing]} = await db.query<{hash: string}>(`SELECT s.anchor->>'firstHash' AS hash
      FROM analytics.meson_segment s JOIN analytics.meson_checkpoint p USING (first_block)
      JOIN analytics.meson_verification v USING (first_block,data_version)
      WHERE s.first_block=$1 AND s.from_time=$2 AND p.contract->>'from'=$3 AND p.contract->>'lowerHash'=s.anchor->>'firstHash'
        AND p.next_block=p.end_block AND v.evidence->>'rule'=$4 AND v.evidence->>'method'=$5
        AND NOT EXISTS (SELECT FROM analytics.meson_conflict c WHERE c.first_block=s.first_block)
        AND NOT EXISTS (SELECT FROM analytics.meson_checkpoint other WHERE other.first_block<$1
          AND other.end_block>$6 AND (other.contract->>'prefixEnd') IS DISTINCT FROM $1::bigint::text)`,
    [prefixEnd, joinTime, MESON_FROM, MESON_RULE, LIVE_METHOD, config.start]);
    if (!existing?.hash || prefixEnd !== MESON_FIRST_BLOCK || current > prefixEnd || !config.usdt0Units) {
      throw new Error('Meson prefix requires a verified I07 boundary and no overlapping checkpoints');
    }
    joinHash = existing.hash;
  }
  const {rows: [tail]} = await db.query<Tail>(`SELECT s.first_block,s.end_block,s.to_time,s.anchor->>'endHash' AS end_hash
    FROM analytics.meson_segment s WHERE ($3::bigint IS NULL OR (s.first_block >= $4 AND s.end_block <= $3))
    AND EXISTS (SELECT FROM analytics.meson_checkpoint p
      WHERE p.first_block<=s.first_block AND p.next_block>=s.end_block AND p.contract->>'asset'=$1 AND p.contract->>'rule'=$2)
    ORDER BY s.end_block DESC LIMIT 1`, [POD, MESON_RULE, prefixEnd, config.start]);
  const priorEnd = tail ? BigInt(tail.end_block) : null;
  if (priorEnd !== null && priorEnd !== current) throw new Error(`Meson live checkpoint does not extend the existing tail ${priorEnd}`);
  if (config.calibrationEnd && current > config.calibrationEnd) throw new Error('Meson checkpoint exceeds calibration end');
  if (current === config.calibrationEnd) {
    if (await registerPending(db, registrar, config.start)) return {state: 'registered_pending' as const};
    return {state: 'calibrated' as const, end: String(current)};
  }
  if (current === prefixEnd) {
    if (await registerPending(db, registrar, config.start)) return {state: 'registered_pending' as const};
    return {state: 'prefix_indexed' as const, end: String(current)};
  }
  const finalized = await readBlock(rpc, 'finalized', true);
  if (config.calibrationEnd && config.calibrationEnd > BigInt(finalized.number)) throw new Error('Meson calibration end not finalized');
  const frozenEnd = frozen && current < BigInt(frozen.end_block) ? BigInt(frozen.end_block) : null;
  if (BigInt(finalized.number) < (prefixEnd ?? frozenEnd ?? current)) return {state: 'waiting_finality' as const};
  if (tail) {
    const boundary = await readBlock(rpc, current, true);
    await checkAnchor(db, BigInt(tail.first_block), current, boundary, tail.end_hash);
  }
  // Do not reread old successful verification or acquire new work before resuming a committed segment's verification.
  if (await registerPending(db, registrar, config.start)) return {state: 'registered_pending' as const};
  if (!config.calibrationEnd && !prefixEnd && frozenEnd === null && BigInt(finalized.number) - current < config.minBlocks) return {state: 'waiting_finality' as const};
  const limit = config.calibrationEnd ?? prefixEnd ?? BigInt(finalized.number);
  const end = frozenEnd ?? (current + config.blocks < limit ? current + config.blocks : limit);
  if (end > limit) throw new Error('Meson frozen range exceeds its approved boundary');
  const {rows: [quarantined]} = await db.query('SELECT 1 FROM analytics.meson_conflict WHERE first_block=$1 LIMIT 1', [current]);
  if (quarantined) throw new Error(`Meson frozen start ${current} has an open conflict`);
  const store = new MesonStore(db);
  const witness = new SegmentWitness(rpc);
  const lower = await readBlock(witness, current);
  const upper = await readBlock(witness, end);
  const predecessor = await readBlock(witness, end - 1n);
  if (end === prefixEnd && joinHash) {
    await checkAnchor(db, current, end, upper, joinHash);
    if (BigInt(predecessor.timestamp) >= joinTime || BigInt(upper.timestamp) < joinTime) {
      throw new Error('Meson prefix does not end at the I07 UTC boundary');
    }
  }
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
    const segment = await prepareSegment(witness, current, end, false, BigInt(policy.readFromTime), config.usdt0Units);
    if (end === prefixEnd) {
      if (segment.events.some(event => BigInt(event.timestamp) >= joinTime)) throw new MesonDataConflict('Meson prefix event overlaps I07');
      segment.toTime = String(joinTime);
    }
    const freshEnd = await readBlock(rpc, end, true);
    await checkAnchor(db, current, end, freshEnd, upper.hash, policy.upperTime);
    const digest = witnessDigest(witness.records);
    await store.save(current, segment, version => db.query(`INSERT INTO analytics.meson_live_evidence
      (first_block,data_version,digest,requests) VALUES($1,$2,$3,$4)`, [current, version, digest, JSON.stringify(witness.records)]));
    const registered = await registerPending(db, registrar, config.start);
    return {state: 'indexed' as const, first: current.toString(), end: end.toString(), events: segment.events.length, registered,
      unresolved: segment.events.filter(event => event.reason).map(event => ({id: event.id, reason: event.reason}))};
  } catch (error) {
    if (error instanceof MesonDataConflict) await saveMesonConflict(db, current, error);
    throw error;
  }
}
