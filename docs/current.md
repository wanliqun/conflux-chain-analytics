# Current

- Phase: [02 · Core Analytics & MVP](phases/02-core-analytics-mvp/spec.md)
- Activity: CFX 限界回填与 Meson Archive、Decoder 成果待评审 · [Spec](phases/02-core-analytics-mvp/spec.md) · [Design](phases/02-core-analytics-mvp/design.md) · [Plan](phases/02-core-analytics-mvp/plan.md)

## Context

Product Blueprint v1.0 已于 2026-12-07 冻结。[Product Blueprint](blueprint.md) · [最终评审记录](decisions.md#blueprint-v10-最终评审)

Q4 Product Requirements 已于 2026-12-08 完成人工评审，Q4-01、Q4-02、Q4-03 均采用 B+。[Product Requirements](requirements.md) · [评审决策](decisions.md#q4-01-functional-scope)

Product Architecture 已于 2026-12-08 完成集中评审，A-01 至 A-05 纳入正式基线。本项目独立验收到真实 HTTP API，Hub 接入由其负责人独立推进。[Product Architecture](architecture.md) · [架构评审决策](decisions.md#product-architecture-集中评审)

Phase 1 可信 Vertical Slice 于 2026-12-10 人工有条件整体验收通过。Iteration 05 已关闭，PR #10 已合入 `main`（`ddaedfd`），该提交是 Phase 2 冻结规划 `40827a0` 的父提交。[Phase 1 人工验收](phases/01-foundation-vertical-slice/acceptance.md) · [Iteration 05 验收](phases/01-foundation-vertical-slice/iterations/05-vertical-slice-acceptance/acceptance.md) · [PR #10](https://github.com/wanliqun/conflux-chain-analytics/pull/10)

## Next Action

评审 CFX 限界实测和 7 天估算、Meson 原生 `eth_getLogs` 与 PoD 窗内证据，以及 I07-T03 Decoder 本地提交 `2279b2e`。两流沿用 PR #11 的合并基线 `a23d76b`。常规业务核验可使用可信主网 RPC 同源证据，CFX 本轮沿用已有双路径。[核验决策](decisions.md#a-06-可信主网数据源与业务核验) · [CFX Draft PR #13](https://github.com/wanliqun/conflux-chain-analytics/pull/13) · [CFX 扩窗](phases/02-core-analytics-mvp/iterations/06-cfx-scale/i06-window.md) · [Meson Draft PR #12](https://github.com/wanliqun/conflux-chain-analytics/pull/12)

Iteration 04 已通过人工整体验收并合入 `main`（`e83ecbb`）。[整体验收报告](phases/01-foundation-vertical-slice/iterations/04-analytics-http/acceptance.md) · [PR #8](https://github.com/wanliqun/conflux-chain-analytics/pull/8)

Iteration 03 已由用户有条件整体验收通过，PR #7 已合入 `main`。[整体验收报告](phases/01-foundation-vertical-slice/iterations/03-cfx-indexing/acceptance.md) · [PR #7](https://github.com/wanliqun/conflux-chain-analytics/pull/7)

Iteration 02 已通过人工验收并合入 `main`，Iteration 03 以 `9de9092` 的有条件验收提交为基线。[PR #6](https://github.com/wanliqun/conflux-chain-analytics/pull/6)

## Blockers

共有 UTC 候选窗的 Core finalized 锚点已核对。冻结仍需评审 PoD 历史映射与换算的生效证据和完整窗口预算。完整 7 天回填等待授权。目标环境发布仍待确认生产端点契约、访问控制和运行预算。[目标环境发布待办](phases/01-foundation-vertical-slice/acceptance.md#目标环境发布验收)
