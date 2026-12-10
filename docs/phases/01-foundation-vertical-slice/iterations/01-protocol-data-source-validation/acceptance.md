# Iteration 01 整体验收报告

**2026-12-09 · 用户有条件验收研究成果** · [验收标准](spec.md#迭代验收) · [Plan](plan.md)

验收对象为本地 Iteration 01 研究成果，以原始 RPC 和 dev 执行归档的摘要、固定回归预期及本工作区文件为标识。I01-T01、T02、T03 已取得阶段性人工评审通过。完整迭代证据状态如下。

| 验收项 | 状态 | 已取得证据与剩余缺口 |
|---|---|---|
| I01-AC-01 适用版本与固定输入 | **未验证** | 已固定可定位的 Rust、ABI、旧 Go 和夹具摘要。主网窗口的 post-CIP-175 适用范围、节点客户端版本及 ABI topic 已核对。实际交付 Confura 扫描服务的部署标识仍待确认。[T01](../../../../research/crossspace-cfx/i01-t01.md) · [T02 版本依据](../../../../research/crossspace-cfx/i01-t02.md#链身份与版本) |
| I01-AC-02 目标 Confura 扫描 | **未验证** | 公共端点固定范围分页、排序、短末页、满末页、空窗、cursor 重放与日志位置取证通过。实际交付部署仍待复验。固定窗的 UTC 核验见 AC-04。[T02](../../../../research/crossspace-cfx/i01-t02.md) |
| I01-AC-03 操作完成证据 | **通过** | 固定源码、真实主网回执、11 步 v3.1.0 本地执行及人工评审支持已核验范围的规则。同笔混合成败、外层捕获及祖先回滚由隔离链复现，罕见主网反例及旧 Go 历史误计影响仍缺直接样本。[T03](../../../../research/crossspace-cfx/i01-t03.md) · [实施决定](../../../../decisions.md#i01-t03-实施决定) |
| I01-AC-04 独立核验可行性 | **通过（固定主网窗）** | I05 使用经人工确认独立的 Core Fullnode 对账 41 条规范日志，核对回执与 UTC 边界并完成隔离库登记。[I05-T01](../05-vertical-slice-acceptance/core-reconciliation.md) |

## 已确认与待决策

- Iteration 03 在已核验范围按 finalized Core 规范正金额 Call、Withdraw 逐操作解码和计数。Receipt 和 Outcome 用于有明确需求的异常补证或审计，按交易复用。严格 ABI 正例使用重取的完整载荷，旧短载荷作为负例。[实施决定](../../../../decisions.md#i01-t03-实施决定)
- 窗口内未观察到正金额 Create。建议维持首发 CS-01，是否新增部署时流量由产品评审决定。[Create 观察与影响](../../../../research/crossspace-cfx/i01-t04.md#事件和统计复算)
- 发布边界仍依赖实际 Confura 部署标识、独立 Core 来源及 Verified Time Coverage。已验证的 Chain Checkpoint 和 Observed Time Range 可以分别随回归输入使用。跨 epoch 时间倒序及入口间交易序号差异须保留为回归和发布风险。[T04 边界证据](../../../../research/crossspace-cfx/i01-t04.md#连续扫描与-utc-边界)

## 后续实施建议

Iteration 02 可以将项目骨架、持久化迁移和本地测试环境作为可独立评审的任务。其常规验证可用已归档的固定回归输入，在获授权后启动。

Iteration 03 以已确认的解码规则和固定输入准备离线回归。幂等采用规范日志身份，保留 `transactionIndex` 等来源原值。分别记录链进度、物理块时间、业务事件时间和有证据支持的时间覆盖，恢复时沿用冻结的数值范围。受实际部署与独立验证影响的实现和发布活动，按 Spec 启动条件和对应证据确认后推进。

## 验收条件与最晚解决时机

用户于 2026-12-09 有条件验收研究成果。当时 AC-01、02、04 为未验证。AC-04 的后续补证见下。下列条件允许无关的工程任务并行推进。

| 未验证事项 | 风险 | 影响与最晚解决时机 |
|---|---|---|
| 目标 Confura 部署及核心扫描契约 | Implementation Risk、Release Risk | 影响 I03 Indexer 的字段、分页、终止与恢复。公共端点实测契约可用于候选开发。实际生产部署确定后重放 T02，完成前保留未验证状态。 |
| UTC 事件时间与覆盖边界 | Implementation Risk、Release Risk | 影响 I03 数据模型、I04 查询覆盖及 I05 验收。产品已确认 Core pivot 统计时间。实现并核验边界后，再登记可发布覆盖。[UTC 决策](../../../../decisions.md#utc-coverage-与-confura-开发基线) |
| 独立数据完整性 | Release Risk | 获取团队内部 Core Fullnode 只读访问是外部待办。与 I02 并行，使用 T04 固定窗口及预期，可信数据发布前完成真实独立对账。 |

`transactionIndex` 差异作为 Confura 交接事项处理。[最小复现](../../../../research/crossspace-cfx/confura-transaction-index.md)

2026-12-10 补证。I05-T01 在内部 Core 入口完成固定窗逐事件对账，并用节点 pivot 锚点核对 UTC 边界。I01-AC-01 和 02 仍待目标生产部署取证，I01-AC-04 已按经人工确认的独立查询路径及明确 UTC 边界通过固定窗验证。[内部 Core 对账与验收状态](../05-vertical-slice-acceptance/core-reconciliation.md#来源独立性与验收状态)
