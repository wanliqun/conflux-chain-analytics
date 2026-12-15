import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {gunzipSync} from 'node:zlib';
import pg from 'pg';
import {replayWitness} from '../meson/live-rpc.js';
import {plasma, registerPlasmaReview} from './plasma.js';
import {collectSegment, replaySegment} from './segment.js';
import {storeOftWindow} from './service.js';
import {canonicalJson, digest} from './window.js';

const directory = process.argv[2];
const writerUrl = process.env.DATABASE_URL, verifierUrl = process.env.CCA_OFT_VERIFIER_DATABASE_URL;
if (!directory || process.argv.length !== 3 || !writerUrl || !verifierUrl || writerUrl === verifierUrl) {
  throw new Error('expected Phase 3 evidence directory and separate OFT writer and reviewer');
}
const ledger = gunzipSync(readFileSync(join(directory, 'plasma-rpc.jsonl.gz'))).toString();
const scan = gunzipSync(readFileSync(join(directory, 'plasma-scan.json.gz'))).toString();
const evidence = digest(canonicalJson({rpc: digest(ledger), scan: digest(scan), peer: plasma.peer, chainId: '9745',
  eid: plasma.eid, version: plasma.version}));
if (evidence !== plasma.evidence) throw new Error('unrecognized Plasma seed evidence');
const segment = await collectSegment(replayWitness(ledger.trim().split('\n').map(line => JSON.parse(line))), 162170300n, 162170426n);
if (!segment) throw new Error('incomplete Plasma seed evidence');
const {version, window} = await replaySegment(segment);
if (version !== plasma.version) throw new Error('unexpected Plasma seed version');

const writer = new pg.Client({connectionString: writerUrl});
const verifier = new pg.Client({connectionString: verifierUrl});
try {
  await writer.connect();
  await verifier.connect();
  const {rows} = await verifier.query(`SELECT 1 FROM analytics.oft_window
    WHERE first_block < $2 AND end_block > $1 AND data_version <> $3`, [window.first, window.end, version]);
  if (rows.length) throw new Error('overlapping Plasma seed window');
  await storeOftWindow(writer, window);
  await registerPlasmaReview(verifier, 'inbound', evidence);
  await registerPlasmaReview(verifier, 'outbound', evidence);
  console.info(JSON.stringify({version, evidence}));
} finally {
  await Promise.all([writer.end(), verifier.end()]);
}
