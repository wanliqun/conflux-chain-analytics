import {withCalibration} from './calibration.js';
import {calibrationInterval, coreBounds, espaceBounds} from './calibration-bounds.js';
import {FinalizedCore} from './confura/core.js';
import {LiveMesonRpc} from './meson/live-rpc.js';

const directory = process.env.CCA_CALIBRATION_DIRECTORY;
const [chain, from, to] = process.argv.slice(2);
if (!directory || process.argv.length !== 5 || (chain !== 'core' && chain !== 'espace')) {
  throw new Error('expected CCA_CALIBRATION_DIRECTORY and core|espace <from UTC> <to UTC>');
}
const {start, end} = calibrationInterval(from, to);
const stream = chain === 'core' ? 'cfx' : 'meson';
await withCalibration(directory, stream, async () => {
  const bounds = chain === 'core'
    ? await coreBounds(await FinalizedCore.connect('https://main.confluxrpc.com'), start, end)
    : await espaceBounds(new LiveMesonRpc({requests: 96, maxRuntimeMs: 900000, timeoutMs: 8000, intervalMs: 1050}), start, end);
  if (bounds.exclusiveUtc > '2026-12-15T00:00:00Z') {
    console.log(JSON.stringify({chain, from, to, stream, exclusiveUtc: bounds.exclusiveUtc, error: 'shorten the UTC interval'}));
    return;
  }
  console.log(JSON.stringify({chain, from, to, stream, ...bounds, empty: bounds.first === bounds.endExclusive}));
});
