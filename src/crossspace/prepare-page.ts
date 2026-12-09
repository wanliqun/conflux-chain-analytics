import type { CorePivot, CoreScanPage, FinalizedCore } from '../confura/core.js';
import { decodeCrossSpaceLog, type DecodedCrossSpaceEvent, type ScanLog } from './decoder.js';

type Fact = Omit<DecodedCrossSpaceEvent, 'raw'> & { pivot: CorePivot };

export type PreparedCfxEvent =
  | { raw: ScanLog; state: 'raw-only' }
  | { raw: ScanLog; state: 'unresolved'; reason: string }
  | { raw: ScanLog; state: 'resolved'; fact: Fact };

export interface PreparedCfxPage extends CoreScanPage {
  events: PreparedCfxEvent[];
}

// Use one preparer per forward scan. A fact's epoch can straddle any number of pages.
export class CfxPagePreparer {
  private lastFactPivot?: CorePivot;

  constructor(private readonly core: FinalizedCore) {}

  async prepare(page: CoreScanPage): Promise<PreparedCfxPage> {
    const events: PreparedCfxEvent[] = [];
    let previous = this.lastFactPivot;
    for (const raw of page.logs) {
      let fact: DecodedCrossSpaceEvent | null;
      try {
        fact = decodeCrossSpaceLog(raw);
      } catch (error) {
        if (!(error instanceof Error)) throw error;
        events.push({ raw, state: 'unresolved', reason: error.message });
        continue;
      }
      if (fact === null) {
        events.push({ raw, state: 'raw-only' });
        continue;
      }
      const epoch = BigInt(raw.epochNumber);
      const pivot = previous?.epoch === epoch ? previous
        : epoch === page.upperPivot.epoch ? page.upperPivot : await this.core.pivotAt(epoch);
      if (pivot.timestamp > page.upperPivot.timestamp ||
        (previous && (pivot.epoch < previous.epoch || pivot.timestamp < previous.timestamp))) {
        throw new Error('fact pivot disagrees with scan order');
      }

      events.push({ raw, state: 'resolved', fact: {
        name: fact.name, amount: fact.amount, source: fact.source, destination: fact.destination, pivot,
      } });
      previous = pivot;
    }
    this.lastFactPivot = previous;
    return { ...page, events };
  }
}
