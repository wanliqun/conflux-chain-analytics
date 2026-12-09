# Iteration 04 · Analytics & HTTP API Spec

通过 CFX Analytics Service 查询 Core 主网原生 CrossSpaceCall 的双向金额、次数、向 eSpace 的有符号净量、UTC 日及可追溯交易引用。[Phase 1 Spec](../../spec.md) · [AD-05、AD-06](../../../../architecture.md#ad-05-analytics-architecture)

1. 保留原请求 UTC 半开区间。完整核验证据返回 `complete`，仅部分区间核验返回 `partial` 并披露有效分段、缺口和原因。没有有效分段返回 `unavailable`，指标为空。合法查询的三种状态均返回 HTTP 200。
2. 金额、次数、日趋势及证据使用同一核验范围与数据库快照。存在有效空区间时可返回零。金额使用精确 Drip 字符串和十进制展示量。CS-01 只统计正金额 `Call` 和 `Withdraw`，`Create` 不参与统计。
3. Observed Time Range 查询时从所请求范围内已解析事实取 MIN/MAX。Resolution 独立披露可映射的待解析 epoch，无法确定时间归属或影响范围时返回 `unknown: true`。Chain Checkpoint 和 Verified Time Coverage 各自提供扫描截止和覆盖证据。
4. Freshness 分别返回 `indexedThrough`、`indexingLagSeconds`、`verifiedThrough` 和 `verificationLagSeconds`。没有有效核验记录时，后两项为空。核验截止不表示此前区间均已完整覆盖，覆盖仍由有效区间表达。
5. I04-T02 通过只读 HTTP 提供 `GET /v1/cross-space/cfx/summary`，交付 OpenAPI 3.0、稳定 operationId 和调用示例。请求跨度初始限制为 30 天，样本最多 5 条，数据库查询超时沿用连接池的 2 秒边界。I04-T01 的隔离核验记录用于测试，主网可信发布仍依赖独立对账。
