const ref = (schema: string) => ({$ref: `#/components/schemas/${schema}`});
const shape = (properties: Record<string, unknown>, nullable = false) => ({type: 'object', additionalProperties: false,
  required: Object.keys(properties), properties, ...(nullable ? {nullable: true} : {})});
const array = (items: object) => ({type: 'array', items});
const raw = {type: 'string', pattern: '^(0|[1-9][0-9]*)$'};
const hash = {type: 'string', pattern: '^0x[0-9a-f]{64}$'};
const identity = {type: 'string', pattern: '^(core|espace):0x[0-9a-f]{40}$'};
const utc = {type: 'string', format: 'date-time', pattern: '^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}(\\.\\d{1,9})?(Z|\\+00:00)$'};
const status = {type: 'string', enum: ['complete', 'partial', 'unavailable']};
const direction = {type: 'string', enum: ['core_to_espace', 'espace_to_core']};
const decimals = {type: 'integer', minimum: 0, maximum: 255};
const network = {type: 'string', enum: ['conflux-mainnet']};
const position = {epoch: raw, transactionHash: hash, blockHash: hash, logIndex: raw, transactionLogIndex: raw};
const metrics = {
  coreToEspace: shape({count: raw, amount: ref('TokenAmount')}),
  espaceToCore: shape({count: raw, amount: ref('TokenAmount')}), netToEspace: ref('TokenAmount'),
};
const effective = array(ref('Interval'));
const users = ref('CrossSpaceAddresses');
export const crossSpaceSchemas = {
  TokenAmount: shape({raw: {type: 'string', pattern: '^-?(0|[1-9][0-9]*)$'},
    display: {type: 'string', pattern: '^-?(0|[1-9][0-9]*)(\\.[0-9]{1,255})?$'}, decimals}, true),
  TokenQuality: shape({effective, gaps: array(ref('Gap')), verification: array(ref('Verification')),
    reviewMethod: {type: 'string', enum: ['owner_reviewed_window_v1'], description: 'Database owner registered a versioned snapshot after independent business review. Not continuous automatic verification. Reference identifies the external evidence.'},
    resolution: shape({missingHistoricalUnits: raw}),
    freshness: shape({asOf: utc, verifiedThrough: shape({timestamp: utc, endEpochExclusive: raw}, true)})}),
  CrossSpaceTokens: shape({protocol: {type: 'string', enum: ['ConfluxSide']}, network, requested: ref('Interval'),
    status, quality: ref('TokenQuality'), assets: {...array(shape({asset: identity,
      amountStatus: {type: 'string', enum: ['verified', 'missing_historical_unit', 'incompatible_units']},
      metrics: shape(metrics), daily: array(shape({day: {type: 'string', format: 'date'}, effective, ...metrics})),
      samples: {...array(shape({...position, asset: identity, source: identity, destination: identity, direction,
        event: {type: 'string', enum: ['CrossToEvm', 'CrossFromEvm', 'WithdrawFromEvm', 'WithdrawToEvm']},
        amountRaw: raw, decimals: {...decimals, nullable: true}, pivotHash: hash, eventTimestamp: utc})), maxItems: 5},
    })), nullable: true}}),
  CrossSpaceAddresses: shape({sources: raw, destinations: raw, participants: raw,
    unknownSourceEvents: raw, unknownDestinationEvents: raw,
    cfxRoles: shape({coreInitiators: raw, forwardMappedSenders: raw, reverseMappedSenders: raw})}, true),
  CrossSpaceUsers: shape({protocol: {type: 'string', enum: ['cross_space']}, network, requested: ref('Interval'),
    cfx: shape({status, quality: ref('Quality'), metrics: users,
      samples: {...array(shape({...position, source: {...identity, nullable: true}, destination: identity, mappedSender: identity,
        direction, timestamp: {...raw, description: 'Core pivot timestamp in Unix seconds.'},
        originReference: {type: 'string', nullable: true}, originDataVersion: {type: 'string', nullable: true, pattern: '^[0-9a-f]{64}$'}})), maxItems: 5}}),
    tokens: shape({status, quality: ref('TokenQuality'), metrics: users}),
    combined: shape({status, effective, gaps: array(ref('Interval')), metrics: users})}),
};

const response = (description: string, schema = 'Error') => ({description, content: {'application/json': {schema: ref(schema)}}});
function path(schema: string, description: string) {
  return {get: {
    operationId: `get${schema}Summary`, description,
    parameters: [
      {name: 'from', in: 'query', required: true, schema: utc, example: '2026-12-08T00:00:00Z', description: 'Inclusive UTC pivot time.'},
      {name: 'to', in: 'query', required: true, schema: utc, example: '2026-12-09T00:00:00Z', description: 'Exclusive UTC pivot time, maximum 30 days.'},
    ],
    responses: {'200': response('Verified intervals with metrics; null if unavailable.', schema),
      '400': response('Invalid query.'), '500': response('Unexpected error.'), '503': response('Service unavailable.')},
  }};
}

export const crossSpacePaths = {
  '/v1/cross-space/tokens/summary': path('CrossSpaceTokens', 'CS-03: finalized ConfluxSide completions by native space and token contract. Net is Core to eSpace minus reverse. Raw is the smallest token unit. Missing or conflicting historical decimals suppress all amounts, not counts. Empty assets means verified inactivity. Daily rows use effective UTC intervals.'),
  '/v1/cross-space/users/summary': path('CrossSpaceUsers', 'CS-02: distinct space-qualified addresses, not people. Participants are the union of known endpoints. CFX Call uses Core transaction origin, not mapped sender; Withdraw uses mapped sender. Unknowns count events. Combined metrics use only common verified intervals. See tokens/summary for Token samples.'),
};
