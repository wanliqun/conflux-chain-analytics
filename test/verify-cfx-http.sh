#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

compose=(docker compose -p "cca-cfx-http-$$")
trap '"${compose[@]}" down --volumes' EXIT
export CCA_HTTP_PORT="${CCA_HTTP_VERIFY_PORT:-19381}"
"${compose[@]}" build migrate
"${compose[@]}" up --wait --wait-timeout 45 postgres
"${compose[@]}" run --rm -T --no-deps provision
"${compose[@]}" run --rm -T --no-deps migrate
"${compose[@]}" up --wait --wait-timeout 45 http
"${compose[@]}" up -d indexer
"${compose[@]}" stop indexer
"${compose[@]}" run --rm -T --no-deps -v "$PWD/test/cfx-http.integration.mjs:/app/test/cfx-http.integration.mjs:ro" \
  -v "$PWD/docs/phases/01-foundation-vertical-slice/iterations/03-cfx-indexing/i03-t05-mainnet-evidence.json.gz:/app/test/i03-t05-mainnet-evidence.json.gz:ro" \
  -v "$PWD/docs/phases/01-foundation-vertical-slice/iterations/03-cfx-indexing/mainnet-probe-facts-only.json:/app/test/i03-mainnet-utc.json:ro" \
  migrate node --test test/cfx-http.integration.mjs

status=$(curl -sS -o /private/tmp/cca-i04-http-unavailable.json -w '%{http_code}' \
  "http://127.0.0.1:${CCA_HTTP_PORT}/v1/cross-space/cfx/summary?from=2026-12-08T07:56:01Z&to=2026-12-08T08:00:49Z")
test "$status" = 200
test "$(curl -sS -o /private/tmp/cca-i04-http-health.json -w '%{http_code}' "http://127.0.0.1:${CCA_HTTP_PORT}/healthz")" = 200
test "$(curl -sS -o /private/tmp/cca-i04-http-ready.json -w '%{http_code}' "http://127.0.0.1:${CCA_HTTP_PORT}/readyz")" = 200
"${compose[@]}" stop postgres
test "$(curl -sS -o /private/tmp/cca-i04-http-db-down.json -w '%{http_code}' "http://127.0.0.1:${CCA_HTTP_PORT}/v1/cross-space/cfx/summary?from=2026-12-08T07:56:01Z&to=2026-12-08T08:00:49Z")" = 503
test "$(curl -sS -o /private/tmp/cca-i04-http-health-down.json -w '%{http_code}' "http://127.0.0.1:${CCA_HTTP_PORT}/healthz")" = 200
test "$(curl -sS -o /private/tmp/cca-i04-http-ready-down.json -w '%{http_code}' "http://127.0.0.1:${CCA_HTTP_PORT}/readyz")" = 503
