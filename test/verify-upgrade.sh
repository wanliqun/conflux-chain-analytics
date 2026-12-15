#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
test -z "${DOCKER_HOST:-}"
[[ $(docker context inspect --format '{{.Endpoints.docker.Host}}') == unix://* ]]
legacy=migrations/006_cross_space_token.js
git cat-file -e "3cddf8d:$legacy"
image=$(docker build -q .)
database=$(docker run --pull never --rm -d --network none --tmpfs /var/lib/postgresql/data -e POSTGRES_PASSWORD=isolated postgres:17-bookworm)
server=''
cleanup() {
  if [[ -n "$server" ]]; then docker stop -t 3 "$server" >/dev/null || true; fi
  docker stop -t 2 "$database" >/dev/null
}
trap cleanup EXIT
for attempt in {1..30}; do
  if docker exec "$database" pg_isready -h 127.0.0.1 -U postgres >/dev/null; then break; fi
  sleep 1
done
sql() { docker exec -i "$database" psql -X -qAt -v ON_ERROR_STOP=1 -U postgres -d analytics "$@"; }
for mode in fresh legacy; do
  docker exec "$database" createdb -U postgres analytics
  if [[ $mode == legacy ]]; then sql < db/bootstrap-local.sql; fi
  sql < db/provision.sql
  sql -c "ALTER ROLE analytics_migrator PASSWORD 'local_migrator'"
  runner=(docker run --pull never --rm -i --network "container:$database" -e DATABASE_URL=postgres://analytics_migrator:local_migrator@127.0.0.1:5432/analytics "$image")
  if [[ $mode == legacy ]]; then
    git show "3cddf8d:$legacy" | "${runner[@]}" sh -ec 'mkdir /tmp/old; cp migrations/00[1-5]* /tmp/old; cat >/tmp/old/006_cross_space_token.js; npm run migrate -- --migrations-dir /tmp/old'
    test "$(sql -c "SELECT md5(prosrc) FROM pg_proc WHERE proname='check_token_overlap'")" = ad9eac9e9fb15380f0b3cca978317ad6
    sql <<'SQL'
SET ROLE analytics_migrator;
INSERT INTO analytics.token_window VALUES (repeat('3',64),1,2,1,2,'legacy','{}','[]','conflict');
INSERT INTO analytics.token_window VALUES (repeat('4',64),1,2,1,2,'legacy','{}','[]','verified');
SQL
    if output=$("${runner[@]}" npm run migrate 2>&1); then exit 1; fi
    grep -q 'Review verified token windows' <<< "$output"
    sql -c "UPDATE analytics.token_window SET status='invalidated' WHERE status='verified'"
  fi
  "${runner[@]}" node node_modules/node-pg-migrate/bin/node-pg-migrate.js up --migrations-schema analytics_migrations
  "${runner[@]}" npm run migrate
  test "$(sql -c "SELECT md5(prosrc) FROM pg_proc WHERE proname='check_token_overlap'")" = a79262ee90cf303e61e49e27e532f026
  docker exec -i "$database" psql -X -U analytics_migrator -d analytics < db/review-roles.sql
  sql <<'SQL'
BEGIN;
SET ROLE analytics_oft_review;
LOCK TABLE analytics.oft_window IN SHARE MODE;
SET ROLE analytics_cross_review;
LOCK TABLE analytics.cfx_checkpoint, analytics.cfx_raw_event, analytics.cfx_fact, analytics.cfx_verification IN SHARE ROW EXCLUSIVE MODE;
INSERT INTO analytics.cfx_verification VALUES (1,1,'verified',1,2,'{}');
INSERT INTO analytics.token_window VALUES (repeat('1',64),1,2,1,2,'test','{}','[]','conflict');
INSERT INTO analytics.token_window VALUES (repeat('2',64),1,2,1,2,'test','{}','[]','verified');
SET ROLE analytics_http;
SELECT status FROM analytics.token_window;
DO $$ BEGIN
  IF has_table_privilege('analytics_http','analytics.token_window','INSERT') OR
    has_table_privilege('analytics_indexer','analytics.oft_review','INSERT') OR
    NOT has_table_privilege('analytics_meson_review','analytics.meson_verification','INSERT') THEN
    RAISE EXCEPTION 'unexpected privileges';
  END IF;
END $$;
COMMIT;
SQL
  test "$(sql -c "SELECT count(*) FROM analytics.token_window WHERE status='verified'")" = 0
  docker exec -i "$database" psql -X -U analytics_http -d analytics < db/progress.sql
  server=$(docker run --pull never --rm -d --read-only --network "container:$database" -e DATABASE_URL=postgres://analytics_http:local_http@127.0.0.1:5432/analytics "$image")
  for attempt in {1..15}; do
    if docker exec "$server" node -e "fetch('http://127.0.0.1:3000/readyz').then(response => process.exit(response.ok ? 0 : 1)).catch(() => process.exit(1))"; then break; fi
    sleep 1
  done
  docker exec "$server" node -e "for (const path of ['healthz','readyz','openapi.json']) if (!(await fetch('http://127.0.0.1:3000/'+path)).ok) process.exit(1)"
  docker stop -t 3 "$server" >/dev/null
  server=''
  docker exec "$database" dropdb -U postgres analytics
  echo "$mode passed"
done
