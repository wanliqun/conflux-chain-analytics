import type pg from 'pg';
import type {OftEvent} from './decoder.js';

const version = 'c014d512a0702771efb66718ffd120c5025d45bdb9f9053033ae12b318a1bd44';
const evidence = '78d63dba5844cd26756b34c9b62073beb3e45b41607d701f9fa77e057ec5335f';
const peer = '0x00000000000000000000000002ca37966753bdddf11216b73b16c1de756a7cf9';
const samples = {
  inbound: '0xd22461b5228866292d198f16c4aee2bfb2a2f892d991754a095abb2600bd598a',
  outbound: '0xd71a265748d291943f1538e72e6cdc4e7e993c211661ac3f4aad09cd20ecb1af',
};

export const plasma = {version, evidence, samples, peer, eid: 30383};

export async function registerPlasmaReview(client: pg.Client | pg.PoolClient, direction: OftEvent['direction'], approvedEvidence: string) {
  if (approvedEvidence !== evidence || !Object.hasOwn(samples, direction)) throw new Error('unrecognized Plasma review');
  const params = [version, direction, peer, samples[direction], evidence];
  await client.query('BEGIN');
  try {
    await client.query('LOCK TABLE analytics.oft_window IN SHARE MODE');
    const {rows} = await client.query(`SELECT data_version FROM analytics.oft_window
      WHERE first_block < 162170426 AND end_block > 162170300`);
    if (rows.length !== 1 || rows[0].data_version !== version) throw new Error('missing or overlapping Plasma window');
    await client.query(`INSERT INTO analytics.oft_review(data_version,direction,eid,chain_id,peer,local_decimals,
      shared_decimals,sample_tx,evidence) VALUES ($1,$2,30383,'9745',$3,6,6,$4,$5) ON CONFLICT DO NOTHING`, params);
    const result = await client.query(`SELECT 1 FROM analytics.oft_review WHERE data_version=$1 AND direction=$2 AND eid=30383
      AND chain_id='9745' AND peer=$3 AND local_decimals=6 AND shared_decimals=6 AND sample_tx=$4 AND evidence=$5`, params);
    if (result.rowCount !== 1) throw new Error('conflicting Plasma review');
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
}
