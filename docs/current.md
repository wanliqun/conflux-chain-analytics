# Current

- Phase: [02 · Core Analytics & MVP](phases/02-core-analytics-mvp/spec.md)
- Activity: I06-T03 七天验收与 I08-T01 联合环境准备 · [Spec](phases/02-core-analytics-mvp/spec.md) · [Design](phases/02-core-analytics-mvp/design.md) · [Plan](phases/02-core-analytics-mvp/plan.md)

## Context

Product Blueprint v1.0 已于 2026-12-07 冻结。[Product Blueprint](blueprint.md) · [最终评审记录](decisions.md#blueprint-v10-最终评审)

Q4 Product Requirements 已于 2026-12-08 完成人工评审，Q4-01、Q4-02、Q4-03 均采用 B+。[Product Requirements](requirements.md) · [评审决策](decisions.md#q4-01-functional-scope)

Product Architecture 已于 2026-12-08 完成集中评审，A-01 至 A-05 纳入正式基线。本项目独立验收到真实 HTTP API，Hub 接入由其负责人独立推进。[Product Architecture](architecture.md) · [架构评审决策](decisions.md#product-architecture-集中评审)

Phase 1 可信 Vertical Slice 于 2026-12-10 人工有条件整体验收通过。Iteration 05 已关闭，PR #10 已合入 `main`（`ddaedfd`），该提交是 Phase 2 冻结规划 `40827a0` 的父提交。[Phase 1 人工验收](phases/01-foundation-vertical-slice/acceptance.md) · [Iteration 05 验收](phases/01-foundation-vertical-slice/iterations/05-vertical-slice-acceptance/acceptance.md) · [PR #10](https://github.com/wanliqun/conflux-chain-analytics/pull/10)

## Next Action

CFX 继续使用原容器、隔离数据库、Checkpoint 和预算运行，成功完成核验与 HTTP 后再导出一致快照。Meson #14 → #16 → #17 已由人工依次合并；#18 隔离技术已通过人工验收，已转 Ready for Review。主工作流准备联合隔离环境。两流追赶完成才开始正式观测。[CFX Draft PR #15](https://github.com/wanliqun/conflux-chain-analytics/pull/15) · [Meson PR #18](https://github.com/wanliqun/conflux-chain-analytics/pull/18) · [实际进度](phases/02-core-analytics-mvp/plan.md#实际进度)

Iteration 04 已通过人工整体验收并合入 `main`（`e83ecbb`）。[整体验收报告](phases/01-foundation-vertical-slice/iterations/04-analytics-http/acceptance.md) · [PR #8](https://github.com/wanliqun/conflux-chain-analytics/pull/8)

Iteration 03 已由用户有条件整体验收通过，PR #7 已合入 `main`。[整体验收报告](phases/01-foundation-vertical-slice/iterations/03-cfx-indexing/acceptance.md) · [PR #7](https://github.com/wanliqun/conflux-chain-analytics/pull/7)

Iteration 02 已通过人工验收并合入 `main`，Iteration 03 以 `9de9092` 的有条件验收提交为基线。[PR #6](https://github.com/wanliqun/conflux-chain-analytics/pull/6)

## Blockers

CFX 七天可信覆盖与真实 HTTP 尚待完成。联合运行需恢复 CFX 快照，按实测和追赶量取得 CFX 增量预算。Meson 持久计量本地验证通过，联合运行需使用包含该提交的候选并挂载同一持久目录。两个真实 UTC 日切尚未开始。[联合预检](phases/02-core-analytics-mvp/iterations/08-mvp-acceptance/runtime-preflight.md) · [目标环境发布待办](phases/01-foundation-vertical-slice/acceptance.md#目标环境发布验收)
