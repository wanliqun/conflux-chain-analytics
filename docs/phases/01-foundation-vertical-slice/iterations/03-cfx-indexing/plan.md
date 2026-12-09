# Iteration 03 · CFX Indexing Plan

**2026-12-09 · I03-T01 修正待评审** · [Spec](spec.md) · [Design](design.md)

| Task | 范围 | 验证与完成条件 |
|---|---|---|
| I03-T01 · Strict CFX Decoder | 规范 topic、ABI 解码、正金额筛选、Create 原始保留、严格负例。 | 待评审。回放 I01 主网及 dev 归档，核对双向金额、短 ABI、零值、同交易多次和原始日志留存。 |
| I03-T02 · Finalized RPC and pivot time | Endpoint 配置、链身份、ScanLogs 分页、pivot 补采和时间边界。 | 固定 T04 页、空窗、cursor、finalized 上界、跨午夜和边界测试，记录实际补采次数。 |
| I03-T03 · Persistence and atomic checkpoint | 事件、事实、核验、Checkpoint migration 和幂等约束。 | PostgreSQL 原子页、冲突、重放和恢复测试通过。 |
| I03-T04 · Single-active indexer | advisory lock、页事务、故障恢复和受限重扫。 | 双实例、中断、锁失效和恢复结果与预期一致。 |
| I03-T05 · CFX indexing acceptance | 固定回归、真实同步和可复现故障证据。 | 形成 Iteration 03 验收记录，发布风险保持准确。 |

## I03-T01 执行计划

1. 严格校验 `Call` 和 `Withdraw` 的 indexed 参数与 ABI 载荷，使用 bigint 返回正金额事实。
2. 原始日志中的 `Create` 和 `Outcome` 跳过业务解析。
3. 回放 I01 归档及 ABI 变异用例，使用 Node 24 Docker 构建和测试。

Node 24.23.0 的 Docker 构建通过，6 项测试全部通过，其中 4 项复用 I01 证据和 ABI 变异。本机 Node 26、未安装依赖及 npm DNS 不属于交付环境。
