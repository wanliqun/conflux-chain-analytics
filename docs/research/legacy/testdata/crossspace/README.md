# CrossSpace fixtures

The four fixture pairs are successful Conflux mainnet transactions fetched from
`https://main.confluxrpc.com` on 2026-09-22. Each raw fixture retains the
transaction hash, block hash, epoch, receipt status, relevant event log and
topic. Each `*.expected.json` is the normalized fact asserted by Phase 0.

- `cfx_core_to_espace`: native CFX `Call` plus successful `Outcome`.
- `cfx_espace_to_core`: native CFX `Withdraw`.
- `token_core_to_espace`: official bridge `CrossToEvm`.
- `token_espace_to_core`: official bridge `CrossFromEvm`.

Core/eSpace hex addresses are written as `core:0x...` or `espace:0x...` in
expected facts. This is a space-qualified address representation, not a claim
that a blockchain address is a real-world user.
