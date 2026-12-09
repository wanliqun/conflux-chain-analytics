# Current

- Phase: [01 · Foundation & Vertical Slice](phases/01-foundation-vertical-slice/phase.md)
- Iteration: [01 · Protocol & Data Source Validation](phases/01-foundation-vertical-slice/iterations/01-protocol-data-source-validation/plan.md)
- Activity: Iteration 01 研究有条件验收，交付 Git 基线

## Context

Product Blueprint v1.0 已于 2026-12-07 冻结。[Product Blueprint](blueprint.md) · [最终评审记录](decisions.md#blueprint-v10-最终评审)

Q4 Product Requirements 已于 2026-12-08 完成人工评审，Q4-01、Q4-02、Q4-03 均采用 B+。[Product Requirements](requirements.md) · [评审决策](decisions.md#q4-01-functional-scope)

Product Architecture 已于 2026-12-08 完成集中评审，A-01 至 A-05 纳入正式基线。本项目独立验收到真实 HTTP API，Hub 接入由其负责人独立推进。[Product Architecture](architecture.md) · [架构评审决策](decisions.md#product-architecture-集中评审)

Roadmap 修订已确认，Phase 1 规划原则上通过。I01-T01 至 T03 阶段性评审通过，规范事件解码及补证规则已确认。[Roadmap](roadmap.md) · [实施决定](decisions.md#i01-t03-实施决定)

## Next Action

交付 Iteration 01 的决策、验收证据与固定回归。按 2026-12-09 授权启动 Iteration 02 首个工程任务，交错开展 UTC Coverage 源码研究。[整体验收报告](phases/01-foundation-vertical-slice/iterations/01-protocol-data-source-validation/acceptance.md)

## Blockers

团队内部 Core Fullnode 访问待取得。目标 Confura 契约在 Indexer 相关实现前确认，UTC 时间语义在相关 Schema 和覆盖规则冻结前确认，独立完整性在可信数据发布前验证。[风险与最晚解决时机](phases/01-foundation-vertical-slice/iterations/01-protocol-data-source-validation/acceptance.md#验收条件与最晚解决时机)
