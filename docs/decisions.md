# 已确认的项目决策

以下选择由用户在 2026-12-07 初始化时确认。旧 Go 项目的研究支持后续讨论，具体指标进入新项目范围时再记录其来源、统计口径与验证依据。

| ID | 适用范围 | 已确认的选择与依据 |
|---|---|---|
| D01 | 项目建设 | 在独立仓库用 TypeScript 重新实现索引与分析服务。继承经过核实的业务语义、协议研究和统计口径，按新服务的需求设计实现。 |
| D02 | 产品演进 | 采用 Evolutionary Spec-driven Development。Q4 有明确交付目标，长期的产品需求将逐步发现。随确认结果建立并更新 Blueprint、Requirements、Architecture、Roadmap 和阶段文档。 |
| D03 | 服务与接口 | 统计规则和计算由 Analytics Service 负责，该层独立于服务协议。首期通过 HTTP API 和 OpenAPI 复用 Hub 现有接入机制，减少跨项目开发依赖。MCP、CLI 及共用适配机制留待实际需求出现时评估。[迁移时的方案与取舍](research/legacy/MIGRATION_MANIFEST.md) |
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
