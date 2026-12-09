# Iteration 02 · Engineering Foundation

**2026-12-09 · I02-T01 阶段性验收通过，I02-T02 技术验证通过**

交付可重复的本地开发闭环。沿用 AD-01 与 AD-07 的 Node.js 24 LTS、TypeScript strict/ESM、Fastify 5、PostgreSQL 17、`pg` 和版本化迁移。先完成可运行骨架，再核对最小权限。2026-12-09 用户授权实施首个工程任务并提交独立 commit。[Product Architecture](../../../../architecture.md) · [Phase 1 Plan](../../plan.md)

| Task | 范围与验收 | 状态 |
|---|---|---|
| I02-T01 · 最小工程闭环 | 锁定 Node 24 和 npm 依赖，编译运行 HTTP 和 Indexer 两个入口。使用单镜像及 Compose 启动 PostgreSQL 17，从空库应用版本化迁移并验证重跑。HTTP 分别报告进程存活及数据库可读。 | 用户阶段性验收通过 |
| I02-T02 · 运行账号权限验证 | 建立 Migrator、Indexer、HTTP 三类账号。用真实 PostgreSQL 验证显式对象授权、DDL 隔离、迁移重跑及断库行为。 | 技术验证通过，待整体验收 |

Iteration 02 交付分支基于 PR #5 合入后的 `main`。T02 实现与验证记录见提交 `64605ea`。[草稿 PR #6](https://github.com/wanliqun/conflux-chain-analytics/pull/6)

## I02-T01 验证

- Node 24.23.0 容器内执行 `npm ci`、strict `tsc` 和 `node:test`。两个 Fastify 用例通过。
- 隔离 Compose 中 PostgreSQL 17.12 启动。迁移创建一个空的 `analytics` schema 和一条 `pgmigrations` 记录，重跑返回 `No migrations to run!`。两个进程均启动，Indexer 日志报告已建立数据库连接。
- 实际 HTTP `/healthz` 和 `/readyz` 返回 200。停止 PostgreSQL 后，`/readyz` 返回 503，`/healthz` 仍返回 200。测试容器和测试卷已清理。

## I02-T02 验证

用户确认 T01 阶段性验收通过，授权 T02 实现、验证、独立 commit 和 Iteration 02 PR。Compose 先用独立的本地管理员步骤配置三类普通角色。Migration 为对象显式授予权限，私有表、函数和迁移历史保留在各自边界内。实际权限、迁移对象和进程状态见[整体验收报告](acceptance.md)。

## 并行事项

- **UTC Coverage。** 物理块时间缺少可信后缀下界，pivot 时间具有可证的 finalized 边界规则，但需要人工确认业务口径变化。[UTC 专项报告](../../../../research/crossspace-cfx/utc-coverage.md)
- **目标 Confura。** Indexer 相关实现前确认部署和核心分页契约。
- **独立 Core Fullnode。** 团队内部只读权限为外部待办。取得后复用 T04 的固定窗和预期，可信数据发布前完成对账。[验收条件与解决时机](../01-protocol-data-source-validation/acceptance.md#验收条件与最晚解决时机)
