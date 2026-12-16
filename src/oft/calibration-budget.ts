import {readdirSync} from 'node:fs';
import {join} from 'node:path';
import {DurableMesonBudget, type BudgetConfig} from '../meson/live-budget.js';

export function calibrationBudgetPath(directory: string, config: BudgetConfig, end: bigint, init = false) {
  const files = readdirSync(directory, {withFileTypes: true})
    .filter(file => file.name.startsWith('oft-') && file.name.endsWith('.budget.json'));
  if (init && !files.length) return join(directory, `oft-${end}.budget.json`);
  const [file] = files;
  const match = file && /^oft-([1-9]\d{0,17})\.budget\.json$/.exec(file.name);
  if (init || files.length !== 1 || !file.isFile() || !match || BigInt(match[1]) <= BigInt(config.startBlock) || BigInt(match[1]) > end) {
    throw new Error('expected one original bounded OFT calibration budget; do not reinitialize');
  }
  const path = join(directory, file.name);
  new DurableMesonBudget(path, config).check(10000);
  return path;
}
