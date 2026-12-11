# I08 · CFX Indexer 两次 RPC 停机诊断

2026-12-11 · 用户验收通过并补充 Confura 生产容器日志。两次客户端停机归因已确认；#2007 定位到 `latest_state` 解析，#6472 的 Status 返回 `Internal error`。**上游节点内部根因未确认，不阻塞 Analytics 交付。** 客户端证据来自 I06-T03 的 `public.jsonl`、`batches.jsonl`、Docker 日志和停机快照（本机 `/private/tmp/cca-i06-full7`）。未发额外主网 RPC、未重启、未改冻结运行版本。

| 项目 | #2007 | #6472 |
|---|---|---|
| 请求开始 UTC / 北京时间 | `2026-12-10T09:41:28.068Z` / `17:41:28.068` | `2026-12-10T11:03:17.793Z` / `19:03:17.793` |
| 方法 | `cfx_scanLogs`，参数如下 | `cfx_getStatus`，`[]`，无 Filter、Cursor 或 Limit |
| HTTP / RPC / 客户端消息 | `200` / `-32000` / 客户端未留存，见生产日志 | `200` / `-32603` / `Internal error` |
| 原始回应 / Error Data | 均未留存，不能判断 Data 是否存在 | 同左 |
| 客户端耗时 / 响应体大小 | `22 ms / 119 B` | `23 ms / 76 B` |
| 当时持久状态 | 149 批闭合至 `162017503`；第 150 批 `[162017504,162017759]` 已冻结，#2000 首屏提交 70 条日志，已存下列 Cursor。停机共有 9,881 条原始日志、755 条事实 | 447 批闭合至 `162093791`；下一轮连接预检即失败，没有新冻结批及待续 Cursor。停机共有 32,488 条原始日志、2,742 条事实 |
| Indexer 退出日志 UTC | `09:41:28.097` `Indexer stopped: cfx_scanLogs returned JSON-RPC error -32000` | `11:03:17.819` `Indexer stopped: cfx_getStatus returned JSON-RPC error -32603` |
| 计量进程退出 | `09:41:28.135` `AssertionError [ERR_ASSERTION]: incomplete CFX index; preserve checkpoint and review` | `11:03:17.886` 同一断言 |
| 恢复后同参请求 | #2013，`2026-12-10T09:47:29.110Z`，HTTP 200，`51 ms / 46 B`，0 条日志；Cursor 字段顺序变化但值相同。#2014 复查末端 Pivot，第 150 批闭合 | #6473，`2026-12-11T02:02:26.554Z`，HTTP 200，`205 ms / 382 B`，状态恢复。创世及 finalized 检查通过，#6484 后闭合第 448 批 `[162093792,162094047]` |

#2007 的完整 `params`：

```json
[{"filter":{"fromEpoch":"0x9a830e0","toEpoch":"0x9a831df","address":"cfx:aaejuaaaaaaaaaaaaaaaaaaaaaaaaaaaa2sn102vjv"},"limit":100,"reverse":false,"cursor":{"blockNumber":"0x176fb76f","logIndex":"0x3"}}]
```

## Confura 生产容器证据

| 账本序号 | 生产日志北京时间 / UTC | `Served` 方法 | `err` | `reqid` | `t` |
|---|---|---|---|---|---|
| #2007 | `2026-12-10 17:41:28+08:00` / `2026-12-10T09:41:28Z` | `cfx_scanLogs` | `failed to resolve epoch tag latest_state: Internal error` | `14` | `1.682784ms` |
| #6472 | `2026-12-10 19:03:18+08:00` / `2026-12-10T11:03:18Z` | `cfx_getStatus` | `Internal error` | `1` | `1.048338ms` |

两次都是快速返回的 `Internal error`，恢复后同参成功。#2007 在参数规格化解析 `latest_state` 时失败，没有进入实际日志查询或 Cursor 归属检查；不是日志查询超时或确定性 Cursor 错误。#6472 的日志不足以定位出站节点、缓存状态或节点内部失败原因。生产日志为秒精度；`t` 是 Confura 处理耗时，不是客户端往返耗时。`reqid` 是生产日志字段，不等于账本序号，也不用于补写未留存的客户端 JSON-RPC ID 或原始 Error Data。

## 前后各 10 次请求

