# Conflux Cross-Domain Analytics MCP

**Status:** Draft v0.1
**Audience:** Engineering / Codex
**Primary language:** Go
**Database:** MySQL 8
**MCP transport:** Streamable HTTP
**MVP scope:** Conflux CrossSpace + Meson CrossChain

---

# 1. Product Goal

Build an MCP server that allows AI assistants such as Codex or ChatGPT to answer natural-language questions about Conflux cross-space and cross-chain activity using reliable, structured blockchain analytics data.

The product is not intended to expose low-level blockchain RPC operations directly.

The primary product experience is:

```text
User question
      ↓
LLM understands analytical intent
      ↓
MCP tool call
      ↓
structured analytical dataset
      ↓
LLM interpretation
      ↓
useful natural-language answer
```

Example:

```text
User:
Conflux 最近一个月的跨空间数据统计情况怎么样？

Expected answer:

最近 30 天 Conflux CrossSpace 的 CFX 跨空间量为 ...。

其中：
- Core → eSpace ...
- eSpace → Core ...
- 净流向 ...

期间共有 ... 个活跃地址，
较此前 30 天变化 ...%。

Token 活动主要集中在 ...，
CrossSpace 活动高峰出现在 ...。

从趋势看，最近一个月主要表现为 ...
```

The MCP server provides facts and analytical structure.

The LLM is responsible for interpretation and natural-language conclusions.

---

# 2. Non-Goals

The MVP MUST NOT attempt to:

* provide real-time sub-second blockchain monitoring;
* replace ConfluxScan;
* provide raw arbitrary RPC proxy functionality;
* infer that one blockchain address equals one real-world user;
* infer ownership relationships between addresses;
* calculate USD valuation without an explicitly defined valuation data source;
* treat heterogeneous token units as directly additive;
* support ShuttleFlow;
* support LayerZero;
* perform generic blockchain intelligence or address investigation.

ShuttleFlow is considered deprecated/out of MVP scope.

LayerZero MAY be added after the MVP.

---

# 3. MVP Scope

## 3.1 CrossSpace

Support statistics between:

```text
Conflux Core Space
        ↕
Conflux eSpace
```

Dimensions:

```text
CFX
Token
Address activity
Direction
Time
```

Required directions:

```text
core_to_espace
espace_to_core
```

Required metrics:

```text
CFX volume

transfer count

unique source addresses
unique destination addresses
unique participating addresses

token transfer count
token activity by token
```

## 3.2 CrossChain

The MVP supports:

```text
Meson
```

Required dimensions:

```text
source chain
destination chain
token
direction relative to Conflux
address activity
time
```

Directions relative to Conflux:

```text
inbound
outbound
```

LayerZero and ShuttleFlow MUST NOT be included in MVP analytical results.

---

# 4. Product User Scenarios

The implementation MUST be driven by questions the AI should be capable of answering.

The following questions form the initial product acceptance set.

| ID  | User question                               | Expected capability        |
| --- | ------------------------------------------- | -------------------------- |
| U01 | Conflux 最近一个月的跨空间数据情况怎么样？                   | CrossSpace summary         |
| U02 | 最近 7 天 Core → eSpace 转移了多少 CFX？             | CFX volume                 |
| U03 | 最近一个月 Core → eSpace 和 eSpace → Core 哪个方向更多？ | Direction comparison       |
| U04 | 最近半年 CrossSpace CFX 活动趋势怎么样？                | Time series                |
| U05 | 最近一个月有多少地址使用了 CrossSpace？                   | Distinct address activity  |
| U06 | 最近一个月哪些 Token 的 CrossSpace 活动最频繁？           | Token ranking              |
| U07 | 最近一个月哪一天 CrossSpace 活动最高？                   | Peak detection             |
| U08 | 最近一个月相比此前一个月有什么变化？                          | Period comparison          |
| U09 | 最近一个月通过 Meson 有多少资产流入或流出 Conflux？           | Meson flow                 |
| U10 | Meson 最近一个月主要连接哪些链？                         | Chain dimension            |
| U11 | Meson 最近一个月主要涉及哪些资产？                        | Token dimension            |
| U12 | Meson 最近一个月有多少 Conflux 地址参与？                | Distinct Conflux addresses |
| U13 | Meson 最近一个月和此前一个月相比有什么变化？                   | Period comparison          |
| U14 | 最近半年 Meson 的跨链活动趋势如何？                       | CrossChain time series     |

