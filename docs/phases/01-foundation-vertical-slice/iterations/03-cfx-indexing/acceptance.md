# Iteration 03 · CFX Indexing 整体验收

**2026-12-09 · 用户有条件整体验收通过** · [Spec](spec.md) · [Plan](plan.md) · [PR #7](https://github.com/wanliqun/conflux-chain-analytics/pull/7)

I03-T01 至 T04 已通过相应阶段性验收。I03-T05 使用 `9022b4f` 的正式 `dist/src/indexer.js`、Node 24.23.0、公共 Confura Core 主网及隔离 PostgreSQL 17.12。固定窗真实同步和近期窗口重启续扫通过。用户确认 Iteration 03 有条件整体验收通过，授权启动 Iteration 04。独立核验和生产部署复验仍待完成。

## 固定主网窗口

2026-12-09 08:21 UTC 实测 Core `162118060–162118161`（`0x9a9b9ac–0x9a9ba11`，含两端），源端观测 finalized 为 `162143580`。正式进程通过基础 ScanLogs 分页 `17 / 17 / 7 / 0` 落库。通过 HTTP 数据库账号查询 PostgreSQL。

| 检查 | 实际结果 |
|---|---|
| 原始事件集合 | 41 条，含 20 Call、20 Outcome、1 Withdraw。以物理块哈希及块内日志序号检查身份，逐字段与 I01 ScanLogs 归档一致。实时同源 `cfx_getLogs` 也对齐 41 条，缺失、多出、重复及共同字段差异均为 0。 |
| 精确金额 | 2 条事实。正向 1 次、50 CFX（`50000000000000000000` Drip），反向 1 次、599.99958 CFX（`599999580000000000000` Drip）。净向 eSpace −549.99958 CFX（`-549999580000000000000` Drip）。 |
| Pivot Event Timestamp | Withdraw 为 `2026-12-08T07:56:01Z`，Call 为 `2026-12-08T08:00:48Z`，均归入 2026-12-08 UTC。逐条与实时 pivot 查询的哈希及时间匹配。物理块时间原样落库。 |
| 解析与核验状态 | `resolved=2`，`raw-only=39`，`unresolved=0`。核验记录 0 条。Create 在该窗未出现，其原始留存由 I01 dev 载荷和 T03 数据库测试核对。 |
| Chain Checkpoint | 终点 `162118161`，pivot 哈希 `0xeaffc3fa0b42f0592605a9381358eaca59169fcd03bd7f45d3c96b048787dafd`。末游标 `(0x1779ed56,0x7)`。空页及终点复查通过，`scan_completed=true`。 |

## 近期主网增量与重启

在同源 finalized 尾部的 64 个 epoch 内，用一次地址 `getLogs` 选取包含正金额事实的 32 个连续 epoch。第一批完成后向 Indexer 发送 SIGTERM，确认正常退出，再以相同数据库和起点启动新进程。第二批从持久化终点的下一 epoch 开始。

| 阶段 | 实际扫描范围 | 数据库累计 | 最终位置 |
|---|---|---|---|
| 第一批，PID 31 | `162143549–162143564` | 10 条原始日志、2 条正向事实、0 条待解析 | `162143564`，pivot 时间 `08:11:03Z` |
| 重启后，PID 43 | `162143565–162143580` | 18 条原始日志、3 条正向事实、0 条待解析 | `162143580`，pivot 时间 `08:12:22Z` |

两批均记录完成，原 Checkpoint、原始事件及事实在重启后逐字段一致。新进程的 ScanLogs 请求只有第二批范围。数据库中的 18 条原始事件与实时同源 `getLogs` 逐身份及载荷对齐，3 条事实均属于 2026-12-09 UTC，净向 eSpace 为 `1254164660871236650` Drip。该实测证明真实进程从已完成范围接续。提交前后强制中断、从页游标恢复和失锁由可控 RPC 与真实 PostgreSQL 的 T04 用例验证。

## 运行成本

耗时从启动 Indexer 进程到首次读到已提交 Checkpoint，包含进程启动和验收读取开销。Docker 准备、迁移及额外核对请求另计。

| 批次 | 耗时 | getStatus | epochNumber | getBlockByEpochNumber | scanLogs | 其中额外事实 pivot 补采 |
|---|---:|---:|---:|---:|---:|---:|
| I01 固定窗口 | 697 ms | 1 | 1 | 5 | 4 | 1 |
| 近期第一批 | 375 ms | 1 | 1 | 5 | 2 | 1 |
| 近期重启后 | 408 ms | 1 | 1 | 6 | 2 | 1 |

Indexer 发出 30 次 RPC。另有 5 次发现及对照请求，合计 35 次，全部 HTTP 200。块查询包含创世校验、终点冻结和复查、重启后的上一终点校验。固定窗正向事实复用终点 pivot，近期第一批同 epoch 的两条事实仅补采一次。每轮读取全部 Checkpoint 及重复链身份查询列为性能观察项。以上为三个窄窗口的观测值。

## Spec 逐项核对

| Spec 条件 | 状态与证据 |
|---|---|
| 1 · ABI、正金额筛选、原始留存与多事件身份 | 通过。I01 固定回归、dev Create、同笔多操作及旧短 ABI 反例通过。主网固定窗精确复现 41 条原始事件和 2 条事实。 |
| 2 · Finalized ScanLogs、可追溯请求与 Endpoint | 公共主网实测通过。两组区间均冻结在观测 finalized 内，日志归档包含真实请求、游标、终止和 pivot 返回。生产 Confura 契约待复验。 |
| 3 · 业务时间、链进度、Observed Time Range 与 Verified Time Coverage | 设计与工程基础通过。Event Timestamp 和 Chain Checkpoint 已分别持久化。用户确认 Observed Time Range 在查询时从指定范围内事实取 MIN/MAX，无有效事实时为空，正式查询由 I04-T01 实现。Verified Time Coverage 有独立存储与失效状态，主网登记待取得独立证据。 |
| 4 · 原子页、幂等与单活恢复 | 通过。Node 24 Docker 构建及 17 项自动化测试、真实 PostgreSQL 的 16 项进程测试和 8 项持久化测试通过。迁移、三角色权限和断库回归通过。 |

固定历史归档及同一 Confura 的 ScanLogs/getLogs 属于固定回归和同源交叉比对。I01-AC-01、02、04 维持未验证。生产 Confura 契约和团队内部 Core Fullnode 访问继续作为可信数据发布前条件。

## 复跑与证据

从仓库根目录运行。主网脚本启动正式 Indexer，测试预加载器记录真实请求和响应并限制查询范围。在每批持久化后停止该进程。三批各最多 16 次 Indexer 请求，发现及比对最多 8 次，合计上限 56 次。近期复跑从当时的 finalized 尾部重新选窗。

```sh
TMPDIR=/private/tmp bash test/verify-cfx-mainnet.sh > /private/tmp/cca-i03-t05-live.json
TMPDIR=/private/tmp bash test/verify-cfx-indexer.sh
TMPDIR=/private/tmp bash test/verify-cfx-store.sh
TMPDIR=/private/tmp CCA_DB_VERIFY_PORT=19380 bash test/verify-db-roles.sh
```

[主网请求、响应及 PostgreSQL 快照](i03-t05-mainnet-evidence.json.gz) 的 SHA-256 为 `9c14234ebe578a6834e8f7a707ec1509bbbabcaaf321ae5ee11554b3979787f0`。其中 `fixed.db` 为固定窗，`recent.beforeDb` 和 `recent.afterDb` 为重启前后的持久化快照。测试库卷已清理。

## 冲突人工复核

1. 停止受影响的 Indexer，确认 advisory lock 释放，导出冲突记录、关联 Checkpoint、原始事件和事实，保留已有核验状态。[运行与恢复设计](design.md#单活与进程恢复)
2. 用已授权的独立 Core 来源确认规范 pivot、事件集合和受影响范围，经人工批准后由授权数据库操作者修复对应范围并恢复 Checkpoint，保留修复前后证据。
3. 复查冻结边界及相关统计，从已确认位置重启。独立对账通过后登记核验范围。

## 进入 Iteration 04

I04-T01 使用固定窗开发只读 Analytics Service，复用精确 Drip 预期和 pivot UTC 归属。Observed Time Range 按查询派生，独立核验证据决定有效统计区间。生产 Confura 和独立 Core 验证按已有发布条件推进。
