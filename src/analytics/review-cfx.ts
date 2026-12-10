import { readFile } from 'node:fs/promises';
import { createDatabasePool } from '../database.js';
import {
  prepareCfxVerification, registerCfxVerification, snapshotCfxVerification, stableCfxReviewKind, type CfxReviewInput,
} from './cfx-verification.js';

const [action, path, version, reference, ...extra] = process.argv.slice(2);
if (!path || extra.length || !((action === 'prepare' || action === 'snapshot') && !version ||
  (action === 'register' || action === 'register-stable') && version && reference)) {
  throw new Error('usage: review-cfx prepare|snapshot FORM.json | register|register-stable FORM.json DATA_VERSION REVIEW_REFERENCE');
}
async function readForm(path: string) {
  if (path !== '-') return readFile(path, 'utf8');
  let input = '';
  process.stdin.setEncoding('utf8');
  for await (const part of process.stdin) input += part;
  return input;
}

const input: CfxReviewInput = JSON.parse(await readForm(path));
const pool = createDatabasePool('cca-cfx-review');
try {
  const result = action === 'prepare'
    ? await prepareCfxVerification(pool, input)
    : action === 'snapshot' ? await snapshotCfxVerification(pool, input)
      : await registerCfxVerification(pool, input, version, reference, action === 'register-stable' ? stableCfxReviewKind : undefined);
  console.log(JSON.stringify(result, null, 2));
} finally {
  await pool.end();
}
