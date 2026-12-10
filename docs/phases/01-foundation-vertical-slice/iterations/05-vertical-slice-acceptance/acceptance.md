# Iteration 05 · Vertical Slice Acceptance

**2026-12-10 · 已关闭**。项目用户有条件验收 Phase 1，并确认本轮固定窗、相邻增量及恢复的实测证据。内部 HTTP 业务及契约通过，目标环境的权限拒绝仍待验收。[人工验收记录](../../acceptance.md)

## I05-T01 · 固定窗及真实 HTTP

2026-12-10 人工确认内部 Core 取证路径独立，并授权固定 Data Version `7e0b9c9a6d4465ec2804a8d0cfbb8b48312e67542d7df798329a6e49a367bec3`。在隔离 PostgreSQL 17.12 上重做 `prepare`，得到相同版本，完成 Checkpoint 有效，未解决事件 0。使用本地数据库所有者登记，数据库 `verified` 行保留对账引用、epoch、UTC 和数据版本。[对账报告](core-reconciliation.md) · [原始 HTTP、OpenAPI、回执追溯和登记行](fixed-http-acceptance.json.gz)

| 检查 | 实际结果 |
|---|---|
| 同一请求 `[07:56:01Z,08:00:49Z)` | 登记前 HTTP 200 `unavailable`，`metrics=null`。登记后 HTTP 200 `complete`。正向 50 CFX（1 次），反向 599.99958 CFX（1 次），净向 eSpace −549.99958 CFX。两笔均计入 UTC 2026-12-08，完整有效区间等于请求区间。 |
| 质量与新鲜度 | `resolution.unknown=false`，无待解析 epoch。`indexedThrough` 为 epoch `162118161` 的 `08:00:48Z`，`verifiedThrough` 为 `08:00:49Z`。Observed Time Range 为两笔事实的时间极值。 |
| 两条响应样本 | 交易、区块、块内和交易内日志位置、方向、金额与内部 Core 回执及全 epoch 回执一致。两笔 `outcomeStatus=0x0`。 |
| 边界和错误 | `[07:56:02Z,08:00:48Z)` 为已核验零活动。向左扩一秒为 `partial`，完全向左为 `unavailable`。非法反向区间 400，未接入 Meson 路由 404。停止隔离 PostgreSQL 后业务接口和 readiness 为 503，liveness 为 200。 |
| 契约与访问 | Swagger Parser 校验实际导出的 OpenAPI 3.0.3，Ajv 与格式校验覆盖实测 200（complete、零活动、partial、unavailable）、400、503。HTTP 对宿主机发布在 `127.0.0.1:19382`，容器使用只读 `analytics_http`。目标环境的无权限拒绝仍待验。 |

```sh
curl -fsS 'http://127.0.0.1:19382/v1/cross-space/cfx/summary?from=2026-12-08T07:56:01Z&to=2026-12-08T08:00:49Z'
curl -fsS 'http://127.0.0.1:19382/openapi.json'
```

