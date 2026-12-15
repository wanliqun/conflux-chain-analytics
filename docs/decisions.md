# 已确认的项目决策

## 2026-12-15 · Q4 验证窗口修订

用户确认不要求回填 30 天。替代 Q4-02 中的固定回填目标：以足以验证业务为准，先选 3 天，必要时补到 5 或 7 天，不要求逐档运行。优先复用已有同窗证据；不降低完整性、持续同步或真实 HTTP 验收标准，不改变接口查询上限。

## 初始化决策

下表记录用户于 2026-12-07 初始化时确认的选择。具体指标及验收条件见 [Product Requirements](requirements.md)。

| ID | 适用范围 | 已确认的选择与依据 |
|---|---|---|
| D01 | 项目建设 | 在独立仓库用 TypeScript 重新实现索引与分析服务。继承经过核实的业务语义、协议研究和统计口径，按新服务的需求设计实现。 |
| D02 | 产品演进 | 采用 Evolutionary Spec-driven Development。Q4 有明确交付目标，长期的产品需求将逐步发现。随确认结果建立并更新 Blueprint、Requirements、Architecture、Roadmap 和阶段文档。 |
| D03 | 服务与接口 | 统计规则和计算由 Analytics Service 负责，该层独立于服务协议。首期交付 HTTP API 和 OpenAPI，Conflux MCP Hub 为目标调用方。初始化方案设想复用 Hub 现有机制完成接入，当前交付责任与验收依据 A-04。MCP、CLI 及共用适配机制留待实际需求出现时评估。[迁移时的方案与取舍](research/legacy/MIGRATION_MANIFEST.md) · [A-04](#a-04-service-interface--delivery-boundary) |
| D04 | 迁移阶段的结果验证 | 对同一批固定输入，比较固定版 Go、TypeScript 及独立链上证据。Go 参考版本为 `6677cb31e5c913da14d6a811b5ff795d80e939bd`。双实现可能沿用同一处解码或夹具错误，独立证据用来判断统计结果。长期验证原则见 [BP-05](blueprint.md#bp-05-quality-attributes)。[旧项目评估第 10 节](research/legacy/LEGACY_ASSESSMENT.md) |
| D05 | 数据与发布 | 固定历史数据用于可重复回归验证。生产交付使用持续更新的数据。首版可以在全历史重建完成前发布，具体数据覆盖与验收条件在后续规划中确认。 |

## BP-01 Product Positioning

用户于 2026-12-07 确认采用方案 C。正式定位见 [Product Blueprint](blueprint.md#bp-01-product-positioning)。

项目初期承担 Cross Space 和 Cross Chain 数据统计，同时需要为长期业务演化保留空间，并避免与 ConfluxScan、Confura 等基础设施重复建设。

| 方案 | 取舍 |
|---|---|
| A · 跨空间与跨链专项分析服务 | 边界明确，但会限制长期业务扩展。 |
| B · 通用链上数据分析平台 | 扩展空间较大，但容易过度设计，并与现有基础设施重叠。 |
| C · 面向业务领域的链上分析服务 | 依据具体业务需求确定要建设的能力，可以从两个初始领域起步，并随需求逐步扩展。 |

采用 C 可以集中解决首批业务问题，同时为后续领域保留空间。此决定用于判断新增分析能力是否进入项目范围。评估新领域时，先明确业务问题，再确认现有设施能提供哪些数据和能力，以及服务需要补足什么。

## BP-02 Vision & Objectives

用户于 2026-12-07 确认采用方案 C。正式愿景、目标及非目标见 [Product Blueprint](blueprint.md#bp-02-vision--objectives)。

| 方案 | 取舍 |
|---|---|
| A · AI Tool Provider | 优先服务 MCP Hub，但产品价值与特定调用方绑定。 |
| B · Data Analytics Infrastructure | 统一提供分析基础能力，但存在过早建设通用能力的风险。 |
| C · Trusted Business Analytics | 由实际业务价值驱动，围绕可信、可理解、可复用的分析结果建设能力。 |

采用 C 可以让不同调用方利用同一套业务分析能力，并按实际业务需求确定建设优先级。后续评估新增能力时，依据既定目标判断它能解决什么业务问题、如何验证结果，以及能否复用。

## BP-03 Product Scope

用户于 2026-12-07 确认采用方案 C。核心职责、范围边界和新增领域的评估原则见 [Product Blueprint](blueprint.md#bp-03-product-scope--boundaries)。

| 方案 | 取舍 |
|---|---|
| A · 资金流动专项分析 | 业务边界明确，长期范围偏窄。 |
| B · 全领域链上分析平台 | 覆盖面广，存在重复建设和过度设计的风险。 |
| C · 需求驱动的业务分析范围 | 先聚焦 Cross Space 和 Cross Chain，再按实际业务价值逐步扩展。 |

采用 C 可以集中交付首批业务价值，并根据实际需求和现有设施的能力缺口决定后续投入。初始领域为 Q4 规划提供方向，具体协议及统计指标仍需在后续规划中确认。

## BP-04 Domain Boundaries

用户于 2026-12-07 确认采用方案 C。领域职责和设计原则见 [Product Blueprint](blueprint.md#bp-04-business-domains)。

| 方案 | 取舍 |
|---|---|
| A · Protocol-oriented | 按具体协议组织业务，容易使跨协议分析逻辑分散。 |
| B · Layer-oriented | 按技术职责组织系统，表达业务边界的能力有限。 |
| C · Domain-oriented | 按业务场景划分领域，并结合必要的技术分层。 |

采用 C 可以让各领域统一维护自身的业务语义和统计规则，并随实际需求接入多种协议。后续架构讨论据此判断哪些规则由领域负责、哪些技术能力值得共享。组合分析需要明确内外部资金流动的统计边界。

## BP-05 Quality Attributes

用户于 2026-12-07 确认采用方案 C。质量属性、数据质量维度及验证原则见 [Product Blueprint](blueprint.md#bp-05-quality-attributes)。

| 方案 | 取舍 |
|---|---|
| A · Delivery-first | 优先保障功能交付速度，存在数据质量风险。 |
| B · Correctness-first | 严格控制数据发布，粗粒度的发布控制可能阻碍已具备证据的能力交付。 |
| C · Trust-first | 以正确性为底线，按明确的可信边界提供已具备证据的能力。 |

采用 C 后，交付可以依据各项能力的实际证据分批推进。后续需求、架构和验收应明确每项交付的质量边界。D04 的 Go、TypeScript 和独立链上证据三方对照适用于当前迁移阶段。长期验证机制将在后续设计中依据 Blueprint 的验证原则确定。

## BP-06 Architecture Principles

用户于 2026-12-07 确认采用方案 C。[Product Blueprint](blueprint.md#bp-06-architecture-principles)

| 方案 | 取舍 |
|---|---|
| A · Minimal Architecture | 聚焦当前需求，缺少指导长期架构演化的约束。 |
| B · Platform-first | 提前建设通用基础设施，存在过度设计的风险。 |
| C · Evolutionary Architecture | 提前确定关键边界，根据实际业务需求和验证证据渐进演化具体实现。 |

采用 C 可以用已确认的边界指导首期实现，同时让技术选型随证据推进。后续架构评审依据实际需求、运行数据和验证结果判断引入架构模式或公共框架的时机。接口交付沿用 D03 的首期范围。

## BP-07 Evolution Direction

用户于 2026-12-07 确认采用方案 C。演化方向和原则见 [Product Blueprint](blueprint.md#bp-07-evolution-direction)。

| 方案 | 取舍 |
|---|---|
| A · Migration-first | 完整迁移旧系统后再扩展业务能力，可能延迟新增能力及产品交付。 |
| B · Infrastructure-first | 优先建设通用基础设施，存在过早抽象及过度设计的风险。 |
| C · Capability-driven Evolution | 从最小端到端业务闭环出发，渐进恢复、扩展和深化业务能力。 |

采用 C 可以尽早验证从数据获取到真实调用的完整链路，并让后续每个增量独立产生业务价值或改善质量。后续路线根据业务需求、使用反馈和验证证据安排已有能力恢复与新增能力建设的先后关系。

## BP-08 Risks & Governance

用户于 2026-12-07 确认采用方案 C。主要风险及治理原则见 [Product Blueprint](blueprint.md#bp-08-risks--governance)。

| 方案 | 取舍 |
|---|---|
| A · Flexible Governance | 推进灵活，重要决策及变更的可追溯性不足。 |
| B · Strict Governance | 严格控制各项决策，人工介入成本较高。 |
| C · Risk-driven Governance | 根据风险、影响范围及可逆性决定治理与评审程度。 |

采用 C 可以把人工评审和验证投入集中在可能影响数据可信度、影响面较广或难以撤回的决策上。日常工作依照 DevFlow 在已授权范围内推进。涉及长期目标、核心边界或重要原则的变化时，重新评审 Blueprint 并记录决策依据。

## Blueprint v1.0 最终评审

2026-12-07，用户确认候选版通过独立评审，并授权完成以下两处表达修订后冻结 v1.0。

- BP-05 曾将 Resolution 写为数据粒度。修订后，Coverage 描述覆盖范围及完整性，Resolution 描述事件解析及业务语义识别状态。日、周、月属于聚合粒度。[Quality Attributes](blueprint.md#bp-05-quality-attributes)
- BP-06 的 AP-03 原表述未明确框架依赖和适配职责。修订后，Analytics Service 负责统计规则和计算，独立于具体服务协议及其框架。Interface 层负责协议适配。首期 OpenAPI 接入及按需扩展 MCP、CLI 的依据沿用 D03。[Architecture Principles](blueprint.md#bp-06-architecture-principles)

## Q4-01 Functional Scope

用户于 2026-12-08 完成需求评审，确认采用 B+。

旧组内评审范围为 A0/A1 + B1–B4，A0/A1 已在旧 Go 的指定窗口通过隔离验收。候选评审比较了仅交付 Cross Space CFX、交付两域最小查询和同时迁移旧版完整分析三种范围。修订后的 B+ 采用三个交付层级，先用原生 CFX 尽早取得真实调用反馈，再完成两域的基础闭环和核心统计。[组内评审稿 v0.6](research/legacy/docs/Conflux_链上分析_组内评审稿_v0.6.md) · [旧项目评估 §6、§9](research/legacy/LEGACY_ASSESSMENT.md)

需求评审时，Vertical Slice 设定为用近期真实链上数据打通 Cross Space 双向 CFX 至 Hub 和 AI Client。架构评审后项目独立验收到真实 HTTP API，Hub 集成仍属于整体产品目标。MVP 提供 Cross Space 和 Meson 基础统计、持续同步、数据质量及真实调用。Q4 Delivery 完成两域核心统计、已核验的 USDT0 支持及目标环境发布验收。CS-02、CS-03、CC-02 的基础地址、Token 和趋势能力列入 Q4 P0。Meson 从一个已核验资产逐步扩展至其他已核验活跃资产。Q4 P0 可按能力独立交付。复杂排行、大额、集中度、分位数和完整历史分析延后。[交付范围与验收](requirements.md#q4-交付范围与验收) · [A-04](#a-04-service-interface--delivery-boundary)

## Q4-02 Data Coverage & Freshness

用户于 2026-12-08 完成需求评审，确认采用 B+。

候选稿曾将七个已闭合 UTC 日与每日更新时间绑定。旧固定快照可以复现统计规则，主网追赶、运行成本和 Hub 性能需要在目标环境实测。B+ 采用持续增量同步，以 7 天起步并逐步达到 Q4 最近 30 天的生产覆盖目标。日趋势按 UTC 日聚合。连续两个 UTC 日切用于验证数据更新和分桶，同步延迟目标及服务 SLA 根据实测确定。[D05](#已确认的项目决策) · [旧项目评估 §9–10](research/legacy/LEGACY_ASSESSMENT.md) · [迁移清单 §D](research/legacy/MIGRATION_MANIFEST.md#d-缺失未留存及恢复边界)

分别测量 7 天和 30 天的回填、RPC、同步及数据库写入成本与表现，保留固定回归、动态验收、独立对账和恢复回放证据。架构评审后，本项目在 HTTP 边界测量查询表现。出现实质性交付风险时，带实测证据提交范围或时效调整供人工决定。[数据覆盖、时效与质量](requirements.md#数据覆盖时效与质量) · [服务接口与运行](requirements.md#服务接口与运行) · [A-04](#a-04-service-interface--delivery-boundary)

## Q4-03 Protocol Priority

用户于 2026-12-08 完成需求评审，确认采用 B+。

CrossSpaceCall、EVM Bridge 和 Meson 有可复用的业务语义及历史样本，列为 Q4 P0。旧计划已将 USDT0/OFT 列为优先研究对象，双向样本、资产单位和部署范围仍需验证。B+ 将 LayerZero USDT0 提升为受协议研究和数据质量条件约束的 Q4 P0，尽早验证部署、事件、身份、精度和方向。该研究可与 Meson 能力建设并行。[旧项目评估 §2、§4、§6](research/legacy/LEGACY_ASSESSMENT.md) · [指标开发计划 §3.4](research/legacy/docs/ANALYTICS_DEVELOPMENT_PLAN.md#34-新协议的当前状态)

USDT0 缺少 Go 参考实现，验收采用已审核业务定义、固定真实样本和独立链上证据。ShuttleFlow 的桥接、领取与迁移依赖历史证据，暂列 P1，实际交付优先级待 TL 确认。发布范围以核验证据为准，交付期限服从数据正确性标准。[Cross Chain](requirements.md#cross-chain)

## Product Architecture 集中评审

用户于 2026-12-08 完成集中评审，确认 A-01 至 A-05 按以下修订形成正式基线。运行和协议证据按 Architecture 记录的影响范围验证。[Product Architecture](architecture.md)

### A-01 Database & Technology Stack

采用 TypeScript、Node.js 24 LTS、Fastify 5、PostgreSQL 与原生参数化 SQL。运行、构建、迁移和测试组件按 AD-01。本地以 PostgreSQL 17 为基线，生产主版本按目标环境确定。首期存储实现只面向 PostgreSQL。[AD-01](architecture.md#ad-01-technology-stack)

旧 Go 在 MySQL 隔离环境验证过事务与恢复。沿用 MySQL 需处理 raw 字符串与应用层精确聚合。PostgreSQL 直接支持精确加总和一致快照，将验证集中于一个数据库实现。生产版本、会话能力、访问与备份恢复仍需实证。[Go 验收记录](research/legacy/docs/research/GO_REFERENCE_VALIDATION.md)

### A-02 Data Source & Completion Evidence

以下记录 Phase 1 已确认的来源与扫描方案。Phase 2 起，Meson 采集方式和物理来源独立性要求按 [A-06](#a-06-可信主网数据源与业务核验) 执行。

采用 Finalized-only Indexing。每轮从 Core `latest_finalized` 或 eSpace `finalized` 解析并冻结数值上界，使用 Confura 基础 `cfx_scanLogs`／`eth_scanLogs` 进行分页。目标版本实际契约和测试决定终止规则。保留 Checkpoint 原子提交、幂等、链位置身份校验、异常重扫和独立核验。首期恢复以 finalized 范围异常重扫为边界。`WithPivotAssumption`、Pivot Guard 和未最终确定数据的常规回滚框架留待实际需求出现后再评估。[AD-03](architecture.md#ad-03-indexing-architecture)

冻结范围和基础扫描沿用旧索引的可恢复模式，减少常态同步的重组处理复杂度，独立枚举仍负责验证完整性。Go 参考版 `6677cb31e5c913da14d6a811b5ff795d80e939bd` 的 `DecodeScanLogs` 为单条日志构造假定成功的回执，`Decode` 未处理 `Outcome`，`successReceipt` 混用 Core `outcomeStatus` 和 EVM `status`。这些是代码路径上的问题，旧统计结果的实际影响待核验。[固定 Go 解码实现](https://github.com/wanliqun/conflux-mcp-demo/blob/6677cb31e5c913da14d6a811b5ff795d80e939bd/internal/protocol/crossspace/decoder.go#L33-L161)

Phase 1 早期按目标协议源码、真实链上样本和可控测试确认规范日志与完成结果的关系。规范 `Call`／`Withdraw` 足以证明成功时直接索引。确有需要时才增加 Receipt 或 `Outcome` 处理，并按交易复用证据。`Outcome` 关联算法和正金额 `Create` 的口径影响以专项证据为依据。[CrossSpaceCall 完成证据专项](architecture.md#crossspacecall-完成证据专项)

#### I01-T03 实施决定

2026-12-08 用户通过 I01-T03 成果评审，确认在已核验的 post-CIP-175 协议范围和数据源契约下，finalized Core 规范日志中由内置 CrossSpaceCall 发出的正金额 `Call` 和 `Withdraw` 各自构成完成证据。Iteration 03 按各自的规范日志位置直接解码、去重和计数。若协议范围或来源发生变更，重新验证该规则的适用性。[I01-T03 证据与适用范围](research/crossspace-cfx/i01-t03.md#结论与适用范围)

常规成功判定使用规范事件。来源、字段、规范身份或业务证据异常时，以及其他指标需要证据时，按实际需要补采并按交易复用。旧 Go 未检查 `Outcome` 属于已知代码行为，历史统计影响仍待实证。旧 ABI 夹具原样作为历史证据。严格 ABI 正向回归使用重新获取的完整载荷，旧正向不完整载荷用于负向测试。`Create` 的范围变更按 CS-01 走产品评审。[完整回执与夹具差异](research/crossspace-cfx/i01-t03.md#主网定点样本) · [CS-01](requirements.md#cross-space)

2026-12-09，用户有条件验收 Iteration 01。Iteration 03 在上述适用范围采用无状态 Decoder，直接解码正金额 `Call` 和 `Withdraw`。按地址扫描自然返回的 `Outcome` 可随原始证据留存。业务路径仅依赖上述规范事件，排除专门扫描 `Outcome`、解码它、跨页配对、Pending Call 和常规 Receipt 查询。异常或协议变化按实际证据重新验证。

当同步性能和实现复杂度无明显增加时，随地址扫描保存 `Create` 规范原始日志，供未来重放。CS-01 继续统计正金额 Call 与 Withdraw。当前业务模型、指标和 API 以 CS-01 为准。原始 `transactionIndex` 随源记录保留，事件唯一身份使用规范日志位置。序号差异由 Confura 负责人判断，Analytics 的交付物是复现说明。[字段差异复现](research/crossspace-cfx/confura-transaction-index.md)

### A-03 Verification & Availability

以下保留首期规则及核验历史。Phase 2 起，常规覆盖登记采用 [A-06](#a-06-可信主网数据源与业务核验) 的证据边界。

首次发布完整核验拟发布范围，初期人工复核独立结果，MVP 逐步自动核验。后续核验新增区间和受到修正的区间，沿用未变化区间的已有证据。事实修正和受影响的核验失效同事务提交。首期对账和范围登记按实际数据流实现，通用核验框架留待出现复用需求时评估。[AD-08](architecture.md#ad-08-verification-architecture)

索引进度、解析与核验可各自推进。分范围核验控制重复对账成本，发布时用事实版本校验，避免旧结果覆盖修正后的事实。查询同时读取事实与核验状态，让调用方按指标判断可用范围。[AD-04](architecture.md#ad-04-data-model)

### A-06 可信主网数据源与业务核验

**2026-12-10 · 人工确认。** Phase 1 和 I06-T02 使用索引源加独立 Core Fullnode 枚举，对窄窗的日志、回执和 UTC 边界形成了双路径证据。I07-T02 的内部 eSpace 候选能读取部分历史区块、日志和回执，实际状态保留下界晚于拟议 7 天窗口。要求所有日常分段都从第二数据源全量重取，会额外消耗 RPC，并将 Meson 交付耦合到第二个归档后端。产品的责任是可信的链上业务分析，Fullnode 和 Confura 的全面审计属于源服务职责。[Phase 1 验收](phases/01-foundation-vertical-slice/acceptance.md) · [I07-T02 证据](https://github.com/wanliqun/conflux-chain-analytics/pull/12)

以可信 Conflux 主网 RPC 为基础来源。同源可完成常规业务验收，保留独立于生产解析的业务复算、固定历史回归、finalized 与时间边界、事件完整性、历史语义、精确金额、回执追溯和 Data Version。按实际 RPC 契约用重放、分段对照及必要区块或回执交叉检查证明连续覆盖。第二来源用于源异常、迁移或差异调查。复取同一数据不能单独证明独立性，报告明确标记同源交叉检查和独立后端证据。单一来源遗漏或错误可能同时影响采集与取证，异常信号或关键证据不足时保留缺口，停止相关范围登记，并按需引入额外来源。

Meson 统一使用 `https://evm.confluxrpc.com`。用户确认其 Full State 和 Archive 能力，I07-T02 仍需取证目标区块及方法。优先评估 `eth_getLogs`，若契约完整可靠且成本可接受则采用；否则依据实测选择 `eth_scanLogs`，按需以原生接口交叉验证。资产映射、ABI 和金额规则按可证明的生效区间复用，区间证据须支持实际生效边界。已验收 CFX 的双路径本轮继续沿用，Phase 1 证据原样保留。本决策修订 A-02 的 Meson 采集约束和 A-03 的常规登记证据来源边界，保留 finalized、完整性、精确金额、版本绑定、受控登记和事务失效。[DATA-04](requirements.md#数据覆盖时效与质量) · [AD-08](architecture.md#ad-08-verification-architecture)

#### Phase 2 MVP 实施冻结

2026-12-10，用户验收 I06-T02、CFX 限界扩窗及 I07-T02 Archive 取证，原则上通过 I07-T03 Decoder。批准两流继续实施并在隔离库登记。冻结的首发资产、入口、参数和共同验收范围以 Phase 2 Spec 和 Design 为准。PoD 映射与金额按完成事件的实际位置取证，其他索引也须检查。7 天目标范围与实际完成的覆盖分别报告。[Phase 2 Spec](phases/02-core-analytics-mvp/spec.md#交付范围) · [Phase 2 Design](phases/02-core-analytics-mvp/design.md)

#### Phase 2 阶段关闭范围调整

**2026-12-11 · 人工确认范围调整，并在交付评审后按修订范围验收通过。** 原计划要求 CFX 七天全量独立核验并观测连续两个真实 UTC 日切。CFX 七天索引完成、独立核验在部分覆盖后超时，Meson 固定窗通过，两流已取得真实增量及已有受控恢复证据。考虑 Q4 的剩余业务开发时间，保留两流的真实交付数据，结束长时间主网验证，不重跑、不追加预算。

P2-AC-01 按实际可信范围，P2-AC-03 按真实增量和已有恢复及跨日测试，P2-AC-05 按已发生的实测成本。P2-AC-02、04、06 不变；不改变金额、去重、finalized、核验失效和缺口披露要求。CFX 剩余历史缺口不作可信声明，两个真实 UTC 日切移交发布验收。此调整只解除 Phase 2 关闭条件，不把原目标标为已完成，不解除目标环境的数据源、权限或运行预算评审。[修订 Spec](phases/02-core-analytics-mvp/spec.md#阶段验收) · [实际结果](phases/02-core-analytics-mvp/acceptance.md)

### A-04 Service Interface & Delivery Boundary

本项目交付 Analytics Service、只读 HTTP API、OpenAPI Schema、API 文档、调用示例和真实 HTTP 验收。接口负责表达业务语义、参数约束、错误与数据质量。Vertical Slice 独立验收从真实主网数据经过 Indexer、数据库和 Analytics Service，到实际 HTTP 响应。[AD-06](architecture.md#ad-06-service-interface) · [项目验收](requirements.md#q4-交付范围与验收)

候选稿将 Hub 接入列为闭环前置条件，项目验收随 Hub 版本和交付进度耦合。本次按交付责任划定边界。Hub 保持为整体产品的目标调用方，Hub 负责人独立推进接入与相应验收。本项目以 HTTP 契约交接。该决定修订 D03 的接入分工，以及 Q4-01、Q4-02 涉及的项目验收路径，保留业务口径、质量和目标环境性能要求。[D03](#已确认的项目决策) · [Q4-01](#q4-01-functional-scope) · [Q4-02](#q4-02-data-coverage--freshness)

### A-05 Deployment & Ownership

采用单仓库、单镜像、双进程、单数据库和单活 Indexer。Indexer 用 PostgreSQL Advisory Lock 取得写入所有权，HTTP 使用只读数据库身份。服务可用性与数据新鲜度分别表达。[AD-07](architecture.md#ad-07-deployment--operations)

双进程允许索引与查询独立启停。该方案增加一个运行单元，并要求写入方使用持锁的专用数据库会话。验证双启动、连接中断和重启恢复，核对已提交事实与断点以及 HTTP 查询表现。[AD-08](architecture.md#ad-08-verification-architecture)

## UTC Coverage 与 Confura 开发基线

2026-12-09，用户确认 Core Space 的业务 Event Timestamp 为执行 epoch 的 pivot 时间，替代原先按物理块时间统计的规则。eSpace 继续使用规范区块时间。保留原始 Physical Block Timestamp。过滤、UTC 分桶和覆盖使用统一的 Event Timestamp，每个空间只有一种业务时钟。[DATA-02](requirements.md#数据覆盖时效与质量) · [AD-03](architecture.md#ad-03-indexing-architecture)

Pivot 时间与 Core VM 执行环境一致，finalized pivot 序列非递减。两次 lower bound 确定 UTC 半开区间对应的 epoch，再核验相邻边界与纳入范围的规范事件完整性。业务接受非 pivot 事件跨午夜换日及同一查询窗的结果变化。缺少 pivot 时间时按不同 epoch 补采并复用，记录实际 RPC 开销。物理时间继续用于取证，已有物理时间回归标注原口径。[源码与完整性推导](research/crossspace-cfx/utc-coverage.md)

采用 I01-T02 实测的公共 Confura Core 主网契约作为候选开发基线。Indexer 的 Endpoint 可配置，生产部署确认后复验链身份、分页、字段、cursor、终止及异常行为。I01-AC-01、02、04 保持未验证。内部 Core Fullnode 访问继续并行跟踪，可信数据发布前完成独立对账。[公共端点证据](research/crossspace-cfx/i01-t02.md) · [Iteration 01 验收状态](phases/01-foundation-vertical-slice/iterations/01-protocol-data-source-validation/acceptance.md)
