# Conflux Chain Analytics Product Requirements

**已确认 · 2026-12-08**

**2026-12-15 修订，优先于下文原基线**：[验证窗口决策](decisions.md#2026-12-15--q4-验证窗口修订)替代 DATA-04、OPS-02 和 Q4 Delivery 中固定 7/30 天回填与测量要求。按实际选定的 3、5 或 7 天窗口记录覆盖、实测成本与缺口，不要求 30 天回填。

2026 年 Q4 的目标是在目标环境交付 Cross Space 和 Cross Chain 核心统计，整体产品以 Conflux MCP Hub 为目标调用方。先用真实主网的 Cross Space 双向 CFX 打通到本项目 HTTP API 的链路，再逐步扩展统计、数据覆盖和协议支持。交付分为 [Vertical Slice、MVP 和 Q4 Delivery](#q4-交付范围与验收)。[Q4 评审决策](decisions.md#q4-01-functional-scope)

## 产品边界

TypeScript 独立服务负责索引和计算，首期交付只读 HTTP API 和 OpenAPI，由 Hub 负责人独立推进接入。Cross Space 统计 Conflux 内部流转，Cross Chain 统计 Conflux 与外部链的活动。按可信边界逐项交付，完整迁移和全历史重建可在首版发布后推进。旧 Go 的 U01–U14、A0/A1 和 B1–B4 提供业务语义、历史场景和验收证据。A0/A1 的隔离验收适用于旧实现的指定版本和范围。[Blueprint v1.0](blueprint.md) · [Decisions D01–D05](decisions.md) · [A-04](decisions.md#a-04-service-interface--delivery-boundary) · [旧项目评估 §2、§5–6](research/legacy/LEGACY_ASSESSMENT.md) · [组内评审稿 v0.6](research/legacy/docs/Conflux_链上分析_组内评审稿_v0.6.md)

## 调用方与核心场景

- **目标调用方**。Conflux MCP Hub 按 OpenAPI 调用分析服务，供 AI Client 获取结构化统计。整体产品的 Hub 集成验证最终答案能否说清数字、方向、金额含义、期间、数据截止时间和证据。本项目以真实 HTTP 响应核对这些业务信息。[A-04](decisions.md#a-04-service-interface--delivery-boundary) · [Q4-01](decisions.md#q4-01-functional-scope) · [U01–U14](research/legacy/docs/USE_CASES.md)
- **首批业务使用者候选**。生态运营或分析同事用双向 CFX 概览判断资金在 Core 与 eSpace 之间如何移动，用 Meson 的分方向、分链结果了解一个具体资产的外部路线，并从结果回查交易。建议请一位业务使用者用自己的措辞完成这两类提问，再核对原始证据。重复使用频率和真实业务价值由反馈验证。[产品探索简报 §5](research/legacy/docs/PROJECT_BRIEF_FOR_PRODUCT_EXPLORATION.md)
- **其他调用方候选**。分析应用可以复用同一只读接口复查数字、生成报告。协议运营的结算排查、专门的看板和提醒延后，先验证现有业务问题是否需要这些能力。[Blueprint BP-02、BP-03](blueprint.md) · [指标开发计划 EX-15–19](research/legacy/docs/ANALYTICS_DEVELOPMENT_PLAN.md#43-m3协议扩展与补采数据)

## Cross Space

Q4 统计覆盖 CFX、Token 和 User 三个维度。User 表示有明确链或空间和角色的链上地址活动，统计单位为地址。[Q4-01](decisions.md#q4-01-functional-scope)

| ID | 行为与业务价值 | 验收条件 | 依据 |
|---|---|---|---|
| CS-01 · P0 | 查询 CrossSpaceCall 的原生 CFX 双向金额、次数、向 eSpace 的有符号净量和 UTC 日趋势，识别主要流向和活跃日。 | 按已验证成功的正金额 `Call` 和 `Withdraw` 分方向计数，精确返回 Drip 与展示量。净量等于 Core → eSpace 减 eSpace → Core，日分组与期间量一致。固定回归包含负净值、零值消息、失败操作、重复事件和一笔可独立核对的反向 Withdraw。核验 `Outcome` 或等价成功证据。 | 继承 U02、U03 和 U01、U04、U07 的基础口径。趋势和峰值的解释遵守实际覆盖。[场景 U01–U08](research/legacy/tests/scenarios/U01-U08.md) · [协议与完成事件](research/legacy/docs/protocols/crossspace.md) |
| CS-02 · P0 | 查询 CFX 和已核验 Token 在指定期间的已知来源、目标及参与地址活动，按角色识别端点。 | 来源和目标分别按空间与地址精确去重。参与地址取已知端点并集，覆盖跨日重复和同值不同空间的情形。CFX 正向区分 Core 交易发起者和 mapped sender，反向标明 eSpace mapped sender。未知端点单独披露，地址数以链上身份为单位。 | 继承 U05 的统计方式。单流和组合结果各自披露 CFX、Token 的覆盖。[UTC 时间决策](decisions.md#utc-coverage-与-confura-开发基线) · [指标定义](research/legacy/docs/METRICS.md) · [协议角色](research/legacy/docs/protocols/crossspace.md) |
| CS-03 · P0 | 查询 EVM Bridge 中已核验 Token 的双向金额、次数、单资产净量和 UTC 日趋势。以 Core 侧 `ConfluxSide` 的完成事件为准，按资产所属空间与合约地址统计。 | 核对两个方向的四类完成事件。锁定、铸造、普通 Transfer 和 phantom 交易仅作证据。单资产净量按相同资产身份和单位取正向减反向。计数和金额分别验收，覆盖非 18 位精度、同名不同资产、精度未知和日分组复算。金额使用事件发生时可验证的历史精度。 | 继承 U06 与 A1。Token 次数和金额按各自的验收结果开放。[旧项目评估 §4、§6](research/legacy/LEGACY_ASSESSMENT.md) · [协议事件表](research/legacy/docs/protocols/crossspace.md#confirmed-token-bridge-semantics) |

## Cross Chain

Meson 的 Q4 统计覆盖 Token、User 和 Chain 三个维度。USDT0 的 LayerZero 路线按自身的事件和金额阶段表达。[Q4-01](decisions.md#q4-01-functional-scope) · [Q4-03](decisions.md#q4-03-protocol-priority)

| ID | 行为与业务价值 | 验收条件 | 依据 |
|---|---|---|---|
| CC-01 · P0 | Meson 以 Conflux eSpace 为观察侧，按资产查询双向本地完成操作数、编码毛额和对手链分布。MVP 从一个已核验资产开始，逐步扩展至其他已核验活跃资产。 | 入向取本地 `SwapReleased`，出向取本地 `SwapExecuted`，按成功的本地完成事件独立计数。覆盖常规及两种精简调用。相同编码的不同操作分别计数，重放和后补订单或远端地址均保持原计数。按 eSpace 资产身份逐项核对历史映射、精度和换算规则，区分合约 Token 和原生币。方向和链的分项与同范围合计一致，HTTP 查询结果明确标注协议编码毛额。 | 继承 A0、U09–U11。编码毛额、本地实际到账、费用和全网桥流量各有独立口径。[场景 U09–U14](research/legacy/tests/scenarios/U09-U14.md) · [旧项目评估 §4](research/legacy/LEGACY_ASSESSMENT.md) |
| CC-02 · P0 | 查询 Meson 本地地址活动，以及按资产和方向统计的完成操作数、编码毛额 UTC 日趋势。调用方可查看活动变化。 | 入向认定本地收款端，出向认定本地付款端。按链或空间与地址身份，在整个期间对相应已知角色精确去重。远端身份未知时，满足条件的本地事实仍可统计。以同一窗口的完成事件及金额复算日趋势，支持核对日和期间结果。 | 继承 U12、U14 的计算方式。完整远端地址、通用链排行和半年趋势留待后续。[旧项目评估 §2、§4](research/legacy/LEGACY_ASSESSMENT.md) · [指标开发计划 EX-02–05](research/legacy/docs/ANALYTICS_DEVELOPMENT_PLAN.md#41-m1扩展现有事实数据的分析能力) |
| CC-03 · P0，须通过协议与数据验证 | LayerZero V2 以 Conflux eSpace 的 USDT0/OFT 为首个范围。发布已核验路线的本地发送量、接收量、次数及交易证据，分别表达两种金额阶段。尽早开展协议研究，与 Meson 能力建设独立推进。 | 核对部署版本、合约事件、Token/OFT 身份、对端配置、EID 与链 ID、local/shared decimals 和各拟发布方向的真实样本。按已审核业务定义、固定真实样本和独立链上证据验证。每个发布方向都有本地交易与回执。单侧证据只支持单侧结论。若发布双端关联，用 GUID 等经核验的关联证据验证去重，覆盖发送、接收、Endpoint、重试和 compose 组合。 | 新仓库首次实现，沿用旧计划的研究入口。USDT0 缺少 Go 参考实现，路线覆盖和金额换算需实证。[Q4-03](decisions.md#q4-03-protocol-priority) · [指标开发计划 LZ-01–06](research/legacy/docs/ANALYTICS_DEVELOPMENT_PLAN.md#45-layerzero-功能点) · [LayerZero 部署](https://docs.layerzero.network/v2/deployments/chains/conflux) · [USDT0 部署](https://docs.usdt0.to/technical-documentation/deployments) |
| CC-04 · 暂列 P1，待 TL 确认 | ShuttleFlow 先判断历史数据可用性。若后续确认交付，提供已核验的分链、分资产历史桥接活动，分别识别后续领取和系统迁移。 | 可行性以历史 Core/eSpace 部署、ABI、资产映射、归档范围和每个拟支持方向的完成样本为依据。查证请求与领取、旧服务与后继服务的归属。未匹配状态标为未知，迁移单列。 | 停服和迁移公告提供历史线索。链上起止、版本及归档成本待核验。[Q4-03](decisions.md#q4-03-protocol-priority) · [指标开发计划 SF-01–06](research/legacy/docs/ANALYTICS_DEVELOPMENT_PLAN.md#44-shuttleflow-功能点) · [停服与迁移公告](https://forum.conflux.fun/t/announcement-shuttleflow-is-closing-its-services-on-2023-11-08-asset-bridging-operations-will-migrate-to-zero-gravity/19507) |

Cross Space 的方向基于 Core/eSpace 内部流转，Cross Chain 的方向基于 Conflux 边界。测试一笔「外链 → eSpace → Core」的组合场景，分别追溯两段活动，外部流入只计第一段。USDT0 应用与 LayerZero 传输是同一条业务链路的两个维度。首版按协议返回结果，待金额阶段、资产、覆盖期与计数单位可比后再评估跨协议合计。[Blueprint BP-04](blueprint.md#bp-04-business-domains) · [指标开发计划 §4.6、§5](research/legacy/docs/ANALYTICS_DEVELOPMENT_PLAN.md#46-多协议统一输出)

## 数据覆盖、时效与质量

| ID | 行为与业务价值 | 验收条件 | 依据 |
|---|---|---|---|
| DATA-01 · P0 | 查询返回请求期间、实际有效期间和所需数据流的 Coverage、Resolution、Verification、Freshness。按协议、空间、资产、指标披露有效区间、已知缺口、待解析影响、核验依据及链上截止位置与时间。调用方能判断哪些结果可引用。 | Core 的 epoch 与 eSpace 的 block 分开标记。组合指标使用依赖流和核验区间的交集。对已覆盖零活动、覆盖不完整、未接入、单位未知和数据过旧分别验证响应。部分结果明确范围，缺少金额证据的组返回不可用及原因。未知资产、单位或事件保留原始证据，支持重试或再核验。 | 新增可供调用方判断的结构化质量信息，修订旧 checkpoint 写入时间被当成新鲜度、共同覆盖和已核验范围的问题。[BP-05](blueprint.md#bp-05-quality-attributes) · [旧项目评估 §4、§7](research/legacy/LEGACY_ASSESSMENT.md) |
| DATA-02 · P0 | 时间用 UTC 半开区间 `[from,to)`。Core 业务事件时间取该执行 epoch 的 pivot 时间，eSpace 取规范区块时间。时间过滤、UTC 分桶及覆盖使用同一业务时间。金额用最小单位十进制整数字符串及精确展示量。资产和地址保留链或空间，资产名称只作显示标签。地址活动按明确角色及口径表达，人数需要独立证据。 | 核对大于 JavaScript 安全整数的金额、负净量、相同时间戳、跨午夜、空窗、左右边界、finalized 上界不足、同名不同资产、时段内去重及未知单位。可识别的资产即使名称读取失败仍可按事实计数。资产发现限已接入协议的业务事件和已验证映射。 | 保留物理块时间供取证。改用 pivot 时间可能改变非 pivot 事件的 UTC 日归属和时间查询结果。发布金额时按协议版本、资产和期间核验规则。[UTC 时间决策](decisions.md#utc-coverage-与-confura-开发基线) · [指标定义](research/legacy/docs/METRICS.md) · [组内评审稿 v0.6](research/legacy/docs/Conflux_链上分析_组内评审稿_v0.6.md) |
| DATA-03 · P0 | 建立**固定历史验证基线**。用同一批固定输入复验继承的语义和关键反例，避免对照受持续同步影响。 | 固定实现版本、统计口径、UTC 窗口、网络、合约、finalized 边界及原始输入摘要。复用 CFX 双向夹具、Meson 常规入出、73 个精简向量、重复编码、Token 六位精度及缺单位反例。迁移能力的 Go、TypeScript 与独立 ABI、回执或链上对账逐项对照，金额、方向、角色和次数无未解释差异。单独记录已批准的口径差异。 | D04 的 Go SHA 为 `6677cb31e5c913da14d6a811b5ff795d80e939bd`。USDT0 按 CC-03 验证。[D04](decisions.md) · [迁移清单](research/legacy/MIGRATION_MANIFEST.md) · [旧项目评估 §10](research/legacy/LEGACY_ASSESSMENT.md) |
| DATA-04 · P0 | 建立**动态生产数据基线**。Indexer 持续增量同步。首个 Vertical Slice 使用近期主网小窗口，7 天是初始覆盖和验证基线，最近 30 天是 Q4 生产覆盖目标。查询支持实际有效覆盖范围内的时间区间，日趋势按事件时间在 UTC 日聚合。 | 按流登记主网、入口、方向、资产、首尾 epoch 或 block、UTC 范围、Data Version 及缺口。按可信 RPC 契约核对 finalized、边界和事件完整性，复跑并独立复算业务结果，用必要的回执、区块或分段对照补证。完整范围内缺失、多出、重复和错载荷均为零。连续两个 UTC 日切验证新增数据、分桶边界和真实 HTTP。验证断源时的陈旧提示及恢复。 | 同源证据可验收业务覆盖，第二来源用于异常、迁移或差异调查。覆盖期、同步频率、聚合粒度及链上截止时间分别说明。[A-06](decisions.md#a-06-可信主网数据源与业务核验) · [Q4-02](decisions.md#q4-02-data-coverage--freshness) · [D05](decisions.md) |

固定基线可先使用仓库夹具和可独立复核的小窗口。旧 Go 隔离记录中的 Meson eSpace block `55,217,140–161,801,340` 和 CrossSpace Token Core epoch `38,651,664–161,801,340` 可用作相同范围的历史对照。CrossSpace native 有另一次 Withdraw 补扫证据，完整性独立判断。原始分段报告、部分运行产物和生产切换证明缺失。固定样本证明口径，动态验收证明目标环境的当期覆盖与更新，发布需要两类证据。[Go 验收记录](research/legacy/docs/research/GO_REFERENCE_VALIDATION.md) · [迁移清单 §D](research/legacy/MIGRATION_MANIFEST.md#d-缺失未留存及恢复边界)

## 服务接口与运行

| ID | 行为与业务价值 | 验收条件 | 依据 |
|---|---|---|---|
| API-01 · P0 | HTTP API 和 OpenAPI 提供只读概览查询与证据定位。输入说明业务含义及允许范围，结果包含协议、链或空间、方向、指标口径、金额单位、有效期间和数据状态。调用方可据结构化结果解释业务。 | 依据 OpenAPI 和调用示例请求实际运行的 HTTP API，核对结构化结果的业务语义及数据质量信息。测试有效查询、无活动、非法参数、请求超出覆盖、协议未接入和数据不可用。请求超出覆盖时，保留原请求期间并指出有效区间。通过交易哈希、链位置及日志位置，从同范围的统计定位真实样本。 | 交付 API 文档与调用示例。旧四工具提供 U 场景和示例，证据定位可用定向明细或样本引用完成。[A-04](decisions.md#a-04-service-interface--delivery-boundary) · [旧工具说明](research/legacy/docs/MCP_TOOLS.md) · [组内评审稿 v0.6](research/legacy/docs/Conflux_链上分析_组内评审稿_v0.6.md) |
| OPS-01 · P0 | 值班人员可识别服务是否可用、各流已同步与已核验位置、链上延迟、待解析和失败原因。任务中断后可恢复，查询可识别过旧或受影响范围。 | 在目标配置的隔离环境执行中断及恢复，和同区间一次完成的事实、指标及最终覆盖对照。验证重复回放不重复计数，失败期间查询不给出虚假完整性。记录可复现的版本、环境、检查、故障信息和恢复结果。 | 保留旧重建与恢复的可观察结果，新增目标环境的运行验收。[BP-05](blueprint.md#bp-05-quality-attributes) · [旧项目评估 §6、§10](research/legacy/LEGACY_ASSESSMENT.md) |
| OPS-02 · P0 | 按目标调用方的访问权限、查询范围、返回量和超时边界提供服务。用目标环境运行数据确定同步延迟目标和服务 SLA。 | 分别实测 7 天和 30 天窗口的回填成本、RPC 消耗、同步速度和数据库写入成本。记录持续同步时的链上延迟，以及真实 HTTP 查询的窗口、并发、成功率和 p95。代表性查询在约定的 HTTP 服务超时预算内重复获得正确结果。超限、无权限和服务故障返回明确结果。 | 旧资料缺部署后的性能基线。在目标环境验证访问权限、查询范围、返回量和超时预算。[Q4-02](decisions.md#q4-02-data-coverage--freshness) · [旧项目评估 §7、§9](research/legacy/LEGACY_ASSESSMENT.md) |

## Q4 交付范围与验收

P0 表示 Q4 核心交付目标。各项能力按自身核验证据渐进实现和发布，本项目在 HTTP 边界按下列交付层级验收。Hub 集成及整体产品的 Hub 调用由其负责人独立推进。[A-04](decisions.md#a-04-service-interface--delivery-boundary)[Blueprint BP-07](blueprint.md#bp-07-evolution-direction) · [Q4-01](decisions.md#q4-01-functional-scope)

| 交付层级 | 核心范围 | 验收条件 |
|---|---|---|
| Vertical Slice | 近期真实主网小窗口内的 Cross Space 双向 CFX。用 CS-01 和 API-01 的最小能力打通真实主网数据 → Indexer → Database → Analytics Service → HTTP API。 | 通过真实 HTTP 调用取得双向 CFX 金额、净流向和实际期间，从结果定位一笔真实交易。独立核对金额与交易证据，再次查询能看到新增的有效覆盖。 |
| MVP | 基础 Cross Space 和 Meson 统计。以 CS-01 和 CC-01 为起点，Meson 先交付一个已核验资产。覆盖初始 7 天，达到适用的 DATA-01–04、API-01 与 OPS-01–02 验收要求。 | 通过真实 HTTP 调用查看双向 CFX 及 Meson 单资产的入向、出向和对手链分布，核对交易证据与一个缺口响应。提交持续同步、固定回归、事件完整性与独立业务复算、两个 UTC 日切、中断恢复及重复回放的证据。 |
| Q4 Delivery | 完成 CS-01–03、CC-01–02 核心统计，Meson 渐进覆盖其他已核验活跃资产。USDT0 达到 CC-03 的协议和数据质量条件后发布。生产数据覆盖目标为最近 30 天。 | 在目标环境实际发布并验收。经真实 HTTP 调用复查适用的核心查询、UTC 日趋势、地址角色、链上证据、实际覆盖与数据截止时间。按 DATA-04 记录 30 天覆盖核验、目标环境运行测量和 USDT0 证据。 |

各层验收记录实际 UTC 期间、协议、资产、指标、证据、覆盖缺口和真实调用结果。用于核验语义的历史样本注明日期。已完整覆盖而无活动的期间返回零。存在实质性交付风险时，依据数据提出范围或时效调整，由人工重新确认。已确认目标维持原验收口径直至确认调整，数据正确性标准始终适用。[Q4-02](decisions.md#q4-02-data-coverage--freshness) · [Q4-03](decisions.md#q4-03-protocol-priority)

## 延后与待确认

- **延后能力。** 通用明细与稳定分页、复杂链或地址排行、大额分析、集中度、分位数、半年趋势、全历史首次观测和 cohort。旧 U01 完整摘要、U08/U13 完整前期比较、Meson 实际到账或完整结算、LayerZero 通用消息与耗时、跨协议总量按后续需求评估。对比需要等长且可比的覆盖。U13 完整结果需注明前期边界及同资产同方向差额。零分母和缺基线的百分比均为空，并分别注明原因。后续若交付排行与分页，核对并列顺序、截断前分母及翻页无丢重。[U01–U14](research/legacy/docs/USE_CASES.md) · [组内评审稿 v0.6](research/legacy/docs/Conflux_链上分析_组内评审稿_v0.6.md) · [指标开发计划 §4](research/legacy/docs/ANALYTICS_DEVELOPMENT_PLAN.md#4-后续指标开发清单)
- **待实证。** 首发 Meson 资产及后续活跃资产名单、各协议与资产的实际可信覆盖、USDT0 各方向样本和金额规则、7 天和 30 天的回填与运行数据。依据这些结果确定同步延迟目标、服务 SLA 和可发布范围。[DATA-04](#数据覆盖时效与质量) · [OPS-02](#服务接口与运行) · [Q4-02](decisions.md#q4-02-data-coverage--freshness)
- **待外部确认。** ShuttleFlow 的实际交付优先级由 TL 确认。整体产品的 Hub 集成由 Hub 负责人独立推进。[CC-04](#cross-chain) · [A-04](decisions.md#a-04-service-interface--delivery-boundary)
