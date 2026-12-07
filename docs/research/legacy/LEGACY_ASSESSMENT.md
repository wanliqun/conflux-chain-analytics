# Conflux Chain Analytics 旧项目评估与迁移准备

评审稿 · 2026-12-04 · 旧仓库 `wanliqun/conflux-mcp-demo` · Go 对照版本 `6677cb31e5c913da14d6a811b5ff795d80e939bd`

## 1. 项目背景与现状

旧项目回答两个不同的问题：CFX 和 Token 如何在 Conflux Core 与 eSpace 之间流动，以及外部链通过 Meson 与 Conflux eSpace 发生了哪些已完成操作。例如，一笔资产从外部链经 Meson 进入 eSpace，随后通过 CrossSpace 进入 Core，会产生两类活动。把两段都记为生态外部流入会重复计算。旧产品由服务端计算指标，AI 选择工具、解释结果。场景要求一次响应能说明协议、期间、单位、地址角色和数据新鲜度。[原始 SPEC §§1–5](SPEC.md) · [业务场景 U01–U14](docs/USE_CASES.md) · [产品探索背景](docs/PROJECT_BRIEF_FOR_PRODUCT_EXPLORATION.md)

**迁移起点。** 建议以修复后的 Go 版本、归档的链上输入和独立对账结果共同建立基线。本地分支 `codex/bridge-accounting` 比本地 `main` 和本地远端跟踪引用 `origin/main`（`30937b5`）多 16 个提交。已只读核对远端 PR #1，其 head 与本评估版本一致，2026-11-26 已合并。PR 记录了两条流的隔离重建结果，生产部署版本、生产库切换情况及当前同步位置仍未知。直接从本地 `main` 导出预期值会沿用旧计数和精度规则。[PR #1 及验收记录](https://github.com/wanliqun/conflux-mcp-demo/pull/1) · [重建说明](docs/BRIDGE_REBUILD.md)

**本次已定边界。** 新仓库为 `Conflux-Chain/conflux-chain-analytics`，采用 TypeScript，承担独立索引与分析职责，经 HTTP API 和 OpenAPI 向 MCP Hub 提供数据。2026 年 12 月底交付可上线展示的 Q4 MVP。本报告记录旧行为和待评审的迁移建议，数据库、框架、部署拓扑及具体 API 设计留给新项目的设计阶段。

**证据读法。** “已验证事实”指本次核对的源码接线、提交、档案或实测，测试与环境见第 6 节。“历史记录”保留当时的版本、验证范围和来源。“历史决策”仅在文档有说明时归因。“代码推断”标记由实现推出、尚无相应运行验证的影响。“建议／待确认”供本次人工评审，不代表既定需求。

**资料边界。** 已检查本地 Git 可达历史、旧 SPEC、协议发现与上线审查、实现及配置、迁移 001–009、测试、场景表、研究快照和 PR 验收。工作区中开发计划、组内评审稿 v0.4–v0.6、Meson 调研及其原始证据目录均未纳入当前提交，新仓库单凭 Git SHA 取不到这些材料。已跟踪的 73 条紧凑测试向量仍可从该 SHA 获取。另有旧配置备份和约 1.1 GiB 的本地 `conflux_analytics.sql`，仅核对转储表名及结束标记（2026-10-08，8 张表），没有逐行验证其数据或导入数据库。[研究包清单](docs/research/meson-2026-11-23/README.md) · [已跟踪测试向量](testdata/meson/compact/events.jsonl)

## 2. 业务能力清单

“已实现”表示在 Go 正常查询入口能得到相应结果。依赖资产或数据区间的能力单列条件。四个入口的用户问题和实现可分别追溯至[场景登记表](docs/USE_CASES.md)、[工具注册](internal/mcp/server.go)、[CrossSpace 服务](internal/service/crossspace.go)和 [Meson 服务](internal/service/meson.go)。

| 用户要回答的问题 | 现有能力及状态 | 可观察的边界 |
|---|---|---|
| U01–U03 最近一个月跨空间活动如何，最近七天转了多少 CFX，哪个方向更多 | 已实现。`get_cross_space_summary` 返回双向 CFX、次数、净流量、地址、Token 活跃度及每日趋势。`get_cross_space_stats` 可限定方向或按方向分组 | CFX 次数只含 native。全资产次数还含 Token。净值允许为负 |
| U04、U07 半年趋势与活动峰值 | 已实现。stats 按日、ISO 周或月分组。summary 提供每日次数及次数最高日期 | 半年用显式时间区间。金额峰值需要按指定指标取数，summary 的峰值依据次数 |
| U05、U06 有多少参与地址，哪些 Token 最活跃 | 已实现期间内来源、目标和参与地址去重，以及按 Token 次数排序的摘要。通用排行部分实现 | 地址加空间前缀。榜单按次数，通用 Top N、占比和排名变化未实现 |
| U08 与上一个等长期间相比有何变化 | 已实现。summary 提供对照期间，以及双向 CFX 总量、CFX 次数和参与地址数变化率 | 前期为零时百分比为空。逐方向归因仍缺 |
| U09–U11 Meson 流入／流出多少，连接哪些链，涉及哪些资产 | 已实现。`get_cross_chain_summary` 分方向列次数、Token、来源／目的链。`get_cross_chain_stats` 按资产、方向、链及时间过滤或分组 | 金额为本地完成操作对应的协议编码毛额，只能逐资产发布。链分布能用于排行，摘要本身按链键排序 |
| U12、U14 有多少 Conflux 地址参与，半年活动如何变化 | 已实现地址数、每日次数、按期间和链分组的统计。U12 的现有交付是去重数 | 本地入向取收款端，出向取付款端。查询单个地址轨迹、地址明细及资金去向尚缺 |
| U13 Meson 与前期如何比较 | 部分实现。summary 给出前期入向次数、出向次数和 Conflux 地址数 | 缺前期起止时间、逐资产金额差额和变化率。原场景的完整回答仍需补充 |
| 明细、排行、大额活动、分布、集中度 | 部分有计算基础，原路线图的完整 B1–B4 尚未交付 | 已有事实、分组及固定排序。缺通用地址角色过滤、阈值、稳定明细翻页、Top 分母及分布接口 |
| 首次观测、留存、跨协议交集、到账及订单分析 | 未实现为对外能力 | 首次观测依赖历史起点。远端事件关联、实际多资产到账与本地操作计数各需独立证据 |
| ShuttleFlow、LayerZero | 均未实现索引与查询。`enabled: false` | ShuttleFlow 是历史桥接、领取与迁移研究候选。LayerZero 首选候选为 eSpace 上已核验的 USDT0/OFT 转账。消息发送、接收和重试不能逐条计作转账 |
| 链级活跃、交易、持仓、USD 估值、报告或提醒 | ConfluxScan 链级统计有可行性评估，产品探索有候选场景。现有服务仅提供前述协议统计 | 需要独立的来源、单位、覆盖和需求决策。协议净流量不能推算余额、TVL 或 USD |

