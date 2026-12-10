#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

project="cca-cfx-http-$$"
compose=(docker compose -p "$project")
test_image="$project:local"
trap '"${compose[@]}" down --volumes; docker image rm "$test_image" >/dev/null 2>&1 || true' EXIT
export CCA_HTTP_PORT="${CCA_HTTP_VERIFY_PORT:-19381}"
export CCA_CONFURA_ENDPOINT='' CCA_CFX_START_EPOCH=''
"${compose[@]}" build migrate
docker build --target build -t "$test_image" .
"${compose[@]}" up --wait --wait-timeout 45 postgres
"${compose[@]}" run --rm -T --no-deps provision
"${compose[@]}" run --rm -T --no-deps migrate
"${compose[@]}" up --wait --wait-timeout 45 http
"${compose[@]}" up -d indexer
"${compose[@]}" stop indexer
evidence="$PWD/docs/phases/01-foundation-vertical-slice/iterations/03-cfx-indexing"
run=(docker run --rm --network "${project}_default"
  -v "$evidence/i03-t05-mainnet-evidence.json.gz:/app/test/i03-t05-mainnet-evidence.json.gz:ro"
  -v "$evidence/mainnet-probe-facts-only.json:/app/test/i03-mainnet-utc.json:ro")
"${run[@]}" "$test_image" node --test test/cfx-http.integration.mjs
"${compose[@]}" stop postgres
"${run[@]}" -e CCA_HTTP_TEST_DB_DOWN=1 "$test_image" node --test test/cfx-http.integration.mjs
