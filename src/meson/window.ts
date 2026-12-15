import type { MesonRpc } from './rpc.js';

export const POD = '0xdd3d867db5ca13e5f055dd4484648fdddf3248eb';
export const USDT0 = '0xaf37e8b6c9ed7f6318979f56fc287d76c30847ff';
export const USDT0_RULE = 'meson-usdt0-index2-v1';
export const USDT0_IMPLEMENTATION = '0xe7cd86e13ac4309349f30b3435a9d337750fc82d';

export function readUsdt0Units(env: NodeJS.ProcessEnv) {
  const implementation = env.CCA_MESON_USDT0_IMPLEMENTATION;
  if (!implementation) return false;
  if (implementation !== USDT0_IMPLEMENTATION) throw new Error('unsupported Meson USDT0 implementation');
  return true;
}
export const MESON_RULE = 'meson-pod-v1';
export const MESON_FIRST_BLOCK = 161979360n;
export const MESON_END_BLOCK = 162160037n;
export const MESON_FROM = '2026-12-03T00:00:00Z';
export const MESON_TO = '2026-12-10T00:00:00Z';
const GENESIS = '0xf6cec5af1ee95f56038fc30589bcfeb4b960075c3c76b8a0eaa6d36e8e623b50';
export const IMPLEMENTATION_SLOT = '0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc';
export const ERC20_TRANSFER = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
export const hex = (n: bigint) => `0x${n.toString(16)}`;

export interface CanonicalBlock {
  number: string;
  hash: string;
  timestamp: string;
  parentHash: string;
  transactions: string[];
}

export async function readBlock(rpc: MesonRpc, n: bigint | 'finalized', fresh = false): Promise<CanonicalBlock> {
  const block = await rpc.read<CanonicalBlock | null>('eth_getBlockByNumber', [n === 'finalized' ? n : hex(n), false], fresh);
  if (!block || !/^0x[0-9a-f]{64}$/.test(block.hash) || !/^0x[0-9a-f]{64}$/.test(block.parentHash) ||
    !Array.isArray(block.transactions) || (n !== 'finalized' && BigInt(block.number) !== n)) {
    throw new Error(`missing or mismatched canonical eSpace block ${n}`);
  }
  BigInt(block.timestamp);
  return block;
}

const ANCHORS = [
  [MESON_FIRST_BLOCK - 1n, '0x38ec9316b930b39e58347acf947d5b2302003b67ce12d020c34eb170bfc58640'],
  [MESON_FIRST_BLOCK, '0x948af594f70fe306464be7a16e67829b86dbdc93e12a4092780f489c844dc3af'],
  [MESON_END_BLOCK - 1n, '0xe00571955da965f82234e12932f9960678e999ca0513f6ab9a181d91d0cdf9b3'],
  [MESON_END_BLOCK, '0x6cada27ee2871f902b027ccfa56be68acbba58f16260d258951256ea6008ba3e'],
] as const;

export async function checkMesonNetwork(rpc: MesonRpc) {
  if (await rpc.read<string>('eth_chainId', [], true) !== '0x406' || (await readBlock(rpc, 0n, true)).hash !== GENESIS) {
    throw new Error('Meson archive network identity mismatch');
  }
}

export async function checkWindow(rpc: MesonRpc) {
  await checkMesonNetwork(rpc);
  const finalized = await readBlock(rpc, 'finalized');
  if (BigInt(finalized.number) < MESON_END_BLOCK) throw new Error('Meson window upper anchor is not finalized');
  const checked: CanonicalBlock[] = [];
  for (const [number, hash] of ANCHORS) {
    const block = await readBlock(rpc, number, true);
    if (block.hash !== hash) throw new Error(`Meson anchor mismatch at block ${number}`);
    checked.push(block);
  }
  const start = BigInt(Date.parse(MESON_FROM) / 1000), end = BigInt(Date.parse(MESON_TO) / 1000);
  if (checked[1].parentHash !== checked[0].hash || checked[3].parentHash !== checked[2].hash ||
    BigInt(checked[0].timestamp) >= start || BigInt(checked[1].timestamp) < start ||
    BigInt(checked[2].timestamp) >= end || BigInt(checked[3].timestamp) < end) {
    throw new Error('Meson UTC anchors do not bound the approved window');
  }
  return {finalized, lower: checked[1], upper: checked[3]};
}
