# Metric Semantics

These definitions are normative for the MVP. They apply to normalized
`TransferFact` rows and to all MCP responses.

## Common rules

- `amount_raw` is an unsigned base-10 integer string in the asset's smallest
  unit. Go implementations must use arbitrary precision integers.
- Every amount retains asset identity (`asset_type`, `token_address`,
  `token_decimals`, and space/chain). There is no implicit USD conversion.
- Address identity is qualified by chain/space. `core:0x...` and
  `espace:0x...` are different identities even when the hex suffix matches.
- A logical transfer is one normalized fact. Lifecycle/event rows must not
  produce multiple facts for one transfer.

## Metrics

| Metric | Definition and formula | Unit | Additive? | Supported dimensions | Incorrect implementation |
|---|---|---|---|---|---|
| `cfx_volume` | Sum `amount_raw` for `asset_type=native`, same direction and period | CFX (raw Drip plus decimal presentation) | Yes, only for CFX | time, direction | summing token amounts into CFX |
| `token_volume` | Sum `amount_raw` for one exact token identity and decimals | token smallest unit/display amount | Yes, only within exact asset identity | time, direction, token, source/destination chain | mixing USDT, USDC, or chain-side token contracts |
| `transfer_count` | Count of normalized facts matching filters | integer | Yes | all supported dimensions | counting every lifecycle event |
| `unique_source_addresses` | `COUNT(DISTINCT source chain/space + source_address)` | integer | No | time, direction, token | sum of daily values |
| `unique_destination_addresses` | `COUNT(DISTINCT destination chain/space + destination_address)` | integer | No | time, direction, token | sum of daily values |
| `unique_participating_addresses` | distinct union of qualified source and destination addresses in the period | integer | No | time, direction, token | `unique_source + unique_destination` when overlap exists |
| `unique_conflux_addresses` | distinct addresses on the Conflux side of Meson facts; inbound uses destination, outbound uses source | integer | No | time, token, direction | counting LP/contract addresses as users |
| `net_core_to_espace` | `core_to_espace_cfx - espace_to_core_cfx` with identical CFX units | signed CFX amount | Yes | period, direction pair | subtracting token quantities or display floats |
| `meson_inbound` | Meson facts whose destination chain/space is Conflux eSpace | count and per-token amount | Count additive; amount asset-scoped | source chain, token, time | treating it as all bridges into Conflux |
| `meson_outbound` | Meson facts whose source chain/space is Conflux eSpace | count and per-token amount | Count additive; amount asset-scoped | destination chain, token, time | treating it as all bridges from Conflux |
| `period_change_pct` | `(current - previous) / previous * 100`; null when previous is zero/absent | decimal percentage string | No | metric-specific | reporting a fabricated 0% baseline |

## Time and comparison

All stored timestamps and buckets are UTC. The period is half-open
`[from, to)`. `previous_period` has the same duration immediately before the
current period. Responses include the resolved period, comparison period,
`data_as_of`, `start_block`, `last_synced_block`, and warnings.

`data_as_of` is the last committed checkpoint update time, not the timestamp of
the indexed block. CrossSpace summaries use the older checkpoint update time
and the lower committed boundary across native and token targets; missing
target checkpoints produce warnings. `start_block` retains the earliest
persisted scan range start across rounds.

CrossSpace summary CFX transfer counts include native facts only. The aggregate
`cfx_volume_change_pct` compares the sum of both directions using raw integers.

## Provenance requirements

Each fact must be traceable to transaction hash, block/epoch, log index,
protocol transfer identifier, and the evidence used to interpret protocol
semantics. If a protocol fact cannot be correlated deterministically, it must
remain out of analytical results rather than being approximated.

## Revised bridge accounting

Meson completion counts include verified local operations with unknown remote addresses. Address metrics count known endpoints. Missing token units prevent publishing a token volume for the affected group.
