# Conflux Chain Analytics Product Blueprint

**v1.0 Frozen** · 冻结日期 2026-12-07 · [最终评审记录](decisions.md#blueprint-v10-最终评审)

## BP-01 Product Positioning

Conflux Chain Analytics 是独立、协议无关的链上业务分析服务。它复用现有数据源，按业务需要把原始链上数据转化为准确、可验证、可复用的分析能力，供 AI Agent 及其他应用使用。

[BP-01 决策依据](decisions.md#bp-01-product-positioning)

## BP-02 Vision & Objectives

将 Conflux 链上数据转化为可信、可理解、可复用的业务分析能力，降低 AI Agent 及其他应用使用链上数据的成本。

- **OBJ-01 降低分析门槛。** 调用方无需理解底层合约及事件即可获得业务分析结果。
- **OBJ-02 保障数据可信度。** 分析结果具有明确的统计口径、覆盖范围及可验证依据。
- **OBJ-03 提升分析效率。** 减少调用方重复获取、解析和计算链上数据的成本。
- **OBJ-04 实现能力复用。** 同一业务分析能力可服务不同调用方。
- **OBJ-05 支持持续演化。** 按实际需求扩展业务领域、协议和指标。

以可复用的分析能力衡量产品价值，按实际调用需求评估新增服务协议。统计正确性由可验证的计算和证据保障，LLM 的推理和计算不作为正确性依据。

[BP-02 决策依据](decisions.md#bp-02-vision--objectives)

## BP-03 Product Scope & Boundaries

核心职责包括数据获取（SC-01）、按需索引与持久化（SC-02）、业务语义解析（SC-03）、业务分析与统计（SC-04）、数据质量保障（SC-05），以及通过服务接口提供可复用的分析能力（SC-06）。

对外业务能力保持只读，内部可按需索引与持久化。优先复用 Confura、ConfluxScan 等现有基础设施。通用 RPC、区块浏览器、全链原始数据的全量索引和通用数据分析平台均超出产品范围。MCP 工具聚合、用户账户管理、计费、交易执行和 AI Agent 编排也在范围之外。

新增领域按五项条件评估。业务价值明确，能够补足现有能力缺口，符合产品定位，数据来源可靠且可验证，开发和维护成本与业务价值相称。

[BP-03 决策依据](decisions.md#bp-03-product-scope)

## BP-04 Business Domains

| 初始领域 | 职责 |
|---|---|
| Cross Space Analytics | 分析 Conflux Core Space 与 eSpace 之间的资产流动及地址活动。 |
| Cross Chain Analytics | 分析 Conflux 与外部区块链之间的资产流动、协议活动及地址活动。 |

每个领域负责自身的业务语义和统计规则（DM-01），可接入多个协议（DM-02）。保留各领域、协议和指标各自的语义（DM-03）。数据获取、索引、存储、聚合、数据质量及服务接口属于技术支撑能力。支撑能力的复用和抽象沿用 BP-06（DM-04、DM-05）。

跨领域组合分析须明确统计边界，避免重复计数（DM-06）。例如，资产跨链进入 Conflux 后发生的 Cross Space 内部转移，属于跨空间活动。生态外部流入只计入跨链进入的一段。

[BP-04 决策依据](decisions.md#bp-04-domain-boundaries)

## BP-05 Quality Attributes

采用 Trust-first，以正确性为底线。交付速度、查询性能和数据新鲜度的取舍须保留既定正确性标准。P0 至 P2 仅用于质量属性冲突时的取舍。

| 优先级 | 质量属性 |
|---|---|
| P0 · Data Trust | Correctness、Verifiability、Transparency、Consistency |
| P1 · Operational Reliability | Recoverability、Freshness、Availability、Observability |
| P2 · Engineering Efficiency | Maintainability、Extensibility、Performance、Cost-effectiveness |

分别说明 **Coverage**（数据覆盖范围及完整性）、**Resolution**（数据解析及业务语义识别状态）、**Verification**（核验状态及依据）和 **Freshness**（数据截止时间或链上位置）。Resolution 包括事件解析、资产识别、金额解析及地址角色识别的状态。日、周、月等聚合粒度单独表达。按协议、资产、指标和数据范围交付已核验能力，逐步扩大可信覆盖（Progressive Coverage，亦适用于 EP-05）。

用证据判断正确性（Evidence over Assumption），以独立证据核验（Independent Verification），并固定重要验证的输入和版本，以便复现（Reproducible Validation）。保留关键证据及其适用边界（Evidence Retention）。明确区分未知、不完整和零值（Explicit Uncertainty），在金额计算及序列化中保留精度（Lossless Accounting）。

迁移期固定版 Go、TypeScript 与独立链上证据的三方对照见 [Decisions 的 D04](decisions.md)。

[BP-05 决策依据](decisions.md#bp-05-quality-attributes)

## BP-06 Architecture Principles

| 原则 | 长期约束 |
|---|---|
| AP-01 · Domain-driven | 业务语义决定系统边界，沿用 BP-04 的领域划分。 |
| AP-02 · Separation of Concerns | 明确职责和依赖关系。领域划分本身不规定代码目录、进程、数据库或微服务的边界。 |
| AP-03 · Protocol Independence | Analytics Service 负责统计规则和计算，不依赖具体服务协议及其框架。Interface 层负责协议适配。 |
| AP-04 · Prefer Reuse | 按需复用技术支撑能力，优先采用 BP-03 所述的现有基础设施、成熟组件和已验证的研究成果。 |
| AP-05 · Progressive Abstraction | 根据实际复用需求和已验证的共性逐步提取公共抽象。 |
| AP-06 · Independent Indexing & Query | 解耦数据索引与分析查询的职责。 |
| AP-07 · Evidence-driven Evolution | 根据实际需求、运行数据和验证证据演化架构。 |
| AP-08 · Reversible Decisions | 优先采用简单、可逆、可验证的方案。 |

微服务、重量级 DDD、CQRS、Event Sourcing、消息队列、通用 Indexer Framework、Bridge Framework、Query Engine、插件系统及通用协议适配框架，须有明确需求和充分依据，再通过架构决策引入。

首期以 HTTP API 和 OpenAPI 接入 Conflux MCP Hub，适用范围和取舍见 [Decisions 的 D03](decisions.md)。

[BP-06 决策依据](decisions.md#bp-06-architecture-principles)

## BP-07 Evolution Direction

持续改善业务广度、分析深度、数据覆盖、运行可靠性和服务可访问性。五个演化方向可交错推进。

| 方向 | 目标 |
|---|---|
| Establish | 优先建立最小可信的端到端业务闭环（EP-01）。 |
| Restore | 渐进恢复已有业务能力，可与新增能力交错推进（EP-03、EP-04）。 |
| Expand | 扩展协议及数据覆盖范围，沿用 BP-05 的渐进覆盖原则（EP-05）。 |
| Deepen | 深化业务分析能力。 |
| Evolve | 按实际需求扩展新的业务领域，沿用 BP-03 的评估条件。 |

每次增量应独立提供业务价值或改善质量（EP-02），从早期增量开始验证与真实调用方的集成（EP-06），并根据实际需求、使用反馈和验证证据调整演化路线（EP-07）。首版发布可先于完整迁移和全历史重建，发布的数据依照 BP-05 的可信边界提供。[Decisions 的 D05](decisions.md)

[BP-07 决策依据](decisions.md#bp-07-evolution-direction)

## BP-08 Risks & Governance

采用 Risk-driven Governance，优先控制影响数据可信度的风险。主要风险包括统计语义或口径错误（RK-01）、数据覆盖不完整（RK-02）、协议或合约变化（RK-03）、外部数据源依赖（RK-04）、迁移回归（RK-05）、范围失控（RK-06）、过早抽象与过度设计（RK-07），以及 AI 开发偏离已确认目标或约束（RK-08）。

- **GP-01 Stable Blueprint。** 采用 Baseline + Controlled Evolution。仅当长期目标、核心边界或重要原则发生变化时，重新评审并修订蓝图。
- **GP-02 Risk-based Control。** 按风险、影响范围和可逆性决定评审程度。
- **GP-03 Decision Traceability、GP-06 Single Source of Truth。** 重要决策的背景、选项、依据和影响由 Decisions 记录。Blueprint 维护长期产品方向和约束。具体流程、授权与 Git 操作规则以 DevFlow Workflow 为准。
- **GP-04 Evidence-based Acceptance。** 区分实现完成（Implemented）、已执行测试并记录结果（Tested）、已据证据核实指定条件（Verified）和产品验收通过（Accepted）。CI 通过只提供其覆盖范围内的测试证据。产品验收以实际证据满足条件及完成必要的人工验收为准。
- **GP-05 Bounded Autonomy。** 人类负责战略方向、关键业务和架构决策、必要的验收与发布授权。AI 在授权范围内负责研究、设计、实施和验证。
- **GP-07 Continuous Improvement。** 产品演化沿用 BP-07 的需求、反馈和验证证据。

[BP-08 决策依据](decisions.md#bp-08-risks--governance) · [DevFlow 工程工作流](workflow.md)
