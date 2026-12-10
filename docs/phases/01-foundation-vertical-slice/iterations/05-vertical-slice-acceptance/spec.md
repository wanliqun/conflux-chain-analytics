# Iteration 05 · Vertical Slice Acceptance

交付可复查的原生 CFX 闭环。验收沿用 [P1-AC-01–04](../../spec.md#阶段验收) 和 CS-01。

| Task | 验收 |
|---|---|
| I05-T01 · 固定回归与首发独立对账 | 固定版本回放 Go、TS 和协议证据。使用独立 Core 节点核对整个首发 finalized 窗口、UTC 边界和逐事件精确复算。人工复核后登记范围，并从真实 HTTP 样本追溯交易回执。 |
| I05-T02 · 增量与恢复验收 | 在上述窗口之后推进连续范围。核验新增区间前后分别调用 HTTP，并将故障恢复后的事实、精确统计、质量和进度与一次完整扫描对照。 |

发布仍要求生产 Confura 契约复验、内部 Core Fullnode 独立对账及 I01-AC-01、02、04 的原有证据。生产访问控制和请求预算随目标环境验收。

I05-T01 的登记 Gate 要求核对内部 Core 方法的实际路由、原始事件差异和 UTC 锚点，再由人工确认 `prepare` 输出的 Data Version。人工确认前对账和 `prepare` 为只读，verified 登记及登记后的 HTTP 验收待授权。[本轮证据与验收状态](core-reconciliation.md)

2026-12-10 人工批准的固定登记仅覆盖指定 Data Version。I05-T02 的登记授权限定于隔离环境中逐范围独立对账、证明 UTC 边界且 Data Version 匹配的验收数据。[实际登记及范围](acceptance.md)
