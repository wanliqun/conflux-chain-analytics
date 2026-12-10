# I05-T01 · 内部 Core 固定窗对账

2026-12-10 11:50（UTC+8）开始取证，候选基线为 PR #8 合并提交 `e83ecbb`。内部 Core 返回的 41 条日志与 I03 真实索引快照逐事件对齐。两条 CS-01 事实及金额复算一致。只读 `prepare` 生成待复核版本，随后获人工批准并完成隔离库登记。

## RPC 与链身份

| 检查 | 实际结果 |
|---|---|
| 连通性、身份及版本 | `cfx_getStatus`、`cfx_clientVersion`、`cfx_epochNumber` 和创世块查询均成功。Core chain ID 和 network ID 均为 `1029`（`0x405`）。创世哈希为 `0xf6cec5af1ee95f56038fc30589bcfeb4b960075c3c76b8a0eaa6d36e8e623b50`。客户端报告 `conflux-rust/v3.1.1-f98f6c5-20261022/x86_64-linux-gnu/rustc1.94.1`，finalized 为 `162164160`（`0x9aa6dc0`）。 |
| 固定历史窗口 | 对 `162118060–162118161` 发出 7 个连续的 `cfx_getLogs` 分段，每段最多 16 个 epoch。依次返回 9、6、2、2、2、10、10 条，共 41 条。返回数据均带物理时间，未调用 `cfx_getBlockByHash`。 |
| 回执和锚点 | 取回 4 个边界 pivot、2 笔 `cfx_getTransactionReceipt` 和首尾 2 个 `cfx_getEpochReceipts`。业务回执的 `outcomeStatus` 均为 `0x0`，Core 日志与规范位置对齐。全 epoch 回执补充核对了首尾 11 条 CrossSpaceCall 原始日志的块内位置。 |

归档含 19 次成功 RPC，全部为 HTTP 200，另有一次成功的状态预检。首次 Python 预检因本机解释器缺少默认 CA 文件失败，随后使用系统信任链完成 HTTPS 校验。eSpace 地址随同 Core 地址保存在本地忽略的 `.env.i05-fullnodes`，本轮调用均指向 Core。[原始 RPC 归档](core-rpc.json.gz)

## 事件、UTC 与金额

以 `(blockHash, logIndex)` 比较日志集合和载荷。缺失、多出、重复及核心载荷冲突均为 0。41 条地址拼写可归一为同一 CrossSpaceCall 地址。起点块 `logIndex=0,1,2` 的内部 `getLogs` 交易序号为 `3,3,4`，候选 ScanLogs 和内部 epoch 回执均为 `0,0,1`。此差异与 I01-T04 已记录的现象一致，原因仍待解释。交易哈希、块内日志位置、交易内日志位置和 topics/data 均相同。

| CS-01 操作 | 次数 | Drip | 交易及位置 |
|---|---:|---:|---|
| `Call`，Core → eSpace | 1 | `50000000000000000000` | `0xd1c13cfd739d34fa834b89b03febc1f12be3d53bbeb44182302fecb217847c64`，epoch `162118161`，块内日志 `0` |
| `Withdraw`，eSpace → Core | 1 | `599999580000000000000` | `0xa09db9984e06f675b3205159c27bf34e0b807a664998d6c6de11ec1238165790`，epoch `162118060`，块内日志 `2` |
| 向 eSpace 净量 | | `-549999580000000000000` | `Call` 减 `Withdraw` |

两个事实均落入 2026-12-08 UTC 日桶，日桶和本窗期间合计相同。用内部节点提供的 pivot 父子哈希与相邻时间戳确认 UTC 半开区间 `[2026-12-08T07:56:01Z, 2026-12-08T08:00:49Z)`。左边界前驱和 pivot 为 `07:56:00Z` 与 `07:56:01Z`，右边界前驱和 pivot 为 `08:00:48Z` 与 `08:00:51Z`。对应半开链位置为 `[162118060,162118162)`。[逐事件结果及完整锚点](core-reconciliation.json)

## 来源独立性与验收状态

内部入口报告的客户端版本与 I01 公共 Confura 所见的 `55385e2` 不同。内部入口也实际提供了 I01 公共入口未开放的 epoch 回执方法。分段日志、单笔回执及两端 epoch 回执彼此对齐。HTTP 响应没有提供可识别上游的 `Via`、`Age` 或 `X-Cache` 字段。版本、方法支持和查询一致性提供了可复核的对照，实际数据路由仍缺少运维证据。

2026-12-10 人工确认内部 Core Fullnode 用于 `getLogs`、receipt、block 和 finalized 的 RPC 直接查询独立节点数据，且无 Confura 索引、共享业务缓存和回退。确认补足实际数据路由的证据。逐事件与 UTC 结果来自原始 RPC 归档。

| 条件 | 当前判断 |
|---|---|
| I01-AC-01 | 参考版本、ABI 和固定输入已锁定，内部节点版本已取证。生产 Confura 部署标识仍未验证。 |
| I01-AC-02 | 目标生产 Confura 扫描契约仍未验证。此轮实测内部 Core `getLogs` 与回执。公共 Confura 的候选契约保留先前证据。 |
| I01-AC-04 | 通过固定主网窄窗。后端独立性获人工确认，枚举、UTC 边界和复算均有证据。 |
| P1-AC-01 | 固定历史技术回归通过。合并后候选的 PostgreSQL 持久化回归 8 项通过，原 Go 回放、TS 事实和协议复算一致。已知旧 Go 行为和获批口径差异见 Plan，阶段人工验收待汇总。 |
| P1-AC-02 | 固定窗通过。逐事件和 UTC 边界由独立 Core 证实，经人工核验后登记。 |

## 人工核验

在隔离 PostgreSQL 17.12 恢复 I03 实际索引快照，用 HTTP 只读角色对本轮 UTC 锚点执行 `prepare`，获得 Data Version `7e0b9c9a6d4465ec2804a8d0cfbb8b48312e67542d7df798329a6e49a367bec3`。解析状态为 2 条 resolved、39 条 raw-only、0 条 unresolved。真实 HTTP 返回 200、`unavailable` 和空指标，核验表记录数为 0。[prepare 和 HTTP 原始结果](prepare-evidence.json)

人工授权仅覆盖上述固定窗 Data Version。重新恢复隔离库并使用 `analytics_http` 执行 `prepare`，数据版本一致、已完成 Checkpoint 有效、无解析阻断或冲突。`analytics_migrator` 随后以真实独立取证引用登记 `verified`。同窗 HTTP 200 从 `unavailable` 转为 `complete`，独立回执与响应样本逐项一致。[HTTP 验收](acceptance.md) · [登记及响应归档](fixed-http-acceptance.json.gz)
