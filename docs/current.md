# Current

- Phase: [02 · Core Analytics & MVP](phases/02-core-analytics-mvp/spec.md)
- Activity: I06-T03 七天验收与 I08-T01 联合环境准备 · [Spec](phases/02-core-analytics-mvp/spec.md) · [Design](phases/02-core-analytics-mvp/design.md) · [Plan](phases/02-core-analytics-mvp/plan.md)

## Context

Product Blueprint v1.0 已于 2026-12-07 冻结。[Product Blueprint](blueprint.md) · [最终评审记录](decisions.md#blueprint-v10-最终评审)

Q4 Product Requirements 已于 2026-12-08 完成人工评审，Q4-01、Q4-02、Q4-03 均采用 B+。[Product Requirements](requirements.md) · [评审决策](decisions.md#q4-01-functional-scope)

Product Architecture 已于 2026-12-08 完成集中评审，A-01 至 A-05 纳入正式基线。本项目独立验收到真实 HTTP API，Hub 接入由其负责人独立推进。[Product Architecture](architecture.md) · [架构评审决策](decisions.md#product-architecture-集中评审)

Phase 1 可信 Vertical Slice 于 2026-12-10 人工有条件整体验收通过。Iteration 05 已关闭，PR #10 已合入 `main`（`ddaedfd`），该提交是 Phase 2 冻结规划 `40827a0` 的父提交。[Phase 1 人工验收](phases/01-foundation-vertical-slice/acceptance.md) · [Iteration 05 验收](phases/01-foundation-vertical-slice/iterations/05-vertical-slice-acceptance/acceptance.md) · [PR #10](https://github.com/wanliqun/conflux-chain-analytics/pull/10)

## Next Action

CFX 已按新批准的 10 小时时限从原 Checkpoint 恢复，沿用累计请求预算，不重复已完成批次。独立核验、真实 HTTP 和快照依次等候完整索引。联合预检镜像仅用于验证 Meson 历史窗，不用于正式启动。[CFX Draft PR #15](https://github.com/wanliqun/conflux-chain-analytics/pull/15) · [Meson PR #18](https://github.com/wanliqun/conflux-chain-analytics/pull/18) · [Meson PR #19](https://github.com/wanliqun/conflux-chain-analytics/pull/19)

Iteration 04 已通过人工整体验收并合入 `main`（`e83ecbb`）。[整体验收报告](phases/01-foundation-vertical-slice/iterations/04-analytics-http/acceptance.md) · [PR #8](https://github.com/wanliqun/conflux-chain-analytics/pull/8)

Iteration 03 已由用户有条件整体验收通过，PR #7 已合入 `main`。[整体验收报告](phases/01-foundation-vertical-slice/iterations/03-cfx-indexing/acceptance.md) · [PR #7](https://github.com/wanliqun/conflux-chain-analytics/pull/7)

Iteration 02 已通过人工验收并合入 `main`，Iteration 03 以 `9de9092` 的有条件验收提交为基线。[PR #6](https://github.com/wanliqun/conflux-chain-analytics/pull/6)

## Blockers

CFX 七天核验登记、HTTP 和快照尚未完成。联合运行需恢复 CFX 快照，按七天实测和追赶量提交一次 CFX 增量预算授权。Meson 52 小时和 8,000 次预算尚未启用，两个真实 UTC 日切尚未开始。[CFX 中断与恢复](phases/02-core-analytics-mvp/iterations/06-cfx-scale/i06-t03.md#真实中断与恢复) · [联合预检](phases/02-core-analytics-mvp/iterations/08-mvp-acceptance/runtime-preflight.md)
