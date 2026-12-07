# MCP Tool Contract (Phase 0)

The MVP exposes exactly four analytical tools. Tool responses are structured
data; the server does not generate subjective conclusions.

## Shared types

```json
{
  "time_range": {
    "preset": "last_7d | last_30d | last_90d | previous_calendar_month | custom",
    "from": "RFC3339 UTC, required when preset=custom",
    "to": "RFC3339 UTC, required when preset=custom"
  },
  "compare": "none | previous_period"
}
```

Rules: the period is `[from,to)` in UTC; default preset is `last_30d` and
default compare is `none`. Amounts and percentages are decimal strings. Raw
amounts are unsigned base-10 strings. `warnings` is always present.

CrossSpace Token `token_symbol` is the current on-chain `symbol()` value cached
by Token address, not a historical name at the transfer block. A failed symbol
lookup omits this optional field; `token_address` and `token_decimals` remain
available. Grouping uses the Token address, never the symbol.

## `get_cross_space_summary`

**Description:** Return a one-call overview of CFX and token CrossSpace
activity for Core Space ↔ eSpace.

**Input schema:**

```json
{
  "time_range": {"preset":"last_30d"},
  "compare": "previous_period"
}
```

**Output schema (abridged but normative):**

```json
{
  "scope": {"domain":"cross_space","spaces":["core","espace"]},
  "period": {"from":"...Z","to":"...Z"},
  "cfx": {
    "core_to_espace": {"volume":"0","transfer_count":0},
    "espace_to_core": {"volume":"0","transfer_count":0},
    "net_core_to_espace":"0"
  },
  "addresses": {
    "unique_source_addresses":0,
    "unique_destination_addresses":0,
    "unique_participating_addresses":0
  },
  "tokens": {"transfer_count":0,"most_active":[]},
  "trend": {"interval":"day","series":[]},
  "comparison": {"previous_period":null},
  "highlights": {"peak_activity_date":null},
  "meta": {"data_as_of":"...Z","start_block":0,"last_synced_block":0,"warnings":[]}
}
```

**Errors:** `INVALID_TIME_RANGE`, `UNSUPPORTED_COMPARE`, `DATA_NOT_READY`,
`DATA_NOT_READY`. Covers U01 and U08.

## `get_cross_space_stats`

**Description:** Query a CrossSpace measure by dimensions and filters.

**Input schema:**

```json
{
  "metric":"cfx_volume | transfer_count | unique_source_addresses | unique_destination_addresses | unique_participating_addresses | token_volume",
  "time_range":{"preset":"last_30d"},
  "group_by":["day | week | month | direction | token"],
  "direction":"core_to_espace | espace_to_core",
  "token_address":"0x..."
}
```

`group_by` defaults to `[]`; `direction` and `token_address` are optional and
must be rejected when incompatible with the metric. `rows` contains structured
dimension keys, metric values, asset identity/decimals where relevant, and the
resolved period. `meta` contains freshness boundaries and warnings.
CrossSpace tools do not accept `protocol`, `source_chain`, or
`destination_chain`. Token symbols are omitted when they are not present in
the indexed facts; token addresses and known decimals remain available.

**Errors:** `INVALID_METRIC`, `INVALID_GROUP_BY`, `INVALID_FILTER`,
`INVALID_TIME_RANGE`, `DATA_NOT_READY`. Covers U02-U07.

## `get_cross_chain_summary`

**Description:** Return a Meson-only overview of transfers involving Conflux
eSpace. It MUST state that the scope is Meson, not all cross-chain protocols.

**Input schema:**

```json
{
  "protocol":"meson",
  "time_range":{"preset":"last_30d"},
  "compare":"previous_period"
}
```

Any protocol other than `meson` is `UNSUPPORTED_PROTOCOL`.

**Output schema:**

```json
{
  "scope":{"domain":"cross_chain","protocol":"meson","conflux_space":"espace"},
  "period":{"from":"...Z","to":"...Z"},
  "inbound":{"transfer_count":0,"by_token":[],"by_source_chain":[]},
  "outbound":{"transfer_count":0,"by_token":[],"by_destination_chain":[]},
  "addresses":{"unique_conflux_addresses":0},
  "trend":{"interval":"day","series":[]},
  "comparison":{"previous_period":null},
  "meta":{"data_as_of":"...Z","start_block":0,"last_synced_block":0,"warnings":[]}
}
```

`by_token` entries contain token identity, decimals, `amount_raw`, display
amount, and transfer count. There is no heterogeneous `total_volume`. Covers
U09 and U13.

## `get_cross_chain_stats`

**Description:** Meson drill-down by time, direction, token, and chain.

**Input schema:**

```json
{
  "protocol":"meson",
  "metric":"transfer_count | token_volume | unique_conflux_addresses | unique_source_addresses | unique_destination_addresses",
  "time_range":{"preset":"last_30d"},
  "group_by":["day | week | month | direction | token | source_chain | destination_chain"],
  "direction":"inbound | outbound",
  "token_address":"0x...",
  "source_chain":"...",
  "destination_chain":"..."
}
```

Rows always retain protocol, direction, chain dimensions, token identity and
decimals where applicable. Errors are `UNSUPPORTED_PROTOCOL`,
`INVALID_METRIC`, `INVALID_GROUP_BY`, `INVALID_FILTER`, and
`INVALID_TIME_RANGE`. Covers U10-U12 and U14.

## Contract examples

Example request:

```json
{"protocol":"meson","metric":"transfer_count","time_range":{"preset":"last_30d"},"group_by":["destination_chain"],"direction":"outbound"}
```

Example response row:

```json
{
  "dimensions":{"protocol":"meson","direction":"outbound","destination_chain":"ethereum"},
  "metric":{"name":"transfer_count","value":12},
  "period":{"from":"2026-08-23T00:00:00Z","to":"2026-09-22T00:00:00Z"},
  "meta":{"data_as_of":"2026-09-22T00:00:00Z","start_block":0,"last_synced_block":0,"warnings":[]}
}
```

## Revised bridge accounting

A token volume query can return DATA_NOT_READY for missing or inconsistent historical units. Meson summary token rows carry null amounts and an amount_issue when a group contains incomplete units.
