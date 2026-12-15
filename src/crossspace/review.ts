import {readFile} from 'node:fs/promises';
import {createDatabasePool} from '../database.js';
import {prepareTokenWindow} from './token.js';
import {prepareOrigin, registerOrigin, registerTokenWindow} from './token-store.js';

const [action, kind, path, version, reference, ...extra] = process.argv.slice(2);
if (!path || extra.length || !['tokens', 'origin'].includes(kind) ||
  !(action === 'prepare' && version === undefined || action === 'register' && version && reference)) {
  throw new Error('usage: review prepare tokens|origin FORM.json | register tokens|origin FORM.json DATA_VERSION REFERENCE');
}
const input = JSON.parse(await readFile(path, 'utf8'));
if (action === 'prepare') {
  console.log(JSON.stringify(kind === 'tokens' ? prepareTokenWindow(input) : prepareOrigin(input)));
} else {
  const pool = createDatabasePool('cca-cross-space-review');
  try {
    const result = kind === 'tokens' ? await registerTokenWindow(pool, input, version, reference)
      : await registerOrigin(pool, input, version, reference);
    console.log(JSON.stringify(result));
  } finally {
    await pool.end();
  }
}
