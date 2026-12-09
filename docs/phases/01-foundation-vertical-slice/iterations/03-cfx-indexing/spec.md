# Iteration 03 · CFX Indexing Spec

## 目标

在 Iteration 02 运行基线之上，将 finalized Core CrossSpaceCall 日志解码为可追溯的原始事件和 CFX 事实，并保持可恢复的最小索引边界。

## 范围

- 使用配置的 Confura Endpoint 和基础 `cfx_scanLogs`，固定 finalized 数值范围。
- 严格解码 `Call` 与 `Withdraw`，正金额事件写入 CS-01。自然返回的 `Create` 与 `Outcome` 随原始日志保存。
- Core Event Timestamp 使用 epoch Pivot Timestamp，原始 Physical Block Timestamp 继续保存。缺少 pivot 时按不同 epoch 补采并复用。
- 持久化原始日志、业务事实、Checkpoint 和核验记录，为单活、幂等与恢复提供边界。

排除 Outcome 关联、专门 Outcome 扫描、通用协议框架、Token、Meson、USDT0、ShuttleFlow 及完整质量验证框架。

## 验收条件

1. 固定 T04 输入和本地控制证据能重复验证严格 ABI、正金额筛选、Create 原始保留和多事件身份。
2. ScanLogs 仅处理 finalized 范围，页和补采请求可追溯，Endpoint 可配置。
3. Event Timestamp 持久化于业务事实，Chain Checkpoint 与 Verified Time Coverage 独立保存。Observed Time Range 由查询范围内事实的 Event Timestamp MIN/MAX 派生，无有效事实时为空。完整覆盖和新鲜度各自使用核验证据及链上截止点。
4. PostgreSQL 原子提交、规范日志身份幂等和单活恢复通过隔离测试。

## 待验证

生产 Confura 部署契约和内部 Core Fullnode 独立对账继续登记为发布条件，不阻塞使用公共契约的开发。
