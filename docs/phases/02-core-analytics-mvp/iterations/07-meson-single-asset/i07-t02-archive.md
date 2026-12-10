# I07-T02 · eSpace Archive 补证

**2026-12-10 · 待成果评审。** 用户确认唯一可信 eSpace 入口为 `https://evm.confluxrpc.com`，具备 Full State／Archive。本次在候选窗两端、中段和事件块实证读到历史状态，并确认窗内 PoD 双向成功操作。建议 **PoD** 作为首发资产，并用 **原生 `eth_getLogs`** 作为主采集路径。`[2026-12-03T00:00Z, 2026-12-10T00:00Z)` 仍是共有窗口候选。冻结前须确认 Core 的连续 finalized 覆盖边界、两流验收预算，以及接受针对同一 eSpace 数据端点做独立业务复算的证据范围。[原 I07-T02 及内部节点状态缺口](i07-t02.md) · [预检预算](archive-preflight.md)

## 执行结果

- 2026-12-10 08:34:42–08:37:12 UTC 发出 **83/90 次**请求。总墙钟约 **150.3/240 秒**，其中请求耗时合计 23.9 秒，响应正文合计 277,273 字节。起点至少间隔 1.05 秒，连接／单请求超时 4／8 秒，单响应最多 2 MiB，串行、无 batch。没有 429、`-32005`、传输失败或重试。两次 `eth_getBlockReceipts` 均返回 HTTP 200 / `-32000`，错误正文 `access forbidden by allowlists: bad request method`。其余 81 次请求有结果。
- `eth_chainId` 返回 `0x406`，创世块和四个 UTC 边界点的 hash 与原 I07-T02 一致。取证时 finalized 为 `0x9aa82d8`，hash `0x6f589fc02eb06e933e5732bb2d434e9b39a65c911404b68b9a9e81d5a0dd8ec9`。候选窗 eSpace 数值区间仍为 **161,979,360–162,160,036**（含端点）。历史 `eth_getBlockByNumber`、`eth_getLogs`、`eth_getTransactionReceipt`、`eth_getStorageAt`、`eth_call`、`eth_getCode` 和 `trace_transaction` 均在各自取样位置返回成功结果。
- 原始 JSONL 每行保存请求、UTC、HTTP 状态、耗时、响应大小及 JSON-RPC 响应。压缩包 SHA-256 `5069e761f4c4000794c65c3d40ae2f214fe7e6c553110c9f0ff392e89201f8f6`。取证没有向业务库或链写入。扫描了五个不相交的业务日志样段，合计 40,000 个不同块。候选整窗只对两个指定代理的三个升级类签名取过日志。[原始 RPC 证据](espace-archive-rpc.jsonl.gz)

## PoD、部署及生效范围

| 证据 | 本次复核 |
|---|---|
| 三个固定状态点 | block `161979360`、`162069698`、`162160036` 的 Meson 槽、Token 槽、代码、映射、精度一致。Meson 代理 `0x25ab3efd52e6470681ce037cd546dc60726948d3` 指向 `0xb4e1a2f4622ae30e7b70b7bbc00467cde289b71b`，runtime Keccak-256 `0x4e5bcb1f4bd1217f37789fc533a9bfc3726ac348d3c425ec9211a89d1ee33d5f`。`tokenForIndex(32)` 指向 PoD `0xdd3d867db5ca13e5f055dd4484648fdddf3248eb`，`decimals()` 为 6，PoD 代理指向 `0x98e7e5fac1ed4e1932a0c73559aee28ce72f7d9a`，runtime Keccak-256 `0xfa7d2610ec2bf8fa619e6be5ddb6e094739311c1c8450020088847b3cf7867a5`。两个代理 runtime 相同，Keccak-256 `0x0818709fd7d06d887834c8735892fffe3d1ef8f1e7892a963c4778b77bc4c407`。证据标签 `early-*`、`mid-*`、`late-*`。 |
| 窗内活动 | 五个业务样段共 43 条完成日志。按 v1 本地索引识别到 32 个 index 32 候选，入 12、出 20。四个事件各自查证成功回执和事件块映射、精度、规范块哈希与位置。两笔 trace 分别确认入向和出向交易实际经过同一 Meson Implementation 和 PoD Implementation。证据标签 `getlogs-section*`、`pod0-*` 到 `pod3-*`。 |
| 四个已证操作的单位 | `SwapReleased` 用出端 `outToken=32`，`SwapExecuted` 用入端 `inToken=32`。四笔 `asset_raw = encoded_raw × 1`，逐笔等于回执上的 PoD 本地 Transfer。展示按 6 位精度。未确认远端到账。两类完成 Event ABI 均与固定历史样本一致。窗内已证调用为 `directRelease`／`directExecuteSwap`，`simpleExecuteSwap` 等其他 Function ABI 的 selector 线索不能代替近期行为样本。证据标签 `pod*-receipt`、`pod*-registry32`、`pod*-decimals`、`pod*-tx`、`pod*-trace`。 |

| UTC | 位置 | 方向／对手编码 | 交易 | 编码毛额 PoD |
|---|---|---|---|---:|
| 12-03 02:20:08 | `161981780/1` | 出／`0x2329` | `0x35ca3753aecbde397dbf11a4f9049895d9bd113f3e834faf62d85930bf514e4f` | 30000 |
| 12-03 02:30:14 | `161981960/1` | 入／`0x03c6` | `0x2006bd03c795d4d2f958023f238b676be6ddeb0966f4265f1937724d5eff248a` | 20000 |
| 12-09 17:27:47 | `162153230/1` | 出／`0x003c` | `0x8221507ec15efb634bf34529fb8659737558dbd1655b9b7fa5d1ebb06af01793` | 15000 |
| 12-09 17:40:36 | `162153405/3` | 入／`0x00c3` | `0xe2473ec83e408993fa1c58bb890bdd9bcde3ad1d53f4c0c51bffad7709857131` | 54998 |

