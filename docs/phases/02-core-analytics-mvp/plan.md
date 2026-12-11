# Phase 2 · Core Analytics & MVP · Plan

**2026-12-10 · 人工评审通过，规划冻结** · [Spec 与验收条件](spec.md) · [Design](design.md)

规划基线是远端 `main` 的 `ddaedfd562e7b8c279fe303d304da519839f6ce1`（[PR #10](https://github.com/wanliqun/conflux-chain-analytics/pull/10) 已合并）。Iteration 06 和 07 从冻结规划使用各自的分支和 Git Worktree，分别提交成果。公共入口、Migration 或共享基础设施的改动在两条工作流之间先协调。

## Iteration

| Iteration | 退出条件 |
|---|---|
| 06 · CFX 规模化与核验 | 交付七天回填、实际已核验覆盖和缺口、实际成本及可复跑证据。 |
| 07 · Meson 单资产闭环 | 完成 PoD 连续 7 天可信覆盖，真实 HTTP 可查双向本地完成数、编码毛额和对手链分布。 |
| 08 · MVP 运行与验收 | 主网 finalized 双流增量、已有恢复与跨日回归、真实 HTTP 和成本实测；连续两个真实 UTC 日切移交发布验收。 |

Iteration 06 与 07 的前置 Task 独立推进。I08 联合增量不等待 I06 全量核验或 PR #15 合并。只有新事实获登记且版本有效，才返回可信结果。USDT0 研究可按 CC-03 独立推进。[USDT0 要求](../../requirements.md#cross-chain)

## Task

以下每项是独立评审单元。实施后在相应计划记录实际版本、PR、验证结果与限制。

| Task | 依赖与工作范围 | 完成证据 |
|---|---|---|
| **I06-T01 · CFX 受限回填测量** | Phase 1 基线。完成窗口、端点、隔离库和预算预检后直接运行已授权的限界实验。 | 测量同步与独立对账、数据库、Checkpoint、核验准备、真实 HTTP 和实际 SQL 计划，给出 7 天估算、误差来源、瓶颈、扩窗建议与下一步核验自动化方案。 |
| I06-T02 · CFX 分段核验自动化 | 依赖 T01 成本与对账差异。按审批范围跑最小按需路径，生成差异报告并接入版本化登记。 | 同一输入可重放。成功、差异、越界、版本变化和重放分别验证，后四种场景保持正确的登记及可用性状态。对应 P2-AC-04。 |
| I06-T03 · CFX 七天回填与实际可信覆盖 | 按已冻结共同窗、256/64 参数和已批准预算回填并独立核验。按 12 月 11 日修订条件收尾，不重跑。 | 保留索引和登记证据、按实际可信范围验收、验证缺口和实际成本。对应 P2-AC-01、05 的 CFX 部分。 |
| I07-T01 · Meson 历史证据盘点 | 可与 I06-T01 并行。校验完整包与固定 Go 提交，复算常规入出、精简向量和 A0 反例。 | 输出历史 Implementation、ABI、映射、样本及其适用区间和取证缺口，给出可复跑的固定回归基线。 |
| I07-T02 · eSpace 契约及首发资产取证 | 基于 T01，使用 `https://evm.confluxrpc.com` 有界验证采集及窗内历史状态。 | 优先试原生 `eth_getLogs`，以实际契约和成本选择主路径。核实 PoD 双向活动、代理、资产映射和换算规则的生效范围，提出资产与共有 7 天 UTC 验收窗确认建议。 |
| I07-T03 · Meson 索引与业务核验 | 可先实施两种完成事件解码与固定回归。首发流冻结边界、持久化事实和运行验证使用 T02 确认的证据。 | Go、TS 与独立复算的固定回归通过。核对真实小窗、未知映射或单位、同编码不同事件、恢复和重放。对应 P2-AC-02 的 Meson 部分。 |
| I07-T04 · Meson 核验发布与 HTTP | 依赖 T03 和冻结的共有 7 天 UTC 窗口。分段回填、核验及登记，交付概览与 OpenAPI。 | 完成首发资产 7 天可信覆盖，记录实际成本。真实 HTTP 核对入出向、对手链合计、编码毛额、缺口和样本。对应 P2-AC-01、05、06 的 Meson 部分。 |
| I08-T01 · 两流持续运行与恢复 | 依赖两流可运行候选、可核对的联合快照及批准的预算，不要求历史缺口先补齐。 | 真实增量、断点恢复与重放证据、跨日逻辑及实际成本。两个真实 UTC 日切未执行，移交发布验收。对应 P2-AC-03、05。 |
| I08-T02 · 真实 HTTP MVP 验收 | 依赖 T01 和对应候选版本的固定回归与独立对账。 | 提供从启动到清理的短指南、OpenAPI 示例及实际请求和样本证据。汇总 P2-AC-01–06 的结果和遗留项，交人工验收。 |

I08-T01 准备证据：[CFX 两次 RPC 停机诊断、生产日志与联合候选处置](iterations/08-mvp-acceptance/cfx-rpc-incidents.md) · [Draft PR #20](https://github.com/wanliqun/conflux-chain-analytics/pull/20)。此项不改变 I06-T03 的冻结版本，也不代表联合观测已开始。

## Phase 1 可复用资产

| 工程资产 | 在 Phase 2 的用法 |
|---|---|
| [PostgreSQL 迁移、Compose 和权限基线](../01-foundation-vertical-slice/iterations/02-engineering-foundation/acceptance.md) | 复用隔离库、部署和只读角色模式，单独验证新表及核验登记权限。 |
| [CFX 分页、冻结和恢复](../01-foundation-vertical-slice/iterations/03-cfx-indexing/design.md) · [受限 RPC 计量器](../../../test/meter-cfx-mainnet.mjs) | 沿用 CFX 路径。计量器现有约束针对单批固定范围，按获准实验范围使用或做最小适配。Meson 用相同事务与恢复模式，其分页契约单独取证。 |
| [独立 Core 对账脚本](../01-foundation-vertical-slice/iterations/05-vertical-slice-acceptance/reconcile.py) · [UTC 覆盖规则](../../research/crossspace-cfx/utc-coverage.md) · [CFX 核验命令](../../../src/analytics/review-cfx.ts) | 复用独立复算、原始归档、边界与事实版本校验。Phase 1 的人工批准和已登记范围仍按原对象追溯。 |
| [固定基线三方复算](../01-foundation-vertical-slice/iterations/05-vertical-slice-acceptance/plan.md#固定版本与输入) · [真实 HTTP 和恢复证据](../01-foundation-vertical-slice/iterations/05-vertical-slice-acceptance/acceptance.md) | 将原 CFX 查询和受控故障作为回归；区分已测的短期增量与尚未执行的长期日切。 |

## 实际进度

- **I06-T01 人工验收通过。** 两个 256-epoch 样本完成索引、独立对账及性能测量。PR #11 已由人工合入 `main`（`a23d76b`）。[实验及验收](iterations/06-cfx-scale/i06-t01.md) · [PR #11](https://github.com/wanliqun/conflux-chain-analytics/pull/11)
- **I07-T01 历史回归通过。** 原提交 `26ea422` 保留在独立工作树历史。包含历史证据的 PR #12 已由人工合入 `main`（`19ac07d`）。[PR #12](https://github.com/wanliqun/conflux-chain-analytics/pull/12)
- **I06-T02 人工验收通过。** 单段独立对账及程序登记、v1/v2 兼容和失效回归已验收。PR #13 已由人工合入 `main`（`fd5fea0`）。[实测及复跑](iterations/06-cfx-scale/i06-t02.md) · [PR #13](https://github.com/wanliqun/conflux-chain-analytics/pull/13)
- **I06-T03 按修订范围交付。** 七天 706 批已索引；独立核验超时前完成 331 段，既有登记全部补入联合库。未核验的历史尾部不发可信指标。[停点及成本](iterations/06-cfx-scale/i06-t03.md#修订范围的最终验收) · [PR #15](https://github.com/wanliqun/conflux-chain-analytics/pull/15)
- **I07-T02 Archive 人工验收通过。** `4593851` 完成目标高度 Archive 实测，原内部节点取证保留。PoD、原生 `eth_getLogs` 和共享窗口获得人工确认，证据随 PR #12 合入。
- **I07-T03 固定七天业务交付已获人工原则验收。** Decoder `2279b2e` 与索引 `26bd5cd` 交付原生 RPC、独立 Checkpoint 和原子写入。首段 8,000 块取得 9 条完成事件，其中 6 条 PoD，独立业务复算无差异。隔离库回滚、恢复、幂等及越权拒绝检查通过。[Decoder PR #14](https://github.com/wanliqun/conflux-chain-analytics/pull/14) · [Indexer PR #16](https://github.com/wanliqun/conflux-chain-analytics/pull/16)
- **I07-T04 固定七天业务交付已获人工原则验收。** `bbc3b32` 在隔离库登记共同窗全部 23 段，核对 209 条完成事件（155 条 PoD），未发现未知资产或金额。入向 56 笔，编码毛额 2,409,443.59825 PoD；出向 99 笔，2,521,224.335716 PoD。真实 HTTP 全窗 `complete`，并发 4 为 40/40、p95 11.75 ms。累计 1,144 次 RPC，三次超时均按原 Checkpoint 恢复，空库重放一致。数据源为同一 Archive，独立的是业务复算。[成果与证据 PR #17](https://github.com/wanliqun/conflux-chain-analytics/pull/17)
- **I08-T01 按修订范围交付。** `2d1540f` 包含已人工合并的 #18、#19、#20。两流从一致快照出发，真实增量已登记，主网上的长时间任务已停止。真实日切未发生。恢复和版本重放证据见[验收报告](acceptance.md#逐项结果)。
- **I08-T02 人工验收通过。** 2026-12-11，用户确认按修订范围验收通过。两路真实 HTTP、OpenAPI、事实和样本核对、缺口、零活动和错误响应验证完成。[最终交付 PR #21](https://github.com/wanliqun/conflux-chain-analytics/pull/21) 待人工合并，未启动 Phase 3。[运行指南](iterations/08-mvp-acceptance/runbook.md) · [验收报告](acceptance.md)

## 执行授权与后续决策

1. **首批执行。** 2026-12-10 人工评审通过并授权 **I06-T01** 与 **I07-T01**。CFX 在预检条件满足后直接执行限界实验，交付止于 I06-T01 成果评审。Meson 使用独立 Worktree 和 Codex 聊天离线复核。7 天回填、扩大真实核验登记权限及后续 Task 另行授权。
2. **Meson 首发资产与数据源。** 冻结 PoD、公共 eSpace Archive Endpoint、原生 `eth_getLogs` 及 8,000 blocks 初始范围。按事件位置核实所有获得的本地索引及历史证据，再归入 PoD。缺证按实际指标披露。[A-06](../../decisions.md#a-06-可信主网数据源与业务核验)
3. **核验授权和阶段验收。** 根据实测批准核验规则、数据源、可运行范围及登记写入权限。提前确定可持续运行的验收环境与 HTTP 实验预算。记录真实成本和所有未验证项后，由人工验收 MVP。生产端点、访问策略及运行预算按发布待办单独确认。[Phase 1 发布待办](../01-foundation-vertical-slice/acceptance.md#目标环境发布验收)

2026-12-10，项目用户批准两流执行共同 7 天回填、复算和隔离登记。CFX 的公共／独立 RPC 上限为 14,000／25,000，墙钟 14 小时。Meson 建议总上限 3,000。两流各自串行、保守限速并协调共享限流。授权覆盖恢复及 I08 所需两次 UTC 日切的提前观测，止于 MVP 运行验收准备。生产写入或发布需要单独授权。[CFX 限界预检](iterations/06-cfx-scale/i06-window.md#预检与预算) · [Meson 取证预算和证据](https://github.com/wanliqun/conflux-chain-analytics/pull/12)

2026-12-10，项目用户原则验收 I07-T03 和 I07-T04 的固定七天业务交付；授权提前准备 I08 持续运行及联合环境。I06-T03 保持现有版本、数据库和窗口授权。新增持续运行不能用固定七天预算自动覆盖新的位置和时间；如需新增预算，先提交范围、数量、速率和停止条件。不得把固定窗口回放作为真实日切证据。

2026-12-10，项目用户确认 PR #18 隔离技术验收通过，批准 I08 双流联合验收；CFX 七天任务授权不变。Meson 联合验收含追赶上限为 52 小时／8,000 次真实 RPC，分段 256／128 块、轮询 120 秒、请求起点至少间隔 1,050 ms，唯一 eSpace Archive、禁止批量。重启不清零；429 或 `-32005` 停受影响流，不无条件再起。CFX 增量预算需按 I06-T03 实测和实际追赶量提出。两流都追上才记录正式观测开始，完成两个连续真实 UTC 午夜后直接整理 I08-T02 验收证据，止于人工整体验收，不发布生产。

2026-12-11，用户解除 I06 全量历史核验和 I08 启动的串行依赖，并批准 I08：CFX 公共 22,000 次／256 MiB，独立 Core 12,000 次／192 MiB，绝对截止 `2026-12-13T03:00Z`；Meson 保持 8,000 次／52 小时。两流启动，独立 Core 等 I06 释放同一请求槽后接棒；历史登记凭 Data Version 补入，不重新下载。

同日，用户为优先完成 Q4 业务交付，正式调整阶段关闭条件，终止长时主网验收。保留实际覆盖、预算账本及 Checkpoint，不重跑或扩大资源。原连续七天全量核验和两个真实 UTC 日切没有完成，不按原条件标记通过。最终人工验收和合并后，按 Roadmap 进入 Phase 3。常规业务复算、历史完整性检查、第二来源抽样与全量对账的区分保留为后续核验策略事项。[范围调整](../../decisions.md#phase-2-阶段关闭范围调整)