范围依据包括[指标计划 §§3–5、8](docs/ANALYTICS_DEVELOPMENT_PLAN.md)、[两个未启用的协议](config/protocols.yaml)、[ConfluxScan OpenAPI 研究](docs/CONFLUXSCAN_OPENAPI_ASSESSMENT.md)和[扩展研究](docs/ANALYTICS_EXPANSION_RESEARCH.md)。旧项目所研究的 ConfluxScan OpenAPI 是上游数据源，本次要求交付的 OpenAPI 是新服务面向 Hub 的接口契约。

## 3. 技术架构及数据流

**已验证事实。** 写入与查询各有入口。旧 Compose 分别启动 CrossSpace native、CrossSpace token、Meson 三条同步流和 MCP 服务。服务从已落库的事实读取数据，请求期间不扫描链。下图只描述本版本的正常入口。[Compose](docker-compose.yml) · [索引入口](cmd/indexer/main.go) · [服务入口](cmd/server/main.go)

```text
Core finalized epoch                  eSpace finalized block
  ├─ CrossSpaceCall 正金额 Call/Withdraw    └─ Meson proxy 的 Executed/Released
  └─ ConfluxSide 四类 Token 完成事件              │
                  └── scanLogs 分页、补交易/回执/历史状态 ──┘
                                      ↓
                         协议解码与端点、单位判定
                                      ↓
              页事务：事实 + 新增日统计 + 待解析记录 + checkpoint
                                      ↓
             completed 事实按时间/条件取回 → Go 分组、去重、比较
                                      ↓
           读取同步边界、检查适用的金额覆盖 → 四个 MCP 查询
```

1. **确定范围。** Core 读取 `cfx_getStatus.latestFinalized`，eSpace 读取 `eth_getBlockByNumber("finalized")`。每轮冻结一个数值终点。显式 `--to` 直接成为终点，调用者需另证其已 finalized。native 内置合约跳过部署探测，Core Token 优先使用显式／已存起点，否则查历史代码。Meson 按 chain ID 与代理缓存部署高度，首次用 ConfluxScan 创建交易加 eSpace 成功回执验证。正式同步选择注册表中的第一个 Meson 合约。[范围与目标选择](cmd/indexer/main.go) · [部署发现](cmd/indexer/deployment.go) · [RPC 客户端](internal/datasource/confura/client.go)
2. **取页及恢复。** Core 用 `cfx_scanLogs` 的 epoch 区间，eSpace 用 `eth_scanLogs` 的 block 区间，默认页容量 1000。未完成页必须有游标。中断后复用原起止与不透明游标，完成后下一轮从上轮 finalized 终点加一开始。Core 游标可含物理块位置，不能当 epoch；中间页的 last committed 值与终页冻结边界应分别核对。[取页](internal/protocol/crossspace/source.go) · [同步推进](internal/indexer/sync_runner.go) · [断点存取](internal/repository/checkpoint.go)
3. **补全与失败处理。** 正向 CFX Call 需交易发起者，Token 需所属空间的历史精度，Meson 需本地资产和方法对应的身份／回执证据。RPC 客户端有重试、节流、按 ID 配对的批请求和历史结果缓存。当前 Meson 主入口逐个完成事件调用 resolver，不能把早期性能文档的整页批处理收益直接套用。页读取或事务失败保留上个断点。Meson 单条解析失败可持久保存原事件和原因并推进页，金额暂缺的事实也可关联待处理记录。CrossSpace 缺精度则在事实保存 raw、epoch 和原因。[批处理](internal/datasource/confura/batch.go) · [逐事件解析与重试](cmd/indexer/bridge_retry.go) · [Token 补全](cmd/indexer/token_metadata.go)
4. **事务与幂等。** 正常页用 MySQL READ COMMITTED 事务。唯一事实键冲突时只对首次插入的事实增计日统计。Meson 已有事实补金额时同步修正聚合并清理对应待处理记录。页断点与事实、日统计一并提交，部署／展示名缓存有各自的事务。普通同步按每条流单写者运行，没有据此验证多实例抢占和并发断点所有权。[页提交](cmd/indexer/main.go) · [事实写入](internal/repository/transfer.go) · [补金额](internal/repository/enrich_meson.go) · [断点测试](cmd/indexer/commit_test.go)
5. **读取与响应。** 查询按 UTC 时间、协议、方向及支持的过滤读出 completed 事实，在 Go 内存中分组。summary 可连带读取上一期间。精确 distinct 从匹配事实构造集合。日表保留可加指标供核算，正常查询路径没有直接用日表回答任意期间的 distinct。旧服务暴露 `/mcp` 和 `/metrics`。结构化结果及 MCP 文本是同一结果的两种交付方式。[事实查询](internal/repository/query.go) · [聚合](internal/aggregate/crossspace.go) · [服务端](internal/mcp/server.go)

**持久化资产与版本。**

