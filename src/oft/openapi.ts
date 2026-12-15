import { OFT, USDT0 } from './decoder.js';

const shape = (properties: Record<string, unknown>) => ({type: 'object', additionalProperties: false,
  required: Object.keys(properties), properties});
const array = (items: object) => ({type: 'array', items});
const enumeration = (...values: string[]) => ({type: 'string', enum: values});
const hash = {type: 'string', pattern: '^0x[0-9a-f]{64}$'};
const digest = {type: 'string', pattern: '^[0-9a-f]{64}$'};
const raw = {type: 'string', pattern: '^(0|[1-9][0-9]*)$'};
const timestamp = {type: 'string', format: 'date-time', pattern: '^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}(\\.\\d{1,9})?(Z|\\+00:00)$'};
const interval = {$ref: '#/components/schemas/Interval'};
const status = enumeration('complete', 'partial', 'unavailable');
const direction = enumeration('inbound', 'outbound');
const counterpartyEid = {type: 'integer', minimum: 1, maximum: 4294967295};
const decimals = {type: 'integer', minimum: 0, maximum: 255};
const amount = shape({raw, display: {type: 'string', pattern: '^(0|[1-9][0-9]*)(\\.[0-9]+)?$'}, decimals,
  unit: enumeration('USDT0'), stage: enumeration('localSentLD', 'localReceivedLD')});
const route = shape({direction, counterpartyEid, counterpartyChainId: raw, peer: hash, localDecimals: decimals,
  sharedDecimals: decimals, status, metrics: {...shape({count: raw, amount}), nullable: true},
  samples: array(shape({direction, counterpartyEid, guid: hash, account: {type: 'string', pattern: '^0x[0-9a-f]{40}$'},
    amountLD: raw, blockNumber: raw, logIndex: raw, blockHash: hash, transactionHash: hash, timestamp})),
  quality: shape({effective: array(interval), gaps: array(interval),
    verification: array(shape({from: timestamp, to: timestamp, dataVersion: digest, evidence: digest})),
    verifiedThrough: shape({blockExclusive: raw, blockHash: hash, timestamp})}),
});

export const oftSchemas = {
  OftSummary: shape({requested: interval, status, protocol: enumeration('LayerZero V2'),
    asset: shape({symbol: enumeration('USDT0'), chainId: enumeration('1030'), eid: {type: 'integer', enum: [30212]},
      token: enumeration(USDT0), oft: enumeration(OFT)}),
    scope: enumeration('reviewed_route_directions_only'), routes: array(route),
    reason: {type: 'string', nullable: true, enum: ['no_verified_route', null]}}),
};

const error = (description: string) => ({description, content: {'application/json': {schema: {$ref: '#/components/schemas/Error'}}}});
export const oftPath = {get: {
  operationId: 'getUsdt0Summary', summary: 'Get verified local USDT0 OFT activity on Conflux eSpace',
  description: 'Only reviewed peer directions are listed. Outbound counts OFTSent.amountSentLD; inbound counts OFTReceived.amountReceivedLD. Raw amounts are local units, not shared units or evidence of remote settlement. Complete refers only to the listed routes. Unverified routes are omitted; no verified route means unavailable, not zero.',
  parameters: [
    {name: 'from', in: 'query', required: true, schema: timestamp, description: 'Inclusive UTC boundary.'},
    {name: 'to', in: 'query', required: true, schema: timestamp, description: 'Exclusive UTC boundary. Maximum span is 30 days.'},
  ],
  responses: {
    '200': {description: 'Verified route directions, effective periods and local transaction samples.',
      content: {'application/json': {schema: {$ref: '#/components/schemas/OftSummary'}}}},
    '400': error('Invalid query parameters.'), '500': error('Unexpected HTTP service failure.'),
    '503': error('Database or analytics service unavailable.'),
  },
}};
