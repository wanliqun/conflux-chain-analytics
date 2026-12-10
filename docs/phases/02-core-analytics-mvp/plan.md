# Phase 2 · Core Analytics & MVP · Plan

**2026-12-10 · 人工评审通过，规划冻结** · [Spec 与验收条件](spec.md) · [Design](design.md)

规划基线是远端 `main` 的 `ddaedfd562e7b8c279fe303d304da519839f6ce1`（[PR #10](https://github.com/wanliqun/conflux-chain-analytics/pull/10) 已合并）。Iteration 06 和 07 从冻结规划使用各自的分支和 Git Worktree，分别提交成果。公共入口、Migration 或共享基础设施的改动在两条工作流之间先协调。

## Iteration

| Iteration | 退出条件 |
|---|---|
| 06 · CFX 规模化与核验 | 实测支持按已批准预算完成连续 7 天回填、独立对账及登记，交付实际成本和可重复核验步骤。 |
| 07 · Meson 单资产闭环 | 用历史与近期证据选定一个资产，完成连续 7 天可信覆盖，真实 HTTP 可查双向本地完成数、编码毛额和对手链分布。 |
| 08 · MVP 运行与验收 | 两条流用真实主网数据完成连续两个 UTC 日切、中断恢复和成本复核。按 Spec 提交真实 HTTP 验收候选。 |

Iteration 06 与 07 的前置 Task 可独立推进。两流具备可运行候选后，可提前启动连续两个 UTC 日切的真实运行观测，与剩余工作并行。正式验收及证据归属 Iteration 08。USDT0 可由独立工作流按 CC-03 核对部署、对端和单位、真实事件与候选路线。其研究可与 06–08 同时开展。[USDT0 要求](../../requirements.md#cross-chain)

## Task

以下每项是独立评审单元。实施后在相应计划记录实际版本、PR、验证结果与限制。

| Task | 依赖与工作范围 | 完成证据 |
|---|---|---|
| **I06-T01 · CFX 受限回填测量** | Phase 1 基线。完成窗口、端点、隔离库和预算预检后直接运行已授权的限界实验。 | 测量同步与独立对账、数据库、Checkpoint、核验准备、真实 HTTP 和实际 SQL 计划，给出 7 天估算、误差来源、瓶颈、扩窗建议与下一步核验自动化方案。 |
| I06-T02 · CFX 分段核验自动化 | 依赖 T01 成本与对账差异。按审批范围跑最小按需路径，生成差异报告并接入版本化登记。 | 同一输入可重放。成功、差异、越界、版本变化和重放分别验证，后四种场景保持正确的登记及可用性状态。对应 P2-AC-04。 |
| I06-T03 · CFX 7 天覆盖 | 先在候选窗内执行约 1 小时限界实验。完整回填依赖 I07-T02 后冻结的共有 7 天 UTC 窗口及批准预算。必要优化经证据确认后独立变更。 | 每段的实际 RPC、库写入、耗时、完整性和登记证据可复查。汇总连续 7 天可信覆盖与实测成本，复查既有 CFX 查询。对应 P2-AC-01、05 的 CFX 部分。 |
| I07-T01 · Meson 历史证据盘点 | 可与 I06-T01 并行。校验完整包与固定 Go 提交，复算常规入出、精简向量和 A0 反例。 | 输出历史 Implementation、ABI、映射、样本及其适用区间和取证缺口，给出可复跑的固定回归基线。 |
| I07-T02 · eSpace 契约及首发资产取证 | 基于 T01，使用 `https://evm.confluxrpc.com` 有界验证采集及窗内历史状态。 | 优先试原生 `eth_getLogs`，以实际契约和成本选择主路径。核实 PoD 双向活动、代理、资产映射和换算规则的生效范围，提出资产与共有 7 天 UTC 验收窗确认建议。 |
| I07-T03 · Meson 索引与业务核验 | 可先实施两种完成事件解码与固定回归。首发流冻结边界、持久化事实和运行验证使用 T02 确认的证据。 | Go、TS 与独立复算的固定回归通过。核对真实小窗、未知映射或单位、同编码不同事件、恢复和重放。对应 P2-AC-02 的 Meson 部分。 |
| I07-T04 · Meson 核验发布与 HTTP | 依赖 T03 和冻结的共有 7 天 UTC 窗口。分段回填、核验及登记，交付概览与 OpenAPI。 | 完成首发资产 7 天可信覆盖，记录实际成本。真实 HTTP 核对入出向、对手链合计、编码毛额、缺口和样本。对应 P2-AC-01、05、06 的 Meson 部分。 |
| I08-T01 · 两流持续运行与恢复 | 依赖 I06、I07 的可运行候选，提前落实隔离环境、连续观测时段、批准的预算与故障注入范围。 | 两个相邻 UTC 午夜的实测记录，中断恢复和重放对照，两流的回填、核验与持续同步成本，以及 HTTP 成功率、p95 和超时实测。对应 P2-AC-03、05。 |
| I08-T02 · 真实 HTTP MVP 验收 | 依赖 T01 和对应候选版本的固定回归与独立对账。 | 提供从启动到清理的短指南、OpenAPI 示例及实际请求和样本证据。汇总 P2-AC-01–06 的结果和遗留项，交人工验收。 |

## Phase 1 可复用资产

| 工程资产 | 在 Phase 2 的用法 |
|---|---|
| [PostgreSQL 迁移、Compose 和权限基线](../01-foundation-vertical-slice/iterations/02-engineering-foundation/acceptance.md) | 复用隔离库、部署和只读角色模式，单独验证新表及核验登记权限。 |
| [CFX 分页、冻结和恢复](../01-foundation-vertical-slice/iterations/03-cfx-indexing/design.md) · [受限 RPC 计量器](../../../test/meter-cfx-mainnet.mjs) | 沿用 CFX 路径。计量器现有约束针对单批固定范围，按获准实验范围使用或做最小适配。Meson 用相同事务与恢复模式，其分页契约单独取证。 |
| [独立 Core 对账脚本](../01-foundation-vertical-slice/iterations/05-vertical-slice-acceptance/reconcile.py) · [UTC 覆盖规则](../../research/crossspace-cfx/utc-coverage.md) · [CFX 核验命令](../../../src/analytics/review-cfx.ts) | 复用独立复算、原始归档、边界与事实版本校验。Phase 1 的人工批准和已登记范围仍按原对象追溯。 |
| [固定基线三方复算](../01-foundation-vertical-slice/iterations/05-vertical-slice-acceptance/plan.md#固定版本与输入) · [真实 HTTP 和恢复证据](../01-foundation-vertical-slice/iterations/05-vertical-slice-acceptance/acceptance.md) | 将原 CFX 查询和受控故障作为回归，复用真实 HTTP 及证据采集脚手架。两个 UTC 日切与 7 天成本须补新实测。 |

## 实际进度

- **I06-T01 人工验收通过。** 两个 256-epoch 样本完成索引、独立对账及性能测量。PR #11 已由人工合入 `main`（`a23d76b`）。[实验及验收](iterations/06-cfx-scale/i06-t01.md) · [PR #11](https://github.com/wanliqun/conflux-chain-analytics/pull/11)
- **I07-T01 历史回归通过。** 原提交 `26ea422` 保留在独立工作树历史。[Draft PR #12](https://github.com/wanliqun/conflux-chain-analytics/pull/12)
- **I06-T02 技术成果原则上通过。** 在隔离库实测单段独立对账及程序登记，保留 v1 兼容。复审补上 v2 的 Event Range 与 Proof Range 失效回归。[实测及复跑](iterations/06-cfx-scale/i06-t02.md) · [Draft PR #13](https://github.com/wanliqun/conflux-chain-analytics/pull/13)
- **I06-T03 仅限界实验。** Core 已核对 UTC 候选窗两端 finalized Pivot 和两端点位可读性。约 65 分钟的 1,280 epoch 样本以 256/64 参数完成索引、逐事件独立对账和五段隔离登记。7 天成本以该样本重新估算。[限界结果](iterations/06-cfx-scale/i06-window.md)
- **I07-T02 补充取证完成。** `4593851` 保留内部 eSpace 历史状态不足记录，并附公共 Archive 的目标高度取证。样段内 `eth_getLogs` 与 ScanLogs、分段合并及两个代表块逐笔回执一致，建议原生路径。PoD 窗内四笔双向事件的映射和精度已核对；索引增删未见可作为完整目录的事件，待以可证明的生效段或事件位置证据建立完整覆盖。建议 PoD 和 UTC `[2026-12-03T00:00:00Z,2026-12-10T00:00:00Z)` 供评审。[Draft PR #12](https://github.com/wanliqun/conflux-chain-analytics/pull/12)
- **I07-T03 Decoder 子范围完成。** 同一 Meson 工作树的独立本地分支 `codex/i07-t03-decoder` 提交 `2279b2e`，75 个固定事件、26 组预期与 7 笔近期 PoD 回归通过。首发流的索引、持久化、HTTP 及 I07-T04 和 Iteration 08 暂未开展。

## 执行授权与后续决策

1. **首批执行。** 2026-12-10 人工评审通过并授权 **I06-T01** 与 **I07-T01**。CFX 在预检条件满足后直接执行限界实验，交付止于 I06-T01 成果评审。Meson 使用独立 Worktree 和 Codex 聊天离线复核。7 天回填、扩大真实核验登记权限及后续 Task 另行授权。
2. **Meson 首发资产与数据源。** 已确认使用公共 eSpace Archive Endpoint。首发资产和范围以 T02 证据决定。历史映射生效边界、单位或双向证据不足时，该范围不登记。物理独立后端按异常或迁移需要使用。[A-06](../../decisions.md#a-06-可信主网数据源与业务核验)
3. **核验授权和阶段验收。** 根据实测批准核验规则、数据源、可运行范围及登记写入权限。提前确定可持续运行的验收环境与 HTTP 实验预算。记录真实成本和所有未验证项后，由人工验收 MVP。生产端点、访问策略及运行预算按发布待办单独确认。[Phase 1 发布待办](../01-foundation-vertical-slice/acceptance.md#目标环境发布验收)

2026-12-10，I06-T02 单段方案与样本 A 隔离登记获授权。随后用户批准候选窗内约 1 小时 CFX 实验与程序登记，及 I07-T02 公共 Archive 补证、I07-T03 Decoder 与固定回归。两个工作流各自串行，保持保守限速。完整 7 天回填及生产写入继续待授权。[CFX 扩窗预检](iterations/06-cfx-scale/i06-window.md#预检与预算) · [Meson 取证预算和证据](https://github.com/wanliqun/conflux-chain-analytics/pull/12)
