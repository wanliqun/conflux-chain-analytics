# Iteration 03 · CFX Indexing Design

## 已确认设计

Decoder 以规范 topic 和完整 ABI 载荷判定事件类型。未知 topic 留在原始层，已知 topic 的载荷冲突进入核验记录。事件身份使用交易哈希、规范日志位置和空间，不使用 `transactionIndex`。正金额 `Call` 与 `Withdraw` 写入 CS-01 事实，`Create` 和 `Outcome` 只保留原始事件及解码结果。

Core 业务时间从 epoch pivot 读取。ScanLogs 返回 pivot 时直接复用，否则按不同 epoch 补采并在页处理范围内复用。最终化边界使用 `latest_finalized`，分页使用响应 cursor，空页耗尽。实际生产端点选择后重新核对链身份和字段契约。

## 任务边界

先完成离线 Decoder 和回归，再实现 RPC 读取与时间补采，之后落地迁移、原子页提交和恢复。每项任务保持独立测试和提交。

## 风险

公共端点是候选开发基线。生产部署和内部独立来源未确认，影响发布证据。Pivot 补采成本在实现时测量。
