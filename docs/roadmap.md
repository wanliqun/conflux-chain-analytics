# Conflux Chain Analytics Product Roadmap

**2026 Q4 · 2026-12-15 · [Phase 4 实施中](phases/04-production/plan.md)**

#27、#28、#29 已合并，Phase 3 功能开发关闭。人工认可[固定证据六接口验收](phases/03-delivery/acceptance.md)，不含连续覆盖或真实同窗联合用户。以下保留原目标，ShuttleFlow 不进入本次冲刺。生产核验按 A-06，不默认全量双源复扫。

先交付可查证的双向 CFX，再扩展到两域核心统计、持续运行和目标环境发布。交付层级与质量要求以已确认文档为准。[Blueprint v1.0](blueprint.md) · [Q4 交付范围与验收](requirements.md#q4-交付范围与验收) · [Product Architecture](architecture.md)

2026-12-10，Phase 1 可信 Vertical Slice 有条件整体验收通过。Phase 2 已获规划授权。目标环境发布条件继续按验收记录跟踪。[Phase 1 人工验收](phases/01-foundation-vertical-slice/acceptance.md)

| Phase | 目标与核心范围 | 主要依赖 | 退出条件 |
|---|---|---|---|
| [01 · Foundation & Vertical Slice](phases/01-foundation-vertical-slice/phase.md) | 近期 finalized 主网窄窗内打通原生 CFX 的索引、PostgreSQL、分析和 HTTP。 | CrossSpaceCall 完成证据、目标 Confura 分页契约和独立链上来源。 | 双向金额、次数、净量和日趋势可通过实际 HTTP 查验。固定回归、同窗独立对账、增量和恢复满足阶段验收。 |
| [02 · Core Analytics & MVP](phases/02-core-analytics-mvp/spec.md) | 交付 Cross Space CFX 与 Meson PoD 的真实 HTTP、实际可信统计与增量同步。 | Phase 1 的闭环，eSpace 数据源，Meson 本地完成事件、资产映射及历史换算证据。 | 真实 HTTP、缺口披露、固定回归、事件完整性、独立业务复算、真实增量及已有恢复和跨日测试。汇总已发生的实际成本，不要求 CFX 七天全量独立核验。[验收候选](phases/02-core-analytics-mvp/acceptance.md) |
| 03 · Capability Expansion | 交付 Cross Space Token、User，Meson 多资产、User、Trend，推进 USDT0 已核验路线和最近 30 天覆盖。纳入 ShuttleFlow 历史可行性研究。 | 已核验的 Token 完成事件及历史精度、Meson 活跃资产及地址角色证据、USDT0 各方向协议与数据证据、Phase 2 实测。ShuttleFlow 依赖可用历史数据和 TL 的优先级确认。 | CS-01–03、CC-01–02 的候选能力具备业务回归和覆盖证据，组合场景核对外链流入与跨空间流转的边界。按 CC-03 核验 USDT0 候选方向。形成 30 天回填与核验方案及候选覆盖证据。ShuttleFlow 形成历史可行性结论，按 CC-04 决定实施范围。 |
| 04 · Production Delivery | 在目标环境发布并验收 Q4 核心能力、验证窗口覆盖及持续运行。 | 已核验的发布候选，目标 PostgreSQL、持久化与恢复、HTTP 权限及查询预算，实际发布授权。 | 按[修订要求](requirements.md)先验 3 天，证据不足可选 5 或 7 天。以真实 HTTP 复核覆盖、恢复及适用的 USDT0 证据。补做连续两个真实 UTC 日切和 finalized 后的双路核对。按 OPS-02 核查实际成本、同步延迟、HTTP 成功率和 p95，确认时效目标和 SLA。 |

### Phase 3 实施入口

人工确认 Phase 2 并合并交付 PR 后，以 `main` 为基线编制 Phase 3 Spec、Design、Plan。建议先做 Cross Space Token 完成事件和历史精度的固定证据，再交付一个最小 Token 闭环；USDT0 按 CC-03 并行查证可发布方向。不要把扩窗或多资产全量实现作为首批门槛，等实际口径和成本可核对后再批准回填和发布范围。

阶段可交错。USDT0 协议研究可在 Phase 1 期间独立启动，先核对部署、对端、事件和单位。USDT0 是受发布证据约束的 Q4 P0，按 CC-03 核实每个拟发布方向。[协议优先级](decisions.md#q4-03-protocol-priority) · [Cross Chain](requirements.md#cross-chain)

ShuttleFlow 暂列 P1，实际交付优先级待 TL 确认。Phase 3 核验历史部署与协议版本、历史数据可用性、桥接完成事件、后续领取及资产迁移行为。依据历史业务活动和可复核证据单独确定适用统计区间。实施范围由实际业务需求、数据证据和确认后的优先级决定。[Q4-03](decisions.md#q4-03-protocol-priority) · [CC-04](requirements.md#cross-chain)

目标 PostgreSQL 和发布环境可提前核对。本项目以 HTTP/OpenAPI 交付，Hub 负责人独立推进接入。若实测发现阶段覆盖、时效或 Q4 范围有实质风险，提交证据和调整建议供人工决定。[A-04](decisions.md#a-04-service-interface--delivery-boundary) · [运行与测量](requirements.md#服务接口与运行)