均为 HTTP 200、未见 RPC 错误；后 10 次在恢复后发出，不是同一进程内自动重试。`Pivot(x)` 是 `cfx_getBlockByEpochNumber(x,false)`，`Finalized` 是 `cfx_epochNumber("latest_finalized")`，`Status` 是 `cfx_getStatus([])`。Scan 均用上述地址、`limit=100`、`reverse=false`。结果为 `ms / B`。

| 相对位置 | #2007 邻近请求 | #6472 邻近请求 |
|---|---|---|
| −10 | #1997 `09:41:18.056` Pivot(`0x9a830df`) 22 / 1064 | #6462 `11:03:07.764` Status 34 / 382 |
| −9 | #1998 `09:41:19.056` Pivot(`0x9a831df`) 22 / 1116 | #6463 `11:03:08.768` Pivot(`0x0`) 26 / 1506 |
| −8 | #1999 `09:41:20.058` Pivot(`0x9a831df`) 21 / 1116 | #6464 `11:03:09.773` Finalized 22 / 46 |
| −7 | #2000 `09:41:21.060` 同批 Scan 无 Cursor：70 条，57 / 58661 | #6465 `11:03:10.774` Pivot(`0x9a959df`) 24 / 1139 |
| −6 | #2001 `09:41:22.062` Pivot(`0x9a83167`) 208 / 1261 | #6466 `11:03:11.778` Pivot(`0x9a95adf`) 28 / 1049 |
| −5 | #2002 `09:41:23.064` Pivot(`0x9a831a5`) 28 / 1385 | #6467 `11:03:12.781` Pivot(`0x9a95adf`) 24 / 1049 |
| −4 | #2003 `09:41:24.064` Pivot(`0x9a831c0`) 29 / 1191 | #6468 `11:03:13.787` Scan `0x9a959e0–0x9a95adf` 无 Cursor：45 条，55 / 35817 |
| −3 | #2004 `09:41:25.064` Pivot(`0x9a831c2`) 24 / 1180 | #6469 `11:03:14.788` Pivot(`0x9a95a14`) 23 / 1811 |
| −2 | #2005 `09:41:26.065` Pivot(`0x9a831c3`) 21 / 1193 | #6470 `11:03:15.789` 同 #6468 Scan，Cursor `0x17777635:0x1`：0 条，50 / 46 |
| −1 | #2006 `09:41:27.067` Pivot(`0x9a831da`) 23 / 1247 | #6471 `11:03:16.791` Pivot(`0x9a95adf`) 23 / 1050 |
| +1 | #2008 `09:47:24.092` Status 221 / 382 | #6473 `02:02:26.554` Status 205 / 382 |
| +2 | #2009 `09:47:25.094` Pivot(`0x0`) 39 / 1506 | #6474 `02:02:27.557` Pivot(`0x0`) 36 / 1506 |
| +3 | #2010 `09:47:26.096` Finalized 26 / 46 | #6475 `02:02:28.561` Finalized 22 / 46 |
| +4 | #2011 `09:47:27.098` Pivot(`0x9a830df`) 30 / 1064 | #6476 `02:02:29.563` Pivot(`0x9a95adf`) 45 / 1049 |
| +5 | #2012 `09:47:28.104` Pivot(`0x9a831df`) 35 / 1116 | #6477 `02:02:30.567` Pivot(`0x9a95bdf`) 28 / 1048 |
| +6 | #2013 `09:47:29.110` 同失败 Scan 参数：0 条，51 / 46 | #6478 `02:02:31.571` Pivot(`0x9a95bdf`) 24 / 1048 |
| +7 | #2014 `09:47:30.112` Pivot(`0x9a831df`) 28 / 1116 | #6479 `02:02:32.573` Scan `0x9a95ae0–0x9a95bdf` 无 Cursor：46 条，177 / 36768 |
| +8 | #2015 `09:47:31.114` Status 25 / 382 | #6480 `02:02:33.575` Pivot(`0x9a95bab`) 35 / 1139 |
| +9 | #2016 `09:47:32.114` Pivot(`0x0`) 24 / 1506 | #6481 `02:02:34.577` Pivot(`0x9a95bd7`) 24 / 1122 |
| +10 | #2017 `09:47:33.117` Finalized 27 / 46 | #6482 `02:02:35.578` Pivot(`0x9a95bdb`) 26 / 1139 |

上表时刻均 UTC。#6473–#6482 是 12 月 11 日，其余是 12 月 10 日。

