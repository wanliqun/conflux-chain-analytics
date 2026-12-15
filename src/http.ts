import { buildApp } from './app.js';
import { CfxAnalyticsService } from './analytics/cfx-service.js';
import { CrossSpaceUserService, TokenAnalyticsService } from './crossspace/service.js';
import { MesonAnalyticsService } from './meson/service.js';
import { OftAnalyticsService } from './oft/service.js';
import { createDatabasePool } from './database.js';

const pool = createDatabasePool('cca-http');
const app = buildApp(() => pool.query('SELECT 1'), {
  analytics: new CfxAnalyticsService(pool), meson: new MesonAnalyticsService(pool),
  tokens: new TokenAnalyticsService(pool), crossSpaceUsers: new CrossSpaceUserService(pool),
  oft: new OftAnalyticsService(pool),
});
app.addHook('onClose', () => pool.end());
pool.on('error', (error) => {
  app.log.error({ err: error }, 'idle database connection failed');
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    void app.close().catch(() => {
      console.error('HTTP shutdown failed');
      process.exitCode = 1;
    });
  });
}

try {
  const address = await app.listen({
    host: process.env.HOST ?? '127.0.0.1',
    port: Number(process.env.PORT ?? 3000),
  });
  console.info(`HTTP listening at ${address}`);
} catch {
  console.error('HTTP startup failed');
  await app.close();
  process.exitCode = 1;
}
