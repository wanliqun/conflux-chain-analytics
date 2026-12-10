# Iteration 04 · Analytics & HTTP API Spec

通过 CFX Analytics Service 查询 Core 主网原生 CrossSpaceCall 的双向金额、次数、向 eSpace 的有符号净量、UTC 日及可追溯交易引用。[Phase 1 Spec](../../spec.md) · [AD-05、AD-06](../../../../architecture.md#ad-05-analytics-architecture)

1. 保留原请求 UTC 半开区间。完整核验证据返回 `complete`，仅部分区间核验返回 `partial` 并披露有效分段、缺口和原因。没有有效分段返回 `unavailable`，指标为空。合法查询的三种状态均返回 HTTP 200。
2. 金额、次数、日趋势及证据使用同一核验范围与数据库快照。存在有效空区间时可返回零。金额使用精确 Drip 字符串和十进制展示量。CS-01 只统计正金额 `Call` 和 `Withdraw`，`Create` 不参与统计。
3. Observed Time Range 查询时从所请求范围内已解析事实取 MIN/MAX。Resolution 独立披露可映射的待解析 epoch，无法确定时间归属或影响范围时返回 `unknown: true`。Chain Checkpoint 和 Verified Time Coverage 各自提供扫描截止和覆盖证据。
4. Freshness 的索引和核验截止及延迟描述整个 CFX 流。核验截止取仍有效且未被冲突阻断的核验右边界，无有效核验时为空。请求范围的有效覆盖、缺口和观测时间由各自的字段表达。
5. `GET /v1/cross-space/cfx/summary` 提供 OpenAPI 3.0.3、稳定 operationId 和调用示例。接受单一 `from` 和 `to` 参数，最多 30 天和 5 条样本。受控内部环境承担访问控制，应用层鉴权尚未实现。生产访问控制和完整请求预算待验收。
