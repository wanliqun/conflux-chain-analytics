# Meson fixtures

`outbound_001` and `inbound_001` were selected from the official Meson
Explorer API on 2026-09-22. Their Conflux eSpace lifecycle transactions and
receipts were fetched from `https://evm.confluxrpc.com`.

- `outbound_001`: `inChain=0x01f7`; Conflux receipt contains
  `SwapExecuted(encodedSwap)`.
- `inbound_001`: `outChain=0x01f7`; Conflux receipt contains
  `SwapReleased(encodedSwap)`.

The fixtures cover only an observed discovery window. They do not establish the
proxy deployment boundary or the last synced block. Expected facts retain this
provenance in metadata; they are semantic decoder fixtures, not a substitute for
running `indexer sync` and its checkpoint/reconciliation checks.
