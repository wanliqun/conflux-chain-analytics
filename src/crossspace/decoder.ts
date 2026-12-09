export const CROSS_SPACE_ADDRESS = '0x0888000000000000000000000000000000000006';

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

export type CrossSpaceEventName = 'Call' | 'Create' | 'Withdraw' | 'Outcome';

export interface DecodedCrossSpaceEvent {
  name: CrossSpaceEventName;
  amount: bigint | null;
  source?: string;
  destination?: string;
  raw: ScanLog;
}

const topicName = new Map<string, CrossSpaceEventName>([
  [CROSS_SPACE_TOPICS.call, 'Call'],
  [CROSS_SPACE_TOPICS.create, 'Create'],
  [CROSS_SPACE_TOPICS.withdraw, 'Withdraw'],
  [CROSS_SPACE_TOPICS.outcome, 'Outcome'],
]);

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

function indexedAddress(topic: string, label: string): string {
  const value = bytes(topic, label);
  if (value.length !== 32 || value.slice(0, 12).some(byte => byte !== 0)) {
    throw new Error(`invalid indexed ${label}`);
  }
  return `0x${hex(value.slice(12))}`;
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

export function decodeCrossSpaceLog(log: ScanLog, expectedAddress = CROSS_SPACE_ADDRESS): DecodedCrossSpaceEvent | null {
  if (log.address.toLowerCase() !== expectedAddress.toLowerCase()) return null;
  const name = topicName.get(log.topics[0]?.toLowerCase());
  if (!name) return null;
  const data = bytes(log.data, 'event data');
  let amount: bigint | null = null;
  let source: string | undefined;
  let destination: string | undefined;
  if (name === 'Outcome') {
    if (log.topics.length !== 1 || data.length !== 32 || (word(data, 0) !== 0n && word(data, 0) !== 1n)) {
      throw new Error('invalid Outcome ABI');
    }
  } else {
    if (log.topics.length !== 3) throw new Error(`invalid ${name} topics`);
    source = indexedAddress(log.topics[1], 'source');
    destination = indexedAddress(log.topics[2], 'destination');
    amount = name === 'Withdraw' ? word(data, 0) : validateDynamicPayload(data);
    if (name === 'Withdraw' && data.length !== 64) throw new Error('invalid Withdraw data length');
  }
  return { name, amount, source, destination, raw: log };
}
