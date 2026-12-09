#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

compose=(docker compose -p "cca-cfx-indexer-$$")
trap '"${compose[@]}" down --volumes' EXIT
"${compose[@]}" build migrate
"${compose[@]}" up --wait --wait-timeout 45 postgres
"${compose[@]}" run --rm -T --no-deps provision
"${compose[@]}" run --rm -T --no-deps migrate
"${compose[@]}" run --rm -T --no-deps \
  -v "$PWD/test/cfx-indexer.integration.mjs:/app/test/cfx-indexer.integration.mjs:ro" \
  -v "$PWD/docs/research/crossspace-cfx/i01-t02-mainnet-rpc.jsonl.gz:/app/docs/research/crossspace-cfx/i01-t02-mainnet-rpc.jsonl.gz:ro" \
  migrate node --test test/cfx-indexer.integration.mjs
