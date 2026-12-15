import {DAY, displayInterval, isoUtc, NS, overlap, utcDay, type Interval} from '../analytics/time.js';
import {MESON_COMPLETION_TOPICS, MESON_ESPACE_MAINNET_PROXY} from './decoder.js';
import {localTransfers, type PreparedEvent} from './prepare.js';

export interface ActivityRow {
  direction: PreparedEvent['direction'];
  event_time: string;
  amount: string | null;
  document: PreparedEvent;
}

function localEndpoint({direction, document}: ActivityRow) {
  const {receipt, transferIndex} = document.evidence;
  if (direction !== document.direction || receipt.status !== '0x1' || receipt.transactionHash !== document.raw.transactionHash ||
    receipt.blockHash !== document.raw.blockHash || transferIndex === undefined) return null;
  const completions = receipt.logs.filter(log => log.address === MESON_ESPACE_MAINNET_PROXY &&
    Object.values(MESON_COMPLETION_TOPICS).some(topic => topic === log.topics[0]));
  if (completions.length !== 1 || completions[0].logIndex !== document.raw.logIndex ||
    completions[0].topics[0] !== (direction === 'inbound' ? MESON_COMPLETION_TOPICS.SwapReleased : MESON_COMPLETION_TOPICS.SwapExecuted)) return null;
  const flows = localTransfers(receipt, direction);
  const [flow] = flows;
  if (flows.length !== 1 || flow.removed || flow.address !== document.asset || flow.transactionHash !== receipt.transactionHash ||
    flow.blockHash !== receipt.blockHash || !/^0x[0-9a-f]+$/.test(flow.logIndex) || BigInt(flow.logIndex).toString() !== transferIndex) return null;
  const word = flow.topics[direction === 'inbound' ? 2 : 1];
  if (!/^0x0{24}[0-9a-f]{40}$/.test(word) || BigInt(word) === 0n) return null;
  const endpoint = `0x${word.slice(-40)}`;
  return endpoint === MESON_ESPACE_MAINNET_PROXY ? null : endpoint;
}

export function mesonActivity(rows: ActivityRow[], effective: Interval[], gross: (raw: bigint) => object) {
  const recipients = new Set<string>(), payers = new Set<string>();
  const totals = () => ({count: 0n, raw: 0n, unresolved: 0n});
  const days = new Map<bigint, {ranges: Interval[]; inbound: ReturnType<typeof totals>; outbound: ReturnType<typeof totals>}>();
  for (const range of effective) {
    for (let day = utcDay(range.from); day <= utcDay(range.to - 1n); day++) {
      const bucket = days.get(day) ?? {ranges: [], inbound: totals(), outbound: totals()};
      bucket.ranges.push(overlap(range, {from: day * DAY, to: (day + 1n) * DAY})!);
      days.set(day, bucket);
    }
  }
  let unknownRecipients = 0n, unknownPayers = 0n;
  for (const row of rows) {
    const endpoint = localEndpoint(row);
    if (row.direction === 'inbound') {
      if (endpoint) recipients.add(endpoint);
      else unknownRecipients++;
    } else if (endpoint) payers.add(endpoint);
    else unknownPayers++;
    const bucket = days.get(utcDay(BigInt(row.event_time) * NS))![row.direction];
    bucket.count++;
    if (row.amount === null) bucket.unresolved++;
    else bucket.raw += BigInt(row.amount);
  }
  const measure = (bucket: ReturnType<typeof totals>) => ({count: bucket.count.toString(),
    encodedGross: bucket.unresolved ? null : gross(bucket.raw), amountUnresolved: bucket.unresolved.toString()});
  return {
    users: {recipients: recipients.size.toString(), payers: payers.size.toString(),
      participants: new Set([...recipients, ...payers]).size.toString(),
      unknownRecipientOperations: unknownRecipients.toString(), unknownPayerOperations: unknownPayers.toString()},
    daily: [...days].map(([day, bucket]) => ({day: isoUtc(day * DAY).slice(0, 10), effective: bucket.ranges.map(displayInterval),
      inbound: measure(bucket.inbound), outbound: measure(bucket.outbound)})),
  };
}