Every MVP tool and metric MUST trace back to at least one product scenario.

Features that cannot be mapped to a concrete product scenario SHOULD NOT be added to the MVP.

---

# 5. Expected AI Behavior

For an overview-style question:

```text
Conflux 最近一个月的跨空间数据情况怎么样？
```

the AI SHOULD receive enough information from one MCP summary call to discuss:

```text
CFX volume by direction
net CFX flow

transfer count

address activity

token activity

daily trend

peak activity

comparison with previous period
```

The MCP MUST NOT generate subjective conclusions such as:

```text
CrossSpace activity is healthy.
```

Instead, it returns evidence such as:

```text
CFX volume: +18.3%
unique addresses: +12.6%
transfer count: -3.2%
net flow: toward eSpace
```

The LLM may then interpret those facts.

---

# 6. MCP Tool Design

MVP exposes four analytical tools:

```text
get_cross_space_summary

get_cross_space_stats

get_cross_chain_summary

get_cross_chain_stats
```

Do NOT create separate tools such as:

```text
get_meson_volume
get_meson_users
get_top_tokens
get_volume_trend
get_cross_space_users
```

unless future evidence demonstrates that the generic analytical tools cannot reliably support the required AI scenarios.

The design principle is:

```text
summary = overview

stats = drill-down
```

---

# 7. Time Range Semantics

Tools SHOULD support standard time presets:

```text
last_7d
last_30d
last_90d

previous_calendar_month

custom
```

For custom ranges:

```text
from
to
```

are required.

Unless explicitly specified otherwise:

```text
"最近一个月"
→ last_30d
```

and:

```text
"上个月"
→ previous_calendar_month
```

All persisted timestamps and analytical time buckets use:

```text
UTC
```

Tool responses MUST include the effective resolved time range.

---

# 8. get_cross_space_summary

Purpose:

Return an analysis-ready overview of CrossSpace activity for a requested period.

Example input:

```json
{
  "time_range": {
    "preset": "last_30d"
  },
  "compare": "previous_period"
}
```

Expected output shape:

```json
{
  "period": {
    "from": "2026-08-23T00:00:00Z",
    "to": "2026-09-22T00:00:00Z"
  },

  "cfx": {
    "core_to_espace": {
      "volume": "18234567.12",
      "transfer_count": 12345
    },

    "espace_to_core": {
      "volume": "12345678.23",
      "transfer_count": 9821
    },

    "net_core_to_espace": "5888888.89"
  },

  "addresses": {
    "core_to_espace": {
      "unique_source_addresses": 4321
    },

    "espace_to_core": {
      "unique_source_addresses": 3210
    }
  },

  "tokens": {
    "transfer_count": 8231,

    "most_active": [
      {
        "symbol": "USDT",
        "transfer_count": 3231
      }
    ]
  },

  "trend": {
    "interval": "day",
    "series": []
  },

  "comparison": {
    "previous_period": {
      "cfx_volume_change_pct": "18.3",
      "transfer_count_change_pct": "-3.2",
      "active_address_change_pct": "12.6"
    }
  },

  "highlights": {
    "peak_activity_date": "2026-09-12"
  },

  "meta": {
    "data_as_of": "...",
    "start_block": "...",
    "last_synced_block": "...",
    "warnings": []
  }
}
```

Numbers representing token or CFX amounts MUST NOT use `float64`.

Decimal values exposed through MCP SHOULD use strings.

---

# 9. get_cross_space_stats

Purpose:

Perform drill-down analytical queries.

Conceptually:

```text
Measure
   ×
Dimension
   ×
Filter
   ×
Time Range
```

Supported metrics SHOULD include:

```text
cfx_volume

transfer_count

unique_source_addresses
unique_destination_addresses
unique_participating_addresses
```

Supported groupings SHOULD include:

```text
day
week
month

direction
token
```

Example:

```json
{
  "metric": "cfx_volume",

  "time_range": {
    "preset": "last_30d"
  },

  "group_by": [
    "day",
    "direction"
  ]
}
```

Example question:

```text
最近一个月哪一天 CrossSpace CFX 活动最高？
```

The returned dataset MUST contain enough structured information for the LLM to determine the answer without parsing text generated by the server.

---

# 10. get_cross_chain_summary

MVP protocol:

```text
meson
```

Example input:

```json
{
  "protocol": "meson",

  "time_range": {
    "preset": "last_30d"
  },

  "compare": "previous_period"
}
```

The summary SHOULD provide:

```text
inbound transfer count
outbound transfer count

Conflux active addresses

activity by token

source chains

destination chains

daily trend

previous-period comparison
```

Cross-token volume MUST NOT be blindly summed.

For example:

```text
10,000 USDT
+
20,000 USDC
```

MUST NOT automatically become:

```text
30,000 total volume
```

unless a formally defined common valuation metric is introduced.

USD valuation is outside the MVP.

Per-token amounts MUST remain separately identifiable.

---

# 11. get_cross_chain_stats

Supported MVP protocol:

```text
meson
```

Metrics:

```text
transfer_count

token_volume

unique_conflux_addresses

unique_source_addresses

unique_destination_addresses
```

Dimensions:

```text
day
week
month

direction

token

source_chain
destination_chain
```

Example:

```json
{
  "protocol": "meson",

  "metric": "transfer_count",

  "time_range": {
    "preset": "last_30d"
  },

  "group_by": [
    "destination_chain"
  ],

  "direction": "outbound"
}
```

This supports questions such as:

```text
Meson 最近一个月从 Conflux 流出主要去了哪些链？
```

---

# 12. Metric Semantics

Metric semantics are part of the product contract.

They MUST be documented in:

```text
docs/METRICS.md
```

## 12.1 Transfer Count

Number of normalized cross-domain transfer facts matching the requested filter.

One logical cross-domain transfer MUST NOT be counted multiple times merely because the underlying protocol emitted multiple lifecycle events.

## 12.2 Volume

Volume represents a quantity of a specific asset.

Volume MUST always retain:

```text
token identity
token decimals
raw amount
```

Different assets MUST NOT be aggregated into one amount without a common valuation model.

## 12.3 Unique Addresses

The term:

```text
user
```

SHOULD NOT be used internally as a synonym for blockchain address.

Use:

```text
unique_source_addresses

unique_destination_addresses

unique_participating_addresses
```

Product-facing AI responses MAY explain these as active addresses.

It MUST NOT claim they represent real-world unique users.

## 12.4 Address Identity

Address canonical identity MUST include chain or space.

Example:

```text
core:0x...
espace:0x...
ethereum:0x...
```

The system MUST NOT automatically assume that identical hexadecimal addresses across different chains/spaces represent the same user identity.

## 12.5 Net CFX Flow

For CrossSpace:

```text
net_core_to_espace
=
core_to_espace_volume
-
espace_to_core_volume
```

Positive:

```text
net toward eSpace
```

Negative:

```text
net toward Core Space
```

---

# 13. Additive vs Non-Additive Metrics

The implementation MUST distinguish metric algebra.

Additive metrics include:

```text
transfer_count

asset volume
when asset and units are identical
```

These MAY be aggregated from daily statistics.

Distinct-address metrics are non-additive.

For example:

```text
unique addresses during 30 days
```

MUST NOT be calculated as:

```text
SUM(daily_unique_addresses)
```

because the same address may appear on multiple days.

For MVP, arbitrary-period exact distinct-address metrics MAY query normalized fact data using indexed `COUNT(DISTINCT ...)`.

Premature approximate-count algorithms are out of scope.

---

# 14. Domain Model

Protocol-specific complexity MUST terminate at the adapter layer.

Higher layers MUST operate on normalized facts.

Core model:

```text
TransferFact
```

Suggested logical fields:

```text
fact_id

domain_type
  cross_space
  cross_chain

protocol
  cross_space
  meson

source_chain
source_space

destination_chain
destination_space

direction

asset_type
  native
  token

token_address
token_symbol
token_decimals

amount_raw

source_address
destination_address

tx_hash
block_number
log_index

block_timestamp

protocol_transfer_id

status

metadata
```

`amount_raw` MUST NOT use Go `float64`.

Use arbitrary-precision integers in Go.

---