[固定窗复跑与角色](design.md#执行顺序) · [实测 HTTP 断言](../../../../../test/accept-cfx-phase1-http.mjs)

## I05-T02 · 相邻批次与恢复

从已核验固定窗接续两个各 16 epoch 的 finalized 批次 `162118162–162118177`、`162118178–162118193`。正式 Indexer 使用公共 Confura；内部 Core 独立枚举和回执复算。新增 UTC 窗为 `[2026-12-08T08:00:49Z,2026-12-08T08:02:28Z)`。右边界前驱、pivot 分别为 `08:02:26Z`、`08:02:28Z`。核对父子哈希、finalized 上界及两端不等式。独立枚举 28 条原始事件和 2 条正金额 Call，缺失、多出、重复和核心载荷冲突均为 0。28 条地址拼写差异归一后等价。两个 Call 分别为 30 和 50 CFX，均进入 UTC 12 月 8 日，内部 Core 回执均成功。[独立逐事件对账](increment-core-reconciliation.json) · [14 次内部 Core RPC](increment-core-rpc.json.gz)

一次并行对照触发公共 Confura `-32005`，保存原始响应后单独复跑通过。[限流和成功对照](increment-recovery-evidence.json.gz)

### Event Range 与 Proof Range

- **Event Range（事件范围）** 是 UTC 两端映射到的半开 epoch 区间 `[first, end)`。范围内的原始事件、解析状态和业务事实参与 Data Version 计算。固定窗的 Event Range 为 `[162118060, 162118162)`。
- **Proof Range（证据范围）** 还包含证明 UTC 边界所需的相邻 pivot 锚点。范围为 `[max(0, first - 1), end]`，两端均包含。固定窗的 Proof Range 为 `[162118059, 162118162]`。

首跑将普通事件插入按 Proof Range 处理。相邻批次写入 `162118162` 时，该 epoch 虽在固定窗的 Proof Range 中，却在 Event Range 之外。固定窗的数据版本未受这次写入影响，HTTP 却将它报告为 `verification_invalidated`。`f29fcc8` 将普通插入的失效条件限定在 Event Range。规范冲突仍按 Proof Range 判断，以保护边界锚点。修复后，两个隔离库从干净快照复跑，均复现获批的固定 Data Version。相邻事件写入后，固定窗核验仍有效，新增窗在单独登记前保持 `unavailable`，合并查询只统计固定窗。现有端到端回归保留这些断言。[原始缺陷及复跑对照](increment-recovery-evidence.json.gz) · [端到端回归](../../../../../test/accept-cfx-phase1-increment.mjs)

| 检查 | 实际结果 |
|---|---|
| 中断和断源 | 在首个真实扫描页交付前终止时，冻结范围保留且原始记录、事实不推进。首个页提交后终止时，保留 cursor。注入 ScanLogs 断源，数据库进度不变，HTTP 仍返回固定窗的可信合计。恢复首个批次时首个 ScanLogs 复用已提交 cursor。 |
| 持锁会话终止 | 第二个批次首次提交后结束专用 PostgreSQL 会话。旧进程检测到失效并以 1 退出。新进程从同一范围和持久化 cursor 恢复。已有可信 HTTP 仍可读。 |
| 连续、幂等及对照 | 无故障路径从同一固定快照依次扫描两段。两路径最终 69 条原始日志、4 条事实、0 待解析，逐行相等，3 个完整 Checkpoint 连续且与全量对照相同。两批均有真实终止空页和终点 pivot 复查。页事务内回滚、双实例、重复重扫、cursor 失效与规范冲突补用现有 PostgreSQL 集成用例复验，16 项通过。 |
| 登记前 | 新增窗 `unavailable`；合并窗 `partial`，只返回固定窗合计。`indexedThrough` 已到 `162118193`（`08:02:26Z`），`verifiedThrough` 仍为 `08:00:49Z`。 |
| 登记后 | 两库 `prepare` 一致，2 resolved、26 raw-only、0 unresolved。按 2026-12-10 I05-T02 隔离验收授权登记 `c5cc8558248a9e621f6ec817777386a21a9f5a72551b1b8b3b5e53bcdf37c50f`。新增窗为 `complete`，正向 80 CFX（2 次），反向零，净量 +80 CFX。合并窗 `complete`，正向 130 CFX（3 次），反向 599.99958 CFX（1 次），净量 −469.99958 CFX。唯一日桶为 UTC 12 月 8 日。`verifiedThrough` 推进至 `08:02:28Z`。两库 verified 行完全一致，HTTP 除采样时钟及随其变化的延迟外完全一致，且通过实际 OpenAPI 响应 Schema。 |

增量登记仅限本次两个隔离验收库和上述范围。登记行保存授权来源、对账报告、时间边界及扫描身份。恢复和完整对照归档含真实 RPC 请求响应、逐行 PostgreSQL 结果、HTTP 前后响应及核验行。[执行与回放记录](increment-recovery-evidence.json.gz)

无故障对照两段分别约 612 ms、657 ms，各 12 次公共 RPC。每段 1 次状态、1 次 finalized、6 次块查询（含创世、扫描边界及 1 次事实 pivot 补采）、4 次 ScanLogs。恢复路径共 45 次实际公共 RPC，另有 4 次本地故障触发，各进程约 399–639 ms。内部对账以 14 次 RPC 完成，包括 2 次分段日志、2 次业务回执、7 次块查询及 3 次状态、版本和 finalized 检查。另有窗口预探测 7 次。这些数值只描述实测运行；公共端点限流、每轮 Checkpoint 读取和链身份查询保留为运行观察项。[RPC 和耗时原始记录](increment-recovery-evidence.json.gz)

```sh
curl -fsS 'http://127.0.0.1:19382/v1/cross-space/cfx/summary?from=2026-12-08T07:56:01Z&to=2026-12-08T08:02:28Z' |
  jq '{status, metrics, daily, coverage: .quality.effective, freshness: .quality.freshness}'
```

[增量复跑](design.md#复跑增量与恢复) · [Phase 1 验收](../../acceptance.md)
