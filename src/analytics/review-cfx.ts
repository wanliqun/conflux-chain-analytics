import { readFile } from 'node:fs/promises';
import { createDatabasePool } from '../database.js';
import { prepareCfxVerification, registerCfxVerification, type CfxReviewInput } from './cfx-verification.js';

const [action, path, version, reference, ...extra] = process.argv.slice(2);
if (!path || extra.length || !(action === 'prepare' && !version || action === 'register' && version && reference)) {
  throw new Error('usage: review-cfx prepare FORM.json | register FORM.json DATA_VERSION REVIEW_REFERENCE');
}
const input: CfxReviewInput = JSON.parse(await readFile(path, 'utf8'));
const pool = createDatabasePool('cca-cfx-review');
try {
  const result = action === 'prepare'
    ? await prepareCfxVerification(pool, input)
    : await registerCfxVerification(pool, input, version, reference);
  console.log(JSON.stringify(result, null, 2));
} finally {
  await pool.end();
}
