# Iteration 02 整体验收报告

**2026-12-09 · 技术验证通过，待用户整体验收** · [Plan](plan.md)

PR #5 已合入 `origin/main`，合并点为 `6d49e00`。Iteration 02 交付分支从该合并点创建，仅带入原本地分支的 UTC 研究与 T01 工程基础，再追加 T02。T01 已通过用户阶段性验收。

## 实际验证

在本地隔离 Docker Compose 环境运行 PostgreSQL 17.12 和 Node.js 24.23.0。复跑命令如下，脚本使用临时项目和测试库卷。

```sh
TMPDIR=/private/tmp CCA_DB_VERIFY_PORT=19380 bash test/verify-db-roles.sh
```

| 验收项 | 状态 | 证据 |
|---|---|---|
| I02-T01 工具链及 Compose | 通过 | 镜像构建执行 `npm ci`、strict `tsc` 和两项 Fastify 测试。Compose 启动 PostgreSQL、迁移、HTTP 和 Indexer。 |
| 三角色及权限属性 | 通过 | 三个连接账号均无 Superuser、CREATEROLE、CREATEDB、REPLICATION、BYPASSRLS 或角色成员关系。管理员身份仅用于本地角色与命名空间初始化。 |
| HTTP 只读、Indexer 写入及 DDL 隔离 | 通过 | HTTP 读取 Migrator 和 Indexer 写入值。Indexer 验证了 INSERT、UPDATE、DELETE、序列和 advisory lock。共 22 次禁止操作均返回 SQLSTATE `42501`，含 HTTP 写入和序列、运行角色 DDL 和临时表、私有表和函数、迁移历史、创建角色及提权。 |
| 后续 Migration 权限 | 通过 | 临时 migration 实际以 `analytics_migrator` 执行。共享表通过显式对象授权对 HTTP 开放 SELECT，对 Indexer 开放指定 DML 及序列用权。私有表和函数对两运行角色均拒绝访问。重跑返回 `No migrations to run!`，回滚删除测试对象。另用 T01 旧账本结构验证转移时保留历史 ID、名称和执行时间，重复 provisioning 后迁移仍无待执行项。 |
| 运行身份和断库 | 通过 | `pg_stat_activity` 观察到 `cca-http` 使用 `analytics_http`，`cca-indexer` 使用 `analytics_indexer`。服务正常时两探针为 200。停库后 HTTP `/readyz` 为 503，`/healthz` 仍为 200，Indexer 退出码为 1，Migrator 返回失败。测试卷和容器已清理。 |

应用只使用显式授予的对象权限。每个后续 migration 的验收应包含其新增对象的预期读写和拒绝用例。Migrator 拥有 `analytics` 与私有迁移命名空间，业务 DDL 限于被配置的命名空间。当前账户凭据为本地 Compose 测试值。部署目标须注入环境专有凭据。[PostgreSQL 权限](https://www.postgresql.org/docs/17/ddl-priv.html) · [默认权限](https://www.postgresql.org/docs/17/sql-alterdefaultprivileges.html)

## Iteration 03 启动前待确认

- **目标 Confura 和 ScanLogs。** 登记实际交付端点、部署标识及 Core 网络身份。使用同一固定 finalized 区间复验请求格式、日志字段和位置、游标重放、错误行为、短页和满末页终止条件。公共端点的 T02 证据可复用为预期，目标部署需实际核对。
- **UTC Coverage。** 物理时间须证明未扫描前缀和后缀的事件不会落入查询窗，当前缺少可信的物理时间完整边界。Pivot 时间可用非递减的 finalized pivot 序列推导半开窗，但会改变部分非 pivot 事件的时间归属。由产品确认时间方案和覆盖契约后，再冻结数据模型和查询覆盖规则。[UTC 专项报告](../../../../research/crossspace-cfx/utc-coverage.md)
- **独立 Core 核验。** 团队内部 Core Fullnode 只读权限继续并行跟踪。取得后复用 T04 固定窗口和预期，可信数据发布前完成对账。
