# Iteration 03 · CFX Indexing Design

## 已确认设计

Decoder 仅校验 `Call` 和 `Withdraw` 的 ABI。业务载荷错误留待落库阶段登记原因。事件身份使用交易哈希、规范日志位置和空间，不使用 `transactionIndex`。正金额 `Call` 与 `Withdraw` 写入 CS-01 事实，`Create`、`Outcome` 和其他自然返回的事件直接保留原始日志。

`FinalizedCore.connect` 接收配置的 Endpoint，核对 chain ID、network ID 和创世哈希，再读取数值 `latest_finalized`。基础 `cfx_scanLogs` 使用固定的数值范围、地址、页大小和正向顺序。游标按响应原样续传，并检查递增与末笔日志位置。空页及终点 pivot 复查通过后返回扫描完成。续扫使用原始请求参数和已保存的终点 pivot 哈希。

现有 ScanLogs 的 `blockTimestamp` 是物理块时间，随原始日志保留。扫描客户端读取原始日志和验证链位置。页准备先解码，只有正金额事实需要 epoch pivot。连续页复用上一个事实 epoch 及预取的终点 pivot，耗尽时重新读取终点核对身份。原始日志独立保存物理块时间。UTC 查询按 Unix 秒在 finalized pivot 范围定位两个 lower bound，核对两侧候选、直接前驱和父子哈希。两边相等时闭合的 epoch 范围为空。缺任一边界证据时返回对应状态。UTC 边界与规范事件完整性共同支持后续核验。

JSON-RPC 传输失败及 HTTP 408、429、5xx 最多发起三次相同请求。RPC 错误、无效响应、游标停滞和链身份冲突由调用方处理。

## CFX 持久化

| 表 | 保存内容 |
|---|---|
| `cfx_raw_event` | Core 主网 CrossSpaceCall 的物理块哈希与块内日志序号为主键。保留 epoch、交易哈希、交易内日志序号、源响应和物理块时间。`parse_status` 区分已解码、仅原始日志和待解析，待解析保留失败原因。 |
| `cfx_fact` | 与原始事件一对一，以同一主键和外键引用。保存方向所用事件名、端点、`NUMERIC(78,0)` Drip、pivot 哈希与业务时间。 |
| `cfx_checkpoint` | 按冻结的含端点 epoch 范围记录源指纹、方法和过滤参数、页大小、方向、终点 pivot 哈希及时间、原始 cursor 和扫描完成状态。 |
| `cfx_verification` | 记录核验的链位置、UTC 半开窗和证据，或保存核心载荷冲突。独立核验通过后方可登记验证覆盖。 |

RPC、ABI 和补采在页事务前完成。页事务锁定该范围的 Checkpoint，检查同一请求契约、终点 pivot 与上次 cursor，再原子写入原始事件、解析状态、事实及进度。空页携带终点 pivot 复查结果时登记扫描完成。重复位置显式比较日志核心载荷和已有事实。`transactionIndex` 原样保留，字段差异不触发身份冲突。发现核心冲突时回滚页写入并保留双份证据，同事务撤销受影响的核验。重复或失败的页不推进 Checkpoint。

## 任务边界

先完成离线 Decoder 和回归，再实现 RPC 读取与时间补采，之后落地迁移、原子页提交和恢复。每项任务保持独立测试和提交。

## 风险

公共端点是候选开发基线。生产部署和内部独立来源未确认，影响发布证据。公共端点的实际补采量见 [Plan](plan.md#i03-t02-验证结果)。
