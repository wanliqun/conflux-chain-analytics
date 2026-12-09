# Phase 1 Plan

**规划原则上通过评审 · Iteration 01 进行中** · [Phase 1](phase.md) · [验收条件](spec.md#阶段验收)

先做专项验证。工程基础在单独获授权后可与取证交错进行，其迁移和运行入口不依赖具体完成证据。CFX 生产索引依赖已复核的取证结论。HTTP 的契约和固定输入试验可在索引期间推进，完整业务交付依赖实际落库事实和核验记录。

| Iteration | 目标 | 主要依赖 | 退出条件 |
|---|---|---|---|
| 01 · Protocol & Data Source Validation | 确定完成证据、扫描与恢复契约、核验路径。 | 已评审口径和旧资料。实时取证需要确认目标端点及可用的独立来源。 | 可复现证据和实施约束满足[本轮验收](iterations/01-protocol-data-source-validation/spec.md#迭代验收)，口径冲突已处理。 |
| 02 · Engineering Foundation | 建立可从干净工作区运行的最小工程。 | AD-01、AD-07。 | 依赖可锁定安装，构建、测试、迁移、Compose 与进程入口可复验。 |
| 03 · CFX Indexing | finalized 小窗口可幂等地索引到 PostgreSQL。 | Iteration 01、02。 | 规范事件、完成事实、待解析与原子 Checkpoint 可查。单活、中断、重放和异常重扫通过隔离验证。 |
| 04 · Analytics & HTTP API | 交付 CFX 概览、数据质量、真实证据引用及 OpenAPI。 | Iteration 02 支撑接口，Iteration 03 提供整合所需的事实与核验记录。 | 核对精确聚合和业务状态，实际 HTTP 请求可以定位已落库样本。 |
| 05 · Vertical Slice Acceptance | 验证跨迭代业务闭环，形成可复查的交付证据。 | Iteration 03、04 和可用的主网独立来源。 | [P1-AC-01–04](spec.md#阶段验收)逐项验证并由人工验收。 |

## 后续交付单元

首个 Iteration 按[独立执行计划](iterations/01-protocol-data-source-validation/plan.md)推进。以下是后续 Task 和 PR 的建议边界。启动每轮时再依据前序证据细化 Spec、Design 和 Plan。表中各行可单独评审，实际 PR 遵循项目 Git 授权。

| Task | 范围与依赖 | 验证及完成条件 |
|---|---|---|
| I02-T01 · 最小工程闭环 | Node.js、TypeScript strict/ESM、依赖锁、构建及测试、最小 HTTP 和 Indexer 入口、隔离 PostgreSQL 17、版本化迁移和 Compose。 | 干净工作区可构建，单元测试通过，Compose 可启动并重复运行迁移。 |
| I02-T02 · 运行账号权限验证 | 依赖 I02-T01。区分迁移、索引、HTTP 查询的最小权限。 | PostgreSQL 验证 HTTP 可读且写入被拒，索引按约定权限连接。 |
| I03-T01 · 规范日志与 CFX 解码 | 依赖迭代 01、02。落地冻结范围、页读取、必要字段补证及每条候选的事实或待解析结果。 | 用捕获页与固定场景测试短页、满末页、空页、游标续接、字段异常及成功和失败操作，输出与已复核契约一致。 |
| I03-T02 · 原子索引与单活恢复 | 依赖 I03-T01。提交原始证据、事实、待解析、Checkpoint 和完成范围，支持单活、幂等和限定重扫。 | 隔离 PostgreSQL 验证双启动、持锁连接失效、提交前后中断、重复投递、冲突与核验撤销，事实和最终进度与预期一致。 |
| I04-T01 · 可信 CFX 查询 | 依赖 I03-T02 的持久化契约。按需登记已复核范围，按快照计算 CFX 概览和可用性。 | 对照独立复算，验证最大单笔、超 78 位合计、负净量、UTC 日、零值／缺口及一致读，结果与范围记录相符。 |
| I04-T02 · HTTP 契约及示例 | 依赖 I04-T01。交付只读路由、OpenAPI、样本引用、调用示例和最小健康检查。 | 运行路由、OpenAPI 导出和真实 HTTP 冒烟，核对业务状态、错误、权限与只读边界。 |
| I05-T01 · 固定回归与首发对账 | 依赖 Iteration 03、04。运行三方固定回归并对整个拟发布主网窄窗独立对账，登记核验并真实调用。 | 汇总 P1-AC-01–03 的结果及差异。必需证据齐全，经人工复核后可作为候选。 |
| I05-T02 · 增量与恢复验收 | 依赖 I05-T01。对照后续主网数据、HTTP 覆盖推进和隔离故障恢复，提交阶段验收记录。 | P1-AC-04 完成，复核 P1-AC-01–03 对候选版本仍有效，提交可复现证据和实际限制供人工验收。 |

## 当前进度

Iteration 01 研究成果已于 2026-12-09 有条件验收。工程基础与 UTC Coverage 专项交错推进，内部 Core Fullnode 访问并行跟踪。Phase 1 验收项均未执行。[Iteration 01 整体验收报告](iterations/01-protocol-data-source-validation/acceptance.md)

[Current](../../current.md) · [Workflow 的 Task 和 PR 约定](../../workflow.md#5-task-与-pr)
