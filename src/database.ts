import pg from 'pg';

export function createDatabasePool(applicationName: string) {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error('DATABASE_URL is required');
  }
  return new pg.Pool({
    connectionString,
    application_name: applicationName,
    connectionTimeoutMillis: 2000,
    query_timeout: 2000,
  });
}
