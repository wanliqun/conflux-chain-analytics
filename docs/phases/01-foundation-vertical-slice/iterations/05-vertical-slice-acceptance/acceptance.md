# Iteration 05 · Vertical Slice Acceptance

## I05-T01 · 固定窗及真实 HTTP

2026-12-10 人工确认内部 Core 取证路径独立，并授权固定 Data Version `7e0b9c9a6d4465ec2804a8d0cfbb8b48312e67542d7df798329a6e49a367bec3`。在隔离 PostgreSQL 17.12 上重做 `prepare`，得到相同版本，完成 Checkpoint 有效，未解决事件 0。使用本地数据库所有者登记，数据库 `verified` 行保留对账引用、epoch、UTC 和数据版本。[对账报告](core-reconciliation.md) · [原始 HTTP、OpenAPI、回执追溯和登记行](fixed-http-acceptance.json.gz)

| 检查 | 实际结果 |
|---|---|
| 同一请求 `[07:56:01Z,08:00:49Z)` | 登记前 HTTP 200 `unavailable`，`metrics=null`。登记后 HTTP 200 `complete`。正向 50 CFX（1 次），反向 599.99958 CFX（1 次），净向 eSpace −549.99958 CFX。两笔均计入 UTC 2026-12-08，完整有效区间等于请求区间。 |
| 质量与新鲜度 | `resolution.unknown=false`，无待解析 epoch。`indexedThrough` 为 epoch `162118161` 的 `08:00:48Z`，`verifiedThrough` 为 `08:00:49Z`。Observed Time Range 为两笔事实的时间极值。 |
| 两条响应样本 | 交易、区块、块内和交易内日志位置、方向、金额与内部 Core 回执及全 epoch 回执一致。两笔 `outcomeStatus=0x0`。 |
| 边界和错误 | `[07:56:02Z,08:00:48Z)` 为已核验零活动。向左扩一秒为 `partial`，完全向左为 `unavailable`。非法反向区间 400，未接入 Meson 路由 404。停止隔离 PostgreSQL 后业务接口和 readiness 为 503，liveness 为 200。 |
| 契约与访问 | Swagger Parser 校验实际导出的 OpenAPI 3.0.3，Ajv 与格式校验覆盖实测 200（complete、零活动、partial、unavailable）、400、503。HTTP 对宿主机发布在 `127.0.0.1:19382`，容器使用只读 `analytics_http`。目标环境的无权限拒绝仍待验。 |

```sh
curl -fsS 'http://127.0.0.1:19382/v1/cross-space/cfx/summary?from=2026-12-08T07:56:01Z&to=2026-12-08T08:00:49Z'
curl -fsS 'http://127.0.0.1:19382/openapi.json'
```

[固定窗复跑与角色](design.md#执行顺序) · [实测 HTTP 断言](../../../../../test/accept-cfx-phase1-http.mjs)
