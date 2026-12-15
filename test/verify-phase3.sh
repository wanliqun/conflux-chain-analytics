#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
test -z "${DOCKER_HOST:-}"
[[ "$(docker context inspect --format '{{.Endpoints.docker.Host}}')" == unix://* ]]
runner=$(docker build --target build -q .)
runtime=$(docker build -q .)
server=''
database=$(docker run --pull never --rm -d --network none --tmpfs /var/lib/postgresql/data \
  -e POSTGRES_DB=analytics -e POSTGRES_PASSWORD=phase3_local postgres:17-bookworm)
cleanup() {
  if [[ -n "${server:-}" ]]; then docker stop -t 3 "$server" >/dev/null || true; fi
  docker stop -t 3 "$database" >/dev/null
}
trap cleanup EXIT
for attempt in {1..30}; do
  if docker exec "$database" pg_isready -h 127.0.0.1 -U postgres -d analytics >/dev/null; then break; fi
  sleep 1
done
docker exec -i "$database" psql -X -U postgres -d analytics -v ON_ERROR_STOP=1 -q < db/bootstrap-local.sql
options=(--pull never --rm --network "container:$database")
docker run "${options[@]}" -e DATABASE_URL=postgres://analytics_migrator:local_migrator@127.0.0.1:5432/analytics "$runtime" npm run migrate
server=$(docker run "${options[@]}" -d -e DATABASE_URL=postgres://analytics_http:local_http@127.0.0.1:5432/analytics "$runtime")
docker run "${options[@]}" -e CCA_ISOLATED_PHASE3=1 -v "$PWD/docs:/app/docs:ro" "$runner" node test/accept-phase3.mjs
