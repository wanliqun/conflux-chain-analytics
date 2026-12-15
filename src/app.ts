import Fastify, {type FastifyRequest} from 'fastify';
import { parseUtc } from './analytics/time.js';
import { openApiDocument } from './openapi.js';
import { POD, USDT0 } from './meson/window.js';

const MAX_QUERY_SPAN_SECONDS = 30n * 86_400n;

interface SummaryService {
  summary(query: {from: string; to: string; asset?: string}): Promise<unknown>;
}

interface AppOptions {
  analytics?: SummaryService;
  tokens?: SummaryService;
  crossSpaceUsers?: SummaryService;
  meson?: SummaryService;
  oft?: SummaryService;
  maxQuerySpanSeconds?: bigint;
}

function logFailure(request: FastifyRequest, status: number,
  reason: 'internal_error' | 'database_unavailable' | 'service_unconfigured' | 'query_failed') {
  console.error(JSON.stringify({requestId: request.id, route: request.routeOptions.url, status, reason}));
}

export function buildApp(checkDatabase: () => Promise<unknown>, options: AppOptions = {}) {
  const app = Fastify({requestIdHeader: false, ajv: {customOptions: {removeAdditional: false, coerceTypes: false}}});

  app.setErrorHandler((error, request, reply) => {
    const fault = error as {validation?: unknown; statusCode?: number};
    if (fault.validation) {
      return reply.code(400).send({error: {code: 'invalid_request', message: 'invalid query parameters'}});
    }
    const status = fault.statusCode && fault.statusCode >= 500 ? fault.statusCode : 500;
    logFailure(request, status, 'internal_error');
    return reply.code(status)
      .send({error: {code: 'internal_error', message: 'request failed'}});
  });

  app.get('/healthz', async () => ({ status: 'ok' }));
  app.get('/readyz', async (request, reply) => {
    try {
      await checkDatabase();
      return { status: 'ready' };
    } catch {
      logFailure(request, 503, 'database_unavailable');
      return reply.code(503).send({ status: 'unavailable' });
    }
  });

  app.get('/openapi.json', async () => openApiDocument);

  function registerSummary(path: string, service: SummaryService | undefined, mesonAsset = false) {
    app.get<{Querystring: {from: string; to: string; asset?: string}}>(
      path,
      {
        schema: {
          querystring: {
            type: 'object',
            additionalProperties: false,
            required: mesonAsset ? ['from', 'to', 'asset'] : ['from', 'to'],
            properties: {
              from: {type: 'string'},
              to: {type: 'string'},
              ...(mesonAsset ? {asset: {type: 'string', enum: [POD, USDT0]}} : {}),
            },
          },
        },
      },
      async (request, reply) => {
        if (!service) {
          logFailure(request, 503, 'service_unconfigured');
          return reply.code(503).send({error: {code: 'unavailable', message: 'analytics service unavailable'}});
        }
        let from: bigint;
        let to: bigint;
        try {
          from = parseUtc(request.query.from);
          to = parseUtc(request.query.to);
        } catch {
          return reply.code(400).send({error: {code: 'invalid_request', message: 'from and to must be UTC RFC 3339 timestamps'}});
        }
        const maxSpan = options.maxQuerySpanSeconds ?? MAX_QUERY_SPAN_SECONDS;
        if (from >= to) return reply.code(400).send({error: {code: 'invalid_request', message: 'from must precede to'}});
        if (to - from > maxSpan * 1_000_000_000n) {
          return reply.code(400).send({error: {code: 'query_too_large', message: 'query span exceeds the 30 day limit'}});
        }
        try {
          return await service.summary(request.query);
        } catch (error) {
          if (error instanceof RangeError) {
            return reply.code(400).send({error: {code: 'invalid_request', message: error.message}});
          }
          logFailure(request, 503, 'query_failed');
          return reply.code(503).send({error: {code: 'unavailable', message: 'analytics data is unavailable'}});
        }
      },
    );
  }

  registerSummary('/v1/cross-space/cfx/summary', options.analytics);
  registerSummary('/v1/cross-space/tokens/summary', options.tokens);
  registerSummary('/v1/cross-space/users/summary', options.crossSpaceUsers);
  registerSummary('/v1/cross-chain/meson/summary', options.meson);
  registerSummary('/v1/cross-chain/meson/assets/summary', options.meson, true);
  registerSummary('/v1/cross-chain/usdt0/summary', options.oft);

  return app;
}
