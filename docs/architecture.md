# Conflux Chain Analytics Product Architecture

**正式基线 · 2026-12-08**

首个 Vertical Slice 用近期 Core 主网小窗口打通「真实主网数据 → Indexer → PostgreSQL → Analytics Service → HTTP API」。通过真实 HTTP 调用取得已核验的双向 CFX 统计并追溯链上证据，再以新增数据验证有效覆盖推进。Conflux MCP Hub 是整体产品的目标调用方，由其负责人独立推进接入。[Product Requirements](requirements.md#q4-交付范围与验收) · [A-04](decisions.md#a-04-service-interface--delivery-boundary)

| 状态 | 依据与范围 |
|---|---|
| 已确认 | TypeScript 独立服务，Cross Space 和 Cross Chain 保留各自统计语义，Analytics Service 独立于服务协议。首期交付只读 HTTP/OpenAPI。7 天为初始数据基线，Q4 生产覆盖目标为最近 30 天，延迟与 SLA 按实测确定。[Blueprint BP-04–07](blueprint.md#bp-04-business-domains) · [架构评审决定](decisions.md#product-architecture-集中评审) |
| 已观察 | Analytics 基线 `41b5488` 包含产品文档、旧研究和夹具，应用代码和测试入口待建立。旧 Go `6677cb3` 的 Token 与 Meson 有固定范围的隔离重建证据。 |

## AD-01 Technology Stack

| 层 | 技术选择 | 实施边界 |
|---|---|---|
| Runtime 与构建 | Node.js 24 LTS、TypeScript strict、ESM、npm lockfile，`tsc` 编译后运行 | 与已有 TypeScript 环境接近，支持标准 `fetch` 和 Node 测试工具。启动时锁定受维护的补丁版并验证依赖兼容。[Node.js 支持周期](https://nodejs.org/en/about/previous-releases) |
| HTTP 与契约 | Fastify 5，以路由 JSON Schema 和 `@fastify/swagger` 生成受版本管理的 OpenAPI 3.0 契约 | 少量只读路由可共用验证和文档。用 Node 24 跑构建、路由测试和 OpenAPI 导出冒烟。[Fastify LTS](https://fastify.dev/docs/latest/Reference/LTS/) · [OpenAPI 生成插件](https://github.com/fastify/fastify-swagger) |
| 存储与访问 | 本地基线 PostgreSQL 17，生产主版本按目标环境确定。使用 `pg`、原生参数化 SQL 和 `node-pg-migrate` 管理的版本化迁移 | SQL 和迁移面向 PostgreSQL。单笔 `uint256` 用 `numeric(78,0)`，总量和净值用不设该位数上限的 `numeric` 计算并无损取回。[A-01](decisions.md#a-01-database--technology-stack) · [PostgreSQL 数值类型](https://www.postgresql.org/docs/17/datatype-numeric.html) · [Node PostgreSQL 事务](https://node-postgres.com/features/transactions) · [迁移工具](https://salsita.github.io/node-pg-migrate/upgrading) |
| RPC 与 ABI | Node `fetch` 调用所需 JSON-RPC 方法，viem 做严格 ABI 解码和 Keccak，`js-conflux-sdk` 的 `address` 工具做 CIP-37 转换 | 显式区分 Core 的 epoch、pivot 和地址，与 eSpace 的 block 和地址。限定每个 RPC 的超时、响应校验与重试条件。Core 地址往返、ABI 哈希与已知真实事件均用固定夹具检查。[Conflux RPC](https://doc.confluxnetwork.org/docs/core/build/json-rpc/cfx-namespace/) · [viem ABI 解码](https://viem.sh/docs/contract/decodeEventLog) · [Conflux JS SDK 地址工具](https://doc.confluxnetwork.org/docs/core/tutorials/js-conflux-sdk/) |
| 测试 | `node:test`、`assert/strict`、Fastify `inject`，独立 PostgreSQL 容器做集成测试 | 单元、契约和数据库验证各有明确入口。用真实事务测试中断、读快照和幂等。[Node.js 测试工具](https://nodejs.org/docs/latest-v24.x/api/test.html) |

## AD-02 System Structure

一个仓库和一个构建产物，Indexer 与 HTTP 各有一个常驻进程入口。Analytics Service 定义查询输入、结果和统计业务规则，以读接口获取一致快照。HTTP 负责校验、序列化和 OpenAPI。协议适配模块用链上证据生成领域事实，持久化模块负责事务和查询读接口的实现。

```mermaid
flowchart LR
    core["Confura Core / eSpace RPC"] --> collect["Indexer 与协议适配"]
    collect -->|"单页事务"| db[("PostgreSQL 事件、事实、进度与核验")]
    evidence["独立链上来源及固定回归证据"] --> verify["对账与覆盖核验"]
    db -.->|"读取待核验事实"| verify
    verify -->|"范围、差异与核验状态"| db
    client["HTTP 调用方"] -->|"按 OpenAPI 调用"| http["HTTP Interface"]
    http --> analytics["Analytics Service"]
    analytics -->|"只读一致快照"| db
```

| 职责 | 代码依赖方向 |
|---|---|
| Cross Space、Cross Chain | 维护事实、业务角色和指标定义。共同使用链位置、资产身份和无损金额等值类型。 |
| Indexing | 依赖协议适配、RPC 与页事务接口，负责范围、分页和恢复。各协议适配依赖本领域的事实类型，根据事件、回执和版本规则产出已解析事实或待解析证据。 |
| Analytics Service | 依赖领域定义及查询读接口。服务决定统计规则、查询范围和质量判断，存储实现负责执行所需的 SQL 计算。 |
| 基础设施与进程入口 | PostgreSQL 和 RPC 适配实现应用所需的接口。进程入口负责组装和配置。HTTP 依赖 Analytics Service，负责校验、序列化和 OpenAPI。 |

### 首个 Vertical Slice

只接 Core 的 CrossSpaceCall。选择近期已 finalized 且有双向样本的窄窗口，保存规范日志、原生 CFX 事实、Checkpoint 和核验记录，按完成证据验证结果决定是否采集回执。首次对整个发布窗口独立对账。通过真实 HTTP GET 查询该窗口，核对方向、Drip 与展示量、净流向和截止位置，定位一笔链上交易。再次查询验证后续批次的可信覆盖推进。[CS-01、DATA-04 与 Q4 交付验收](requirements.md)

扩展时，Token 增加完成事件和历史精度证据，User 从已解析的端点角色做去重。Meson 增加 eSpace 流、完成事件和协议毛额规则，先验证一个资产。USDT0 可并行研究，在核实路线、事件和单位后接入相同扫描、核验和查询边界。7 天 MVP 基线与 30 天 Q4 目标沿用同一事实与查询路径。[Q4 交付范围与验收](requirements.md#q4-交付范围与验收) · [协议优先级](decisions.md#q4-03-protocol-priority)

## AD-03 Indexing Architecture

1. **区间。** 索引仅处理 finalized 数据。每轮开始按 Core `latest_finalized`、eSpace `finalized` 解析数值上界及链身份，分页全程使用冻结的含端点范围。Core 记录 epoch 与 pivot 哈希，eSpace 记录 block 高度与哈希。每条流由网络、空间、协议和观察入口标识。增量从最后完整链位置之后接续。Core Event Timestamp 采用 epoch pivot 时间，eSpace 采用规范区块时间。原始物理块时间随日志保存。时间过滤、分桶与覆盖统一使用 Event Timestamp。Core UTC 边界用 finalized pivot 序列的两次 lower bound 推导，核验边界和已对账的中间链范围。缺少 finalized 上侧锚点则覆盖未闭合。[A-02](decisions.md#a-02-data-source--completion-evidence) · [旧索引架构](research/legacy/LEGACY_ASSESSMENT.md#3-技术架构及数据流) · [Core JSON-RPC](https://doc.confluxnetwork.org/docs/core/build/json-rpc/cfx-namespace/)
2. **分页。** 主要索引路径为 Confura 基础 `cfx_scanLogs` 和 `eth_scanLogs`。固定端点、请求契约、过滤器、范围、页大小和方向，按源契约原样保存和提交 cursor。Core cursor 可能使用物理块位置，已完成进度以 epoch 单独保存。通过配置指定端点。开发采用 I01-T02 实测的公共 Core 契约，待生产部署确定后复验链身份、分页、字段、cursor、终止及异常。[UTC 与数据源决策](decisions.md#utc-coverage-与-confura-开发基线) · [Confura 分页契约](https://github.com/Conflux-Chain/confura/blob/cb10826a2aaa6318e76be34d21b192f98a15dedc/doc/PAGINATED_SCAN_LOGS.md#response-and-completion-rules) · [固定 Go 分页实现](https://github.com/wanliqun/conflux-mcp-demo/blob/6677cb31e5c913da14d6a811b5ff795d80e939bd/internal/datasource/confura/client.go#L520-L539)
3. **提交。** RPC 读取和解码在事务外完成。单页事务一并提交原始证据、事实、待解析记录及 Checkpoint，推进前校验上一提交位置。相同身份、相同载荷的重放保持原结果。载荷冲突保留证据并撤销受影响的核验。终页回查冻结终点身份，更新已完成 Checkpoint 时同时登记链位置覆盖。核验按指标单独推进。
4. **恢复。** 对传输故障限次退避。中断后从已提交的 cursor 重放。cursor 失效、切源或需要调整页大小时，从已知边界重扫同一有限区间。缺少必要完成证据、资产单位或业务规则时，保留日志和原因供补证。finalized 链位置身份冲突时撤销受影响范围的核验，从最近可信边界重扫并按规范事件集合替换受影响事实，独立复核后重新发布。
5. **版本。** 对代理和内部合约维护可审查的生效范围，含实现或协议升级点、ABI 和解码版本。升级边界可细化到交易与日志顺序。边界或完成语义不确定时暂停相关区间的核验，补历史状态和回执。独立枚举观察入口的日志可识别由旧 topic 过滤造成的漏扫。超出近期范围的早期 Core 内置合约可能需要 trace 补证，扩大历史覆盖前单独核实。[Cross Space 协议](research/legacy/docs/protocols/crossspace.md) · [Meson 协议](research/legacy/docs/protocols/meson.md) · [Confura 历史内部合约事件](https://doc.confluxnetwork.org/docs/core/conflux_rpcs/)

### CrossSpaceCall 完成证据专项

现有 CS-01 计入已验证成功的正金额 `Call` 和 `Withdraw`，以原始 Core 交易的规范日志定位操作。Phase 1 早期先验证规范日志能否证明成功。证据充分时直接索引规范事件。若还需完成状态证据，再引入必要的 Receipt 或 `Outcome` 处理，按交易复用证据。`Outcome` 关联规则以专项结果为依据。[CS-01](requirements.md#cross-space) · [A-02](decisions.md#a-02-data-source--completion-evidence)

评审指出 Conflux Rust 的 `cross_space.rs` 和 `frame_return.rs` 提供了失败执行帧回滚且丢弃失败 Substate 的源码线索。仍需确认目标协议版本中失败调用的 `Call` 和 `Outcome` 是否进入最终规范日志。固定 Go 实现的成功判定有已知代码问题，旧统计的实际影响待独立对账判定。[Conflux Rust](https://github.com/Conflux-Chain/conflux-rust) · [CrossSpaceCall ABI](https://doc.confluxnetwork.org/docs/core/core-space-basics/internal-contracts/crossSpaceCall/) · [双向 CFX 夹具](research/legacy/testdata/crossspace/README.md)

优先使用目标协议版本源码、真实链上数据和可控测试，覆盖以下场景。

- 正常 `transferEVM`，以及携带 CFX 的成功和失败 `callEVM`。
- 外层交易捕获跨空间调用异常，以及同一交易多次 CrossSpaceCall。
- `Withdraw` 的独立完成证据。
- 同一输入下核对 ScanLogs、getLogs、Receipt 和必要的 Trace，记录最终规范日志及成败。
- 核实正金额 `Create` 是否构成原生 CFX 跨空间流动，并记录对现有统计范围的影响。口径调整按需求变更流程确认。

## AD-04 Data Model

下表为逻辑记录和约束。首个 Vertical Slice 只落地对应的字段和索引。新增协议保留本身的业务语义，根据实际查询增补事实字段。

| 记录 | 首期字段与约束 |
|---|---|
| 链上事件与原始证据 | 网络、空间、交易哈希和稳定的规范日志位置构成唯一键。保留发出者、区块哈希、Core epoch／物理块或 eSpace block、RPC 原始日志位置、Physical Block Timestamp、Event Timestamp 和 topics/data。用独立回执样本验证各数据源的日志位置语义。所需完成证据与事实可相互追溯，另存冲突证据及其区块身份。 |
| 业务操作事实 | 在协议范围内以规范完成事件为唯一锚点。稳定身份与解码版本、远端地址、订单 ID 或 GUID 分开。重放、补证和修正按同一操作更新。Cross Space Token 以 Core 官方桥的完成事件计数。Meson 以本地完成事件计数，保存编码毛额和方向。USDT0 以经核验的本地发送或接收事件计量，跨端关联独立维护。 |
| 资产与金额 | 资产身份为网络中的链或空间，加 native 标记或 Token 合约地址。跨空间映射按已核验的有效范围表达。首期按 1 CFX 等于 10¹⁸ Drip 换算。Token 与协议单位按事件所在历史位置核对，保留精度、金额阶段、规则和证据。Node 用 `bigint` 或十进制字符串，HTTP 的 raw 与展示量均为字符串。 |
| 地址与角色 | 地址按网络、链或空间及规范化字节识别。Core 交易发起者、mapped sender 和收款端分别保存。Meson 加本地付款端或收款端。证据不足时保留未知原因，User 统计按约定角色及空间在整个期间去重。 |
| 扫描与核验 | Chain Checkpoint 保存冻结区间、源请求和版本、cursor 及已完成边界。Verified Time Coverage 独立保存 UTC 区间、边界锚点及证据。Observed Time Range 从指定范围内的事实派生 Event Timestamp 的 MIN/MAX，无事实时为空。解析分别记录事件、资产、金额和角色状态。核验绑定协议、流、资产、指标、规则／事实版本和证据。链上截止位置与时间用于 Freshness，进程心跳用于监控。 |

查询在同一个 PostgreSQL `REPEATABLE READ READ ONLY` 事务读取事实、样本和质量记录。事实更正和受影响的核验失效同事务提交。独立对账记录所检查的范围版本，发布前核对该版本仍有效。金额、次数和地址各自判断可用性，未变化的已核验范围可继续服务。只有相应区间已完整扫描并核验，才将无活动表达为零。[BP-05](blueprint.md#bp-05-quality-attributes) · [PostgreSQL 读一致性](https://www.postgresql.org/docs/17/transaction-iso.html)

## AD-05 Analytics Architecture

- 按协议、UTC 时间、方向和资产筛选事实，在 PostgreSQL 做精确 `SUM`、`COUNT`、日分桶和期间去重。Analytics Service 决定过滤条件、金额阶段、净流向公式、覆盖交集和结果语义。首期按 `[from,to)` 计算两方向的正金额和操作数，净量为向 eSpace 金额减去向 Core 金额，日分桶沿用相同事实与覆盖。来源、目标以及端点并集均按整个期间精确去重。
- 各指标使用自己的已核验有效区间，组合指标取依赖流的可比区间交集。区间不连续时明确列出有效分段和缺口，净量的两个方向使用同一有效区间。金额在同资产、同阶段和同单位下计算。Cross Space 内部流转、Meson 编码毛额与 USDT0 本地发送或接收各自保留统计范围。样本交易取自同一过滤和快照。
- 用 7 天与 30 天样本记录查询计划、p95、并发、读写成本和数据库大小。只有目标查询确需优化时才为可加指标引入日预聚合，再以事实复算并联动修正、重放和核验状态。期间地址数继续从事实去重。缓存随实际性能证据评估。[Product Requirements](requirements.md#服务接口与运行) · [旧项目评估 §7](research/legacy/LEGACY_ASSESSMENT.md#7-已知问题和技术债)

## AD-06 Service Interface

首个概览 `GET /v1/cross-space/cfx/summary` 提供双向 CFX 统计。输入 `from` 和 `to` 为必填 RFC 3339 UTC 字符串，区间含起点、不含终点。概览返回各方向金额与操作数、向 eSpace 的有符号净量、UTC 日趋势及同范围交易引用。交易引用包括网络、空间、交易哈希、链位置和规范日志位置。金额包含 raw、展示量和单位，CFX 结果固定声明 Drip 与 18 位精度。[API-01](requirements.md#服务接口与运行)

| 查询结果 | 给调用方的信息 |
|---|---|
| `complete` | 该指标覆盖整个请求期间。已核验的无活动返回零，证据来自范围核验。 |
| `partial` | 给出原请求期间、各有效分段、缺口及原因。金额和次数描述实际覆盖，净量同时说明双向共有的有效期间。 |
| `unavailable` | 对应值为空，说明未接入、缺少覆盖或解析、核验证据等原因。事件数量已知但资产单位未知时，可分别表达次数与金额状态。 |

响应附上 Coverage、Resolution、Verification 和 Freshness 所需字段。每个流给出可用链位置、核验引用、链上截止时间和延迟。陈旧独立于历史覆盖状态，判断阈值由实际运行数据确定。中断时沿用最近已核验范围并披露停止增长的链上截止点。[DATA-01、DATA-04](requirements.md#数据覆盖时效与质量)

| 边界 | 职责 |
|---|---|
| Analytics → HTTP | 合法业务查询用 HTTP 200 返回结构化指标状态。非法请求和权限失败用 4xx，服务异常用 5xx。HTTP 层校验时间、查询范围和参数。 |
| HTTP → OpenAPI | 固定 `operationId`，定义业务参数、时间边界、单位、空值和错误。响应限定时间跨度、日桶与样本数，按实际 HTTP 调用验证查询与超时预算。 |
| 项目交付 | 提供 API 文档及调用示例，使用实际运行的 HTTP 服务完成接口和数据验收。 |

Hub 接入使用本项目交付的 HTTP API 和 OpenAPI。接入实施及整体产品的 Hub 调用验收由 Hub 负责人独立推进。[A-04](decisions.md#a-04-service-interface--delivery-boundary)

## AD-07 Deployment & Operations

- 单仓库、单镜像、单数据库。HTTP 与 Indexer 作为两个进程独立运行。开发和隔离验收用 Docker Compose，目标环境优先复用团队已有容器运行方式和持久 PostgreSQL。迁移以一次性命令执行。独立对账可先用按需命令，持续更新时由现有运行环境调度。应用配置注明网络、RPC、数据起始范围、数据库与查询预算。目标环境注入凭据，HTTP 使用只读数据库身份，Indexer 持有事实与进度写权限，核验登记使用受控身份。HTTP 入口按环境配置调用权限。[A-05](decisions.md#a-05-deployment--ownership)
- 每环境一个活跃 Indexer。使用同一专用 PostgreSQL 会话持有 advisory lock 并写入页事务，连接失效即停止写入，重新获锁后读取已提交 Checkpoint。Checkpoint 前值校验用于检测进度冲突。新增流可沿用同一进程。目标数据库连接方式须保留会话语义。[PostgreSQL 会话锁](https://www.postgresql.org/docs/17/explicit-locking.html#ADVISORY-LOCKS)
- HTTP 健康检查分别报告进程存活与数据库可读，数据新鲜度由业务响应单独表达。结构化日志记录请求 ID、流、冻结范围和失败原因。指标观察扫描与核验位置、链上截止、待解析量、最后进度、RPC 开销、回填速度、数据库写入和查询 p95。数据库持久化和备份恢复沿用目标环境现有能力，验收时对恢复后重放结果做核对。告警时效与 SLA 由运行实测确定。[Product Requirements OPS-01–02](requirements.md#服务接口与运行)

## AD-08 Verification Architecture

首次发布前完整核验拟发布范围，之后核验新增区间和受修正影响的区间。初期人工复核独立对账结果，MVP 逐步自动化核验和范围登记。核验代码从实际数据流的独立对账需求出发。事实修正与受影响的核验失效在同一事务提交。[A-03](decisions.md#a-03-verification--availability)

| 层 | 最小验证与证据 |
|---|---|
| 固定历史回归 | 固定实现和指标版本、UTC 窗口、主网、ABI、链位置与 finalized 哈希、输入来源和摘要。先回放 CFX 双向夹具、失败、负净量、零值、多次调用和重复。迁移能力比较固定 Go、TS 和独立证据的事件集合、方向、raw、单位、角色和聚合。由独立 ABI、回执与已审核口径判定差异，记录批准的口径变化。后续加入 Token 六位精度、Meson 73 个精简样本、历史单位和重复编码。 |
| 动态生产对账 | 对同一 finalized 范围用独立来源做分段 `getLogs` 或逐 epoch／block 的回执枚举。独立路径自行确定边界、事件和解码。拟声明完整的范围内，缺失、多出、重复和错载荷均为零，再按要求复算金额、次数、角色及日统计。用同一流程核对空窗、断源与恢复、连续两个 UTC 日切。记录 7 天和 30 天回填及持续同步的 RPC、库写入、耗时与延迟。 |
| USDT0 与其他新增协议 | 以审核过的业务定义、每个拟发布方向的真实交易回执和独立日志验证。核对部署、对端 EID／链 ID、local/shared decimals 与金额换算。用样本区分资产事件、Endpoint、消息重试和 compose。只有发布双端关联时才验收 GUID 等关联证据及去重。 |
| 真实 HTTP 调用 | 依据 OpenAPI 调用实际运行的 HTTP 服务。检查有效请求、已核验零值、覆盖缺口、协议未接入、非法参数、无权限和服务故障。用查询结果追溯一笔真实交易，重复查询观察新覆盖。记录环境、Analytics 版本、查询窗口、结果和覆盖证据。 |
| 数据库与恢复 | 在隔离 PostgreSQL 验证 schema migration、最大 `uint256` 往返及超 78 位合计、提交前后中断、持锁连接失效、重复投递、载荷冲突和核验撤销。与同区间一次完成的事实、聚合、解析、核验和最终进度逐项对照。 |

首个 Vertical Slice 使用窄窗、双向固定夹具及后续一批真实数据。MVP 增加 7 天、两次 UTC 日切、Meson 单资产和运行恢复验证。Q4 Delivery 对最近 30 天及实际发布能力出具对应证据。Go 参考版本和各层验收范围以已确认需求为准。[D04](decisions.md) · [Q4 分层验收](requirements.md#q4-交付范围与验收)

### 旧项目知识的使用

| 复用 | 本项目重新设计 |
|---|---|
| 直接复用真实夹具、历史协议资料、场景与核验记录，固定 Go 作为可运行参考。 | 重新实现 TypeScript 无损值类型、SQL 查询与一致读、按指标披露可用性、HTTP/OpenAPI 结果和错误语义。 |
| 沿用已核实的完成事件和单位规则，以及 finalized 范围、事实与断点原子提交、幂等、待解析补证和隔离重建等机制。 | 依据目标 RPC 实现终页与恢复，给核验范围加版本和撤销，依据运行数据选择聚合优化。旧 Go、MySQL schema、日表和 MCP 包装用于行为对照。 |

旧 Go 隔离 MySQL 验收记录了 94,211 条 Meson 完成事件、505,542 条 Cross Space Token 事件及指定范围的重启恢复。CFX native 有独立保存的双向夹具和 Withdraw topic 修正。完整分段报告与部分恢复原件缺失，首期从选定真实范围构建并重新取证。[Go 验收记录](research/legacy/docs/research/GO_REFERENCE_VALIDATION.md) · [旧项目评估 §§6、8、10](research/legacy/LEGACY_ASSESSMENT.md) · [迁移清单](research/legacy/MIGRATION_MANIFEST.md)

## 待实证事项

| 事项 | 影响 | 所需证据 |
|---|---|---|
| 目标主网端点与独立来源 | 影响首个主网窗口的可信发布。 | 在生产端点复验链身份和 ScanLogs 契约，并独立复核 UTC 边界与规范事件。 |
| CrossSpaceCall 完成语义 | 影响原生 CFX 事实判定与额外 RPC 成本。 | 专项验证确定成败证据、`Outcome` 处理条件和 `Create` 对口径的影响。 |
| 目标环境 PostgreSQL | 影响目标环境上线。 | 确认版本、可用性、访问条件、会话锁、备份及恢复。 |
| 7 天与 30 天的运行表现 | 影响实际覆盖、查询预算和 SLA。 | 测量回填、RPC、数据库、同步时效及 HTTP 延迟和并发。 |

后续协议的实证事项及 ShuttleFlow 优先级按 Requirements 跟踪。[已确认需求及待验证项](requirements.md#延后与待确认)
