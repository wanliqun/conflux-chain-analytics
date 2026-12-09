#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

compose=(docker compose -p "cca-cfx-analytics-$$")
trap '"${compose[@]}" down --volumes' EXIT
"${compose[@]}" build migrate
"${compose[@]}" up --wait --wait-timeout 45 postgres
"${compose[@]}" run --rm -T --no-deps provision
"${compose[@]}" run --rm -T --no-deps migrate
"${compose[@]}" run --rm -T --no-deps migrate
evidence="$PWD/docs/phases/01-foundation-vertical-slice/iterations/03-cfx-indexing"
"${compose[@]}" run --rm -T --no-deps \
  -v "$PWD/test/cfx-analytics.integration.mjs:/app/test/cfx-analytics.integration.mjs:ro" \
  -v "$evidence/i03-t05-mainnet-evidence.json.gz:/app/test/i03-t05-mainnet-evidence.json.gz:ro" \
  -v "$evidence/mainnet-probe-facts-only.json:/app/test/i03-mainnet-utc.json:ro" \
  -v "$PWD/docs/research/crossspace-cfx/i01-t04-expected.json:/app/test/i01-cfx-expected.json:ro" \
  migrate node --test test/cfx-analytics.integration.mjs
