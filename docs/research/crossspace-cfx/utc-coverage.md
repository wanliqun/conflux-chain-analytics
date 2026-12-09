# Core 事件时间与 UTC 覆盖

**2026-12-09 · 源码结论与产品待决事项**

建议保留已确认的物理块时间作为业务事件时间，并把 epoch 完整性与 UTC 覆盖分别核验。Epoch pivot 时间能简化覆盖推导，同时会改变一部分事件的日桶和截止语义。若要将它用作 UTC 统计时间，需在冻结业务 Schema 与查询规则前确认口径。

## Epoch 归属与时间约束

- **归属和顺序。** 共识通过 pivot 的父链及 referee 可达集合分配 epoch。执行集合保留同 era 的块，按拓扑顺序和哈希排序决胜，在尾端加入 pivot，并应用执行块数量上限。实际执行按该块序和块内交易顺序进行。原始 DAG 块、块高度和执行 epoch 各有不同含义。[归属与执行排序](https://github.com/Conflux-Chain/conflux-rust/blob/55385e2486072e0b46b72c223dc85cb0fe502aaf/crates/cfxcore/core/src/consensus/consensus_inner/mod.rs#L881-L1005) · [写入 epoch 归属](https://github.com/Conflux-Chain/conflux-rust/blob/55385e2486072e0b46b72c223dc85cb0fe502aaf/crates/cfxcore/core/src/consensus/consensus_inner/mod.rs#L3506-L3522)
- **重复交易。** 执行入口按状态 nonce 拒绝旧 nonce，未执行结果进入 skipped 分支。已跳过的执行位置不写入规范交易定位，不能仅凭块里出现某个交易哈希判定有相应事件。核验采用执行后规范回执和日志位置，保留一笔成功交易中的多个事件。[nonce 检查](https://github.com/Conflux-Chain/conflux-rust/blob/55385e2486072e0b46b72c223dc85cb0fe502aaf/crates/execution/executor/src/executive/fresh_executive.rs#L118-L138) · [跳过及交易定位](https://github.com/Conflux-Chain/conflux-rust/blob/55385e2486072e0b46b72c223dc85cb0fe502aaf/crates/cfxcore/core/src/consensus/consensus_inner/consensus_executor/epoch_execution.rs#L350-L403)
- **父块与 admission。** 物理块头时间必须大于等于其 parent，故 pivot 链上时间非递减，允许相同秒。检查未来时间漂移用于限制过晚的时间戳，无法给任意新执行侧块提供近期的物理时间下界。referee 关系也不能直接套用该 parent 约束。T04 观测到下一 epoch 的非 pivot 块比前一末笔日志早 4 秒。[父块时间校验](https://github.com/Conflux-Chain/conflux-rust/blob/55385e2486072e0b46b72c223dc85cb0fe502aaf/crates/cfxcore/core/src/sync/synchronization_graph.rs#L703-L758) · [未来时间检查](https://github.com/Conflux-Chain/conflux-rust/blob/55385e2486072e0b46b72c223dc85cb0fe502aaf/crates/cfxcore/core/src/verification.rs#L349-L361) · [T04 实测](i01-t04.md#连续扫描与-utc-边界)
- **Era 和 checkpoint。** 普通同 era 执行块从 parent 在 era 边界的祖先取 era 标识。在能证明给定块为同一 era genesis 的真实 parent 后代时，可以用该祖先的时间作为保守下界。源码的 checkpoint 保留和重置逻辑还处理不在新 era genesis 原始子树中的 legacy 块，并将 out-of-era 块作为单独分支。仅拿 API 的 checkpoint 高度、pivot 时间或当前 era 标识，尚未建立跨这些路径的物理时钟覆盖证明。该候选下界即使成立也可能远早于当前短查询窗。[Era 祖先及同 era 过滤](https://github.com/Conflux-Chain/conflux-rust/blob/55385e2486072e0b46b72c223dc85cb0fe502aaf/crates/cfxcore/core/src/consensus/consensus_inner/mod.rs#L818-L843) · [Checkpoint 处理 legacy 块](https://github.com/Conflux-Chain/conflux-rust/blob/55385e2486072e0b46b72c223dc85cb0fe502aaf/crates/cfxcore/core/src/consensus/consensus_inner/consensus_new_block_handler.rs#L128-L194)
- **执行环境的时间。** `make_block_env` 把 pivot header timestamp 写入 VM 的 `Env.timestamp`，使同 epoch 内执行可见的时间一致。该结构的 `block_number`、`author` 仍按相应的执行块处理。Confura 的 Core 存储路径则从日志所在物理块填充 `blockTimestamp`。这是两种不同的时间字段。[执行环境](https://github.com/Conflux-Chain/conflux-rust/blob/55385e2486072e0b46b72c223dc85cb0fe502aaf/crates/cfxcore/core/src/consensus/consensus_inner/consensus_executor/epoch_execution.rs#L222-L258) · [Confura 字段来源](https://github.com/Conflux-Chain/confura/blob/cb10826a2aaa6318e76be34d21b192f98a15dedc/store/epoch_data.go#L240-L247)

## 两种口径

| 方案 | 覆盖推导 | 兼容性及 RPC 成本 |
|---|---|---|
| Physical Block Timestamp | 按事件实际物理块入 UTC 桶。扫描完成后还需证实时间边界处涵盖所有落入查询的执行块。没有独立证明时可以保留 epoch 进度和观测时间包络，将 UTC 覆盖标记为缺证。 | 符合当前 Architecture 和已留存的日桶回归。公开 ScanLogs 样本已有该字段，每条额外 0 次。缺值时最多每个不同物理块哈希查一次。独立 UTC 边界核验有额外块枚举成本。 |
| Epoch Pivot Timestamp | 对 pivot 时钟，找首个 `timestamp >= from` 的 epoch 和首个 `timestamp >= to` 的 epoch。核验两边 finalized 边界及中间连续 epoch 的规范事件完整性。下界包含所有同秒 epoch，上界排除所有同秒 epoch。缺少可用的 finalized 上边界时，尚不能关闭该时间区间。 | 与 VM 执行时钟一致。非 pivot 事件在两时间跨午夜时可换日，整段累计不受重分桶影响的前提是纳入同一事件集合。ScanLogs 的已观测字段需另外取 pivot 时间，最多每个出现事件的不同 epoch 查一次，已有 pivot 可复用。定位两个时间边界可利用 pivot 单调性限界查询。 |

2026-12-09 单次只读请求既有 ConfluxScan `/stat/cross-space-cfx` 接口，参数 `intervalType=day&minTimestamp=1796688000&maxTimestamp=1796688000&limit=1`，得到 `day=2026-12-08` 及双向金额和次数。返回结构只提供日聚合，服务端选择物理时间还是 pivot 时间仍无可核证据。待 ConfluxScan 负责方提供聚合规则，或用独立 Core 证据对含跨午夜非 pivot 事件的最小样本比较。现有 T04 的两笔正金额事件均在 pivot 上，对两种分桶口径没有区分力。[ConfluxScan 单日请求](https://confluxscan.org/stat/cross-space-cfx?intervalType=day&minTimestamp=1796688000&maxTimestamp=1796688000&limit=1) · [旧客户端口径](https://github.com/wanliqun/conflux-mcp-demo/blob/6677cb31e5c913da14d6a811b5ff795d80e939bd/internal/reconciliation/confluxscan_client.go#L25-L90)

**冻结前待决定。** 建议 CS-01 沿用物理块时间并据真实边界证据发布 UTC 覆盖。若产品接受按执行 epoch 时间重定义日桶，可以选择 pivot 方案，随后更新统计与覆盖规则、跨午夜回归及 ConfluxScan 兼容性说明。两个方案均需独立 Core 核验；物理时间方案需要额外证明 UTC 候选区间两端的穷尽性。相关决策影响 I03 数据模型、I04 查询覆盖与 I05 验收。
