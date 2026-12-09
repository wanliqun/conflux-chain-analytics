# Iteration 04 · Analytics & HTTP API Spec

通过 CFX Analytics Service 查询 Core 主网原生 CrossSpaceCall 的双向金额、次数、向 eSpace 的有符号净量、UTC 日及可追溯交易引用。[Phase 1 Spec](../../spec.md) · [AD-05、AD-06](../../../../architecture.md#ad-05-analytics-architecture)

1. 保留原请求 UTC 半开区间。完整核验证据返回 complete，仅部分区间核验返回 partial 并披露有效分段、缺口和原因。没有有效分段返回 unavailable，指标为空。
2. 金额、次数、日趋势及证据使用同一核验范围与数据库快照。存在有效空区间时可返回零。金额使用精确 Drip 字符串和十进制展示量。
3. Observed Time Range 查询时从所请求范围内已解析事实取 MIN/MAX。Chain Checkpoint 和 Verified Time Coverage 各自提供扫描截止和覆盖证据。
4. I04-T02 将服务接入只读 HTTP，交付 OpenAPI 和调用示例。I04-T01 的隔离核验记录用于测试，主网可信发布仍依赖独立对账。
