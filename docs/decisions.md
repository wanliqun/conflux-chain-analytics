# 已确认的项目决策

以下选择由用户在 2026-12-07 初始化时确认。旧 Go 项目的研究支持后续讨论，具体指标进入新项目范围时再记录其来源、统计口径与验证依据。

| ID | 适用范围 | 已确认的选择与依据 |
|---|---|---|
| D01 | 项目建设 | 在独立仓库用 TypeScript 重新实现索引与分析服务。继承经过核实的业务语义、协议研究和统计口径，按新服务的需求设计实现。 |
| D02 | 产品演进 | 采用 Evolutionary Spec-driven Development。Q4 有明确交付目标，长期的产品需求将逐步发现。随确认结果建立并更新 Blueprint、Requirements、Architecture、Roadmap 和阶段文档。 |
| D03 | 服务与接口 | 统计规则和计算由 Analytics Service 负责，该层独立于服务协议。首期通过 HTTP API 和 OpenAPI 复用 Hub 现有接入机制，减少跨项目开发依赖。MCP、CLI 及共用适配机制留待实际需求出现时评估。[迁移时的方案与取舍](research/legacy/MIGRATION_MANIFEST.md) |
| D04 | 结果验证 | 对同一批固定输入，比较固定版 Go、TypeScript 及独立链上证据。Go 参考版本为 `6677cb31e5c913da14d6a811b5ff795d80e939bd`。双实现可能沿用同一处解码或夹具错误，独立证据用来判断统计结果。[旧项目评估第 10 节](research/legacy/LEGACY_ASSESSMENT.md) |
| D05 | 数据与发布 | 固定历史数据用于可重复回归验证。生产交付使用持续更新的数据。首版可以在全历史重建完成前发布，具体数据覆盖与验收条件在后续规划中确认。 |