**升级检查。** 对两个代理和整个候选窗查询 `Upgraded(address)`、`AdminChanged(address,address)`、`BeaconUpgraded(address)` 均为空。反汇编显示两个代理从同一个 EIP-1967 slot 取地址后 `DELEGATECALL`。Meson 与 PoD 的 Implementation runtime 分别在 `0x4b4a` 和 `0x1c6b` 加载 `Upgraded` topic 并执行 `LOG2`，为跟踪可观察升级的依据。当前未观察到版本切换。跨窗采样、topic 空结果与已证的两笔执行位置仍无法排除无日志状态修改或同块变更后恢复。发生实际升级时，以日志的交易顺序和状态或 trace 决定事件版本。证据标签 `meson-upgrades`、`pod-upgrades`、`*-code`。[原始 RPC 证据](espace-archive-rpc.jsonl.gz)

**注册表变更。** ABI 与 runtime 连起来可定位 `addSupportToken(address,uint8)` `0xd4f82322`，批量 `addMultipleSupportedTokens(address[],uint8[])` `0xc11d9ecb`，以及 `removeSupportToken(uint8)` `0xcb4f999b`。getter 在 program counter `0x2681–0x2694` 从 mapping slot `0x65` 的派生键读取地址。增删路径写入同一 mapping，批量路径复用添加逻辑。固定 ABI 无配套的增删事件，写入路径也没有可作为完整目录的注册变更日志。用 `Upgraded` 空结果推断索引 32 稳定会漏掉这些修改。当前可直接引用 **三个历史状态点、四个事实位置及两笔交易级 delegatecall**。连续映射和单位区间仍需能覆盖注册变更调用或状态写入的证据。接入时先按证据闭合的生效段复用映射和单位。缺段时可按规范块哈希、代理和索引复用同块读取，再用规范回执的本地资产流佐证。疑似同块状态变动、posted 执行等没有直接资产流的情形保留待解析，或补交易级证据。只在能证实边界时跨块缓存。[ABI 来源](historical-evidence.md#历史入口方法与适用位置) · [原始 runtime](espace-archive-rpc.jsonl.gz)

## 主采集建议与成本

使用 `eth_getLogs`，以 finalized 数值区间、固定代理、`topics:[[SwapReleased,SwapExecuted]]` 一次取两个方向，按块段推进，遇到明确范围或数量溢出时细分。端点限流时沿用停机条件。它在本次五个各 8,000 块小段均成功，单请求 **0.244–0.326 秒、3.7–6.4 KB、7–12 条日志**。选中最密小段（block `162064360–162072359`），两段各 4,000 块的结果合并后逐字段与一段 8,000 块相同。前 1,000 块也与较大响应的同范围子集一致。用两个 canonical block 的完整 transaction 列表逐笔查回执（3 笔与 1 笔），复算并逐日志对上 `eth_getLogs`。`eth_getBlockReceipts` 当前被 allowlist 拒绝，逐笔回执的核验成本随每块交易数增长。[证据标签 `getlogs-section*`、`bench-*`、`block-check-*`](espace-archive-rpc.jsonl.gz)

同一个 8,000 块比较段使用 `eth_scanLogs` 需要两种 topic 各取短页，再各取空页，总共 **4 次**。12 条日志逐字段相等。native 用 **1 次 / 0.326 秒 / 6,374 字节**；scan 用 **4 次 / 请求耗时合计 1.078 秒 / 6,640 字节**。8,000 是此次通过的限界样段容量，真实结果上限、高密度截断行为和全窗成本仍需实测。在相同密度且无需细分的假设下，180,677 块至少分成 23 个主扫描请求。此数仅为请求量估算，另计版本、单位、回执、恢复及独立业务复算开销。[证据标签 `getlogs-section2`、`scan-compare-*`、`scan-empty-*`](espace-archive-rpc.jsonl.gz)

按当前来源决定，采集、状态读取和核验都使用同一个 eSpace 端点。两种日志方法一致提供契约交叉检查。由规范块和回执独立枚举样本、重新解码并复算业务指标，能检出采集和解码差异。共同端点或共同后端故障仍可同时影响两条路径，记录为数据源风险。[原 I07-T02 契约](i07-t02.md#confura-scanlogs-契约)

## 需要人工确认

1. 确认 PoD 首发建议与原生 `eth_getLogs` 主路径。接受单 Archive 端点作为数据来源，并保留独立业务计算及其同源限制。
2. Core 核对同一 UTC 候选窗的 finalized pivot 边界后，由两条工作流共同确认验收窗口、分段预算和版本／资产缺证处理。PoD 窗内双向活动已有证据，候选全窗内的映射、单位适用性及逐事件完整性仍由后续核验建立。
3. 在合适的验证样段测出高密度范围拆分和回执备选成本，再按授权决定扩窗。此前内部节点的历史状态失败证据保留，当前补证使用唯一指定 Archive 入口。[原 I07-T02 Fullnode 检查](i07-t02.md#内部-fullnode-的历史能力)