## 客户端已确认原因

冻结版本中，传输与读正文失败、HTTP 408/429/5xx 在 `CoreRpc.call()` 里最多三次尝试，耗尽抛 `CoreUnavailable`。#6184 传输 `TypeError` 后，#6185 同参成功。七天计量脚本有更严的边界：直接截停 429/`-32005`，并在外层报传输失败耗尽时停止本次有界运行。

HTTP 200 的合法 JSON-RPC 错误直接抛 `CoreRpcError`，不走 `CoreUnavailable`。`ScanLogs` 仅对 `-32000` 加 `invalid scan logs cursor` 且已有未闭合 Cursor 的显式分支走重扫验对；#2007 未触发该分支，与生产日志一致。#6472 是连接预检的第一步。两次由 `indexer.ts` 退出，计量断言只是后果。旧异常对象保留 `rpcMessage`，但日志只打印通用 `message`；计量第一版没有 RPC 消息，第二版仅有最多 500 字符的消息。RPC `data`、正文、请求 ID 和响应头未保留。[观察期间的客户端源码](https://github.com/wanliqun/conflux-chain-analytics/blob/8819464/src/confura/core.ts#L29) · [Indexer 处置](https://github.com/wanliqun/conflux-chain-analytics/blob/8819464/src/crossspace/indexing.ts#L140)

## 服务端候选路径

下列为取得生产日志前对照本地 Confura `399d5ee0`、`go-conflux-sdk v1.6.3` 与 `go-rpc-provider v0.3.10` 的排查记录，不将其假定为生产部署版本。以生产日志定位为准；实际 DB／日志扫描、Cursor 检查和限流不再作为这两次故障的排查重点。

