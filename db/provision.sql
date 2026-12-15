\set ON_ERROR_STOP on
BEGIN;
SELECT format('CREATE ROLE %I LOGIN', role_name)
FROM (VALUES ('analytics_migrator'), ('analytics_indexer'), ('analytics_http'),
  ('analytics_cross_review'), ('analytics_meson_review'), ('analytics_oft_review')) AS roles(role_name)
WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = role_name)
\gexec
DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname IN ('analytics_migrator','analytics_indexer','analytics_http',
    'analytics_cross_review','analytics_meson_review','analytics_oft_review') AND (rolsuper OR rolcreatedb OR rolcreaterole
    OR rolreplication OR rolbypassrls OR NOT rolcanlogin OR EXISTS (SELECT FROM pg_auth_members WHERE member=pg_roles.oid))) THEN
    RAISE EXCEPTION 'Unexpected role flags or inherited permissions';
  END IF;
END $$;
REVOKE ALL ON DATABASE analytics FROM PUBLIC;
GRANT CONNECT ON DATABASE analytics TO analytics_migrator, analytics_indexer, analytics_http,
  analytics_cross_review, analytics_meson_review, analytics_oft_review;
REVOKE ALL ON SCHEMA public FROM PUBLIC;
CREATE SCHEMA IF NOT EXISTS analytics AUTHORIZATION analytics_migrator;
CREATE SCHEMA IF NOT EXISTS analytics_migrations AUTHORIZATION analytics_migrator;
REVOKE ALL ON SCHEMA analytics_migrations FROM PUBLIC;
GRANT USAGE ON SCHEMA analytics TO analytics_indexer, analytics_http,
  analytics_cross_review, analytics_meson_review, analytics_oft_review;
DO $$
BEGIN
  IF to_regclass('public.pgmigrations') IS NOT NULL THEN
    ALTER TABLE public.pgmigrations SET SCHEMA analytics_migrations;
    ALTER TABLE analytics_migrations.pgmigrations OWNER TO analytics_migrator;
  END IF;
END $$;
ALTER DEFAULT PRIVILEGES FOR ROLE analytics_migrator REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
COMMIT;
