# A1 · CFX 持续核验登记

CFX Indexer 写入的事实不会直接成为已核验覆盖。新增 `node dist/src/analytics/run-cfx-verification.js` 独立进程，按 [A-06](../../decisions.md#a-06-可信主网数据源与业务核验)复用已完成的 `cfx_scanLogs` 检查点和原始日志，不重新下载全窗。此路径是同源核验，不是独立后端证据。

仅在获批的来源、数据库和外部资源限额内运行。设置 `CCA_CONFURA_ENDPOINT`、`DATABASE_URL`、`CCA_CROSS_START_EPOCH`（十进制、至少 155140000、完整秒首 epoch）。指定 `CCA_CROSS_END_EPOCH` 处理 finalized 半开区间并退出；末端必须是完整秒边界，检查点不足时报错。省略末端则跟随已完成的索引，空闲轮询 30 秒。登记角色需读取四张 CFX 表，能取得原有 `SHARE ROW EXCLUSIVE` 锁，并获准写入 `cfx_verification` 的 verified 行；不要向 Indexer 或 HTTP 放开登记权限。

1. 核对链身份、finalized 和现有登记的证据及扫描合约。跳过已覆盖区间，每轮从第一处缺口按完整检查点聚合，累计达到 1,024 epoch 即停止扩段。核查完整检查点记录的末事件（如有），同秒尾部留到下一段。
2. 读取 UTC 两端及前序 pivot。独立于生产 Decoder，按原始日志位置和 ABI 重新计算正金额、方向与端点，检查零值及非资金事件不入账，按有事实的 epoch 核对 pivot 哈希和时间。每轮链身份与 finalized 共 3 次 RPC，另加边界和事实所在 epoch 的去重 pivot 读取，不含重试。单源遗漏仍有风险，异常需按 A-06 独立补证。
3. 沿用 [I06 稳定版本登记](../02-core-analytics-mvp/iterations/06-cfx-scale/i06-t02.md)，事务内重算 Data Version，提交后输出范围、版本和解析计数。冲突、未解析、版本变化或复算不符均停止。核查后以原配置恢复，不绕过冲突或强改状态。

2026-12-15：Node 24.23.0、隔离 PostgreSQL 17.12、001–007，构建及 `node --test test/cfx-analytics.integration.mjs` 12/12 通过。I03 快照 41 条原始日志、2 条资金事实，登记后覆盖 complete；重启跳过已核验段。拒绝末事件缺失、金额变化、检查点不足和未 finalized 上界。未新增主网读取，未执行生产写入、部署或长期观测。
