export const CROSS_SPACE_ADDRESS = '0x0888000000000000000000000000000000000006';

export const CROSS_SPACE_CORE_ADDRESS = 'cfx:aaejuaaaaaaaaaaaaaaaaaaaaaaaaaaaa2sn102vjv';

export function isCrossSpaceAddress(address: string): boolean {
  const normalized = address.toLowerCase();
  return normalized === CROSS_SPACE_ADDRESS || normalized === CROSS_SPACE_CORE_ADDRESS
    || normalized === 'cfx:type.builtin:aaejuaaaaaaaaaaaaaaaaaaaaaaaaaaaa2sn102vjv';
}

export const CROSS_SPACE_TOPICS = {
  call: '0x124d1efd3ac32fa6aadb7a06e066c113471e0411fb56a5079cedbc3cdf7796e4',
  outcome: '0xbc11eabb6efd378a0a489b58a574c6e0d0403060e8a8c7b8eab45db47900edfe',
  withdraw: '0x31328e08abcc622b23d8be96d45b371b10e42989dafc8ac56c85b33bb3584b92',
  create: '0xd4f6dc315981682d51417b7092f1a151bfc6ebc3f637532f97ac479b86c4076d',
} as const;

export interface ScanLog {
  address: string;
  topics: string[];
  data: string;
  blockHash: string;
  epochNumber: string;
  transactionHash: string;
  transactionIndex: string;
  logIndex: string;
  transactionLogIndex: string;
  blockTimestamp?: string;
}

export interface DecodedCrossSpaceEvent {
  name: 'Call' | 'Withdraw';
  amount: bigint;
  source: string;
  destination: string;
  raw: ScanLog;
}

function bytes(value: string, label: string): Uint8Array {
  if (!/^0x[0-9a-fA-F]*$/.test(value) || (value.length - 2) % 2 !== 0) {
    throw new Error(`invalid ${label} hex`);
  }
  const hex = value.slice(2);
  const result = new Uint8Array(hex.length / 2);
  for (let index = 0; index < result.length; index += 1) {
    result[index] = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16);
  }
  return result;
}

function hex(value: Uint8Array): string {
  return Array.from(value, byte => byte.toString(16).padStart(2, '0')).join('');
}

function word(data: Uint8Array, offset: number): bigint {
  if (offset + 32 > data.length) throw new Error('ABI word is truncated');
  return BigInt(`0x${hex(data.subarray(offset, offset + 32))}`);
}

function indexedAddress(topic: string, layout: 'bytes20' | 'address'): string {
  const value = bytes(topic, layout);
  const padding = layout === 'bytes20' ? value.subarray(20) : value.subarray(0, 12);
  if (value.length !== 32 || padding.some(byte => byte !== 0)) {
    throw new Error(`invalid indexed ${layout}`);
  }
  return `0x${hex(layout === 'bytes20' ? value.subarray(0, 20) : value.subarray(12))}`;
}

function validateDynamicPayload(data: Uint8Array): bigint {
  if (data.length < 128 || word(data, 64) !== 96n) throw new Error('invalid dynamic event head');
  const size = Number(word(data, 96));
  if (!Number.isSafeInteger(size) || 128 + Math.ceil(size / 32) * 32 !== data.length) {
    throw new Error('invalid dynamic event tail length');
  }
  if (data.slice(128 + size).some(byte => byte !== 0)) throw new Error('non-zero dynamic padding');
  return word(data, 0);
}

// The caller supplies canonical logs from the verified protocol range.
export function decodeCrossSpaceLog(log: ScanLog): DecodedCrossSpaceEvent | null {
  if (!isCrossSpaceAddress(log.address)) return null;
  const signature = log.topics[0]?.toLowerCase();
  if (signature !== CROSS_SPACE_TOPICS.call && signature !== CROSS_SPACE_TOPICS.withdraw) return null;

  const isCall = signature === CROSS_SPACE_TOPICS.call;
  const name = isCall ? 'Call' : 'Withdraw';
  if (log.topics.length !== 3) throw new Error(`invalid ${name} topics`);
  const source = indexedAddress(log.topics[1], 'bytes20');
  const destination = indexedAddress(log.topics[2], isCall ? 'bytes20' : 'address');
  const data = bytes(log.data, 'event data');
  if (!isCall && data.length !== 64) throw new Error('invalid Withdraw data length');
  const amount = isCall ? validateDynamicPayload(data) : word(data, 0);
  return amount > 0n ? { name, amount, source, destination, raw: log } : null;
}
