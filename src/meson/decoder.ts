export const MESON_ESPACE_MAINNET_PROXY = '0x25ab3efd52e6470681ce037cd546dc60726948d3';
export const MESON_COMPLETION_TOPICS = {
  SwapReleased: '0xfa628b578e095243f0544bfad9255f49d79d03a5bbf6c85875d05a215e247ad2',
  SwapExecuted: '0x8d92c805c252261fcfff21ee60740eb8a38922469a7e6ee396976d57c22fc1c9',
} as const;

const MESON_ESPACE_CHAIN = '0x01f7';

export interface MesonLog {
  readonly address: string;
  readonly topics: readonly string[];
  readonly data: string;
  readonly blockHash: string;
  readonly blockNumber: string;
  readonly transactionHash: string;
  readonly transactionIndex?: string;
  readonly logIndex: string;
  readonly removed?: boolean;
}

interface MesonEventPosition {
  readonly blockHash: string;
  readonly blockNumber: bigint;
  readonly transactionHash: string;
  readonly transactionIndex: bigint | null;
  readonly logIndex: bigint;
}

export type MesonAsset = { readonly kind: 'token'; readonly address: string } | { readonly kind: 'native' };

export interface MesonAssetEvidence {
  readonly tokenIndex: number;
  readonly asset: MesonAsset;
  readonly unit?: { readonly decimals: number; readonly assetRawPerEncodedUnit: bigint };
}

// The resolver supplies evidence applicable at this event position and encoding version.
type ResolveMesonAsset = (event: MesonEventPosition & {
  readonly version: 1;
  readonly localTokenIndex: number;
}) => MesonAssetEvidence | undefined;

interface MesonCompletion {
  readonly id: string;
  readonly position: MesonEventPosition;
  readonly name: keyof typeof MESON_COMPLETION_TOPICS;
  readonly direction: 'inbound' | 'outbound';
  readonly encodedSwap: string;
  readonly raw: MesonLog;
}

interface MesonV1Swap {
  readonly version: 1;
  readonly grossEncodedRaw: bigint;
  readonly localTokenIndex: number;
  readonly counterpartyChain: string;
}

export type DecodedMesonCompletion = MesonCompletion & (
  | { resolution: 'unsupported-version'; version: number }
  | (MesonV1Swap & { resolution: 'unknown-asset' })
  | (MesonV1Swap & { resolution: 'unknown-unit'; asset: MesonAsset })
  | (MesonV1Swap & { resolution: 'resolved'; asset: MesonAsset; decimals: number; grossAssetRaw: bigint })
);

function hash(value: string, label: string): string {
  if (!/^0x[0-9a-f]{64}$/i.test(value)) throw new Error(`invalid Meson ${label}`);
  return value.toLowerCase();
}

function quantity(value: string, label: string): bigint {
  if (!/^0x[0-9a-f]+$/i.test(value)) throw new Error(`invalid Meson ${label}`);
  return BigInt(value);
}

function assetIdentity(asset: MesonAsset): MesonAsset {
  if (asset.kind === 'native') return asset;
  const address = asset.address.toLowerCase();
  if (!/^0x[0-9a-f]{40}$/.test(address) || /^0x0{40}$/.test(address)) {
    throw new Error('invalid Meson token address');
  }
  return { kind: 'token', address };
}

// The caller supplies logs from successful canonical mainnet execution and selects the applicable Event ABI.
export function decodeMesonCompletion(log: MesonLog, resolveAsset?: ResolveMesonAsset): DecodedMesonCompletion | null {
  if (log.removed || log.address.toLowerCase() !== MESON_ESPACE_MAINNET_PROXY) return null;
  const signature = log.topics[0]?.toLowerCase();
  if (signature !== MESON_COMPLETION_TOPICS.SwapReleased && signature !== MESON_COMPLETION_TOPICS.SwapExecuted) {
    return null;
  }
  if (log.topics.length !== 2 || log.data !== '0x') throw new Error('invalid Meson completion event ABI');
  const encodedSwap = hash(log.topics[1], 'indexed encodedSwap');
  const position: MesonEventPosition = {
    blockHash: hash(log.blockHash, 'block hash'),
    blockNumber: quantity(log.blockNumber, 'block number'),
    transactionHash: hash(log.transactionHash, 'transaction hash'),
    transactionIndex: log.transactionIndex === undefined ? null : quantity(log.transactionIndex, 'transaction index'),
    logIndex: quantity(log.logIndex, 'log index'),
  };
  const inbound = signature === MESON_COMPLETION_TOPICS.SwapReleased;
  const operation: MesonCompletion = {
    id: `espace:1030:meson:${MESON_ESPACE_MAINNET_PROXY}:${position.transactionHash}:${position.logIndex}`,
    position,
    name: inbound ? 'SwapReleased' : 'SwapExecuted',
    direction: inbound ? 'inbound' : 'outbound',
    encodedSwap,
    raw: log,
  };
  const word = encodedSwap.slice(2);
  const version = Number.parseInt(word.slice(0, 2), 16);
  if (version !== 1) return { ...operation, resolution: 'unsupported-version', version };

  const outChain = `0x${word.slice(52, 56)}`;
  const inChain = `0x${word.slice(58, 62)}`;
  const localChain = inbound ? outChain : inChain;
  const counterpartyChain = inbound ? inChain : outChain;
  if (localChain !== MESON_ESPACE_CHAIN || counterpartyChain === MESON_ESPACE_CHAIN) {
    throw new Error('Meson completion direction disagrees with encodedSwap');
  }
  const tokenIndexOffset = inbound ? 56 : 62;
  const swap: MesonV1Swap = {
    version,
    localTokenIndex: Number.parseInt(word.slice(tokenIndexOffset, tokenIndexOffset + 2), 16),
    counterpartyChain,
    grossEncodedRaw: BigInt(`0x${word.slice(2, 12)}`),
  };
  const evidence = resolveAsset?.({ ...position, version, localTokenIndex: swap.localTokenIndex });
  if (!evidence) return { ...operation, ...swap, resolution: 'unknown-asset' };
  if (evidence.tokenIndex !== swap.localTokenIndex) throw new Error('Meson asset evidence index mismatch');
  const asset = assetIdentity(evidence.asset);
  if (!evidence.unit) return { ...operation, ...swap, resolution: 'unknown-unit', asset };
  const { decimals, assetRawPerEncodedUnit } = evidence.unit;
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 255 || assetRawPerEncodedUnit <= 0n) {
    throw new Error('invalid Meson amount unit evidence');
  }
  return { ...operation, ...swap, resolution: 'resolved', asset, decimals,
    grossAssetRaw: swap.grossEncodedRaw * assetRawPerEncodedUnit };
}
