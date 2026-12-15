import { setTimeout as delay } from 'node:timers/promises';
import { calibration } from '../calibration.js';
import { CoreRpcError, CoreUnavailable, FinalizedCore, FinalizedPivotConflict, sameScanContract,
  type CoreRpcOptions, type ScanCursor } from '../confura/core.js';
import { CfxPagePreparer, type PreparedCfxPage } from './prepare-page.js';
import { CfxPayloadConflict, CfxStore, eventKey, type CfxCheckpoint } from './store.js';

const FIRST_SUPPORTED_EPOCH = 155_140_000n;
const MAX_BATCH_EPOCHS = 1024;

export interface CfxIndexConfig {
  endpoint: string;
  start: bigint;
  batch: bigint;
  limit: number;
  pollMs: number;
  end?: bigint;
}

function integer(text: string, name: string, min: number, max: number): number {
  const value = Number(text);
  if (!/^\d+$/.test(text) || !Number.isSafeInteger(value) || value < min || value > max) {
    throw new Error(`invalid ${name} (expected ${min}–${max})`);
  }
  return value;
}

export function readIndexConfig(env: NodeJS.ProcessEnv): CfxIndexConfig | null {
  const endpoint = env.CCA_CONFURA_ENDPOINT;
  const start = env.CCA_CFX_START_EPOCH;
  if (!endpoint && !start) return null;
  if (!endpoint || !start || !/^(?:\d+|0x[0-9a-fA-F]+)$/.test(start)) {
    throw new Error('CCA_CONFURA_ENDPOINT and numeric CCA_CFX_START_EPOCH are required together');
  }
  const epoch = BigInt(start);
  if (epoch < FIRST_SUPPORTED_EPOCH || epoch > 0x7fff_ffff_ffff_ffffn) {
    throw new Error('CCA_CFX_START_EPOCH is outside the supported post-CIP-175 range');
  }
  return {
    endpoint, start: epoch, ...(calibration && {end: BigInt(env.CCA_CROSS_END_EPOCH!)}),
    batch: BigInt(integer(env.CCA_CFX_BATCH_EPOCHS ?? '256', 'CCA_CFX_BATCH_EPOCHS', 1, MAX_BATCH_EPOCHS)),
    limit: integer(env.CCA_CFX_PAGE_SIZE ?? '100', 'CCA_CFX_PAGE_SIZE', 1, 1000),
    pollMs: integer(env.CCA_CFX_POLL_MS ?? '5000', 'CCA_CFX_POLL_MS', 100, 3_600_000),
  };
}

class EventSetConflict extends Error {
  constructor(readonly epoch: bigint, readonly evidence: object) {
    super('canonical CFX event set changed during rescan');
  }
}

function position(checkpoints: CfxCheckpoint[], origin: bigint) {
  let first = origin;
  let previous: CfxCheckpoint | undefined;
  let pending: CfxCheckpoint | undefined;
  for (const checkpoint of checkpoints) {
    if (checkpoint.first !== first || pending) {
      throw new Error('CFX Checkpoints are not contiguous from the configured start');
    }
    if (checkpoint.completed) {
      previous = checkpoint;
      first = checkpoint.last + 1n;
    } else {
      if (checkpoint.last - checkpoint.first + 1n > BigInt(MAX_BATCH_EPOCHS)) {
        throw new Error('frozen CFX range exceeds the maximum scan batch');
      }
      pending = checkpoint;
    }
  }
  return { first, previous, pending };
}

async function persistRecovered(
  store: CfxStore, core: FinalizedCore, frozen: CfxCheckpoint, limit: number, signal: AbortSignal,
  savedCursor: (cursor: ScanCursor | null) => void,
) {
  const { first, last } = frozen;
  const contract = core.scanContract(first, last, limit);
  const pending = await store.committedEvents(first, last);
  let checkpoint: CfxCheckpoint | undefined = frozen;
  let marker = frozen.lastEvent;
  let unexpected: EventSetConflict | undefined;
  if (!marker && frozen.cursor) {
    const blockHash = await core.legacyCursorBlock(frozen.cursor, first, last);
    marker = eventKey({blockHash, logIndex: frozen.cursor.logIndex});
  }
  const preparer = new CfxPagePreparer(core);
  function requireNoMissing() {
    const missing = pending.entries().next().value;
    if (missing) throw new EventSetConflict(missing[1], { kind: 'missing', eventKey: missing[0], marker });
  }
  for await (const scanned of core.scan(first, last, limit, { ...frozen, contract, cursor: null })) {
    const page = await preparer.prepare(scanned);
    if (checkpoint) {
      if (marker) {
        for (const event of page.events) {
          const key = eventKey(event.raw);
          const epoch = BigInt(event.raw.epochNumber);
          const earliest = pending.entries().next().value;
          if (earliest && earliest[1] < epoch) {
            throw new EventSetConflict(earliest[1], { kind: 'missing', eventKey: earliest[0], marker });
          }
          if (!pending.delete(key)) {
            // A later match of the saved marker proves the event was inside the committed prefix.
            unexpected ??= new EventSetConflict(epoch, { kind: 'extra', raw: event.raw, marker });
            continue;
          }
          try {
            await store.compareCommitted(event, frozen);
          } catch (error) {
            if (!(error instanceof CfxPayloadConflict)) throw error;
            signal.throwIfAborted();
            const original = BigInt(error.originalEpoch);
            const incoming = BigInt(error.incomingEpoch);
            const [low, high] = original <= incoming ? [original, incoming] : [incoming, original];
            await store.recordConflict(low, high, {
              kind: 'payload', blockHash: error.blockHash, logIndex: error.logIndex, ...error.evidence,
            });
            throw error;
          }
          if (key === marker) {
            requireNoMissing();
            if (unexpected) throw unexpected;
            marker = null;
            break;
          }
        }
        if (marker) {
          if (!page.endPivot) continue;
          requireNoMissing();
          throw new EventSetConflict(first, { kind: 'missing-boundary', marker });
        }
      }
      requireNoMissing();
    }
    signal.throwIfAborted();
    await store.commitPage(page, checkpoint);
    savedCursor(page.nextCursor ?? page.previousCursor);
    checkpoint = undefined;
  }
}

