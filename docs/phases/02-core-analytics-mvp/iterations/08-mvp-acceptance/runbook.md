# Phase 2 MVP · 最小查询与交接指南

本指南只读取已停止的隔离验收数据。**不要启动 Indexer 或初始化新预算。** [Acceptance Report](../../acceptance.md) 记录实际窗口、候选镜像、快照和证据摘要。

## 启动与查询

1. 原环境保留 `cca-i08-joint-postgres`、持久卷 `cca-i08-joint-pgdata` 和内部 Docker 网络 `cca-i08-joint`。使用现有隔离 HTTP 角色，不用 migrator 替代它。如果查询容器已停，只启动 `docker start cca-i08-joint-http`，并核对镜像与报告一致。不得对外暴露 PostgreSQL 或复用生产凭据。
2. 在实际 HTTP 容器里读取 `/readyz` 和 `/openapi.json`；OpenAPI 以运行实例为准。下面的 `path` 参数可以替换为任意一个示例。环境有回环转发时，也可在同一隔离环境使用 `curl`。

   ```sh
   docker exec cca-i08-joint-http node -e 'fetch("http://127.0.0.1:3000" + process.argv[1], {signal: AbortSignal.timeout(5000)}).then(async r => { console.log(r.status); console.log(await r.text()); if (!r.ok) process.exitCode = 1; })' '/readyz'
   ```

3. 用下表的路径核对业务响应。检查 `requested`、实际覆盖及缺口、`verification` 的版本、`resolution` 和 `freshness`；不把最新核验截止当成连续覆盖。CFX 金额使用 Drip（18 位）；PoD 为编码毛额（6 位），不代表用户扣费后的净到账。

| OpenAPI 查询示例（`GET`） | 预期 |
|---|---|
| `/openapi.json` | 含两路 summary 的参数及 200、400、503 响应形状。 |
| `/v1/cross-space/cfx/summary?from=2026-12-03T00:00:00Z&to=2026-12-10T00:00:00Z` | HTTP 200、`partial`；仅统计有效前缀，有 UTC 日桶及交易样本。 |
| `/v1/cross-chain/meson/summary?from=2026-12-03T00:00:00Z&to=2026-12-10T00:00:00Z` | HTTP 200、`complete`；PoD 56 入、99 出，返回分链汇总。 |
| 两路 summary 使用 `?from=2026-12-10T00:00:00Z&to=2026-12-11T08:53:08Z` | HTTP 200、`complete`；结果为真实增量见证，不等于继续同步。 |
| CFX summary 使用 `?from=2026-12-05T22:49:17Z&to=2026-12-10T00:00:00Z` | HTTP 200、`unavailable`、`metrics: null`，而不是零。 |
| 两路 summary 使用 `?from=2026-12-10T00:00:52Z&to=2026-12-10T00:00:53Z` | HTTP 200、`complete`，已核验零活动。 |

## 快照与停止

- 优先保留原库、验收镜像、冻结卷和账本。另有 `joint-final.dump`（含 schema 与数据，不含角色密码及 ACL）。只向新建隔离 PostgreSQL 17 空库恢复；先建 RLS 引用的 `analytics_indexer`、`analytics_http`、`analytics_migrator` 和 `analytics_meson_verifier` 角色（可先设 `NOLOGIN`）。执行 `pg_restore --exit-on-error --no-owner --no-acl`，核对摘要、登记数和 Checkpoint。恢复角色权限按迁移及验收预检重新授予，不能从该快照推断 ACL 已恢复。
- 重现查询时使用与候选一致的镜像及 `DATABASE_URL` 只读角色；仅连接内部网络并运行 `node dist/src/http.js`。若需要恢复注册权限测试，沿用 [Meson 隔离角色配置](../07-meson-single-asset/i08-meson-budget.md)；不得以发布名义连接生产库。
- 查询结束可执行 `docker stop cca-i08-joint-http`。临时恢复容器在核对后可删除；保留正式验收数据卷、账本和快照。任何未来主网运行须另行授权，不能沿用此轮已结束的预算。
