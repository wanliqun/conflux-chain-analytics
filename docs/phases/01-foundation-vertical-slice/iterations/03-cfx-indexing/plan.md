# Iteration 03 · CFX Indexing Plan

**2026-12-09 · I03-T01 完成** · [Spec](spec.md) · [Design](design.md)

| Task | 范围 | 验证与完成条件 |
|---|---|---|
| I03-T01 · Strict CFX Decoder | 规范 topic、ABI 解码、正金额筛选、Create 原始保留、严格负例。 | 已完成。容器 Node 24.23.0 构建和 5 项测试通过，提交 `c2b22ef`。固定主网 ABI 与本地证据规则已写入测试，主网独立对账仍属后续发布条件。 |
| I03-T02 · Finalized RPC and pivot time | Endpoint 配置、链身份、ScanLogs 分页、pivot 补采和时间边界。 | 固定 T04 页、空窗、cursor、finalized 上界、跨午夜和边界测试，记录实际补采次数。 |
| I03-T03 · Persistence and atomic checkpoint | 事件、事实、核验、Checkpoint migration 和幂等约束。 | PostgreSQL 原子页、冲突、重放和恢复测试通过。 |
| I03-T04 · Single-active indexer | advisory lock、页事务、故障恢复和受限重扫。 | 双实例、中断、锁失效和恢复结果与预期一致。 |
| I03-T05 · CFX indexing acceptance | 固定回归、真实同步和可复现故障证据。 | 形成 Iteration 03 验收记录，发布风险保持准确。 |

## I03-T01 执行计划

1. 固定四个 topic 和 Core CrossSpace 地址，使用 bigint 解码金额。
2. 严格检查 indexed bytes20、动态 ABI head/tail、Withdraw 长度和 Outcome 布局。
3. 保留原始日志和 Create/Outcome 解码结果，正金额 Call/Withdraw 产生统计候选。
4. 用单元测试覆盖成功、零值、非目标地址、未知 topic、短载荷和非零 padding。
5. 运行 `npm test`，记录提交和下一任务依赖。
