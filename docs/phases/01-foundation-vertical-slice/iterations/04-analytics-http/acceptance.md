# Iteration 04 · Analytics & HTTP API 整体验收

**2026-12-10 · 用户确认 Iteration 04 整体验收通过** · [Spec](spec.md) · [Design](design.md) · [Plan](plan.md) · [PR #8](https://github.com/wanliqun/conflux-chain-analytics/pull/8)

人工验收覆盖核心 CFX 查询、最终 HTTP/OpenAPI 契约、流级 Freshness 与数据库故障边界。验收候选为 `bc0292f`。PR #8 已由人工合入 `main`，合并提交 `e83ecbb`。

## 交付结果

I04-T01 提供独立于 HTTP Framework 的可信 CFX Analytics Service。I04-T02 提供 Fastify 只读路由 `GET /v1/cross-space/cfx/summary`、OpenAPI 3.0 文档 `/openapi.json`、稳定 operationId `getCrossSpaceCfxSummary`、错误响应及调用示例。统计只消费已核验有效区间内的正金额 `Call` 和 `Withdraw`，`Create` 不生成业务事实，Core Event Timestamp 使用 Epoch Pivot Timestamp。

Resolution 表达可映射 unresolved epoch 和未知状态。Freshness 的索引与核验截止及延迟描述整个 CFX 流，核验截止可跨越历史缺口。有效区间、缺口及 Observed Time Range 描述当前请求。

## HTTP 示例

```sh
curl 'http://127.0.0.1:3000/v1/cross-space/cfx/summary?from=2026-12-08T07:56:01Z&to=2026-12-08T08:00:49Z'
curl 'http://127.0.0.1:3000/openapi.json'
```

固定窗的实际 HTTP 集成请求返回 200。响应关键字段如下，完整 JSON 由测试进程解析并校验。

```json
{
  "status": "complete",
  "metrics": {
    "coreToEspace": {"amount": {"raw": "50000000000000000000", "display": "50", "unit": "Drip", "decimals": 18}, "count": "1"},
    "espaceToCore": {"amount": {"raw": "599999580000000000000", "display": "599.99958", "unit": "Drip", "decimals": 18}, "count": "1"},
    "netToEspace": {"raw": "-549999580000000000000", "display": "-549.99958", "unit": "Drip", "decimals": 18}
  },
  "samples": [{"network": "conflux-mainnet", "space": "core", "event": "Call"}, {"network": "conflux-mainnet", "space": "core", "event": "Withdraw"}]
}
```

实际响应还包含请求区间、Observed Time Range、Coverage、Resolution、Verification、Freshness 和每条样本的交易哈希及链位置。运行时结果以数据库内容和核验状态为准。

## 验证矩阵

| 场景 | 实际结果 |
|---|---|
| 完整核验、双向金额、负净量、UTC 日趋势 | 通过 |
| 已核验零活动和无 epoch 空窗 | 通过 |
| partial、非连续缺口、已同步未核验 | 通过 |
| unresolved 与核验失效 | 通过，Resolution 保留 epoch 或明确 unknown |
| 精确金额、最大 uint256、超过 78 位合计 | 通过 |
| 交易样本与统计范围一致 | 通过 |
| 非法、额外、重复参数、反向时间和超过 30 天 | 实际 HTTP 返回 400，响应通过 Schema 校验 |
| OpenAPI 3.0.3 及实际响应 Schema | Swagger Parser 校验导出规范，Ajv 校验 complete、partial、unavailable、已核验零活动、400 和停库 503 的实际响应。删去交易样本必填字段的反例校验失败。 |
| 流级 Freshness | 同一快照条件下，完整、裁剪、相离的查询返回同样的截止与延迟。最新核验被冲突阻断后回退至更早的有效边界。 |
| 服务端 SQL 超时 | 只读事务设置 2 秒 `statement_timeout`，PostgreSQL 以 `57014` 取消超时语句，事务回滚后连接仍可查询。 |
| Indexer 停止后的历史查询 | 通过 |
| PostgreSQL 不可用、readiness 和 liveness | 通过，业务路由／readiness 为 503，liveness 为 200 |

## 复跑

Node 24.23.0 构建与 18 项测试通过。隔离 PostgreSQL 17.12 上，Analytics 10 项、HTTP 正常与停库共 6 项、存储 8 项、Indexer 16 项及角色权限和故障检查均通过。

```sh
TMPDIR=/private/tmp bash test/verify-cfx-analytics.sh
TMPDIR=/private/tmp CCA_HTTP_VERIFY_PORT=19381 bash test/verify-cfx-http.sh
TMPDIR=/private/tmp bash test/verify-cfx-store.sh
TMPDIR=/private/tmp bash test/verify-cfx-indexer.sh
TMPDIR=/private/tmp CCA_DB_VERIFY_PORT=19380 bash test/verify-db-roles.sh
```

所有核验记录由隔离测试插入，引用带有 `test-only` 前缀，不构成真实主网独立核验结果。生产 Confura 契约、内部 Core Fullnode 独立对账和 I01-AC-01、I01-AC-02、I01-AC-04 仍是发布待办。

## 发布待验收条件

当前接口仅供受控内部网络使用，应用尚无鉴权。数据库连接、单条 SQL 和完整请求各有独立预算。生产访问控制和完整请求预算仍须在目标环境验收。
