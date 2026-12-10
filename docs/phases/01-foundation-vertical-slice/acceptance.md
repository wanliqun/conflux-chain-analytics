# Phase 1 · Foundation & Vertical Slice 验收

**2026-12-10 · 人工有条件整体验收通过** · [Phase 1 Spec](spec.md#阶段验收) · [Iteration 05 实测与命令](iterations/05-vertical-slice-acceptance/acceptance.md) · [PR #10](https://github.com/wanliqun/conflux-chain-analytics/pull/10)

核验对象为冻结的原生 CFX 纵向切片。正式 Indexer 从公共 Confura 同步 finalized 数据到隔离 PostgreSQL，独立 Core Fullnode 对账后登记时间覆盖，再由真实 HTTP 返回可信统计。固定窗和相邻增量窗共覆盖 epoch `162118060–162118193`，UTC 为 `[2026-12-08T07:56:01Z,2026-12-08T08:02:28Z)`。

项目用户在 2026-12-10 的交付评审中确认可信 Vertical Slice 已完成，接受以下实测范围内的结果，关闭 Iteration 05，并授权进入 Phase 2 规划。验收对象为 PR #10 中截至 `f29fcc8` 的实现和证据。目标环境发布仍待独立验收。

| 验收项 | 实际结果 |
|---|---|
| P1-AC-01 · 固定历史回归 | **通过，限已验证版本和用例。** 固定 Go、TS、协议输入与真实夹具，记录旧短 ABI、Pivot 时间、规范成功判定和交易序号差异。已验证双向、负净量、零额、失败、同笔多次、精确整数、重复及 UTC 边界。[版本、三方复算及解释](iterations/05-vertical-slice-acceptance/plan.md#固定版本与输入) |
| P1-AC-02 · 主网窄窗完整对账 | **通过，限已核验窗口。** 人工确认独立后端。固定 41 条日志、增量 28 条日志逐事件对齐，核心差异、缺失、多出和重复均为零。4 笔事实由独立回执和 UTC 锚点复核；隔离库登记绑定各自 Data Version 与证据。[固定对账](iterations/05-vertical-slice-acceptance/core-reconciliation.md) · [增量对账](iterations/05-vertical-slice-acceptance/increment-core-reconciliation.json) |
| P1-AC-03 · 真实 HTTP | **内部业务及契约通过，权限拒绝待验证。** 实测核验前后、精确统计及日趋势、零活动、部分和未知范围、样本回执、400、未接入路由 404、故障 503，符合 OpenAPI。当前访问通过受控内部环境，隔离验收绑定回环地址，HTTP 数据库身份只读。目标环境访问策略及未授权请求的实际拒绝尚无证据，保留该验收缺口。[实际 HTTP 与故障记录](iterations/05-vertical-slice-acceptance/acceptance.md#i05-t01--固定窗及真实-http) |
| P1-AC-04 · 持续同步及中断恢复 | **通过，限实测窄窗和隔离故障。** 两个连续 finalized 批次，核验前后 HTTP 状态及新鲜度按预期推进。模拟断源、提交前和提交后中断、持锁会话失效后从持久化范围和 cursor 恢复。与无故障对照的事实、解析、质量及最终 Checkpoint 一致，原子写入和重放由真实 PostgreSQL 受控用例补证。[增量和故障证据](iterations/05-vertical-slice-acceptance/acceptance.md#i05-t02--相邻批次与恢复) |

## 目标环境发布验收

I01-AC-04 已通过固定窗的独立核验。I01-AC-01、02 保持未验证，待取得生产 Confura 部署标识后，复验链身份、适用版本、固定范围的字段、分页、cursor、终止和异常行为。目标环境还需验收访问控制及拒绝行为和请求／运行预算，并针对实际发布的数据版本完成独立对账及授权登记。[I01 证据状态](iterations/01-protocol-data-source-validation/acceptance.md)

PR #10 交人工评审和合并。已验证闭环作为 Phase 2 规划的起点，发布待办随目标环境验收推进。
