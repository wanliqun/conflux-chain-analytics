#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
test -z "${DOCKER_HOST:-}"
[[ $(docker context inspect --format '{{.Endpoints.docker.Host}}') == unix://* ]]
unset COMPOSE_PROFILES COMPOSE_ENV_FILES COMPOSE_FILE
CCA_IMAGE=$(docker image inspect "${1:?pass a local runtime image}" --format '{{.Id}}')
export CCA_IMAGE
umask 077
work=$(mktemp -d "${TMPDIR:-/tmp}/cca-rehearsal.XXXXXXXX")
project="cca-rehearsal-$(openssl rand -hex 8)"
export CCA_CONFIG_DIR="$work" CCA_STATE_DIR="$work" CCA_HTTP_PORT=3000
database=''
dc() { docker compose --env-file /dev/null -p "$project" -f compose.production.yaml -f "$work/isolate.yaml" "$@"; }
cleanup() {
  if [[ -s "$work/isolate.yaml" ]]; then dc --profile '*' down --timeout 5 || true; fi
  if [[ -n "$database" ]]; then docker stop -t 5 "$database" >/dev/null || true; fi
  rm -rf "$work"
}
trap cleanup EXIT
database=$(docker run --pull never --network none --rm -d -e POSTGRES_DB=analytics \
  -e POSTGRES_PASSWORD="$(openssl rand -hex 24)" postgres:17-bookworm)
sql() { docker exec -i "$database" psql -X -qAt -v ON_ERROR_STOP=1 -d analytics -U "$@"; }
wait_db() {
  for attempt in {1..30}; do
    if docker exec "$database" pg_isready -h 127.0.0.1 -U postgres -d analytics >/dev/null; then return; fi
    sleep 1
  done
  return 1
}
wait_db
sql postgres < db/provision.sql
dsn() {
  local role=$1 password
  password=$(openssl rand -hex 24)
  sql postgres <<< "ALTER ROLE analytics_$role PASSWORD '$password'"
  printf 'postgres://analytics_%s:%s@127.0.0.1:5432/analytics' "$role" "$password"
}
printf 'DATABASE_URL=%s\n' "$(dsn migrator)" > "$work/migrate.env"
printf 'DATABASE_URL=%s\n' "$(dsn http)" > "$work/http.env"
writer=$(dsn indexer)
printf 'DATABASE_URL=%s\nCCA_MESON_VERIFIER_DATABASE_URL=%s\n' "$writer" "$(dsn meson_review)" > "$work/meson.env"
printf 'DATABASE_URL=%s\nCCA_OFT_VERIFIER_DATABASE_URL=%s\n' "$writer" "$(dsn oft_review)" > "$work/oft.env"
mkdir -m 700 "$work/meson" "$work/oft"
cat >> "$work/meson.env" <<'ENV'
CCA_MESON_START_BLOCK=162160037
CCA_MESON_USDT0_IMPLEMENTATION=0xe7cd86e13ac4309349f30b3435a9d337750fc82d
CCA_MESON_MAX_REQUESTS=1
CCA_MESON_MAX_RUNTIME_MS=600000
ENV
cat >> "$work/oft.env" <<'ENV'
CCA_OFT_START_BLOCK=162170300
CCA_OFT_END_BLOCK=162170426
CCA_OFT_MAX_REQUESTS=1
CCA_OFT_RUNTIME_MS=600000
ENV
cat > "$work/isolate.yaml" <<YAML
services:
  http:
    ports: !reset []
    network_mode: container:$database
  migrate:
    network_mode: container:$database
  meson:
    network_mode: container:$database
  oft:
    network_mode: container:$database
YAML
dc config --quiet
dc run --rm -T migrate > "$work/migrate.log"
migrations=(migrations/*.js)
test "$(sql analytics_migrator -c 'SELECT count(*) FROM analytics_migrations.pgmigrations')" = "${#migrations[@]}"
sql analytics_migrator < db/review-roles.sql
sql postgres <<'SQL'
DO $$ BEGIN
  IF EXISTS (SELECT FROM pg_tables WHERE schemaname='analytics' AND has_table_privilege('analytics_http',
    format('%I.%I',schemaname,tablename),'INSERT,UPDATE,DELETE,TRUNCATE')) OR
    has_table_privilege('analytics_indexer','analytics.meson_verification','INSERT') OR
    has_table_privilege('analytics_indexer','analytics.oft_review','INSERT') OR
    has_table_privilege('analytics_meson_review','analytics.oft_review','INSERT') OR
    has_table_privilege('analytics_oft_review','analytics.meson_verification','INSERT') THEN
    RAISE EXCEPTION 'unexpected cross-role privileges';
  END IF;
END $$;
SQL
phase3="$PWD/docs/phases/03-delivery"
gzip -dc docs/phases/02-core-analytics-mvp/iterations/07-meson-single-asset/meson-full7-rpc.jsonl.gz \
  "$phase3/meson-units.jsonl.gz" > "$work/meson.jsonl"
chmod 444 "$work/meson.jsonl"
meson() { dc run --rm -T -v "$work/meson.jsonl:/ledger:ro" -e CCA_MESON_RPC_LEDGER=/ledger meson "$@"; }
meson node dist/src/meson/run-seed.js
meson sh -ec 'export DATABASE_URL="$CCA_MESON_VERIFIER_DATABASE_URL"; exec node dist/src/meson/run-register.js' >/dev/null
dc run --rm -T -v "$phase3:/seed:ro" oft node dist/src/oft/seed.js /seed
dc run --rm -T meson node dist/src/meson/run-budget.js init >/dev/null
dc run --rm -T oft node dist/src/oft/sync.js init
check() {
  dc up --wait --wait-timeout 60 http
  dc exec -T http node --input-type=module < test/rehearsal-http.mjs
  sql analytics_http < db/progress.sql
  test "$(sql analytics_http -c 'SELECT count(*) FROM analytics.meson_conflict')" = 0
  test "$(sql analytics_http -c "SELECT count(*) FROM analytics.meson_verification WHERE evidence->'usdt0' IS NOT NULL")" = 23
  test "$(sql analytics_http -c 'SELECT next_block FROM analytics.meson_checkpoint')" = 162160037
  test "$(sql analytics_http -c 'SELECT count(*) FROM analytics.oft_review')" = 2
  dc run --rm -T meson node dist/src/meson/run-budget.js status | grep '"totalUsed": 0,'
  dc run --rm -T oft
  dc run --rm -T oft node -e "const {used}=require('/state/oft-162170426.budget.json');require('node:assert/strict').equal(used.catchup+used.continuous,0)"
}
check
dc down --timeout 5
docker restart "$database" >/dev/null
wait_db
check
echo 'Production Compose rehearsal passed before and after restart'