# 15. Amount Storage

Ethereum-compatible token amounts may use uint256 values larger than MySQL's maximum exact DECIMAL precision.

Therefore the canonical raw amount SHOULD be stored as:

```text
VARCHAR
```

containing an unsigned base-10 integer representation.

Example:

```text
"1000000000000000000"
```

Token decimals are stored separately.

Go code SHOULD decode raw amounts using:

```text
math/big.Int
```

Human-readable decimal formatting occurs at the application boundary.

Do NOT silently truncate large integers.

---

# 16. Data Sources

## 16.1 Confura scanLogs

Primary blockchain event source.

Use only the plain finalized-range methods:

```text
cfx_scanLogs
eth_scanLogs
```

according to space.

Use cursor-based pagination.

Historical scans MUST use a fixed numeric upper bound.

Progress MUST be persisted.

Processing MUST be idempotent.

## 16.2 ConfluxScan

ConfluxScan SHOULD primarily serve as:

```text
reference source
reconciliation source
contract metadata source
```

The undocumented ConfluxScan frontend statistical APIs MUST NOT be treated as the authoritative production data dependency.

Example use:

```text
our CrossSpace CFX statistics
            vs
ConfluxScan CrossSpace statistics
```

## 16.3 Meson

Meson analytics MUST use verified Meson contracts and protocol event semantics.

Contract addresses MUST NOT be guessed or copied from unverified third-party sources.

---

# 17. Protocol Adapter Boundary

Define a protocol adapter abstraction conceptually similar to:

```go
type ProtocolAdapter interface {
    Sync(...)
    Decode(...)
}
```

Exact Go interfaces MAY evolve during implementation.

MVP adapters:

```text
CrossSpaceAdapter

MesonAdapter
```

Higher layers MUST NOT contain Meson-specific decoding logic.

---

# 18. Meson Phase-0 Discovery Gate

Production Meson indexing MUST NOT begin until protocol discovery is complete.

Codex MUST produce:

```text
docs/protocols/meson.md
```

containing:

```text
Conflux eSpace Meson contract addresses

contract versions

deployment / active block ranges when discoverable

event ABIs

swap lifecycle semantics

source-chain identification

destination-chain identification

token identification

amount decoding

sender / receiver semantics

evidence for every production contract address
```

At least two real fixtures MUST be collected:

```text
Conflux → remote chain

remote chain → Conflux
```

Fixture files:

```text
testdata/meson/outbound_*.json

testdata/meson/inbound_*.json
```

For every fixture, define expected normalized `TransferFact`.

No Meson production contract address may enter configuration without verifiable evidence.

If documentation and observed chain behavior conflict, Codex MUST document the discrepancy rather than silently choosing an interpretation.

---

# 19. CrossSpace Protocol Discovery

Codex MUST document:

```text
docs/protocols/crossspace.md
```

including:

```text
relevant contracts

CFX transfer event semantics

token transfer event semantics

Core → eSpace mapping

eSpace → Core mapping

sender semantics

receiver semantics

amount semantics

event topics / ABI

real transaction fixtures
```

Required fixtures:

```text
CFX Core → eSpace

CFX eSpace → Core

Token Core → eSpace

Token eSpace → Core
```

---

# 20. Storage

Database:

```text
MySQL 8
```

MVP logical tables:

```text
transfer_facts

daily_cross_space_stats

daily_cross_chain_stats

sync_checkpoints
```

Additional small metadata tables MAY be added where justified.

Avoid creating protocol-specific storage silos unless necessary.

---

# 21. transfer_facts

Purpose:

Canonical normalized transfer dataset.

Recommended columns include:

```text
id

fact_key

domain_type

protocol

source_chain
source_space

destination_chain
destination_space

direction

asset_type

token_address
token_symbol
token_decimals

amount_raw

source_address
destination_address

tx_hash
block_number
log_index

block_timestamp

protocol_transfer_id

status

metadata_json

created_at
updated_at
```

`fact_key` MUST provide idempotency.

Possible construction:

```text
protocol
+
logical protocol transfer identifier
+
direction
```

or an equivalent stable deterministic key.

Do NOT assume `(tx_hash, log_index)` alone always represents one logical cross-chain transfer.

---

# 22. Aggregation Tables