- **Status 原样传播。** 默认 `cfxhttp`，也可按授权路由。`GetStatus` 查每节点缓存，未命中调用 SDK，失败不缓存也不重写。Provider 直接返回上游 JSON-RPC 错误，对这种错误不在 SDK 内重试；直传的 `*jsonError` 可保留 code/message/data。#6472 的 `-32603 / Internal error` 与该路径匹配，应先找对应出站 RPC，不据此确认是哪台节点或其根因。旧本地 Rust `59ad0ac6` 的 `get_status` 本体返回 `Ok`，不足以诊断现行生产节点。[Confura Status 入口](https://github.com/Conflux-Chain/confura/blob/399d5ee0/rpc/cfx_api.go#L535) · [缓存加载](https://github.com/Conflux-Chain/confura/blob/399d5ee0/util/rpc/cache/status.go#L28) · [Provider 原样返回](https://github.com/openweb3/go-rpc-provider/blob/v0.3.10/client.go#L319)
- **Middleware、路由及 SDK 传输。** 普通错误默认编码 `-32000`；无可用节点、建连、上游 HTTP／解码错误可能走此路径。`UniformError` 可将特定 502/503/504 或熔断统一为 `server is too busy, please try again later`。Middleware 和 handler 的 panic 恢复分别用 `RPC middleware crashed`、`method handler crashed`，该版本均不生成 `-32603 / Internal error`。这组路径对 #2007 未排除，对 #6472 的确切特征不匹配。[路由](https://github.com/Conflux-Chain/confura/blob/399d5ee0/rpc/server_middleware.go#L97) · [统一错误](https://github.com/Conflux-Chain/confura/blob/399d5ee0/util/rpc/middlewares/error.go#L24) · [Provider 序列化](https://github.com/openweb3/go-rpc-provider/blob/v0.3.10/json.go#L115)
- **ScanLogs DB／上游读。** `cfxlog` 路由后本地执行扫描，并非转发同名方法。数值上界仍先查 `latest_state`，可在扫描前失败。根据 DB 水位走 DB/Fullnode/混合路径；映射、分区、MySQL 查询、解码以及上游摘要和 `cfx_getLogs` 失败都可能遇到 `-32000`。上游错误直传可保留 code；经普通 `errors.WithMessage` 包裹后，Provider 只检查外层类型，可能折叠为 `-32000`。22 ms 不支持完整跑完本地 3 秒扫描时限；不排除快速查询错误、取消或上游失败。[参数规格化](https://github.com/Conflux-Chain/confura/blob/399d5ee0/rpc/handler/cfx_scan_logs.go#L193) · [扫描分流](https://github.com/Conflux-Chain/confura/blob/399d5ee0/rpc/handler/cfx_scan_logs.go#L641) · [上游日志](https://github.com/Conflux-Chain/confura/blob/399d5ee0/rpc/handler/cfx_scan_logs.go#L1433)
- **限流、Cursor 与规范视图。** 配额/QPS 中间件显式用 `-32005`，与两次证据不符。参数反序列化错误 `-32602`；业务参数、Cursor 归属及规范一致性在 Handler 内是普通错误，也可成为 `-32000`。同参恢复削弱了确定性非法 Cursor 解释，不排除临时不同的水位、后端或规范视图。#2007 不是 `ScanLogsWithPivotAssumption`，不能归因于缺少请求方 Pivot Assumption。[限流](https://github.com/Conflux-Chain/confura/blob/399d5ee0/util/rpc/middlewares/rate_limit.go#L13) · [分类](https://github.com/Conflux-Chain/confura/blob/399d5ee0/rpc/handler/scan_logs.go#L83) · [规范读一致性](https://github.com/Conflux-Chain/confura/blob/399d5ee0/rpc/handler/cfx_scan_logs.go#L938)

## 非阻塞待办

如需继续定位上游根因，由 Confura 运维在 `main.confluxrpc.com` 按 `POST /`、客户端精确 UTC ±2 秒、方法和参数检索；结合生产 `reqid`、边缘请求 ID、实例及部署版本关联网关、Confura 与节点。账本序号不是服务端关联键。

- #2007：匹配上表 `reqid:14` 和完整 Filter、Cursor、Limit，关联 `cfxlog` 路由及 `latest_state` 的出站解析调用，核对节点原始错误。对照 #2000 首屏和 #2013 同参空页是否使用同一后端。
- #6472：匹配上表 `reqid:1`、`cfx_getStatus([])`、200、`-32603`，核对路由、缓存是否未命中、SDK 出站及节点原始错误。若没有出站证据，再查网关改写、路由错误及异常栈。#6473 与失败间隔近 15 小时，不能用来证明同一后端即时恢复。
- **Confura 优化：**评估固定数值历史范围是否可避免解析 `latest_state`；保留参数、边界和规范一致性检查。本轮不修改服务端。
- **Analytics 优化：**记录每批重复查询链身份的开销；后续按观测证据评估减少重复预检，不能跳过必要的链身份、finalized 和 Pivot 校验。本轮不修改查询频率。

## I08 联合候选处置

- 只读 RPC 的 `-32603` + `Internal error`、或 `-32000` 且消息包含 `Internal error` 纳入瞬时故障。每轮最多三次尝试（退避 1 秒、2 秒，另受运行侧限速和截止约束）；其他未知 `-32000`／`-32603` 仍最多一次试探。重试保留原 JSON-RPC ID、参数和请求 Cursor。瞬时耗尽抛 `CoreUnavailable`，进入既有轮询等待；未知持续、限流和永久错误暂停进程。显式非法 Cursor 保留原重扫验对路径。
- 服务器报告规范视图不一致时暂停，不把它的错误文案当作链上冲突证据。已有 Pivot 或事件冲突的证据落库及受影响核验失效规则不变。HTTP Freshness 仍取自持久化索引与有效核验截止，而不是最近一次 RPC 请求时间。
- `cfx_rpc_failure` 日志记录尝试序号、脱敏 RPC 参数/消息/Data、时间、响应状态和可用关联 ID；Checkpoint 中另记已存 Cursor。正文不落日志。联合验收必须接入批准的计量/限速：可沿用逐发包的 `fetch` 计量包装，或在 `beforeAttempt` 接入守卫，选其一计费。预算拒绝不能按网络故障重试；不以直接运行无计量入口替代联合验收。

隔离网络回归（Node 24.23.0、PostgreSQL 17.12）：`npm test` 40/40，CFX Indexer 集成 17/17，CFX Analytics 集成 11/11；与 Meson `c0114d5` 离线组合后 `npm test` 45/45。两种 HTTP 200 故障均以生产消息做 Mock：首次故障同参恢复，连续三次故障进入等待，同一进程从已存 Cursor 接续，原始日志及事实与无故障基线一致。预算拒绝与截止中止均不再发包；限流、Cursor 重扫和冲突失效回归通过。新增主网 RPC 为 0，未验证联合真实运行。
