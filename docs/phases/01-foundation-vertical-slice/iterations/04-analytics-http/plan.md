# Iteration 04 · Analytics & HTTP API Plan

从 PR #7 已验收提交 `9de9092` 派生独立分支。[Spec](spec.md) · [Design](design.md) · [Iteration 03 PR](https://github.com/wanliqun/conflux-chain-analytics/pull/7)

| Task | 范围 | 验证 |
|---|---|---|
| I04-T01 · Trusted CFX Analytics | 无 HTTP 依赖的单快照服务，实测核验范围及手动登记边界。 | 隔离 PostgreSQL 验证固定主网事实、超 78 位金额、日与半开窗、空窗、缺口、证据及读一致性。 |
| I04-T02 · HTTP & OpenAPI | GET 概览、参数及权限、OpenAPI 和调用示例。依赖 I04-T01。 | 启动实际 HTTP 验证结构化业务结果与错误契约。 |

I04-T01 已完成实现和隔离验证，提交为 `6922198`，Draft PR 为 [#8](https://github.com/wanliqun/conflux-chain-analytics/pull/8)，以 PR #7 的 `codex/iteration-03` 为基线堆叠，等待成果评审。I04-T02 保持待开发，不在本次提交中实现。

## I04-T01 执行结果

实现 `CfxAnalyticsService` 及受控核验登记。服务独立于 HTTP Framework，在一个 PostgreSQL `REPEATABLE READ READ ONLY` 快照内读取事实、Checkpoint、解析状态和 Verified Time Coverage。查询时从请求范围内的已解析事实派生 Observed Time Range，不增加冗余持久化字段。

完成内容包括精确 `numeric` 聚合和 JavaScript `bigint` 展示、双向 CFX 金额与次数、向 eSpace 的有符号净量、UTC 日趋势、同范围交易证据、complete／partial／unavailable 结果语义、Freshness 与历史覆盖分离，以及最小受控核验准备和登记。核验记录绑定实际扫描、边界证据、解析状态和数据版本。Indexer 只能写入冲突记录或撤销 verified 记录，HTTP 保持只读。

### 验证证据

以下命令均在隔离 Docker Compose 项目中运行，环境为 Node 24.23.0、PostgreSQL 17.12，脚本退出时清理容器和数据库卷。

```sh
TMPDIR=/private/tmp bash test/verify-cfx-analytics.sh
TMPDIR=/private/tmp bash test/verify-cfx-store.sh
TMPDIR=/private/tmp bash test/verify-cfx-indexer.sh
TMPDIR=/private/tmp CCA_DB_VERIFY_PORT=19380 bash test/verify-db-roles.sh
```

- I04-T01 专项测试 7 项全部通过，覆盖固定 I01/I03 事实、负净量、pivot UTC 日、最大 uint256、超过 78 位聚合、半开时间窗、相同时间戳、空窗、非连续缺口、核验撤销、受控登记、快照一致性及 Indexer 停止后的历史读取。
- I03 持久化回归 8 项、Indexer 进程与恢复回归 16 项、数据库角色与断库回归全部通过。迁移重复执行无待迁移项。
- 核验记录使用 `test-only: isolated PostgreSQL fixture` 等测试引用，仅证明隔离测试中的登记与查询边界，不构成真实主网独立核验结果。

### 完成条件与遗留事项

- 已满足 I04-T01 的代码、精确计算、覆盖状态、证据引用、权限边界和回归验证要求。
- 生产 Confura 部署契约和团队内部 Core Fullnode 独立对账仍是发布条件。I01-AC-01、I01-AC-02、I01-AC-04 不因本 Task 的同源固定夹具或隔离测试而改变状态。
- I04-T02 依赖本 Task 的评审结果，后续再接入只读 HTTP、OpenAPI 和调用示例。