`daily_cross_space_stats` stores additive daily metrics.

Typical dimensions:

```text
stat_date

direction

asset_type

token_address
token_symbol
token_decimals
```

Measures:

```text
transfer_count

volume_raw
```

`daily_cross_chain_stats` dimensions:

```text
stat_date

protocol

direction

source_chain
destination_chain

token_address
token_symbol
token_decimals
```

Measures:

```text
transfer_count

volume_raw
```

Distinct address counts across arbitrary periods SHOULD be derived from indexed normalized facts in MVP.

---

# 23. Indexing Pipeline

Logical pipeline:

```text
blockchain events
      ↓
protocol adapter
      ↓
normalized TransferFact
      ↓
MySQL
      ↓
daily aggregation
      ↓
MCP query layer
```

The MCP request path MUST NOT scan blockchain history.

MCP queries SHOULD read MySQL analytical data only.

---

# 24. Initial Sync Catch-up

The first `sync` run is an initial historical catch-up, not a separate product
command or subsystem. It MUST:

```text
start at the verified proxy deployment block

or resume at checkpoint.last_committed_block + 1

read latest_finalized once for the synchronization round

scan the fixed [start_block, fixed_end_block] range with plain scanLogs

consume scanLogs block timestamps directly and avoid receipt hydration

deduplicate the narrowly required metadata lookups per page: CrossSpace Call
transaction origin and Meson Explorer swap identity/from-to fields that are not
present in the lifecycle event

persist facts, daily additive stats, and checkpoint in one transaction

continue using the returned cursor
```

The job MUST be restartable and idempotent. It MUST NOT issue requests below the
verified deployment boundary.

Repeated processing MUST be idempotent.

---

# 25. Incremental Sync

Incremental synchronization MAY run periodically.

MVP does not require real-time latency.

A reasonable product freshness target is:

```text
approximately 5–10 minutes
```

unless infrastructure constraints dictate otherwise.

The MCP response MUST expose:

```text
data_as_of

start_block

last_synced_block
```

so the LLM can communicate data freshness accurately.

---

# 26. Finalized Boundary Assumption

Synchronization uses `latest_finalized` as its upper boundary. Each round
freezes that numeric value and processes only the range up to that boundary.

The MVP deliberately does not use pivot-assumption scan methods.

The MVP does not implement automatic pivot validation or automatic rollback
recovery. A detected chain rollback requires an explicit operational rollback/re-sync of
the affected facts, daily stats, and checkpoint before synchronization resumes.
No rollback cursor is inferred automatically.

The ordinary sync path assumes finalized blocks are stable.

---

# 27. Reconciliation

CrossSpace analytics SHOULD be reconciled against available ConfluxScan statistics.

Example:

```text
date

our_value
reference_value

absolute_delta

relative_delta
```

A configurable discrepancy threshold SHOULD generate an operational warning.

Reconciliation is a data-quality mechanism.

It MUST NOT make the MCP query path dependent on the ConfluxScan frontend API.

---

# 28. MCP Runtime

Runtime requirement:

```text
Go 1.23
```

Official SDK:

```text
github.com/modelcontextprotocol/go-sdk
```

Because Go 1.23 is currently required by this project, use:

```text
v1.3.1
```

unless the Go runtime requirement is explicitly upgraded.

Do NOT automatically upgrade the SDK to a release whose `go.mod` requires a newer Go toolchain.

Transport:

```text
Streamable HTTP
```

stdio transport MUST NOT be implemented for MVP.

The application SHOULD expose a conventional MCP HTTP endpoint such as:

```text
/mcp
```

Do not manually implement MCP JSON-RPC protocol behavior where the official SDK provides it.

---

# 29. Future MCP Runtime Upgrade

A later infrastructure-only upgrade MAY change:

```text
Go 1.23
→ Go 1.25+

MCP Go SDK v1.3.1
→ latest compatible v1.x
```

This upgrade MUST NOT change:

```text
tool semantics

metric semantics

database semantics

product behavior
```

without an explicit SPEC revision.

---

# 30. MCP Structured Results

Tool outputs SHOULD prioritize structured content suitable for model reasoning.

Every analytical result SHOULD expose:

```text
effective time period

requested metric

dimensions

values

units

comparison data where requested

data freshness

    start_block
    last_synced_block

warnings
```

