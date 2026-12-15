import { POD, USDT0 } from './window.js';

const ref = (schema: string) => ({$ref: `#/components/schemas/${schema}`});
const text = {type: 'string'};
const raw = {type: 'string', pattern: '^(0|[1-9][0-9]*)$'};
const hash = {type: 'string', pattern: '^0x[0-9a-f]{64}$'};
const timestamp = {type: 'string', format: 'date-time', pattern: '^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}(\\.\\d{1,9})?(Z|\\+00:00)$'};
const timeRange = {from: timestamp, to: timestamp};
const chain = {type: 'string', pattern: '^0x[0-9a-f]{4}$'};
const direction = {type: 'string', enum: ['inbound', 'outbound']};
const method = {type: 'string', enum: ['single-archive-independent-receipts-v1']};
const digest = {type: 'string', pattern: '^[0-9a-f]{64}$'};
const shape = (properties: Record<string, unknown>, nullable = false) => ({type: 'object', additionalProperties: false,
  required: Object.keys(properties), properties, ...(nullable ? {nullable: true} : {})});
const array = (items: object) => ({type: 'array', items});
const amount = shape({raw, display: {type: 'string', pattern: '^(0|[1-9][0-9]*)(\\.[0-9]{1,6})?$'},
  decimals: {type: 'integer', enum: [6]}, unit: {type: 'string', enum: ['PoD', 'USDT0']},
  stage: {type: 'string', enum: ['encodedGross']}}, true);
const measures = {count: raw, encodedGross: ref('MesonEncodedGross'), amountUnresolved: raw};

export const mesonSchemas = {
  MesonEncodedGross: amount,
  MesonSummary: shape({
    requested: ref('Interval'), asset: shape({network: text, address: text, symbol: text}),
    status: {type: 'string', enum: ['complete', 'partial', 'unavailable']},
    // OpenAPI 3.0 cannot make a $ref nullable, so this uses a nullable array directly.
    metrics: {...array(shape({direction, ...measures, counterparties: array(shape({chain, ...measures}))})), nullable: true},
    users: {...shape({recipients: raw, payers: raw, participants: raw, unknownRecipientOperations: raw,
      unknownPayerOperations: raw}, true), description: 'Distinct local eSpace transfer recipients (inbound), payers (outbound), and their union over the effective period. Unknown operations are counted separately. These are addresses, not people.'},
    daily: {...array(shape({day: {type: 'string', format: 'date'}, effective: array(ref('Interval')),
      inbound: shape(measures), outbound: shape(measures)})), nullable: true,
      description: 'UTC days with verified coverage. Only the listed half-open intervals contribute; no coverage returns null.'},
    samples: array(shape({blockNumber: raw, blockHash: hash, transactionHash: hash, logIndex: raw,
      timestamp, direction, counterpartyChain: chain, encodedGross: ref('MesonEncodedGross')})),
    quality: shape({coverage: shape({effective: array(ref('Interval')),
      gaps: array(shape({...timeRange, reason: {type: 'string', enum: ['outside_supported_window', 'missing_verification', 'unresolved_events', 'canonical_conflict', 'verification_invalidated']}}))}),
    resolution: shape({unresolvedAssetCount: raw, unresolvedAmountCount: raw}),
    observedTimeRange: shape({min: timestamp, max: timestamp}, true),
    verification: shape({method, segments: array(shape({...timeRange, dataVersion: digest, evidence: digest}))}),
    freshness: shape({indexedThrough: shape({blockExclusive: raw, blockHash: hash, timestamp}, true),
      verifiedThrough: {...timestamp, nullable: true}, asOf: timestamp,
      indexingLagSeconds: {...raw, nullable: true}, verificationLagSeconds: {...raw, nullable: true}})}),
  }),
};

const error = (description: string) => ({description, content: {'application/json': {schema: ref('Error')}}});
export const mesonPath = {get: {
  operationId: 'getMesonPodSummary', summary: 'Get finalized Meson PoD activity on Conflux eSpace',
  description: 'Counts successful local SwapReleased (inbound) and SwapExecuted (outbound) operations. Amounts are protocol encoded gross, with exact integer PoD raw units and six-decimal display. Counterparty identifiers are Meson chain encodings. Coverage comes from current verified checkpoint segments. Conflicting or changed evidence invalidates the affected coverage. Unresolved amounts are null with an explicit count. Source is a single eSpace Archive with separate receipt-based business calculation.',
  parameters: [
    {name: 'from', in: 'query', required: true, schema: timestamp, example: '2026-12-03T00:00:00Z', description: 'Inclusive UTC boundary.'},
    {name: 'to', in: 'query', required: true, schema: timestamp, example: '2026-12-10T00:00:00Z', description: 'Exclusive UTC boundary. Maximum span is 30 days.'},
  ],
  responses: {
    '200': {description: 'Requested range, verified coverage, bidirectional totals and representative event samples.',
      content: {'application/json': {schema: ref('MesonSummary')}}},
    '400': error('Invalid query parameters.'),
    '500': error('Unexpected HTTP service failure.'),
    '503': error('Database or analytics service unavailable.'),
  },
}};

export const mesonAssetPath = {get: {
  ...mesonPath.get,
  operationId: 'getMesonAssetSummary', summary: 'Get Meson activity for one eSpace token',
  description: 'Counts finalized local SwapReleased (inbound) and SwapExecuted (outbound) operations. Select one eSpace token contract; no cross-asset sums. Returns distinct local addresses, UTC days and Meson counterparty chain codes. Amounts are six-decimal protocol encoded gross, not net payouts. Missing historical unit evidence preserves verified counts but yields null amounts and partial status. PoD-only registration cannot establish USDT0 coverage. This is not LayerZero route data.',
  parameters: [...mesonPath.get.parameters, {name: 'asset', in: 'query', required: true,
    schema: {type: 'string', enum: [POD, USDT0]}, example: USDT0,
    description: `Lowercase Conflux eSpace contract: PoD (${POD}) or USDT0 (${USDT0}).`}],
}};
