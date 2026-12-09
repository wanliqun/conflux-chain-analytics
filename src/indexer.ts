import { createDatabasePool } from './database.js';

const pool = createDatabasePool('cca-indexer');
const shutdown = new AbortController();
const stop = () => shutdown.abort();
process.once('SIGINT', stop);
process.once('SIGTERM', stop);
try {
  const client = await pool.connect();
  const handleConnectionError = () => {
    console.error('Indexer database connection failed');
    process.exitCode = 1;
    stop();
  };
  client.on('error', handleConnectionError);
  try {
    await client.query('SELECT 1');
    console.info('Indexer process started with database connectivity');
    if (!shutdown.signal.aborted) {
      await new Promise<void>(resolve => {
        shutdown.signal.addEventListener('abort', () => resolve(), { once: true });
      });
    }
  } finally {
    client.removeListener('error', handleConnectionError);
    client.release(true);
  }
} catch {
  console.error('Indexer startup failed');
  process.exitCode = 1;
} finally {
  await pool.end();
}
