# Phase 2 · Core Analytics & MVP · Design

**2026-12-10 · 人工评审通过，规划冻结** · [Spec](spec.md) · [Plan](plan.md)

## CFX 先测量，再分段扩窗

复用已验收的 Indexer、事实、核验和 HTTP 路径，对相同 finalized 范围分别计量 Confura 同步和独立 Core Fullnode 核验。Phase 1 已证明窄窗逐事件一致，尚无 7 天成本基线。[Phase 1 实际窗口和结果](../01-foundation-vertical-slice/acceptance.md)

1. **冻结小样本和上限。** 单样本最多 256 个 epoch。预算允许时另选一个活动度有差异的同量级窗。预检记录实际起止、锚点读取范围、端点及权限、每源 RPC 总量和速率、重试、墙钟和隔离库写入预算。预检满足条件后直接执行限界实验。到任一上限即停，保留实测结果。
2. **拆开计量。** 分别记录主路径与独立路径各方法的请求、重试、限流、响应字节、耗时和结果行数。分开测量 ScanLogs、Pivot 补采、独立枚举与对账、Indexer 吞吐、数据库写入和存储、Checkpoint 增长与读取，以及 Data Version 计算和核验准备。HTTP 分开测量未核验查询与可信聚合，记录实际 SQL 执行计划、窗口、并发、正确率、成功率及 p95。可信查询复用已有授权核验样本，或使用明确标记的隔离测试数据。新样本维持真实核验要求及既有登记权限。没有计费数据时保留用量和费用未知。注明环境、抽样区间和外推假设。
3. **按瓶颈决定下一段。** 比较样本密度和两条路径的耗时及资源余量，提交扩大窗口、局部优化或暂缓扩窗的建议。先试可逆的分段或批次配置。若需要减少重复 RPC、调整索引或预聚合，以实测为依据单列变更，并复验逐事件和 HTTP 结果。扩窗采用有预算的连续分段，逐段保留覆盖及未完成边界。7 天覆盖和成本以实际运行结果验收。

## Meson 从证据到最小闭环

**可复用输入。** 以固定 Go `6677cb31e5c913da14d6a811b5ff795d80e939bd` 为行为参考。复用代理及历史 Implementation 线索、ABI、编码布局、链与资产索引、常规入出夹具、73 个精简向量及重复编码反例。完整包包含历史实现槽、元数据响应及固定 ABI 1.14.0。旧记录只证明其有证据的样本与区间。采用 CC-01 的完成事件身份，核对旧实现的去重与地址补全行为对计数的影响。[固定 Go 文件树](https://github.com/wanliqun/conflux-mcp-demo/tree/6677cb31e5c913da14d6a811b5ff795d80e939bd) · [旧协议与资产规则](../../research/legacy/docs/protocols/meson.md) · [Meson 夹具](../../research/legacy/testdata/meson/README.md) · [完整证据包索引](../../research/legacy/docs/research/meson-2026-11-23/README.md)

**必须重新取证。** 在拟交付范围核实代理、实际 Implementation、完成事件 ABI、历史映射和单位。PoD 优先验证索引 32、Token 地址、精度和双向业务。依据实际升级和注册机制识别变更并记录生效范围，按已证明的区间复用映射和换算。首尾相同只能证明两个位置，不能证明期间未变。Function ABI 的差异按取证所需处理，只有事件 ABI 或统计语义变化才调整解码规则。块内生效位置不明时保留证据并暂停相应核验。[AD-03 与 AD-04](../../architecture.md#ad-03-indexing-architecture)

**来源契约。** Meson 统一使用 `https://evm.confluxrpc.com`。在实际目标高度核实 finalized 位置及 `eth_getLogs`、回执、区块、`eth_getStorageAt`、`eth_call`、`eth_getCode`，有必要时查 trace。优先试原生 `eth_getLogs` 的范围、数量限制、明确错误或截断、恢复与成本；实测需要时比较 `eth_scanLogs` 的分页契约及收益，选一条主采集路径。必要的分段、回执与区块对照采用同一入口，协议金额由独立业务逻辑复算。[A-06](../../decisions.md#a-06-可信主网数据源与业务核验)

**最小实现。** 在现有 Indexer 和 HTTP 两个进程内增设 eSpace 流与 Meson 业务入口，沿用冻结范围、单页原子提交、流独立 Checkpoint、幂等和一致读。Meson 保存完成事件、资产、方向、对手链和编码毛额，未知项保留原始证据及原因。按同一过滤范围复算各方向及对手链分项，提供一个只读概览、OpenAPI 和样本引用。查询直接从事实聚合。公共能力只从两个协议已验证的重复中按需提取，调度优先使用已有运行环境。[AD-04 至 AD-08](../../architecture.md#ad-04-data-model)

**原始证据。** 单资产限定 MVP 可信业务交付。在额外成本可接受时保留扫描自然取得的相关协议日志和必要升级证据。完整业务解析、核验和查询限于首发资产。

## 核验自动化的首个增量

CFX 沿用现有双路径与 `prepare`／`register`。审批覆盖规则版本、实际数据源、指标及链／UTC 范围、预算和登记权限。Meson 复用冻结边界、可恢复采集、独立复算、事实版本绑定、异常停止与事务失效模式。以实际契约、重放及必要的分段、回执或区块对照支持完整性。登记前核对 Data Version、锚点和证据；截断、缺失、规范冲突、未知版本、映射无法确认或越权时停止受影响范围。证据标明来源和方法，保留原始数据与缺口。[AD-08](../../architecture.md#ad-08-verification-architecture)