| 对象 | 关键内容、主键与迁移意义 |
|---|---|
| `transfer_facts` | 事实键、协议／空间／方向、资产身份、可空精度与金额、两端角色、交易哈希、块号、日志位置、UTC 时间、可选订单 ID、状态和元数据。raw 以十进制字符串存储，Go 用大整数。006 放宽两端及金额列；业务校验仍要求已知本地角色。[模型和键计算](internal/model/transfer.go) · [001](migrations/001_foundation.up.sql) · [006](migrations/006_optional_operation_fields.up.sql) |
| 两张日表 | CrossSpace 以日、方向、资产类型和 Token 地址归组；CrossChain 以日、协议、方向、两端链及本地资产归组。日次数和 raw 合计可重算。未知金额的计数可增加，部分 raw 和不能作为可发布总量。CrossSpace 日精度要求组内全部已知且相同。[增量聚合](internal/aggregate/persist.go) · [日表更新](internal/repository/stats.go) |
| `sync_checkpoints` 及缓存 | checkpoint 键为协议、流、范围起止，含 cursor、已提交和已完成终点及更新时间。002 的实现历史表和 003 的映射反查缓存均有历史用途，正式静态解码路径不依赖它们。004 缓存部署高度，005 保存展示名元数据和重试状态。[迁移目录](migrations/) · [历史接线说明](docs/INDEXER_DECODERS.md) |
| 解析与发布证据 | 007–008 的 `unresolved_bridge_events` 按协议、交易和 log index 保存 raw、原因、尝试次数。重试优先尝试次数较少的事件。009 的 `verified_bridge_amounts` 按协议、资产、已核验 UTC 区间保存证据引用。新建库初始为空。它表达该次重建的发布资格。[发布表](migrations/009_verified_bridge_amounts.up.sql) · [覆盖查询](internal/repository/bridge_coverage.go) |

**回填方式。** 旧 Withdraw 漏扫可用独立 `core_wd_backfill` 断点重扫反向事件。计数口径、资产身份或历史单位发生改变时，旧项目选择在独立库从经核验的起点重建，重试未解析事件，核对事实、日表及查询后再考虑替换。CrossSpace 支持先存事件、按资产补历史精度。针对已审核的恒定精度 Core runtime，只有符合代码哈希、零 admin、finalized 区间等证明条件的时期才能批量恢复，中途销毁 admin 的合约只处理合格后缀。重新运行普通增量不会自动修复旧事实和派生统计。[Withdraw 回放](docs/WITHDRAW_BACKFILL.md) · [重建流程](docs/BRIDGE_REBUILD.md) · [受限历史证明](cmd/indexer/bridge_immutable_precision.go)

## 4. 数据来源及统计口径

### 4.1 哪个链上事件构成一条事实

| 来源与权威位置 | 完成条件与方向 | 资产及角色 |
|---|---|---|
| Core 内置 CrossSpaceCall，`0x0888000000000000000000000000000000000006` | 正金额 `Call` 为 Core → eSpace；正金额 `Withdraw` 为 eSpace → Core。零值消息和 Create 不在当前范围 | CFX 为 18 位 Drip。正向以 Core 交易 from 表示发起者，另存事件 mapped sender，receiver 为 eSpace 端。反向为 mapped eSpace sender 到 Core receiver。交易 origin 与实际合约调用者可能不同 |
| Core ConfluxSide 代理，`cfx:acfcrckktgx99scxwr6jtjx81yhm4ggsfatprwzb3x`；配对 EvmSide 为 `0x4f9e3186513224cf152016ccd86019e7b9a3c809` | Core → eSpace 有 `CrossToEvm`（Core 原生 Token）、`WithdrawToEvm`（eSpace 原生 Token）。反向有 `CrossFromEvm`（eSpace 原生 Token）、`WithdrawFromEvm`（Core 原生 Token） | Core 业务合约在桥操作完成后发出事件，以该事件的整数、两端账户和原资产所在空间计量。普通 Transfer、另一侧锁定、映射币铸造、phantom 交易不另计 |
| eSpace Meson 代理，`0x25ab3efd52e6470681ce037cd546dc60726948d3` | 本地 `SwapReleased(encodedSwap)` 且 outChain 为 `0x01f7` 是入向，本地 `SwapExecuted(encodedSwap)` 且 inChain 为该值是出向。Posted、Bonded、Locked、Unlocked、Cancelled 属生命周期证据 | 入向取 outToken 和本地收款端，出向取 inToken 和本地付款端。short coin type 区别于 EVM chain ID。编码中可恢复对手链，即使远端地址未知 |

CrossSpace 注册表引用官方桥仓库提交 `40c6935cdfbf85ba77c8ff11e70228bc9dd71e29` 的部署记录。扫描目标是代理或内置合约，implementation 与 beacon 提供背景。ABI 中 indexed `bytes20` 左对齐，indexed `address` 右对齐。CIP-90 映射取 Core 地址 Keccak 的末 20 字节。必须保留空间前缀以区分相同十六进制值。规范曾要求成功 Outcome，当前逐条 scanLogs 适配会构造成功状态，没有逐笔关联 Outcome。成功语义是迁移需复验的上游假设。[主网注册表](config/protocols.yaml) · [CrossSpace ABI、topic 与桥语义](docs/protocols/crossspace.md) · [生产解码与离线解码](internal/protocol/crossspace/decoder.go)

Meson v1 的 32 字节编码依次含 version、amount、salt、fee、expireTs、outChain、outToken、inChain、inToken。正式路径只解释已审核的方法布局，校验事件和 calldata。普通 release/directRelease/directExecuteSwap 有新旧签名，executeSwap 还可读取历史 posted 状态。已知 initiator 时可计算 `keccak256(encodedSwap || initiator)` 供订单关联。两种精简方法要求直接调用、成功回执、唯一匹配的业务日志和本地资产 Transfer；符合方向的 Transfer 决定本地地址。其他链的身份按可核验形式保存，如 Tron Base58Check 或链限定的协议身份。无法唯一判定本地角色时保留待解析记录。Explorer 用于早期发现和交叉核对，主同步通过链上证据解析。[Meson 发现记录](docs/protocols/meson.md) · [常规方法](internal/protocol/meson/enrich.go) · [精简方法](internal/protocol/meson/compact.go) · [归档 ABI 1.14.0 与证据来源](docs/research/meson-2026-11-23/README.md)

