# User Scenarios

This document is the Phase 0 traceability register for U01-U14 in `SPEC.md`.
The term "address" always means a chain/space-qualified blockchain address;
it does not mean a real-world user.

| ID | User question | Intent | Expected tool | Required metrics/dimensions | Response must contain | Must not claim |
|---|---|---|---|---|---|---|
| U01 | Conflux 最近一个月的跨空间数据统计情况怎么样？ | CrossSpace overview | `get_cross_space_summary` | CFX volume by direction, net flow, transfer count, address activity, token activity, daily trend, peak, previous-period comparison | resolved period, both directions, units, freshness and warnings | addresses are users; unsupported causes; USD volume |
| U02 | 最近 7 天 Core → eSpace 转移了多少 CFX？ | Directional CFX volume | `get_cross_space_stats` | `cfx_volume`, `direction=core_to_espace`, time | exact raw/base-unit and display amount, effective period | mixing token volume with CFX |
| U03 | 最近一个月 Core → eSpace 和 eSpace → Core 哪个方向更多？ | Direction comparison | `get_cross_space_stats` or summary | CFX volume, direction | comparable per-direction quantities and units | comparing heterogeneous assets |
| U04 | 最近半年 CrossSpace CFX 活动趋势怎么样？ | Time series | `get_cross_space_stats` | `cfx_volume`, `transfer_count`, `group_by=month/day`, direction | ordered series and effective period | subjective health judgement |
| U05 | 最近一个月有多少地址使用了 CrossSpace？ | Distinct address activity | `get_cross_space_stats` | exact `unique_participating_addresses` | exact distinct count and address identity scope | daily distinct counts summed; real users |
| U06 | 最近一个月哪些 Token 的 CrossSpace 活动最频繁？ | Token ranking | `get_cross_space_stats` | `transfer_count`, `group_by=token` | token identity, contract address/space, decimals, count | adding token quantities across assets |
| U07 | 最近一个月哪一天 CrossSpace 活动最高？ | Peak detection | `get_cross_space_stats` | transfer count or CFX volume, `group_by=day` | metric used, date, value and units plus sync freshness | selecting a peak without reporting the sync boundary |
| U08 | 最近一个月相比此前一个月有什么变化？ | Period comparison | `get_cross_space_summary` | current/previous CFX, counts, exact distinct addresses | both periods, formula and percentage/null when baseline is zero | treating missing baseline as 0 |
| U09 | 最近一个月通过 Meson 有多少资产流入或流出 Conflux？ | Meson flow overview | `get_cross_chain_summary` | inbound/outbound count and per-token amount | protocol scope, direction, per-token quantities, freshness | Meson equals all cross-chain activity |
| U10 | Meson 最近一个月主要连接哪些链？ | Chain ranking | `get_cross_chain_stats` | `transfer_count`, source/destination chain | chain IDs/names and counts | inferring chains from token addresses |
| U11 | Meson 最近一个月主要涉及哪些资产？ | Token ranking | `get_cross_chain_stats` | `transfer_count` and token-specific volume | token identity, chain-side token, decimals | summing USDT and USDC |
| U12 | Meson 最近一个月有多少 Conflux 地址参与？ | Distinct Conflux activity | `get_cross_chain_stats` or summary | exact `unique_conflux_addresses` | exact distinct Conflux-side addresses | real-world user count |
| U13 | Meson 最近一个月和此前一个月相比有什么变化？ | Period comparison | `get_cross_chain_summary` | counts, per-token volumes, active addresses | comparable per-token/per-direction deltas | cross-token aggregate percentage without valuation |
| U14 | 最近半年 Meson 的跨链活动趋势如何？ | Time series | `get_cross_chain_stats` | `transfer_count`, per-token volume, `group_by=month/day` | protocol scope, ordered series, sync freshness | claiming all Conflux protocols are included |

## Scope rules

- “最近一个月” resolves to `last_30d`; “上个月” resolves to
  `previous_calendar_month` unless a caller supplies an explicit range.
- Amounts are strings at the MCP boundary and retain `token_address`,
  `token_decimals`, and `amount_raw`.
- A scenario is not considered covered by a response that requires text
  parsing or a second tool solely to discover the scope, period, unit, or
  freshness.
