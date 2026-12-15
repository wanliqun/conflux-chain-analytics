export const USDT0 = '0xaf37e8b6c9ed7f6318979f56fc287d76c30847ff';
export const OFT = '0xc57efa1c7113d98bda6f9f249471704ece5dd84a';
export const SENT = '0x85496b760a4b7f8d66384b9df21b381f5d1b1e79f229a47aaf4c232edc2fe59a';
export const RECEIVED = '0xefed6d3500546b29533b128a29e3a94d70788727f0507505ac12eaf2e578fd9c';
export const hash = /^0x[0-9a-f]{64}$/;
const quantity = /^0x(?:0|[1-9a-f][0-9a-f]*)$/;

export interface OftLog {
  address: string;
  topics: string[];
  data: string;
  blockNumber: string;
  blockHash: string;
  transactionHash: string;
  logIndex: string;
  removed?: boolean;
}

export function decodeOft(log: OftLog) {
  const [signature, guid, account] = log.topics;
  if (log.address !== OFT || (signature !== SENT && signature !== RECEIVED)) return null;
  const sent = signature === SENT;
  if (log.removed || log.topics.length !== 3 || !hash.test(guid) || !/^0x0{24}[0-9a-f]{40}$/.test(account) ||
      !quantity.test(log.blockNumber) || !quantity.test(log.logIndex) || !hash.test(log.blockHash) ||
      !hash.test(log.transactionHash) || !/^0x[0-9a-f]+$/.test(log.data) || log.data.length !== (sent ? 194 : 130)) {
    throw new Error('malformed local OFT event');
  }
  const eid = BigInt(log.data.slice(0, 66));
  if (eid === 0n || eid === 30212n || eid > 0xffffffffn) throw new Error('invalid counterparty EID');
  return {
    direction: sent ? 'outbound' as const : 'inbound' as const, guid, counterpartyEid: Number(eid),
    account: `0x${account.slice(26)}`, amountLD: BigInt(`0x${log.data.slice(66, 130)}`).toString(),
    blockNumber: BigInt(log.blockNumber).toString(), logIndex: BigInt(log.logIndex).toString(),
    blockHash: log.blockHash, transactionHash: log.transactionHash,
  };
}

export type OftEvent = NonNullable<ReturnType<typeof decodeOft>>;

export function uniqueOftLogs(logs: OftLog[]) {
  const positions = new Map<string, OftLog>();
  const messages = new Set<string>();
  for (const log of logs) {
    const event = decodeOft(log);
    if (!event) continue;
    const position = `${event.blockNumber}:${event.logIndex}`;
    const previous = positions.get(position);
    if (previous) {
      if (previous.blockHash !== log.blockHash || previous.transactionHash !== log.transactionHash ||
          previous.data !== log.data || previous.topics.join() !== log.topics.join()) throw new Error('conflicting OFT position');
      continue;
    }
    const key = `${event.direction}:${event.guid}`;
    if (messages.has(key)) throw new Error('conflicting OFT GUID');
    messages.add(key);
    positions.set(position, log);
  }
  return [...positions.values()].sort((left, right) => Number(BigInt(left.blockNumber) - BigInt(right.blockNumber)) ||
    Number(BigInt(left.logIndex) - BigInt(right.logIndex)));
}
