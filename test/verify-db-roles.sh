#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

scratch=$(mktemp -d)
project="cca-role-check-$$"
export CCA_HTTP_PORT=${CCA_DB_VERIFY_PORT:-19379}
compose=(docker compose -p "$project")
cleanup() {
  "${compose[@]}" down --volumes
  rm -rf "$scratch"
}
trap cleanup EXIT

# Keep the test migration separate from production migration discovery.
chmod 755 "$scratch"
cp migrations/*.js "$scratch/"
cp test/db-roles/002_permission_probe.mjs "$scratch/999_permission_probe.mjs"

query() {
  local role=$1 password=$2 sql=$3
  "${compose[@]}" exec -T -e PGPASSWORD="$password" postgres psql -h 127.0.0.1 -U "$role" -d analytics -XqAt -v ON_ERROR_STOP=1 -v VERBOSITY=verbose -c "$sql"
}
admin() { query analytics local_analytics "$1"; }
migrator() { query analytics_migrator local_migrator "$1"; }
indexer() { query analytics_indexer local_indexer "$1"; }
http() { query analytics_http local_http "$1"; }

denied() {
  local role=$1 sql=$2 result
  if result=$("$role" "$sql" 2>&1) || [[ "$result" != *42501* ]]; then
    printf 'Expected SQLSTATE 42501 as %s for %s. Result: %s\n' "$role" "$sql" "$result" >&2
    return 1
  fi
  printf 'denied 42501 %s | %s\n' "$role" "$sql"
}

"${compose[@]}" up --build --wait --wait-timeout 45
admin "SELECT current_setting('server_version')"
test "$(admin "SELECT count(*) FROM pg_roles
  WHERE rolname IN ('analytics_migrator', 'analytics_indexer', 'analytics_http')
    AND rolcanlogin AND NOT (rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolbypassrls)
    AND NOT EXISTS (SELECT FROM pg_auth_members WHERE member = pg_roles.oid)")" = 3
migration_count=$(migrator "SELECT count(*) FROM analytics_migrations.pgmigrations")
test "$migration_count" -eq "$(find migrations -maxdepth 1 -name '*.js' | wc -l)"

fixture=(run --rm -T --no-deps -v "$scratch:/app/.permission-migrations:ro" migrate)
"${compose[@]}" "${fixture[@]}" npm run migrate -- --migrations-dir .permission-migrations
"${compose[@]}" "${fixture[@]}" npm run migrate -- --migrations-dir .permission-migrations
test "$(migrator "SELECT count(*) FROM analytics_migrations.pgmigrations")" -eq "$((migration_count + 1))"
test "$(http 'SELECT value, writer FROM analytics.permission_probe')" = '10|analytics_migrator'
test "$(indexer 'INSERT INTO analytics.permission_probe (value) VALUES (20) RETURNING id, writer')" = '2|analytics_indexer'
test "$(indexer 'UPDATE analytics.permission_probe SET value = 21 WHERE id = 2 RETURNING value')" = 21
test "$(http 'SELECT value FROM analytics.permission_probe WHERE id = 2')" = 21
test "$(indexer 'DELETE FROM analytics.permission_probe WHERE id = 2 RETURNING value')" = 21
test "$(indexer 'SELECT pg_try_advisory_lock(202)')" = t
echo 'passed PostgreSQL ownership, read/write grants and migration replay'

denied http 'INSERT INTO analytics.permission_probe (value) VALUES (30)'
denied http 'UPDATE analytics.permission_probe SET value = 30'
denied http 'DELETE FROM analytics.permission_probe'
denied http "SELECT nextval('analytics.permission_probe_id_seq')"
denied indexer 'TRUNCATE analytics.permission_probe'
denied indexer 'ALTER TABLE analytics.permission_probe ADD COLUMN ignored integer'
denied indexer 'DROP TABLE analytics.permission_probe'
denied indexer 'SET ROLE analytics_migrator'
denied migrator 'CREATE SCHEMA permission_outside'
for role in http indexer; do
  denied "$role" 'CREATE TABLE analytics.permission_outside (value integer)'
  denied "$role" 'CREATE TEMP TABLE permission_outside (value integer)'
  denied "$role" 'SELECT * FROM analytics_migrations.pgmigrations'
  denied "$role" 'SELECT * FROM analytics.permission_private'
  denied "$role" 'SELECT analytics.permission_private_function()'
done
for role in http indexer migrator; do
  denied "$role" 'CREATE ROLE permission_outside'
done

url="http://127.0.0.1:$CCA_HTTP_PORT"
curl -fsS "$url/healthz"
curl -fsS "$url/readyz"
sessions=$(admin "SELECT application_name, usename FROM pg_stat_activity
  WHERE application_name IN ('cca-http', 'cca-indexer') GROUP BY 1, 2 ORDER BY 1, 2")
test "$sessions" = $'cca-http|analytics_http\ncca-indexer|analytics_indexer'
printf '\n%s\n' "$sessions"

"${compose[@]}" "${fixture[@]}" npx --no-install node-pg-migrate down --migrations-schema analytics_migrations --migrations-dir .permission-migrations
test "$(migrator "SELECT to_regclass('analytics.permission_probe') IS NULL AND to_regclass('analytics.permission_private') IS NULL")" = t
"${compose[@]}" stop postgres
test "$(curl -sS -o "$scratch/readiness" -w '%{http_code}' "$url/readyz")" = 503
curl -fsS "$url/healthz"
indexer_id=$("${compose[@]}" ps -aq indexer)
test "$(docker wait "$indexer_id")" = 1
if "${compose[@]}" run --rm -T --no-deps migrate >"$scratch/migrate-down" 2>&1; then
  echo 'Migrator unexpectedly succeeded with PostgreSQL stopped' >&2
  exit 1
fi
echo 'passed database-outage checks for HTTP, Indexer and Migrator'
