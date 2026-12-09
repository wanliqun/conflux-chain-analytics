# Phase 1 · Foundation & Vertical Slice

**规划原则上通过评审 · 2026-12-08** · [Product Roadmap](../../roadmap.md)

让调用方用一次真实 HTTP 查询回答「近期主网指定期间内，Core 与 eSpace 之间各转了多少 CFX，哪一边净流入」。结果可追溯到链上交易，下一批 finalized 数据完成核验后可再次查询。

- [Spec 与阶段验收](spec.md)定义业务范围、查询行为及验收证据。
- [Design](design.md)说明已确认架构如何用于首个窄窗，以及实施前需要验证的假设。
- [Plan](plan.md)维护五个 Iteration 的依赖、交付单元和进度。
- [Iteration 01 执行计划](iterations/01-protocol-data-source-validation/plan.md)安排完成语义、Confura 契约和独立对账验证，供后续索引实施采用。

阶段验收结果待闭环交付后由人工确认。工作入口和实施授权状态见 [Current](../../current.md)。
