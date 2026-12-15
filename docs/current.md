# Current

- Phase: [04 · Q4 Production Delivery](phases/04-production/spec.md)
- Activity: [持续索引、覆盖预算与部署准备](phases/04-production/plan.md) · [设计](phases/04-production/design.md)

## Context

Product Blueprint v1.0 已于 2026-12-07 冻结。[Product Blueprint](blueprint.md) · [最终评审记录](decisions.md#blueprint-v10-最终评审)

Q4 Product Requirements 已于 2026-12-08 完成人工评审，Q4-01、Q4-02、Q4-03 均采用 B+。[Product Requirements](requirements.md) · [评审决策](decisions.md#q4-01-functional-scope)

Product Architecture 已于 2026-12-08 完成集中评审，A-01 至 A-05 纳入正式基线。本项目独立验收到真实 HTTP API，Hub 接入由其负责人独立推进。[Product Architecture](architecture.md) · [架构评审决策](decisions.md#product-architecture-集中评审)

Phase 1 可信 Vertical Slice 于 2026-12-10 人工有条件整体验收通过。Iteration 05 已关闭，PR #10 已合入 `main`（`ddaedfd`），该提交是 Phase 2 冻结规划 `40827a0` 的父提交。[Phase 1 人工验收](phases/01-foundation-vertical-slice/acceptance.md) · [Iteration 05 验收](phases/01-foundation-vertical-slice/iterations/05-vertical-slice-acceptance/acceptance.md) · [PR #10](https://github.com/wanliqun/conflux-chain-analytics/pull/10)

## Next Action

2026-12-15，#22–#29 已合并至 `865f43a`。人工认可 [Phase 3 固定证据综合技术验收](phases/03-delivery/acceptance.md)，关闭功能开发。并行推进 Phase 4 本地实现，集中申请资源；不代表生产验收。

Iteration 04 已通过人工整体验收并合入 `main`（`e83ecbb`）。[整体验收报告](phases/01-foundation-vertical-slice/iterations/04-analytics-http/acceptance.md) · [PR #8](https://github.com/wanliqun/conflux-chain-analytics/pull/8)

Iteration 03 已由用户有条件整体验收通过，PR #7 已合入 `main`。[整体验收报告](phases/01-foundation-vertical-slice/iterations/03-cfx-indexing/acceptance.md) · [PR #7](https://github.com/wanliqun/conflux-chain-analytics/pull/7)

Iteration 02 已通过人工验收并合入 `main`，Iteration 03 以 `9de9092` 的有条件验收提交为基线。[PR #6](https://github.com/wanliqun/conflux-chain-analytics/pull/6)

## 部署验证

12/15 [C5 停写校准库离线还原](phases/04-production/rehearsal.md)：进度与三天盘点一致，四小时 HTTP 六路完整；目标实例、凭据及恢复点仍需部署前核对。未切流。

## Blockers

12/15：#45 已合入 `f8fa3c5`。[Cross Space](phases/04-production/coverage.md) 和 [Meson](phases/04-production/meson.md) 已核对同一 4 小时，Meson USDT0 非空、PoD 为空。3 天仍为部分覆盖。下一步核对 OFT 在原预算下的续段与同窗缺口，不按新终点重置分流账本。#33 唯一账本从 09:44:51 UTC 起六小时。生产写入与部署未授权。
