# Core 事件时间与 UTC 覆盖

**2026-12-09 · Iteration 03 决策输入**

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

## 可用于发布的完整性证明

设查询区间为 `[from,to)`，已独立核验的连续执行 epoch 为闭区间 `[L,H]`。两种口径都要求对照同一 finalized 身份下的规范事件集合。RPC 扫描至 H、日桶有数据或返回空，均不足以证明时间覆盖。

**物理块时间。** 在 `[L,H]` 内，按执行物理块的时间筛选事件。还需为两个被排除的集合分别给出证据：

- 左边界需证明 L 以前所有可能含业务事件的已执行块时间都小于 `from`，或证明这些块中时间落入区间的事件已另行枚举并纳入。可用自已核验的业务起点连续对账、独立方提供的完整按物理块时间索引，或可证的前缀时间上界。
- 右边界需证明 H 之后所有可能执行并产生日志的块时间都大于等于 `to`。有可证的物理块时间下界时，可以随着 finalized 进度推进 H，直至达到该条件。用 era genesis 作下界要证明其 parent 祖先关系涵盖后续可执行块，包括 checkpoint 后延迟归入的侧块，并证明后续 era 的下界不倒退。当前源码研究只建立普通同 era 后代的条件性结论，缺少完整见证。检查固定数量相邻 epoch 只能发现冲突。有限预算内证据不足时，登记已验证的链位置及观测时间，UTC 完整覆盖保持未知。

**Pivot 时间。** 在已验证的最终 pivot 链上令 `p(e)` 为 epoch e 的 pivot 时间，按非递减序列做两次 lower bound，取得 `L = first p(e) >= from` 和 `U = first p(e) >= to`。验证二者的位置及其前驱，覆盖范围内需要 `[L,U-1]` 的规范事件完全对账。边界相等时，使用首个满足条件的 epoch，所有位于 `from` 同秒的 epoch 均纳入，所有位于 `to` 同秒的 epoch 均排除。若没有 finalized 的 U 作为右侧锚点，须等待该锚点。若 L 在已验证起点上且前缀状态未知，须补左侧证据。存在边界证据且 L 等于 U 时，可证明该区间没有所属 epoch。

## 实现与验证成本

| 维度 | 物理块时间 | Pivot 时间 |
|---|---|---|
| 同步路径 | 从 ScanLogs 直接读 `blockTimestamp`。字段齐全时补采 0 次，缺值时按不同物理块哈希缓存，最多 B 次查块。 | 每个出现事件且未缓存 pivot 的 epoch 最多追加一次 `cfx_getBlockByEpochNumber`，共 E 次。已有可信样本可复用。仍保留物理块时间用于取证。 |
| 覆盖验证 | 需要边界候选的独立执行块或回执枚举、可复核的前缀上界与后缀下界。以每 epoch 一次块集合查询加缺失块头或回执计费，实际总量随被验证的范围和缺失项变化。当前右侧下界未闭合，无法给出通用上限。 | 对候选范围 M 个 epoch 有可靠 pivot 高度括界时，两次二分至多约 `2 × ceil(log2(M + 1))` 次时间查找，另需常数次边界与身份复核。与物理口径一样需独立枚举纳入区间的规范事件。 |
| 业务兼容性 | 沿用当前事件与 UTC 日桶定义。当前证据支持记录 Event Time、Chain Checkpoint 和 Observed Time Range，完整时间覆盖仍需单独核验。 | 以 VM 可见时间定义统计窗口。一个物理块在 23:59:59、所属 pivot 在次日 00:00:01 时，事件会移到次日日桶。按相同事件集合计算的总量相同，按同一个时间查询窗口得到的总量可能变化。切换需更新 CS-01 时间口径、覆盖说明和回归预期。 |

**Iteration 03 待决定。** 若一期必须推导有限、可发布的完整 UTC 近窗，pivot 口径有明确的 finalized 证明路径，需要产品接受时间含义和跨午夜变更。若保留物理块时间，先取得可复核的双边排除证据，或明确对应日期查询处于覆盖待核验状态。现有 T04 窗口与 ConfluxScan 单日聚合均无法关闭此项。确认决策前，禁止将末笔日志时间、最后 pivot 的时间或按经验设定的常数缓冲作为物理 UTC 覆盖上界。业务 Schema 和查询覆盖规则仍待评审，独立 Core 权限作为并行外部事项。