async function scanWindow(
  store: CfxStore, core: FinalizedCore, frozen: CfxCheckpoint, limit: number, signal: AbortSignal,
  savedCursor: (cursor: ScanCursor | null) => void,
) {
  const { first, last } = frozen;
  const contract = core.scanContract(first, last, limit);
  if (!sameScanContract(contract, frozen.contract)) {
    console.info('Indexer rescanning frozen range after scan contract changed');
    await persistRecovered(store, core, frozen, limit, signal, savedCursor);
    return;
  }
  try {
    const preparer = new CfxPagePreparer(core);
    for await (const scanned of core.scan(first, last, limit, frozen)) {
      const page: PreparedCfxPage = await preparer.prepare(scanned);
      signal.throwIfAborted();
      await store.commitPage(page);
      savedCursor(page.nextCursor ?? page.previousCursor);
    }
  } catch (error) {
    if (!(error instanceof CoreRpcError) || error.details.category !== 'cursor') throw error;
    const saved = await store.loadCheckpoint(first, last);
    if (!saved?.cursor || saved.completed) throw error;
    console.info('Indexer rescanning frozen range after invalid cursor');
    await persistRecovered(store, core, saved, limit, signal, savedCursor);
  }
}

async function withConflictEvidence(
  store: CfxStore, first: bigint, last: bigint, operation: () => Promise<void>, signal: AbortSignal,
) {
  try {
    await operation();
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof FinalizedPivotConflict) {
      await store.recordConflict(first, last, {
        kind: 'finalized-pivot', epoch: error.observed.epoch.toString(),
        expected: { hash: error.expected.hash, timestamp: error.expected.timestamp.toString() },
        observed: { hash: error.observed.hash, timestamp: error.observed.timestamp.toString() },
      });
    }
    if (error instanceof EventSetConflict) await store.recordConflict(error.epoch, error.epoch, error.evidence);
    throw error;
  }
}

export async function runCfxIndex(store: CfxStore, config: CfxIndexConfig, signal: AbortSignal,
  rpcOptions: Pick<CoreRpcOptions, 'beforeAttempt'> = {}) {
  while (!signal.aborted) {
    try {
      const { first, previous, pending } = position(await store.checkpoints(), config.start);
      if (config.end && (first > config.end || pending && pending.last >= config.end)) throw new Error('CFX checkpoint exceeds calibration end');
      if (first === config.end) return;
      if (await store.hasConflict(config.start, pending?.last ?? first)) {
        throw new Error('CFX indexing blocked by unresolved canonical conflict');
      }
      const checkpoint = {nextEpoch: first.toString(), indexedThrough: previous?.last.toString() ?? null,
        frozenThrough: pending?.last.toString() ?? null, savedCursor: pending?.cursor ?? null};
      const core = await FinalizedCore.connect(config.endpoint, fetch, signal, {
        beforeAttempt: rpcOptions.beforeAttempt,
        onFailure(failure, retry) {
          console.warn(JSON.stringify({event: 'cfx_rpc_failure', at: new Date().toISOString(), ...failure,
            checkpoint, cursor: failure.cursor ?? null,
            action: retry ? 'retry' : failure.category === 'transient' ? 'wait' :
              failure.category === 'cursor' ? 'check_saved_cursor' : 'pause'}));
        },
      });
      if (config.end && config.end > core.finalizedEpoch) throw new Error('CFX calibration end not finalized');
      const tentative = config.end && first + config.batch > config.end ? config.end - 1n : first + config.batch - 1n;
      const last = pending?.last ?? (tentative < core.finalizedEpoch ? tentative : core.finalizedEpoch);
      if (await store.hasConflict(config.start, last < first ? first : last)) {
        throw new Error('CFX indexing blocked by unresolved canonical conflict');
      }
      if (first <= last && last <= core.finalizedEpoch) {
        if (previous) await withConflictEvidence(store, previous.first, previous.last,
          () => core.verifyPivot(previous.last, { hash: previous.upperPivotHash, timestamp: previous.upperPivotTimestamp }), signal);
        const contract = core.scanContract(first, last, config.limit);
        let frozen = pending ?? null;
        if (!frozen) {
          const pivot = await core.pivotAt(last);
          signal.throwIfAborted();
          await store.freeze(contract, pivot);
          frozen = await store.loadCheckpoint(first, last);
        }
        if (!frozen) throw new Error('frozen Checkpoint was not persisted');
        checkpoint.frozenThrough = frozen.last.toString();
        const frozenCheckpoint = frozen;
        await withConflictEvidence(store, first, last, () => scanWindow(store, core, frozenCheckpoint, config.limit, signal,
          cursor => { checkpoint.savedCursor = cursor; }), signal);
        console.info(`Indexer completed epochs ${first}–${last}`);
        continue;
      }
    } catch (error) {
      if (calibration || !(error instanceof CoreUnavailable)) throw error;
      console.warn(`Indexer waiting after temporary RPC failure: ${error.message}`);
    }
    await delay(config.pollMs, undefined, { signal });
  }
}
