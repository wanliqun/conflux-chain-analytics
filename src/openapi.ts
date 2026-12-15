import { mesonAssetPath, mesonPath, mesonSchemas } from './meson/openapi.js';
import { crossSpacePaths, crossSpaceSchemas } from './crossspace/openapi.js';
import { oftPath, oftSchemas } from './oft/openapi.js';

const unsigned = {type: 'string', pattern: '^(0|[1-9][0-9]*)$'};
const hash = {type: 'string', pattern: '^0x[0-9a-f]{64}$'};
const utc = {type: 'string', format: 'date-time', pattern: '^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}(\\.\\d{1,9})?(Z|\\+00:00)$'};
const interval = {from: utc, to: utc};
const intervalRef = {$ref: '#/components/schemas/Interval'};
const metrics = {
  coreToEspace: {$ref: '#/components/schemas/Direction'},
  espaceToCore: {$ref: '#/components/schemas/Direction'},
  netToEspace: {$ref: '#/components/schemas/Amount'},
};
const errorResponse = {'application/json': {schema: {$ref: '#/components/schemas/Error'}}};

export const openApiDocument = {
  openapi: '3.0.3',
  info: {
    title: 'Conflux Chain Analytics API',
    version: '0.1.0',
    description: 'Read-only API for controlled internal environments. Access is restricted at the environment boundary. The application has no built-in authentication.',
  },
  paths: {
    ...crossSpacePaths,
    '/v1/cross-chain/usdt0/summary': oftPath,
    '/v1/cross-chain/meson/summary': mesonPath,
    '/v1/cross-chain/meson/assets/summary': mesonAssetPath,
    '/v1/cross-space/cfx/summary': {
      get: {
        operationId: 'getCrossSpaceCfxSummary',
        summary: 'Get Core and eSpace CFX flow analytics',
        description: 'CS-01 counts finalized Core mainnet CrossSpaceCall positive-value Call (Core to eSpace) and Withdraw (eSpace to Core) events. Create is excluded. Event time and UTC day buckets use the epoch pivot timestamp. All totals, buckets and samples use the same effective verified intervals. Net flow is Call value minus Withdraw value and can be negative. A verified interval with no activity yields zero. With no effective interval, totals and daily buckets are null. Exactly one from and one to parameter are accepted.',
        parameters: [
          {name: 'from', in: 'query', required: true, schema: utc, description: 'Inclusive UTC boundary.'},
          {name: 'to', in: 'query', required: true, schema: utc, description: 'Exclusive UTC boundary. The maximum query span is 30 days.'},
        ],
        responses: {
          '200': {description: 'Valid query with complete, partial or unavailable data.', content: {'application/json': {schema: {$ref: '#/components/schemas/CfxSummary'}}}},
          '400': {description: 'Invalid, repeated or additional query parameters, or a span beyond the query limit.', content: errorResponse},
          '500': {description: 'Unexpected HTTP service failure.', content: errorResponse},
          '503': {description: 'Database or analytics service unavailable.', content: errorResponse},
        },
      },
    },
  },
  components: {
    schemas: {
      ...mesonSchemas,
      ...crossSpaceSchemas,
      ...oftSchemas,
      Error: {
        type: 'object', additionalProperties: false, required: ['error'], properties: {
          error: {
            type: 'object', additionalProperties: false, required: ['code', 'message'], properties: {
              code: {type: 'string', enum: ['invalid_request', 'query_too_large', 'unavailable', 'internal_error']},
              message: {type: 'string'},
            },
          },
        },
      },
      Amount: {
        type: 'object', additionalProperties: false, required: ['raw', 'display', 'unit', 'decimals'], properties: {
          raw: {type: 'string', pattern: '^-?(0|[1-9][0-9]*)$', description: 'Exact integer Drip amount, potentially larger than uint256 for aggregates.'},
          display: {type: 'string', pattern: '^-?(0|[1-9][0-9]*)(\\.[0-9]{1,18})?$', description: 'Exact decimal CFX amount with up to 18 fractional digits.'},
          unit: {type: 'string', enum: ['Drip']},
          decimals: {type: 'integer', enum: [18]},
        },
      },
      Direction: {
        type: 'object', additionalProperties: false, required: ['amount', 'count'], properties: {
          amount: {$ref: '#/components/schemas/Amount'},
          count: {...unsigned, description: 'Exact count of positive-value operations.'},
        },
      },
      Interval: {
        type: 'object', additionalProperties: false, required: ['from', 'to'], properties: interval,
        description: 'Half-open UTC interval [from, to).',
      },
      Gap: {
        type: 'object', additionalProperties: false, required: ['from', 'to', 'reason'], properties: {
          ...interval,
          reason: {type: 'string', enum: ['canonical_conflict', 'unresolved_events', 'verification_invalidated', 'missing_verification']},
        },
      },
      Verification: {
        type: 'object', additionalProperties: false, required: ['from', 'to', 'reference', 'dataVersion'], properties: {
          ...interval,
          reference: {type: 'string', minLength: 1, description: 'Manual review evidence reference.'},
          dataVersion: {type: 'string', pattern: '^[0-9a-f]{64}$', description: 'SHA-256 binding the reviewed data and boundaries.'},
        },
      },
      Freshness: {
        type: 'object', additionalProperties: false,
        required: ['indexedThrough', 'indexingLagSeconds', 'verifiedThrough', 'verificationLagSeconds', 'asOf'],
        properties: {
          indexedThrough: {
            type: 'object', nullable: true, additionalProperties: false,
            description: 'Latest contiguous completed checkpoint of the CFX stream. Null before indexing completes a range.',
            required: ['firstEpoch', 'lastEpoch', 'pivotHash', 'timestamp'], properties: {
              firstEpoch: unsigned, lastEpoch: unsigned, pivotHash: hash, timestamp: utc,
            },
          },
          indexingLagSeconds: {...unsigned, nullable: true, description: 'Whole seconds from the indexed pivot timestamp to asOf, floored at zero.'},
          verifiedThrough: {
            type: 'object', nullable: true, additionalProperties: false, required: ['timestamp'],
            description: 'Latest exclusive UTC boundary of valid verified coverage across the stream. Earlier periods may contain gaps. Null when no valid verification exists.',
            properties: {timestamp: utc},
          },
          verificationLagSeconds: {...unsigned, nullable: true, description: 'Whole seconds from the latest verified boundary to asOf, floored at zero.'},
          asOf: {...utc, description: 'UTC wall-clock time used to calculate both lags.'},
        },
      },
      Quality: {
        type: 'object', additionalProperties: false,
        required: ['observedTimeRange', 'effective', 'gaps', 'verification', 'resolution', 'freshness'],
        properties: {
          observedTimeRange: {
            type: 'object', nullable: true, additionalProperties: false, required: ['min', 'max'],
            description: 'Minimum and maximum pivot timestamps of resolved facts in the request, including unverified facts. Null if none were observed. Coverage is given by effective and gaps.',
            properties: {min: utc, max: utc},
          },
          effective: {type: 'array', items: intervalRef, description: 'Verified UTC intervals used for this request.'},
          gaps: {type: 'array', items: {$ref: '#/components/schemas/Gap'}, description: 'Excluded portions of the request and their reasons.'},
          verification: {type: 'array', items: {$ref: '#/components/schemas/Verification'}, description: 'Valid review records contributing to effective coverage in the request.'},
          resolution: {
            type: 'object', additionalProperties: false, required: ['unresolvedEpochs', 'unknown'], properties: {
              unresolvedEpochs: {type: 'array', items: unsigned, uniqueItems: true, description: 'Unresolved epochs identified using available chain boundary evidence for overlapping intervals.'},
              unknown: {type: 'boolean', description: 'True when some recorded unresolved events could not be assigned to a known scope for the request.'},
            },
          },
          freshness: {$ref: '#/components/schemas/Freshness'},
        },
      },
      DailyBucket: {
        type: 'object', additionalProperties: false, required: ['day', 'effective', 'coreToEspace', 'espaceToCore', 'netToEspace'],
        properties: {
          day: {type: 'string', format: 'date', description: 'UTC calendar day of the epoch pivot timestamp.'},
          effective: {type: 'array', minItems: 1, items: intervalRef, description: 'Effective portions of this day used for its metrics.'},
          ...metrics,
        },
      },
      Sample: {
        type: 'object', additionalProperties: false,
        required: ['network', 'space', 'transactionHash', 'blockHash', 'logIndex', 'transactionLogIndex', 'epoch', 'pivotHash', 'event', 'eventTimestamp', 'amount'],
        properties: {
          network: {type: 'string', enum: ['conflux-mainnet']}, space: {type: 'string', enum: ['core']},
          transactionHash: hash, blockHash: hash, logIndex: unsigned, transactionLogIndex: unsigned,
          epoch: unsigned, pivotHash: hash, event: {type: 'string', enum: ['Call', 'Withdraw']},
          eventTimestamp: {...utc, description: 'Epoch pivot timestamp.'},
          amount: {$ref: '#/components/schemas/Amount'},
        },
      },
      CfxSummary: {
        type: 'object', additionalProperties: false, required: ['requested', 'status', 'quality', 'metrics', 'daily', 'samples'], properties: {
          requested: intervalRef,
          status: {type: 'string', enum: ['complete', 'partial', 'unavailable'], description: 'Complete covers the entire request. Partial covers only the effective intervals. Unavailable has no effective verified interval.'},
          quality: {$ref: '#/components/schemas/Quality'},
          metrics: {
            type: 'object', nullable: true, additionalProperties: false, required: ['coreToEspace', 'espaceToCore', 'netToEspace'],
            properties: metrics, description: 'Exact totals across the effective intervals. Null for unavailable data.',
          },
          daily: {type: 'array', nullable: true, items: {$ref: '#/components/schemas/DailyBucket'}, description: 'UTC buckets with effective coverage. Null for unavailable data.'},
          samples: {type: 'array', maxItems: 5, items: {$ref: '#/components/schemas/Sample'}, description: 'Up to five traced operations from the same verified scope as the totals.'},
        },
      },
    },
  },
} as const;