### 4.2 金额、次数和地址如何计算

- **一笔的单位。** `transfer_count` 统计匹配的 completed 事实。Meson 每个已验证本地完成日志计一次。主网操作键由网络、空间、协议、发出事件的合约、交易哈希和 log index 决定，可选订单 ID 或远端身份补齐时键保持稳定。CrossSpace 沿用协议 ID、方向、源／目标上下文、交易和日志位置构成的键。身份未知用 NULL，避免引入虚假地址。[键计算](internal/model/transfer.go) · [修订契约](SPEC.md#revised-bridge-accounting)
- **跨空间量。** CFX 分方向加总 Drip，向 eSpace 净流量＝正向 raw 总量减反向 raw 总量。Token 保留事件整数，查询资产以“所属空间＋地址”区分。在 Core 事件 epoch 对该 Token 所属空间的合约读 `decimals()`，Core 走 `cfx_call`，eSpace 走 `eth_call`。展示值＝raw 除以 10 的 decimals 次方。symbol 是可缺省的展示标签，CrossSpace 用查询时的链上名称缓存，不承担历史单位证明。[历史精度读取](internal/protocol/crossspace/decimals.go) · [展示名与事实补全](cmd/indexer/token_metadata.go)
- **跨链量。** 对已观察到的 Meson 完成事件，将编码毛额换算成 Conflux 侧资产最小单位。在事件块读取 `tokenForIndex` 与资产元数据。v1 普通索引 1–190 且 decimals ≥ 6 时，代码乘以 `10^(decimals−6)`。UCT 特例要求特定地址、index 255、4 位精度，协议整数 1,000,000 对应 100 UCT。native 路径还要核验历史 `_isCoreToken` 和 `_amountFactor`，历史 index 49 的三次操作共 56 CFX 毛额。资产被识别不等于换算已获准发布，最新注册表也不能外推历史。[资产解析](internal/protocol/meson/assets.go) · [历史区间读取](internal/protocol/meson/asset_ranges.go) · [PR #1](https://github.com/wanliqun/conflux-mcp-demo/pull/1)
- **金额发布。** 两类桥的 `token_volume` 需要指定资产或按资产分组，组内 raw 与精度均已知、精度一致。数据库 provider 还要求每个相关资产至少有一条核验记录覆盖整个请求期间；当前 SQL 不拼接相邻记录。失败返回 `DATA_NOT_READY`，Meson summary 保留次数、将问题资产金额置 null 并给出原因。CrossSpace 原生 `cfx_volume` 有独立路径。没有价格源或跨资产相加的总金额。[覆盖条件](internal/service/bridge_coverage.go) · [金额回归](internal/aggregate/amount_regression_test.go)
- **地址。** 来源、目标各自 distinct；参与地址为限定身份的并集。Meson 的 Conflux 地址采用入向 destination／出向 source，远端 distinct 只统计已知值。期间 distinct 必须用整个期间事实计算。日 distinct 相加会重复计算跨日活动地址，地址数也不能换算为人数。[CrossSpace 聚合](internal/aggregate/crossspace.go) · [Meson 聚合](internal/aggregate/crosschain.go)
- **时间与比较。** 请求统一为 UTC 半开区间 `[from,to)`，按链上事件时间过滤。默认滚动 30 天，可选 7／90 天、上一个自然月及 RFC3339 自定义区间。previous period 紧邻且等长。变化率为 `(本期−前期)/前期×100`，前期为空或零给 null，百分比按两位小数舍入再去尾零。日、ISO 周、月按 UTC 分桶。半年趋势需传自定义区间。[解析与比较](internal/service/crossspace.go) · [百分比和分桶](internal/aggregate/crossspace.go)
- **新鲜度。** `data_as_of` 取 checkpoint 提交时间。CrossSpace 同时读 native、token 两个断点，取较早更新时间、较低 committed 值；`start_block` 取所读范围的最早起点。缺目标返回 warning、null 时间和 0 的共同结束位置。这个起点不是两条流都齐备的最早位置，也没有证明期间连续、金额核验完成或待解析数为零。[实现](internal/service/freshness.go) · [断点测试](internal/service/freshness_test.go)

**两个能区分口径的实样。** 交易 `0x262140a4…ee64f94` 和 `0x3cc63321…c82214` 使用相同编码、向同一收款人分别支付 105.213851 USDT，计两次本地操作，订单数未知。另一笔 `0x9813c1ae…575efd5` 编码毛额 0.813995 USDC，实付包含 0.022774 USDC 与 1 CFX。两个数值回答不同问题，毛额减 ERC20 到账无法直接解释为手续费。三笔 trace 合计的 201 CFX 是支付分项样本，与上文 index 49 的 56 CFX 毛额属于不同测试集。[归档与逐笔复算结果](docs/research/meson-2026-11-23/summary.json) · [独立评审](docs/MESON_INDEPENDENT_REVIEW_CONCLUSION.md)

## 5. 历史决策及其依据

Git 时间线从 `7338a3c`（9 月 22 日，协议、场景、Schema 和指标发现）到 `02109c7`（10 月 8 日，合并式提交 Go 实现、测试及既有审查文档），再到 `30937b5`（仅修改环境变量示例）。因此 9 月整改的先后关系主要依据当时的运行记录。11 月的 16 个提交可以逐项定位；把 v0.2 修复计划或 9 月审查的“尚未修复”当成当前状态会得出相反结论。[当时的差异审查](docs/SPEC_IMPLEMENTATION_REVIEW.md) · [当时的处置记录](docs/PRODUCTION_READINESS.md) · [11 月修复计划](docs/A0_A1_REPAIR_PLAN.md)

| 问题及当时可见的方案 | 历史选择及依据 | 迁移适用性／已知限制 |
|---|---|---|
| 用户提问需要可解释指标。SPEC 区分底层 RPC、分析工具和 LLM 解读 | 先以四个结构化 MCP 工具服务 U01–U14，由服务端控制计算和单位，避免客户端临时拼装数据。[SPEC §§5–6、28–31](SPEC.md) | 保留用户任务及输出语义。新任务已把协议适配职责交给 Hub。旧记录只指定 Go、MySQL 8，**不同语言／数据库候选及当时选型的比较理由未知** |
| CrossSpace 两侧都有事件，phantom 交易会产生额外观察值 | 依据合约函数执行顺序，选 Core 的最终业务事件作为 Token 转移的依据，保留另一侧作为生命周期证据；native 正向保留交易发起者与 mapped sender 两种语义。[协议发现](docs/protocols/crossspace.md) · [解码说明](docs/INDEXER_DECODERS.md) | 可继承事件表、角色词汇和实样。是否需要加强 Outcome 关联、是否纳入 Create 保留为独立范围决定 |
| 已确认区间怎样重跑？升级时是否切换 decoder？ | 固定 finalized 范围、分页游标和事务断点。曾有 implementation/version 矩阵、升级记录及测试，正式入口采用已审查的静态业务 ABI。上线记录明确接受该项 MVP 简化。选择静态方案的量化成本比较未知。[SPEC §§23–26](SPEC.md) · [静态解码记录](docs/INDEXER_DECODERS.md) · [同步入口](cmd/indexer/main.go) | 固定输入边界与可恢复性应保留。静态 ABI 的适用期、同块升级和未知 topic 要另验 |
| 如何找 Meson 部署起点和参与地址？历史 Explorer 缺记录，反复探测昂贵 | 部署起点从历史 getCode 探测转为 Scan 创建信息加独立链上回执，缓存后复用。身份来源从 Explorer 发现样本发展为交易 calldata、posted 状态和必要的回执。未知链身份保留协议表示。[上线记录](docs/PRODUCTION_READINESS.md) · [部署验证](cmd/indexer/deployment.go) · [身份补全](internal/protocol/meson/enrich.go) | 继承证据优先级和失败语义。外部接口权限、归档深度与历史状态可读性需重新实测 |
| 历史精简调用缺远端 initiator。曾考虑停页、写跳过日志、按订单 ID／编码去重，或区分订单与操作 | 早期显式跳过以继续同步。214 行历史跳过日志去重成 73 次操作，且同编码发生两笔真实付款。独立评审提出过有订单时按订单去重；最终计划和实现固定为本地完成事件计数、远端可空、订单关联可选，失败证据可重试。`0f55fc4`、`fa8d9e1`、`06da717`、`b83dcf2`。[研究](docs/MESON_RESEARCH_REVIEW.md) · [候选意见](docs/MESON_INDEPENDENT_REVIEW_CONCLUSION.md) · [最终计划](docs/A0_A1_REPAIR_PLAN.md) | 直接继承操作单位。无法从这两笔交易判断业务订单数，发布远端 distinct 时应说明已知覆盖 |
| Token 自动发现后能否立即发布金额？老事实出现 PoD 误标、CrossSpace 默认 18 位和 Meson 非标准单位 | 选事件所在历史状态和具体协议换算规则。保留可验证计数与 raw，再按资产和覆盖期决定金额发布。分阶段补精度或在受审核的恒定 runtime 区间恢复。`6cd9609`、`95ccf19`、`b674f7c`、`eddc549`、`6677cb3`。[修订口径](docs/METRICS.md) · [隔离重建](docs/BRIDGE_REBUILD.md) | 继承证据要求和空值语义。常量、白名单、历史范围和旧数据库核验记录均需复核 |
| 修正历史语义时原地修补，还是重新索引？ | 旧计划确认版本化调整次数、优先评估部署起点重建，当时不要求兼容旧次数。最终在隔离库重建、独立枚举、重算日表，并演练重启。`cd51fec`、`37e5be3`、`a9b681b`。[计划 §§7–8](docs/ANALYTICS_DEVELOPMENT_PLAN.md) · [PR #1](https://github.com/wanliqun/conflux-mcp-demo/pull/1) | 可沿用隔离验证流程。新服务的调用方、展示范围和兼容承诺要与 Hub 重新确认 |
| 先扩新协议还是加深现有查询？ | 从组内草案演进到 11 月 24 日确认 A0/A1＋B1–B4，含分布与集中度；先做 Meson/CrossSpace 地址历史，再供 LayerZero 复用。候选协议须通过部署与样本研究。[组内评审稿 v0.6](docs/Conflux_链上分析_组内评审稿_v0.6.md) · [开发计划 §8](docs/ANALYTICS_DEVELOPMENT_PLAN.md) | 历史选择提供需求优先级。B1–B4 的完整功能、当前 Q4 新仓库排期及具体负责人需分别确认 |

## 6. 测试与验证现状

| 证据层 | 可核对的结果 | 能证明的范围 |
|---|---|---|
| **本次构建与常规测试**，12 月 4 日，Go 1.23.0 darwin/arm64，`6677cb3` | `go build ./...` 成功。禁用依赖下载、清空 `BRIDGE_TEST_MYSQL_DSN` 后运行 `go test -count=1 -json ./...`。14 个有测试的包通过，3 个包无测试文件。JSON 中 121 个测试／子测试通过、2 个跳过、0 个失败 | 首轮因沙箱禁止 httptest 监听回环端口失败，放行回环后完整重跑成功。两个跳过项为 `TestMySQLBridgeEventReplay` 与 `TestMySQLRetryMesonEvents`。本次未启用 live integration 标签、未连接生产或重新执行全历史重建 |
| **本次归档复核** | 临时复制 11 月 23 日研究目录，按 `SHA256SUMS` 验证 38 个条目；离线运行 `probe_snapshot.py`、`verify_snapshot.py`，复算后再次通过 38 项校验。73 次操作、438 个归档 RPC 响应、63 次入向释放、10 次出向执行、72 个不同编码。三笔 trace 确认 201 CFX | 可检验归档内交易、回执、资产、角色与重复编码。原容器跳过日志只给出了曾记录的样本；哈希验证归档一致性，不能证明当前生产缺口。[证据包及命令](docs/research/meson-2026-11-23/README.md) |
| **历史 Withdraw 修复**，9 月 27 日 | 交易 `0x43f7ce1f…679ebbd9` 在 epoch `0x234abd4` 反向转移 2 CFX。错误 topic 同时出现在实现与 fixture，后由 ABI 哈希和独立回执纠正。专用断点回扫 0–50,582,387 共 39 页，观察到 38,028 条 Withdraw | 当时该区间的反向补扫记录。该数为观察事件数，重叠部分由幂等键处理。不能外推后续 native 历史。[执行记录](docs/WITHDRAW_BACKFILL.md) · [ABI 哈希回归](internal/protocol/crossspace/withdraw_topic_test.go) |
| **历史 A0/A1 隔离验收**，11 月 26 日 | PR 记录 MySQL 8.0.46。Meson eSpace block **55,217,140–161,801,340** 有 **94,211** 条完成事件；CrossSpace Token Core epoch **38,651,664–161,801,340** 有 **505,542** 条。独立枚举与事实逐事件匹配，缺失、多出、重复及载荷差异均为零，待解析清空 | 两个闭区间、两条流的结果。CrossSpace native 属上一行所述的另一条流。相同的数字终点在两个空间有不同坐标意义。[PR #1 的 Validation](https://github.com/wanliqun/conflux-mcp-demo/pull/1) |
| **同次隔离验收的金额、聚合与恢复** | 重算 Meson **25,671** 组和 CrossSpace Token **11,698** 组日统计，差异为零。找回归档 73 例；扩大范围后出现 3 个跨交易共用的编码。16 个 Meson 实现区间中核对了观察到的 39 种实现／资产组合。CrossSpace 对 19 项资产取 36 个历史精度样本；两条六位精度事实合计 4 CNHC，越出核验期的请求被拒，三条 Meson native 操作合计 56 CFX 毛额 | PR 还记录 Meson 临时卷满后恢复，CrossSpace 中断再跑与同区间一次完成时事实、日表、终态断点一致。金额授权登记在隔离库的完整 UTC 日。原始全量对账产物及该库没有随本仓库交付，本次只读核对 PR 记录。[PR #1](https://github.com/wanliqun/conflux-mcp-demo/pull/1) |

**可复用的测试入口。**

- 最小链上夹具覆盖两个方向的 CFX、两个方向的 Token 和入／出各一笔 Meson。CrossSpace `TestDecodeRealFixtures` 对 expected 文件只比较 direction、asset_type、raw；Meson 基础 fixture 还断言订单及地址。旧 expected 文件中的其余字段不能一律当作已断言的契约。紧凑归档测试对重复输入验证 73 个独立键与毛额，另有六位精度的真实事件。[CrossSpace 测试](internal/protocol/crossspace/decoder_test.go) · [Meson 测试](internal/protocol/meson/decoder_test.go) · [归档测试](internal/protocol/meson/compact_test.go) · [六位精度输入](testdata/crossspace/token_core_six_decimal.json)
- 批 RPC 重排、部分重试、缓存，页失败与断点，事实／日表写入、SQL NULL，以及缺单位／混合单位返回，分属不同测试层。MySQL 两项需要已迁移的可丢弃库；带 `integration` 标签的用例需要可用的归档端点。SQL mock 不能替代真实重放和并发行为。[RPC 测试](internal/datasource/confura/batch_test.go) · [同步测试](internal/indexer/sync_runner_test.go) · [真实库重放](internal/repository/bridge_mysql_test.go) · [恢复测试](cmd/indexer/bridge_retry_test.go) · [线上历史读取用例](internal/protocol/meson/live_assets_test.go)
- 独立核对有两类。Go `indexer reconcile` 依据 ConfluxScan 返回的每日参考行比较双向 native CFX 次数和 raw，默认相对阈值 0.5%，输出逐项判定；需检查日期齐备和每项结果。Python 独立枚举 eSpace／Core 业务日志，比较交易位置及 encodedSwap／Token raw，可在小段 Meson 逐块枚举回执。CrossSpace `--events-only` 允许先核事件后补单位。两者分别回答外部汇总接近程度和逐事件覆盖，同输入跨语言回归应精确相等。[Go 对账入口](cmd/indexer/main.go) · [独立枚举与差集](scripts/reconcile_meson.py)
- U01–U14 有人工验收说明，HTTP 层有 SDK/结构化结果自动化测试；仓库没有覆盖全部 14 个问题的真实数据库逐场景输出档，也未给出目标部署的 p50/p95 实测值。可复用问题和断言，不应勾选整套端到端验收已完成。[CrossSpace 场景](tests/scenarios/U01-U08.md) · [Meson 场景](tests/scenarios/U09-U14.md) · [MCP 测试](internal/mcp/analytics_test.go) · [性能测量表](docs/PERFORMANCE.md)

## 7. 已知问题和技术债

| 证据与判断 | 对迁移的具体影响 |
|---|---|
| **已验证事实**。Compose 的 MySQL 初始化只挂载 001–005，当前实现使用到 009；旧 `skip_meson_simple_release` 配置、跳过函数和文档仍在，正式 Meson 构造走逐事件 resolver。[Compose](docker-compose.yml) · [建库顺序](docs/BRIDGE_REBUILD.md) · [正常入口](cmd/indexer/main.go) | **代码推断**：仅用原 Compose 初始化全新数据库会缺少待解析、核验等表。读示例配置不能判断精简调用是否被计入。比较前记录实际 schema、revision 和处理路径 |
| **已验证事实**。研究期的默认 18 位、历史 PoD 误标、旧订单／编码去重和跳过精简调用都曾影响结果。11 月代码和隔离验收已修正约定范围。[旧审查](docs/SPEC_IMPLEMENTATION_REVIEW.md) · [修正后的 PR](https://github.com/wanliqun/conflux-mcp-demo/pull/1) | 10 月转储可研究旧数据形态，不能直接生成修订口径的标准答案。只更换 symbol、升级查询服务或接续旧 checkpoint 都不能恢复漏掉的事实 |
| **已验证事实**。Checkpoint、待解析事件、完整 UTC 日的金额授权是三套独立证据。现有 freshness 不返回逐资产区间、未决条数或远端身份覆盖分母。[新鲜度](internal/service/freshness.go) · [金额覆盖](internal/repository/bridge_coverage.go) | **代码推断**：同步到目标高度仍可能有未解析操作；没有匹配事实时，未指定资产的分组请求可能为空。需约定“已覆盖且零活动”“未知”“金额不可发布”的区分 |
| **已验证事实**。正式路径按静态 ABI 筛选业务 topic，未知完成方法能进入待解析，但新 topic 可能在选取阶段被过滤。紧凑调用要求回执可唯一匹配；Core 原生依赖 scanLogs 的成功语义。[筛选与解码](internal/protocol/meson/source.go) · [取页](internal/protocol/crossspace/source.go) · [预检入口](cmd/meson-audit/main.go) | **代码推断**：解码成功率和空队列均不足以发现新事件类型。新期间、换代理、块内升级或多操作交易需独立枚举与样本校验 |
| **已验证事实**。查询加载时段内的事实，在 Go 进程精确去重并多次分组；生产查询样本量、峰值内存、并发和延迟基准未归档。[查询](internal/repository/query.go) · [性能文档](docs/PERFORMANCE.md) | **代码推断**：长窗口和对比查询扩大读入量；同一响应的事实与 checkpoint 分别读取，同步并发时可能来自不同提交时刻。需要冻结输入做对照，另测在线响应一致性 |
| **已验证事实**。Core Token 对账按 metadata 的 epoch，事实的 block_number 可为物理块；范围终点依空间解释。缓存按历史请求复用，磁盘缓存保留期由操作者管理。示例核验目录与数据库授权分开保存。[对账脚本](scripts/reconcile_meson.py) · [缓存说明](docs/PERFORMANCE.md) | 仅比较数值高度或复用缓存无法证明同一条链、相同 finalized 数据及相同资产版本。独立历史 RPC、磁盘与重新取证成本会影响交付 |
| **历史资料的限制**。旧 spec、数据库提案、修复前独立评审及路线图保留了被取代的字段定义、上线状态与提议。部分成果仅在工作区，PR 汇总也没有逐行附上大规模对账数据 | 交接时给每份证据标 SHA 或文件哈希、日期、来源、适用区间。旧方案可解释决策过程，固定版本的运行接线和样本用于定义可测试行为 |

## 8. 迁移资产分类

| 分类 | 应交接的内容 | 采用方式 |
|---|---|---|
| 直接继承的业务知识 | Core/eSpace 内部流动与外部 Meson 的界线、两端角色、桥事件表、成功操作／订单／毛额／实付的区别、空间限定地址、每种资产的可加性 | 写入新 Spec 的术语、公式和反例。以“两笔相同编码”和“USDC＋CFX 实付”验证读者能否正确解释 |
| 应保持一致的功能行为 | U01–U14 已实现部分、期间与零基线、正反方向、精确 raw 和 distinct、未知字段、金额核验、可重复回放后的计数和断点行为 | 按第 10 节从固定输入导出预期结果。旧行为有缺陷或新接口有意改变时，单列差异与验收依据 |
| 可借鉴的技术设计 | 固定 finalized 扫描、事务分页、稳定事件键、失败证据与重试、核验区间、事实重算日表、独立链上枚举、原始样本及哈希 | 作为设计选项和可观察约束。历史 MySQL 表、Go 函数、缓存布局仅用于解释原实现 |
| 需要重新验证的假设 | 目标 RPC 对 cursor、epoch／block、时间戳、finalized、Outcome 与历史状态的行为；ABI 和兑换因子适用期间；展示期间、单写者及容量 | 按链／代理／区间列证据和反例，确认何时可发布金额和地址统计 |
| 需要重新设计的实现 | TypeScript 下无损整数、时间与 NULL 的序列化；HTTP/OpenAPI 对 Hub 的查询、错误、覆盖与新鲜度表达；恢复、核验撤销和长窗口读一致性 | 从契约和实测推导设计，本报告不指定框架、存储引擎或任务调度组件 |
| 不应迁移的内容 | MCP SDK、传输与文本／structuredContent 双包装；旧 Go 二进制、旧 skip 开关、旧默认精度、硬编码资产标签、按编码折叠操作；旧生产配置、凭据、转储和缓存作为初始化模板 | 保留有解释价值的事故记录和脱敏向量。MCP 展示与自然语言解释留在 Hub |
| 尚待确认的问题 | MVP 演示期间与协议覆盖、B1–B4 取舍、档案授权及持久位置、Go 对照库是否可再取、实时增量与上线目标 | 由产品、数据核验人与 Hub 接口负责人在第 9 节对应问题上给出可验收结论 |

## 9. 迁移风险及未决问题

| 人工评审需作的判断 | 可用于关闭问题的证据 |
|---|---|
| **Q4 演示覆盖什么？** 是已核验的固定期间，还是要能回答截至演示日的“最近 30 天”？是否包含两种资产金额、地址、大额／排行，及 B1–B4 的哪些项？ | 为每个展示问题写明绝对 UTC 期间、所需协议、资产、返回值及可接受缺口。若需要实时结果，应从 11 月验收终点续做当前区间核验 |
| **三条流从何时开始可信？** 跨空间 native 没有本次 A1 同区间全流的验收记录。旧生产切换状况、可访问的全量隔离库、每段 RPC 可读性及成本未知 | 给出每条流起止、边界证明、独立源、对账文件与数据版本。无法提供历史产物时，用固定样本或分段重建重新取得 |
| **哪些资产和地址可以对外声称覆盖？** 已观察到的某些组合有历史金额证明。未知 selector／新资产、块内状态改变、未知远端身份仍可能出现 | 每资产列合约、单位证据、有效日期和撤销条件；对地址列分子、可观察角色及相应操作分母。未核验区间明确返回不可用 |
| **Go 与 TypeScript 不一致时谁裁定？** 旧 SPEC、fixture、当前 Go 和生产历史可能各有差异 | 以对应链位置的原始事件／回执和已审核口径判定，记录旧值、新值、独立证据、原因及评审人。未知原因保留开放 |
| **新 HTTP 调用方需要什么保证？** 现有四工具的错误结构、排序、空结果和元信息不完全统一；旧查询没有可引用的生产 p95 | Hub 确认成功与错误示例、排序、精度、时间和可用性语义。在目标数据量下记录查询窗口、并发、延迟与恢复表现后，再定上线验收值 |

## 10. 后续实施建议

**建议的第一份迁移基线是同一批输入、三份输出：Go 结果、TypeScript 结果、独立链上核对结果。** 双实现一致只能说明兼容。Withdraw 错误曾同时存在于解码器和 fixture；该问题只有第三种证据才能识别。[Withdraw 修复实录](docs/WITHDRAW_BACKFILL.md)

### 10.1 准备可重复的对照输入

1. 为每次对照保留清单：Go SHA、TS SHA、指标版本、网络、合约、ABI／topic 或 selector、每条流的含端点范围与空间、finalized 边界哈希、事件 UTC 时间、原始数据来源与 SHA-256、核验记录、预期未解析项。短期从仓库夹具与已验收的窄区间起步，能取得完整隔离库或可重建时再复核历史大区间。
2. 两边读同一份归档的 scan 页、交易、回执、历史状态，包含 cursor、raw 和链位置；不要让两边分别读取变化的 latest。查询同时固定 `now`、UTC 窗口、资产授权和 checkpoint。比较语义字段；数据库自增 ID、进程时间、MCP envelope 和 HTTP 传输细节不作为金额或身份差异。
3. 为每个 U 场景保存输入、Go 原响应、面向 Hub 的期望业务字段，以及已知偏差。例：U13 现有 Go 只给前期次数和地址数；若新规范补充时间或金额，应作为已批准的新增项，不能声称是旧接口已支持的字段。

### 10.2 分层回归与验收条件

| 层次 | 输入与比较键 | 建议验收条件 |
|---|---|---|
| 解码与事实 | 第 6 节夹具、73 条精简样本、同编码不同交易、UCT、index 49、6／18 位资产。按网络／空间／协议／emitter／tx／log index 对齐，另核 CrossSpace 旧 fact_key 回放 | 逐项比较方向、状态、身份、角色、链／epoch／block、UTC 时间、编码、raw 十进制串、decimals、NULL 和缺失原因。同一输入无未解释差异；两笔 105.213851 分别计数 |
| 身份与单位不全 | 未知远端、找不到本地唯一 Transfer、未知换算、历史 decimals 调用失败、精度变化、无核验期、区间越界一端 | 明确预期为保留可计数事实、保留可重试事件，或禁止金额。检查 summary 的 null／原因与 stats 错误；不得把未知变成零或默认 18 |
| 重建与重试 | 两个独立空数据集跑相同范围；一组不中断，另一组在页提交前后中断，重投重复日志、重复修复，再追加下一轮 | 全量事实集合、待解析集合、按资产日表及最终断点相等。失败页无部分结果；重放无新增计数；只补金额不增次数。处理中允许内部断点格式不同，须能说明继续扫描的位置 |
| 数据库与独立枚举 | 对 Meson 比较完成事件键及 encodedSwap，对 CrossSpace Token 比较事件键及 raw，对 native 再用独立回执、ABI 和 ConfluxScan 日汇总交叉核对 | 缺失、多出、重复、错载荷分别列清单，声明完整的区间应为零。未知单位另列。事实重算与两边日统计逐日、方向、链及资产精确相等。不得用 Go 对 TS 的相等代替独立来源 |
| 查询与 API | 在相同快照跑四类业务查询与 U01–U14，含跨 UTC 日／ISO 周年界、零基线、负净流、跨日重复地址、空窗口、错误筛选及一项超过 JS 安全整数的 raw | 按维度键对齐，整数、金额串、distinct、期间和单位精确相等；单测排序承诺与并列项。按既定精度比较百分比。映射错误／不可用、覆盖与新鲜度。由 Hub 按 OpenAPI 调用并复核演示问题 |
| 历史锚点 | 有条件时在第 6 节完全相同的边界、合约和口径重建，比较 94,211、505,542 及两套日分组；窄窗使用 4 CNHC 与 56 CFX 等有证据的样例 | 总量仅作快速检查，逐事件／组差异为最终依据。不同资产覆盖、未处理记录、实际到账差异和有意修订分别解释；不可重现的范围明确标“未验证” |

差异记录建议包含场景 ID、首次分叉层、事件或分组键、两边原值、输入文件哈希、关联决策及处置。只有确认口径变化后才更新期望值，并保留旧版和适用区间，避免一次重写同时改变实现和答案。

### 10.3 Q4 的评审顺序

1. **先定展示问题与数据边界。** 可从一条有固定区间和单位证据的 CrossSpace 双向 CFX 问题、一条 Meson 分资产入／出问题各选一例，另加一个金额尚未核验时的响应。核对用户是否能从回答中辨认方向、单位和截止位置。其余 B 项和协议候选逐项确认优先级。
2. **先保存证据，再设计接口。** 审阅并归档本地未跟踪研究资料。为选中问题建立“需求／场景 → 研究样本与哈希 → 口径和决策理由 → 设计／OpenAPI 示例 → 实现提交 → 回归案例 → 验收记录”的关联。每条决策保留当时考虑过的方案、适用范围及未解问题。需求、口径与技术选型可以分别评审。
3. **以可展示的结果收口。** 选定窗口完成分层对照，记录实际追赶耗时、存储和查询延迟，再由 Hub 调用验证数据与解释一致。月底能声明的协议、资产、日期和实时性以当次证据为准。尚未决定的框架、数据库及部署方案留至新仓库设计评审。
