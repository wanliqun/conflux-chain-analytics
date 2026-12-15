import {readFile} from 'node:fs/promises';
import {createDatabasePool} from '../database.js';
import {storeOftWindow} from './service.js';
import {canonicalJson, collectOftWindow, digest, type OftReader} from './window.js';

const [path, first, end, approvedVersion, ...extra] = process.argv.slice(2);
if (!path || !first || !end || extra.length || (approvedVersion !== undefined && !/^[0-9a-f]{64}$/.test(approvedVersion))) {
  throw new Error('usage: replay LEDGER.jsonl FIRST_BLOCK END_EXCLUSIVE [EXPECTED_VERSION]');
}
const ledger = (await readFile(path, 'utf8')).trim().split('\n').map(line => JSON.parse(line));
const recorded = new Map<string, string>();
for (const row of ledger) {
  if (!('result' in row)) continue;
  const key = canonicalJson([row.method, row.params]);
  const result = canonicalJson(row.result);
  if (recorded.has(key) && recorded.get(key) !== result) throw new Error('conflicting OFT ledger responses');
  recorded.set(key, result);
}
const reader: OftReader = {
  async read(method, params) {
    const result = recorded.get(canonicalJson([method, params]));
    if (result === undefined) throw new Error(`missing OFT ledger response: ${method}`);
    return JSON.parse(result);
  },
};
const window = await collectOftWindow(reader, BigInt(first), BigInt(end));
const version = digest(canonicalJson(window));
if (approvedVersion !== undefined) {
  if (version !== approvedVersion) throw new Error('OFT candidate version mismatch');
  const pool = createDatabasePool('cca-oft-replay');
  try {
    await storeOftWindow(pool, window);
  } finally {
    await pool.end();
  }
}
console.log(JSON.stringify({version, stored: approvedVersion !== undefined, window}));
