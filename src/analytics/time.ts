export const NS = 1_000_000_000n;
export const DAY = 86_400n * NS;

export interface Interval {
  from: bigint;
  to: bigint;
}

export function parseUtc(input: string): bigint {
  const match = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,9}))?(Z|\+00:00)$/.exec(input);
  if (!match) throw new RangeError('expected a UTC RFC 3339 timestamp');
  const milliseconds = Date.parse(match[1] + 'Z');
  if (!Number.isFinite(milliseconds) || new Date(milliseconds).toISOString().slice(0, 19) !== match[1]) {
    throw new RangeError('invalid UTC timestamp');
  }
  return BigInt(milliseconds) * 1_000_000n + BigInt((match[2] ?? '').padEnd(9, '0'));
}

function floor(value: bigint, unit: bigint): bigint {
  return value < 0n ? (value - unit + 1n) / unit : value / unit;
}

export function isoUtc(value: bigint): string {
  const seconds = floor(value, NS);
  const time = new Date(Number(seconds) * 1000).toISOString().split('.')[0];
  const fraction = (value - seconds * NS).toString().padStart(9, '0').replace(/0+$/, '');
  return fraction ? `${time}.${fraction}Z` : time + 'Z';
}

export function ceilSeconds(value: bigint): string {
  return (value > 0n ? (value + NS - 1n) / NS : value / NS).toString();
}

export function overlap(left: Interval, right: Interval): Interval | null {
  const from = left.from > right.from ? left.from : right.from;
  const to = left.to < right.to ? left.to : right.to;
  return from < to ? {from, to} : null;
}

export function utcDay(value: bigint): bigint {
  return floor(value, DAY);
}

export const displayInterval = (range: Interval) => ({from: isoUtc(range.from), to: isoUtc(range.to)});
