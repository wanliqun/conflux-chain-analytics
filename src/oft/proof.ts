import {createHash} from 'node:crypto';
import {decodeOft, hash, OFT, USDT0, type OftEvent} from './decoder.js';
import type {OftWindow} from './window.js';

const endpoint = '0x1a44076050125825900e736c501f859c50fe728c';
const slot = '0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc';
const word = (value: string) => `0x${value.slice(2).padStart(64, '0')}`;
const deployments = [
  [USDT0, '0xe7cd86e13ac4309349f30b3435a9d337750fc82d', 'e518057ee9772b6d5ad104f0c0cbae96d42e5543dcaaff3b39257089ab5fe699',
    'a6d0683f22ac6284ef14234f13402a00c0d7101bfc68ff46fa40656a82e8486f'],
  [OFT, '0x2346d88699182f7c15cbfaa6e8824995eafab67a', '18808e7e12c9fbc460bbd2d0098955b0a78629568f355c18c16e9f175c14fbcb',
    '07a3fcf37796c03feb971ed13cd0f9f2ec719cf60666dd149c5df20488a54e36'],
];

type Query = [method: 'eth_call' | 'eth_getStorageAt' | 'eth_getCode', params: Array<string | object>];

type Proof = {status: string; checkedBlocks: string[]; localDecimals: number; sharedDecimals: number;
  samples: (OftEvent & {peer?: string})[]};

function* verify(window: OftWindow, required?: {eid: number; peer: string}): Generator<Query, Proof, unknown> {
  const events = window.events.map(({log}) => decodeOft(log)!);
  const blocks = new Set([window.first, String(BigInt(window.end) - 1n), ...events.map(event => event.blockNumber)]);
  const peers = new Map<number, string>();
  const eids = new Set(required ? [required.eid] : events.map(event => event.counterpartyEid));
  if (required) peers.set(required.eid, required.peer);
  for (const block of blocks) {
    const tag = `0x${BigInt(block).toString(16)}`;
    const call = (to: string, data: string): Query => ['eth_call', [{to, data}, tag]];
    if ((yield call(OFT, '0xfc0c546a')) !== word(USDT0) || (yield call(OFT, '0x5e280f11')) !== word(endpoint) ||
        (yield call(endpoint, '0x416ecebf')) !== word('0x7604') || (yield call(OFT, '0x156a0d0f')) !== `0x02e49c2c${'0'.repeat(119)}1`) {
      throw new Error(`unexpected OFT deployment at ${tag}`);
    }
    if ((yield call(USDT0, '0x313ce567')) !== word('0x6') || (yield call(OFT, '0x857749b0')) !== word('0x6') ||
        (yield call(OFT, '0x963efcaa')) !== word('0x1')) throw new Error(`unexpected OFT units at ${tag}`);
    for (const [proxy, implementation, proxyHash, implementationHash] of deployments) {
      if ((yield ['eth_getStorageAt', [proxy, slot, tag]] as Query) !== word(implementation)) throw new Error(`unexpected OFT slot at ${tag}`);
      for (const [address, expected] of [[proxy, proxyHash], [implementation, implementationHash]]) {
        const bytes: unknown = yield ['eth_getCode', [address, tag]] as Query;
        if (typeof bytes !== 'string' || !/^0x(?:[0-9a-f]{2})+$/.test(bytes) ||
            createHash('sha256').update(Buffer.from(bytes.slice(2), 'hex')).digest('hex') !== expected) {
          throw new Error(`unexpected OFT code for ${address} at ${tag}`);
        }
      }
    }
    for (const eid of eids) {
      const peer: unknown = yield call(OFT, `0xbb0b6a53${eid.toString(16).padStart(64, '0')}`);
      if (typeof peer !== 'string' || !hash.test(peer) || !BigInt(peer) || (peers.has(eid) && peers.get(eid) !== peer)) {
        throw new Error(`missing or inconsistent OFT peer ${eid} at ${tag}`);
      }
      peers.set(eid, peer);
    }
  }
  return {status: events.length ? 'candidate_only' : 'no_sample', checkedBlocks: [...blocks], localDecimals: 6, sharedDecimals: 6,
    samples: events.map(event => ({...event, peer: peers.get(event.counterpartyEid)}))};
}

export function checkOftProof(window: OftWindow, lookup: (method: string, params: unknown[]) => unknown) {
  const proof = verify(window);
  let step = proof.next();
  while (!step.done) step = proof.next(lookup(...step.value));
  return step.value;
}

export async function checkRouteProof(window: OftWindow, required: {eid: number; peer: string}, read: (...args: Query) => Promise<unknown>) {
  const proof = verify(window, required);
  let step = proof.next();
  while (!step.done) step = proof.next(await read(...step.value));
}
