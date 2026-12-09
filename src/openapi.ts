export const openApiDocument = {
  openapi: '3.0.3',
  info: {
    title: 'Conflux Chain Analytics API',
    version: '0.1.0',
    description: 'Trusted Core CrossSpaceCall CFX analytics. Amounts are exact Drip strings.',
  },
  paths: {
    '/v1/cross-space/cfx/summary': {
      get: {
        operationId: 'getCrossSpaceCfxSummary',
        summary: 'Get Core and eSpace CFX flow analytics',
        parameters: [
          {name: 'from', in: 'query', required: true, schema: {type: 'string', format: 'date-time'}, description: 'Inclusive UTC boundary.'},
          {name: 'to', in: 'query', required: true, schema: {type: 'string', format: 'date-time'}, description: 'Exclusive UTC boundary. The maximum span is 30 days.'},
        ],
        responses: {
          '200': {description: 'A valid query, including unavailable data.', content: {'application/json': {schema: {$ref: '#/components/schemas/CfxSummary'}}}},
          '400': {description: 'Invalid parameters or query span.', content: {'application/json': {schema: {$ref: '#/components/schemas/Error'}}}},
          '503': {description: 'Database or analytics service unavailable.', content: {'application/json': {schema: {$ref: '#/components/schemas/Error'}}}},
        },
      },
    },
  },
  components: {
    schemas: {
      Error: {
        type: 'object', required: ['error'], properties: {
          error: {type: 'object', required: ['code', 'message'], properties: {code: {type: 'string'}, message: {type: 'string'}}},
        },
      },
      Amount: {
        type: 'object', required: ['raw', 'display', 'unit', 'decimals'], properties: {
          raw: {type: 'string', description: 'Exact integer Drip amount.'}, display: {type: 'string', description: 'Exact decimal CFX amount.'}, unit: {type: 'string', enum: ['Drip']}, decimals: {type: 'integer', enum: [18]},
        },
      },
      Direction: {type: 'object', required: ['amount', 'count'], properties: {amount: {$ref: '#/components/schemas/Amount'}, count: {type: 'string'}}},
      Metrics: {type: 'object', required: ['coreToEspace', 'espaceToCore', 'netToEspace'], properties: {coreToEspace: {$ref: '#/components/schemas/Direction'}, espaceToCore: {$ref: '#/components/schemas/Direction'}, netToEspace: {$ref: '#/components/schemas/Amount'}}},
      CfxSummary: {
        type: 'object', required: ['requested', 'status', 'quality', 'metrics', 'daily', 'samples'], properties: {
          requested: {type: 'object', required: ['from', 'to'], properties: {from: {type: 'string'}, to: {type: 'string'}}},
          status: {type: 'string', enum: ['complete', 'partial', 'unavailable']},
          quality: {type: 'object', description: 'Coverage, resolution, verification, observed time and freshness metadata.', additionalProperties: true},
          metrics: {anyOf: [{$ref: '#/components/schemas/Metrics'}, {type: 'null'}]},
          daily: {anyOf: [{type: 'array', items: {type: 'object', additionalProperties: true}}, {type: 'null'}]},
          samples: {type: 'array', maxItems: 5, items: {type: 'object', additionalProperties: true}},
        },
      },
    },
  },
} as const;
