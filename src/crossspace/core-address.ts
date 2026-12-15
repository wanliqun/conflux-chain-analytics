const alphabet = 'abcdefghjkmnprstuvwxyz0123456789';
const generators = [0x98f2bc8e61n, 0x79b76d99e2n, 0xf33e5fb3c4n, 0xae2eabe2a8n, 0x1e4f43e470n];

function checksum(symbols: number[]): bigint {
  let remainder = 1n;
  const prefix = Array.from('cfx', char => char.charCodeAt(0) & 31);
  for (const symbol of [...prefix, 0, ...symbols]) {
    const high = Number(remainder >> 35n);
    remainder = ((remainder & 0x07ffffffffn) << 5n) ^ BigInt(symbol);
    for (const [bit, generator] of generators.entries()) {
      if (high & (1 << bit)) remainder ^= generator;
    }
  }
  return remainder ^ 1n;
}

export function coreMainnetAddress(input: string): string {
  const payload = BigInt(coreMainnetHex(input)) << 2n;
  const digits = (value: bigint, size: number) => Array.from({length: size}, (_, index) =>
    Number((value >> BigInt(5 * (size - index - 1))) & 31n));
  const symbols = digits(payload, 34);
  const check = checksum([...symbols, ...Array(8).fill(0)]);
  return 'cfx:' + [...symbols, ...digits(check, 8)].map(symbol => alphabet[symbol]).join('');
}

export function coreMainnetHex(input: string): string {
  if (/^0x[0-9a-f]{40}$/i.test(input)) return input.toLowerCase();
  const lower = input.toLowerCase();
  const match = /^cfx:(?:type\.(user|contract|builtin|null):)?([a-z0-9]{42})$/.exec(lower);
  if (!match || (input !== lower && input !== input.toUpperCase())) throw new Error('invalid mainnet Core address');
  const symbols = Array.from(match[2], char => alphabet.indexOf(char));
  if (symbols.includes(-1) || checksum(symbols) !== 0n) throw new Error('invalid CIP-37 address checksum');
  const payload = symbols.slice(0, 34).reduce((value, digit) => (value << 5n) | BigInt(digit), 0n);
  if (payload >> 162n || payload & 3n) throw new Error('invalid CIP-37 version or padding');
  const address = (payload >> 2n).toString(16).padStart(40, '0');
  const type = payload === 0n ? 'null' : ({'0': 'builtin', '1': 'user', '8': 'contract'} as Record<string, string>)[address[0]];
  if (match[1] && match[1] !== type) throw new Error('inconsistent CIP-37 address type');
  return `0x${address}`;
}