Avoid returning large natural-language reports from tools.

The LLM should generate the final report.

---

# 31. Data Quality Metadata

Every summary tool SHOULD return metadata similar to:

```json
{
  "meta": {
    "data_as_of": "...",
    "start_block": "...",
    "last_synced_block": "...",
    "warnings": []
  }
}
```

Sync freshness is expressed by `data_as_of`, `start_block`, and
`last_synced_block`. The MCP must expose the successfully processed boundary;
coverage status is not a separate product concept.

---

# 32. Error Semantics

Tool errors SHOULD distinguish:

```text
INVALID_ARGUMENT

UNSUPPORTED_METRIC

UNSUPPORTED_DIMENSION

UNSUPPORTED_PROTOCOL

INVALID_TIME_RANGE

DATA_NOT_AVAILABLE

PARTIAL_DATA

INTERNAL_ERROR
```

Errors SHOULD include enough structured context for the LLM to correct a query where possible.

Do not expose raw database errors directly to the model.

---

# 33. Suggested Repository Structure

```text
conflux-data-mcp/

cmd/
  server/
  indexer/

internal/

  datasource/
    confura/
    confluxscan/

  protocol/
    crossspace/
    meson/

  model/
    transfer.go

	indexer/
	    sync_runner.go
	    sync.go
    checkpoint.go

  aggregate/
    crossspace.go
    crosschain.go

  repository/
    transfer.go
    stats.go
    checkpoint.go

  service/
    crossspace.go
    crosschain.go

  mcp/
    server.go
    crossspace.go
    crosschain.go

  reconciliation/
    confluxscan.go

config/
  protocols.yaml

migrations/

testdata/
  crossspace/
  meson/

docs/
  METRICS.md
  USE_CASES.md
  DESIGN.md

  protocols/
    crossspace.md
    meson.md
```

Exact package names MAY be adjusted when implementation proves another arrangement materially clearer.

The architecture boundaries SHOULD remain intact.

---

# 34. AI Scenario Tests

Traditional unit and integration tests are insufficient.

The project MUST include product-level AI scenario tests.

Each scenario defines:

```text
User Question

Expected Tool

Expected Arguments / intent

Fixture Tool Response

Required Answer Facts

Forbidden Claims
```

Example:

```yaml
id: U01

question: >
  Conflux 最近一个月的跨空间数据统计情况怎么样？

expected_tool:
  get_cross_space_summary

expected_request:
  time_range:
    preset: last_30d

  compare:
    previous_period

answer_must_cover:
  - CFX Core → eSpace volume
  - CFX eSpace → Core volume
  - net direction
  - transfer activity
  - address activity
  - token activity
  - previous-period comparison
  - trend or peak

answer_must_not_claim:
  - blockchain addresses equal real users
  - unsupported USD volume
  - unsupported causal explanation
```

The purpose is to validate:

```text
Tool correctness
+
LLM usability
=
Product correctness
```

---

# 35. Unit Tests

Required unit-test coverage:

```text
protocol event decoding

amount handling

address normalization

direction determination

fact idempotency

metric calculation

previous-period calculation

time bucket calculation
```

Large integer handling MUST be tested explicitly.

---

# 36. Integration Tests

Integration tests SHOULD cover:

```text
MySQL migrations

fact insertion / idempotency

aggregation

checkpoint persistence

restart / resume

MCP Streamable HTTP endpoint

tool discovery

tool invocation

structured result validation
```

---

# 37. Real-Data Verification

Before MVP completion:

CrossSpace MUST be validated using real transactions.

Meson MUST be validated using real transactions.

At least one inbound and one outbound example MUST exist for every supported direction.

Expected normalized facts MUST be checked manually once and then captured as fixtures.

---

# 38. Observability

Expose basic application metrics:

```text
sync latest block

sync lag

processed events

normalized facts

decoder errors

MCP requests

MCP errors

query latency

reconciliation differences
```

Logging SHOULD use structured logging.

Protocol decoding errors MUST include enough chain context for investigation without leaking unnecessary request internals.

---

# 39. Configuration

Protocol addresses and metadata MUST NOT be scattered through application code.

Use centralized configuration/registry:

