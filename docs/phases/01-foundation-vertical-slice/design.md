# Phase 1 Design

**规划候选** · [Phase 1 Spec](spec.md) · [已确认架构](../../architecture.md)

| 交付环节 | 首期落地 | 约束来源 |
|---|---|---|
| 运行基础 | 用已批准的 TypeScript、Node.js 24、Fastify 5、PostgreSQL 工具链和锁定依赖建立单镜像、双进程入口。本地 Compose 使用 PostgreSQL 17，分配迁移、索引写入、HTTP 只读与受控核验权限。 | [A-01](../../decisions.md#a-01-database--technology-stack) · [A-05](../../decisions.md#a-05-deployment--ownership) · [AD-01](../../architecture.md#ad-01-technology-stack) |
| 扫描及业务事实 | Core 主网仅接 CrossSpaceCall。冻结含端点的数值 epoch 窗口，保存 pivot 身份，按实测 `cfx_scanLogs` 契约分页。保留原始证据、稳定事件身份和完成证据。证据不足的候选保留待解析原因。终页回查冻结边界后登记扫描覆盖。 | [A-02](../../decisions.md#a-02-data-source--completion-evidence) · [AD-03](../../architecture.md#ad-03-indexing-architecture) · [AD-04](../../architecture.md#ad-04-data-model) |
| 提交及恢复 | 同一持 PostgreSQL advisory lock 的专用会话提交页内事件、事实、待解析与 Checkpoint，检查上次位置。持锁会话失效即停止写入，重新获锁后从已提交状态恢复。载荷冲突或 finalized 身份冲突按 AD-03、AD-04 保留证据、撤销受影响核验并重扫复核。 | [AD-03](../../architecture.md#ad-03-indexing-architecture) · [AD-04](../../architecture.md#ad-04-data-model) · [AD-07](../../architecture.md#ad-07-deployment--operations) |
| 首期核验与查询 | 独立对账产物绑定范围、事实版本及指标，经人工复核后登记，之后仅核验新增或受修正的范围。Analytics Service 在 `REPEATABLE READ READ ONLY` 快照中获取事实和质量记录，负责统计与可用性规则。HTTP 适配 `GET /v1/cross-space/cfx/summary`，交付 OpenAPI 和调用示例。 | [A-03](../../decisions.md#a-03-verification--availability) · [A-04](../../decisions.md#a-04-service-interface--delivery-boundary) · [AD-04–06](../../architecture.md#ad-04-data-model) |

首期从事实直接计算，核验采用按需对账及范围登记。后续根据实际查询与运行数据评估预聚合、自动化和复用。具体表结构、页大小、回执补充条件和 HTTP 查询预算随相关 Iteration 细化。[AD-05](../../architecture.md#ad-05-analytics-architecture) · [AD-08](../../architecture.md#ad-08-verification-architecture)

## 实施前需要的证据与决定

| 事项 | 当前状态与影响 |
|---|---|
| 目标 Confura、独立来源与主网范围 | 待核对端点、访问边界、目标版本行为、日志位置和时间字段。影响 Iteration 03 的读取契约及 Phase 1 主网发布。Iteration 01 选定窄窗并记录证据。 |
| 完成语义与历史适用范围 | 旧成功夹具已归档，目标版本下的失败、外层捕获、同交易多次及正金额 `Create` 待取证。若规范日志可充分判定成功，直接用日志。否则按实证增加最小 Receipt 或 `Outcome` 证据，按交易复用。若需改变 CS-01 计量范围，人工决定后再实施受影响部分。 |
| 运行配置 | Phase 1 在隔离 PostgreSQL 验证真实事务与服务。目标 PostgreSQL 的版本、会话锁语义、权限、备份恢复以及 7 天和 30 天性能待相应阶段实证。 |

[Iteration 01 验证设计](iterations/01-protocol-data-source-validation/design.md) · [Architecture 待实证事项](../../architecture.md#待实证事项)
