-- Run as the local database administrator before starting application processes.
BEGIN;
SELECT format('CREATE ROLE %I', role_name)
FROM (VALUES ('analytics_migrator'), ('analytics_indexer'), ('analytics_http')) AS roles(role_name)
WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = role_name)
\gexec

ALTER ROLE analytics_migrator LOGIN NOSUPERUSER NOCREATEROLE NOCREATEDB NOREPLICATION NOBYPASSRLS PASSWORD 'local_migrator';
ALTER ROLE analytics_indexer LOGIN NOSUPERUSER NOCREATEROLE NOCREATEDB NOREPLICATION NOBYPASSRLS PASSWORD 'local_indexer';
ALTER ROLE analytics_http LOGIN NOSUPERUSER NOCREATEROLE NOCREATEDB NOREPLICATION NOBYPASSRLS PASSWORD 'local_http';

REVOKE ALL ON DATABASE analytics FROM PUBLIC;
GRANT CONNECT ON DATABASE analytics TO analytics_migrator, analytics_indexer, analytics_http;
REVOKE ALL ON SCHEMA public FROM PUBLIC;

CREATE SCHEMA IF NOT EXISTS analytics AUTHORIZATION analytics_migrator;
ALTER SCHEMA analytics OWNER TO analytics_migrator;
GRANT USAGE ON SCHEMA analytics TO analytics_indexer, analytics_http;
CREATE SCHEMA IF NOT EXISTS analytics_migrations AUTHORIZATION analytics_migrator;
REVOKE ALL ON SCHEMA analytics_migrations FROM PUBLIC;

-- Preserve the migration history from an existing Iteration 02 T01 volume.
DO $$
BEGIN
  IF to_regclass('public.pgmigrations') IS NOT NULL THEN
    ALTER TABLE public.pgmigrations SET SCHEMA analytics_migrations;
    ALTER TABLE analytics_migrations.pgmigrations OWNER TO analytics_migrator;
  END IF;
END
$$;

-- Future objects are private until their migration grants specific privileges.
ALTER DEFAULT PRIVILEGES FOR ROLE analytics_migrator
  REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
COMMIT;
