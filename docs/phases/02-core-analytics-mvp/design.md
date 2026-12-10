# Phase 2 · Core Analytics & MVP · Design

**2026-12-10 · 人工评审通过，规划冻结** · [Spec](spec.md) · [Plan](plan.md)

## CFX 先测量，再分段扩窗

复用已验收的 Indexer、事实、核验和 HTTP 路径，对相同 finalized 范围分别计量 Confura 同步和独立 Core Fullnode 核验。Phase 1 已证明窄窗逐事件一致，尚无 7 天成本基线。[Phase 1 实际窗口和结果](../01-foundation-vertical-slice/acceptance.md)

1. **冻结小样本和上限。** 单样本最多 256 个 epoch。预算允许时另选一个活动度有差异的同量级窗。预检记录实际起止、锚点读取范围、端点及权限、每源 RPC 总量和速率、重试、墙钟和隔离库写入预算。预检满足条件后直接执行限界实验。到任一上限即停，保留实测结果。
2. **拆开计量。** 分别记录主路径与独立路径各方法的请求、重试、限流、响应字节、耗时和结果行数。分开测量 ScanLogs、Pivot 补采、独立枚举与对账、Indexer 吞吐、数据库写入和存储、Checkpoint 增长与读取，以及 Data Version 计算和核验准备。HTTP 分开测量未核验查询与可信聚合，记录实际 SQL 执行计划、窗口、并发、正确率、成功率及 p95。可信查询复用已有授权核验样本，或使用明确标记的隔离测试数据。新样本维持真实核验要求及既有登记权限。没有计费数据时保留用量和费用未知。注明环境、抽样区间和外推假设。
3. **按瓶颈决定下一段。** 比较样本密度和两条路径的耗时及资源余量，提交扩大窗口、局部优化或暂缓扩窗的建议。先试可逆的分段或批次配置。若需要减少重复 RPC、调整索引或预聚合，以实测为依据单列变更，并复验逐事件和 HTTP 结果。扩窗采用有预算的连续分段，逐段保留覆盖及未完成边界。7 天覆盖和成本以实际运行结果验收。

## Meson 从证据到最小闭环

**可复用输入。** 以固定 Go `6677cb31e5c913da14d6a811b5ff795d80e939bd` 为行为参考。复用代理及历史 Implementation 线索、ABI、编码布局、链与资产索引、常规入出夹具、73 个精简向量及重复编码反例。完整包包含历史实现槽、元数据响应及固定 ABI 1.14.0。旧记录只证明其有证据的样本与区间。采用 CC-01 的完成事件身份，核对旧实现的去重与地址补全行为对计数的影响。[固定 Go 文件树](https://github.com/wanliqun/conflux-mcp-demo/tree/6677cb31e5c913da14d6a811b5ff795d80e939bd) · [旧协议与资产规则](../../research/legacy/docs/protocols/meson.md) · [Meson 夹具](../../research/legacy/testdata/meson/README.md) · [完整证据包索引](../../research/legacy/docs/research/meson-2026-11-23/README.md)

**必须重新取证。** 在拟交付的近期 finalized 范围核实代理与实际 Implementation、ABI、升级边界、常规及精简完成事件的适用性。按事件所在位置核验资产索引到合约或 native 的映射、历史精度和换算、eSpace 与对手链编码、回执成功和规范日志位置。优先选择真实双向活跃、单位规则稳定且可独立复核的一个资产。区间内有升级或映射变更时细分生效范围。仅有块末状态且无法判断块内交易前后的情况，保留证据并暂停受影响指标核验。[AD-03 与 AD-04](../../architecture.md#ad-03-indexing-architecture)

**来源契约。** 主路径在获准开发端点验证 eSpace `eth_scanLogs` 的链身份、finalized 数值边界、冻结过滤器、字段、分页、cursor、终止及异常恢复。以已提供的内部 eSpace Fullnode 为独立候选。核实链 ID、创世块、客户端版本、规范区块时间和哈希、finalized、固定范围 `eth_getLogs` 的范围与数量上限或截断行为、回执、历史 `eth_getStorageAt`／`eth_call` 的可用深度。由节点负责人核实实际后端、缓存和回退路径的独立性。核验方自行确定边界、枚举代理日志和独立解码，按需用规范回执或区块枚举交叉核对。若节点无法提供必要历史证据或无法确认独立性，可继续固定回归，实际覆盖登记等待合格来源。[Phase 1 内部节点取证方法](../01-foundation-vertical-slice/iterations/05-vertical-slice-acceptance/core-reconciliation.md#来源独立性与验收状态)

**最小实现。** 在现有 Indexer 和 HTTP 两个进程内增设 eSpace 流与 Meson 业务入口，沿用冻结范围、单页原子提交、流独立 Checkpoint、幂等和一致读。Meson 保存完成事件、资产、方向、对手链和编码毛额，未知项保留原始证据及原因。按同一过滤范围复算各方向及对手链分项，提供一个只读概览、OpenAPI 和样本引用。查询直接从事实聚合。公共能力只从两个协议已验证的重复中按需提取，调度优先使用已有运行环境。[AD-04 至 AD-08](../../architecture.md#ad-04-data-model)

**原始证据。** 单资产限定 MVP 可信业务交付。在额外成本可接受时保留扫描自然取得的相关协议日志和必要升级证据。完整业务解析、核验和查询限于首发资产。

## 核验自动化的首个增量

从 CFX 的独立复算和 `prepare`／`register` 开始。人工审批规则版本、索引源与独立核验源、指标及链／UTC 范围、预算与登记权限。程序在授权内枚举、对账并生成可重放的证据和差异报告。登记前复核数据版本、锚点、独立证据及适用范围，使用受控写入身份。超出授权或检查失败时留待人工处理，更正事实时同事务撤销受影响核验。先以按需命令验证一个可重复分段，再根据实验结果决定增量执行和登记方式。Meson 在独立对账成立后复用已经验证的工程边界，保留协议自己的核验规则。[Phase 1 人工核验流程](../01-foundation-vertical-slice/iterations/05-vertical-slice-acceptance/core-reconciliation.md#人工核验) · [AD-08](../../architecture.md#ad-08-verification-architecture)
