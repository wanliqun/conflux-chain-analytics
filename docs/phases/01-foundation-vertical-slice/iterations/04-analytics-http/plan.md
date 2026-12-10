# Iteration 04 · Analytics & HTTP API Plan

从 PR #7 已验收提交 `9de9092` 派生。Iteration 03 已合入 `main`，PR #8 以 `main` 为基线。[Spec](spec.md) · [Design](design.md) · [Iteration 03 PR](https://github.com/wanliqun/conflux-chain-analytics/pull/7)

| Task | 范围 | 验证 |
|---|---|---|
| I04-T01 · Trusted CFX Analytics | 无 HTTP 依赖的单快照服务，实测核验范围及手动登记边界。 | 隔离 PostgreSQL 验证固定主网事实、超 78 位金额、日与半开窗、空窗、缺口、证据及读一致性。 |
| I04-T02 · HTTP & OpenAPI | GET 概览、参数及权限、OpenAPI 和调用示例。依赖 I04-T01。 | 启动实际 HTTP 验证结构化业务结果与错误契约。 |

I04-T01 提交为 `6922198`，I04-T02 提交为 `0136f43`，最终契约修正为 `bc0292f`。2026-12-10 用户确认 Iteration 04 整体验收通过。PR #8 已由人工合入 `main`（`e83ecbb`）。[整体验收报告](acceptance.md) · [PR #8](https://github.com/wanliqun/conflux-chain-analytics/pull/8)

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

- I04-T01 专项测试 9 项全部通过，覆盖固定 I01/I03 事实、负净量、pivot UTC 日、最大 uint256、超过 78 位聚合、半开时间窗、相同时间戳、空窗、非连续缺口、核验撤销、Resolution unknown、受控登记、快照一致性及 Indexer 停止后的历史读取。
- I03 持久化回归 8 项、Indexer 进程与恢复回归 16 项、数据库角色与断库回归全部通过。迁移重复执行无待迁移项。
- 核验记录使用 `test-only: isolated PostgreSQL fixture` 等测试引用，仅证明隔离测试中的登记与查询边界，不构成真实主网独立核验结果。

### 完成条件与遗留事项

- 已满足 I04-T01 的代码、精确计算、覆盖状态、证据引用、权限边界和回归验证要求。
- 生产 Confura 部署契约和团队内部 Core Fullnode 独立对账仍是发布条件。I01-AC-01、I01-AC-02、I01-AC-04 不因本 Task 的同源固定夹具或隔离测试而改变状态。
- I04-T02 已在 I04-T01 核心统计验收授权后实现。

## I04-T01 修正与 I04-T02 执行结果

I04-T01 的 Resolution 已与 Verification 解耦。具有可复核链位置范围的核验记录会披露相关 unresolved epoch。没有可映射范围时返回 `unknown: true`，不把未知解释为空。Freshness 分别返回 `indexedThrough`、`indexingLagSeconds`、`verifiedThrough` 和 `verificationLagSeconds`，核验截止为空时保留空值。

I04-T02 已实现 Fastify 只读路由和 `/openapi.json`。路由固定 operationId `getCrossSpaceCfxSummary`，验证 30 天最大跨度、最多 5 条样本、2 秒数据库查询超时、HTTP 400／503 错误映射及 200 业务结果。真实服务启动后以测试数据库账号读取固定事实，Indexer 停止后历史查询仍可用，数据库停止后业务路由和 readiness 返回 503，liveness 保持 200。

### 复跑命令与实际结果

以下命令均在 Node 24.23.0、PostgreSQL 17.12 的隔离 Docker Compose 环境执行，容器和数据库卷由脚本清理。

```sh
TMPDIR=/private/tmp bash test/verify-cfx-analytics.sh
TMPDIR=/private/tmp CCA_HTTP_VERIFY_PORT=19381 bash test/verify-cfx-http.sh
TMPDIR=/private/tmp bash test/verify-cfx-store.sh
TMPDIR=/private/tmp bash test/verify-cfx-indexer.sh
TMPDIR=/private/tmp CCA_DB_VERIFY_PORT=19380 bash test/verify-db-roles.sh
```

- Analytics 回归 9/9 通过。
- HTTP/OpenAPI 集成 4/4 通过，包含完整核验、partial、unavailable、精确金额、日趋势、样本引用、非法参数、跨度限制、OpenAPI 导出、Indexer 停止及数据库故障探针。
- I03 持久化 8/8、Indexer 进程与恢复 16/16、权限与断库回归通过。
- HTTP 测试中的核验引用为 `test-only: HTTP isolated fixture`，仅表示隔离测试证据，不代表真实主网独立核验。
