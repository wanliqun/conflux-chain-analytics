# MVP AI Scenarios

The acceptance questions U01-U14 are defined in `docs/USE_CASES.md`. Each run
must record the exact tool, time range, response scope, `data_as_of`,
`start_block`, `last_synced_block`, units, and warnings. Responses must use
the configured normalized data only; they must not infer users from addresses,
sum heterogeneous token amounts, add USD valuation, or describe Meson as all
Conflux cross-chain activity.

Run against a populated MySQL instance with the MCP endpoint at `/mcp`.
