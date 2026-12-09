#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

compose=(docker compose -p "cca-cfx-mainnet-$$")
trap '"${compose[@]}" down --volumes >&2' EXIT
"${compose[@]}" build migrate >&2
"${compose[@]}" up --wait --wait-timeout 45 postgres >&2
"${compose[@]}" run --rm -T --no-deps provision >&2
"${compose[@]}" run --rm -T --no-deps migrate >&2
"${compose[@]}" run --rm -T --no-deps \
  -v "$PWD/test/accept-cfx-mainnet.mjs:/app/test/accept-cfx-mainnet.mjs:ro" \
  -v "$PWD/test/meter-cfx-mainnet.mjs:/app/test/meter-cfx-mainnet.mjs:ro" \
  -v "$PWD/docs/research/crossspace-cfx/i01-t02-mainnet-rpc.jsonl.gz:/app/docs/research/crossspace-cfx/i01-t02-mainnet-rpc.jsonl.gz:ro" \
  -e ACCEPT_CFX_REVISION="$(git rev-parse HEAD)" \
  migrate node test/accept-cfx-mainnet.mjs