```yaml
crossspace:
  enabled: true

meson:
  enabled: true

  chains:
    conflux:
      space: espace
      short_coin_type: "0x01f7"

  contracts: []

shuttleflow:
  enabled: false

layerzero:
  enabled: false
```

Meson contracts remain empty until Phase-0 verification completes.

---

# 40. Implementation Phases

## Phase 0 — Discovery and Contract Definition

Deliverables:

```text
docs/USE_CASES.md

docs/METRICS.md

docs/protocols/crossspace.md

docs/protocols/meson.md

real event fixtures

final MCP JSON schemas

final MySQL schema proposal
```

No production protocol indexing before the protocol documents and fixtures are internally consistent.

## Phase 1 — Foundation

Implement:

```text
Go project

configuration

MySQL migrations

TransferFact

repositories

checkpoint model

indexer framework

MCP Streamable HTTP server

empty analytical tool handlers
```

## Phase 2 — CrossSpace

Implement:

```text
Confura scanning

CrossSpace decoding

initial sync catch-up from the verified deployment boundary

incremental sync

daily aggregation

summary tool

stats tool

ConfluxScan reconciliation
```

Validate U01–U08.

## Phase 3 — Meson

Implement:

```text
Meson decoding

transfer correlation

initial sync catch-up from the verified deployment boundary

incremental sync

daily aggregation

summary tool

stats tool
```

Validate U09–U14.

## Phase 4 — Production Hardening

Implement:

```text
metrics

structured logging

retry policies

finalized-boundary operational rollback procedure

Docker image

CI

integration tests

AI scenario tests

README
```

---

# 41. MVP Acceptance Criteria

MVP is complete only when all of the following are true:

```text
Go application builds using the agreed Go runtime.

MySQL 8 migrations run cleanly.

MCP is accessible through Streamable HTTP.

No stdio dependency exists.

CrossSpace initial sync catch-up works from the verified deployment boundary.

CrossSpace incremental sync works.

Meson initial sync catch-up works from the verified deployment boundary.

Meson incremental sync works.

Restart resumes safely from checkpoints.

Duplicate processing does not duplicate facts.

Large token amounts are processed without floating-point loss.

CFX volumes are correct by direction.

Token statistics preserve token identity.

Distinct-address metrics do not sum daily distinct counts.

Period comparison works.

Summary queries provide enough information for one-call overview answers.

Stats queries support analytical drill-down.

ConfluxScan reconciliation works where reference data is available.

Every supported protocol has real-chain fixtures.

U01–U14 can be answered using at most one summary call or a small number of drill-down calls.

MCP responses expose data freshness and the successfully processed block boundary.

AI responses do not equate addresses with real-world users.

AI responses do not sum heterogeneous asset quantities.

Docker image builds successfully.

README explains local deployment, indexing, MySQL setup, and MCP client configuration.
```

---

# 42. Engineering Rules for Codex

Codex MUST follow these rules throughout implementation:

```text
1. Do not invent protocol semantics.

2. Do not guess production contract addresses.

3. Do not silently change metric definitions.

4. Do not use float64 for blockchain asset quantities.

5. Do not sum heterogeneous token quantities.

6. Do not sum daily distinct counts to obtain period-level unique addresses.

7. Do not move blockchain scanning into the MCP request path.

8. Do not leak protocol-specific logic above the adapter layer.

9. Prefer simple, auditable implementations over premature generic abstractions.

10. When external documentation conflicts with observed chain data,
    document the discrepancy before proceeding.
```

Any required deviation from this SPEC MUST be documented before implementation.

---

# 43. Design Principle

The complete traceability chain should remain:

```text
User Scenario
      ↓
Expected Answer
      ↓
MCP Capability
      ↓
Metric Semantics
      ↓
Aggregation
      ↓
TransferFact
      ↓
Protocol Event
```

If a metric or feature cannot be traced through this chain, its product value or correctness is not sufficiently defined.

The MVP goal is not to build the largest blockchain analytics API.

The goal is to make an AI assistant reliably answer useful Conflux cross-domain analytics questions.

## Revised bridge accounting

Meson transfer_count counts verified Conflux completion events using their transaction and business log position. An optional order association or remote address may be filled later. Encoded gross amounts use the historical Conflux asset convention.
