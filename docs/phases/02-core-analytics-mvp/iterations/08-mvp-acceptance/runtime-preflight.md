# I08-T01 · 双流联合运行预检

2026-12-10，使用 Meson 固定七天候选 `bbc3b32` 在独立 PostgreSQL 17 临时库演练数据恢复和同一 HTTP 进程。没有主网 RPC，没有接入或重启正在运行的 CFX 隔离库。此记录不构成双流运行或日切验收。

## 实测：恢复 Meson，不重做回填

1. 在 Docker 内部网络启动无发布端口的空库，运行已有角色初始化和 `001`–`004` 迁移。用当前固定窗验收代码构建 HTTP。CFX 与 Meson 锁分别为 `288459633760166705` 和 `191670660458870786`，保留独立 Checkpoint 与登记边界。
2. 从 `analytics_i07_replay` 用 PostgreSQL 17 `pg_dump -Fc --data-only --table='analytics.meson_*'` 取得一致快照。不使用 `analytics`：后者含 HTTP 集成测试插入的两个额外流。向空库一次事务恢复；恢复专用管理员临时关闭写入 guard 以导入已封存的事件，恢复后确认触发器已启用。此步骤不用于运行期间写入。
3. 按主键排序比较四表所有行的摘要：1 条 Checkpoint（已到 `162160037`）、23 段、209 条事件、23 条登记全部与源库一致。确认 HTTP 可读事件、HTTP 和 Indexer 都不能插入可信登记。快照 SHA-256：`dd89330ef33d0ef11deae2878a93f6aa4edf1ef08c69e621a4ae258a56ba5b90`。
4. 同一实际 HTTP 进程的 `/readyz` 与 `/openapi.json` 通过，两条业务路由同时可用。Meson 全窗返回 `complete`，事实统计、样本与非时变质量字段同固定回归一致。未装入 CFX 数据，CFX 返回 `unavailable`、指标为 `null`。临时环境已清理，源库不变。

## 实测：Meson 持续候选升级

使用 [Draft PR #18](https://github.com/wanliqun/conflux-chain-analytics/pull/18) 的 `6528216`，在另一空库恢复同一干净快照后应用 `005`。升级前后四表摘要不变；以隔离的 Indexer、核验和 HTTP 角色复跑。`npm test` 32/32；实际回环 HTTP 验证旧七天仍为 `complete`，新段登记失败后可仅用持久证据补登记，冻结段可恢复。同秒跨三段、事务失效和规范冲突均通过，未受影响的旧覆盖保留。延迟响应头和停滞响应体在本次约 8.014／8.015 秒关闭；未复现 I07 的 90.243 秒原因。新增真实主网 RPC 为 0。

Meson 运行入口是 `node dist/src/meson/run-live.js`，Indexer 与核验角色连接同一库。候选从区块 `162160037` 接续。[固定窗口及持续候选配置](https://github.com/wanliqun/conflux-chain-analytics/blob/codex/i08-meson-runtime/docs/phases/02-core-analytics-mvp/iterations/07-meson-single-asset/i08-meson-runtime.md) · [人工技术验收](https://github.com/wanliqun/conflux-chain-analytics/pull/18#issuecomment-7583207043)

用户已批准 Meson 52 小时／8,000 次真 RPC，256／128 块、120 秒轮询、请求起点至少间隔 1.05 秒。追赶消耗在同一预算内单列，不算正式观测。#18 的进程内计数不能证明异常退出前的次数；联合候选包含原则验收通过的独立提交 `a3ba9d1`（[Draft PR #19](https://github.com/wanliqun/conflux-chain-analytics/pull/19)），不改 #18 的验收基线。该工具限本次有界验收，不是产品级预算管理。

`a3ba9d1` 在请求发出前持久扣额。容器替换重用同一预算目录、绝对 UTC 截止和剩余次数。正式启动才运行一次 `run-budget.js init`；恢复先检查 `status`，瞬时错误可在确认后用原配置重启，限流或未知结果保持暂停直至核对并记录 `ack`。禁外网的 Node 24 容器复跑 36/36，覆盖 `SIGKILL`、HTTP 429、`-32005`、503、续跑和到期。未验证整机断电；部署需校验持久卷和可信墙钟。尚未初始化正式预算。

## 实测：联合库就绪，未启动主网同步

专用 `cca-i08-joint-postgres` 已应用 `001`–`005` 并恢复同一干净 Meson 快照。数据库不发布主机端口，Docker 网络禁止外部访问。导入前后四表摘要一致；有 23 条核验登记，新增 live evidence 和 conflict 均为 0。Meson registrar 可追加核验，不能写事件；HTTP 不可写核验。三个独立数据库会话验证两个流锁可同时持有、各自阻止重复 writer，释放 CFX 锁不影响 Meson 锁。实际 HTTP 验证两个路由；Meson 仍 `complete`，CFX 暂无快照，因此 `unavailable`。未执行模拟增量写入，主网 RPC 为 0。

本地离线预检镜像 `cca-i08-joint:a3ba9d1`：Git SHA `a3ba9d1b959b3f47e60d88ac058d3136aff3599e`，包含父提交 `652821651590e7664ad3b9447382c521e4592bf1`；镜像 ID `sha256:48e411a927f8f3d98b1324d88c4a10db4a2142cc795bae4f7ee809e26a17c8a5`，Node `v24.23.0`。两份运行入口、迁移 005、`/readyz`、两条 OpenAPI 路由及 Meson 固定窗 `complete` 已复查。#18 人工合并版另含轮询截止修复 `56b99f7`，此镜像不用于正式启动。同步 #19 后用实际候选重建并记录新 SHA 与镜像 ID。未启动主网增量进程，未初始化正式预算。

## 持续运行的 RPC 故障处置

I06-T03 曾因只读 `cfx_getStatus` 返回 `-32603 Internal error` 按冻结规则退出。隔离库已持久化 447 批，未观察到限流信号。按原 Checkpoint 恢复成功；该现象支持把这类孤立内部错误作为可能的瞬时故障，不证明服务端根因，也不视为完整性差异。

- **瞬时故障：**对只读请求使用有界退避，重试同一方法与参数，沿用已批准的起点间隔。每次尝试计入持久请求账本和绝对时限。耗尽限制时保留 Checkpoint 停止，不重扫已闭合分段。
- **限流：**HTTP 429 或 `-32005` 停受影响流，持久记录信号及剩余预算；不自动重试或无条件重启。
- **规范数据冲突：**链身份、finalized 锚点或归档事实不一致时保留证据并停止影响范围，失效受影响覆盖；不当成瞬时错误自动重试或继续登记。

要求仅用于后续 I08 运行，不修改当前冻结的七天任务，不新增通用重试框架。

## 联合运行启动条件

- CFX 七天任务已从原 Checkpoint 恢复，[只读快照入口](snapshot-cfx.py) 尚未产生正式快照。完成索引、连续核验登记和 HTTP 检查后，导出四张 CFX 表及 Data Version、末端锚点和账本散列。联合库只导入两条流的干净快照；对比规范锚点、Data Version、连续覆盖、查询结果和角色权限。已核验历史不发 RPC 重抓或重复登记。
- 在装入真实 CFX 快照的联合库上复核 `005` 升级结果，验证 CFX 以原末端 Checkpoint 接续，不因部署切换返回到起点。单进程 HTTP 读取两流；各 Indexer 单独运行，保持锁与故障隔离。连续登记复用 CFX 单段复算及 Meson 同源独立业务复算，禁止未授权写入。
- CFX 七天授权不能自动外推到新范围。其增量预检需列出起始位置、截至第二个日切完成的时间上限、公共和独立端点请求预算、最大频率、失败停止条件及预计追赶量。先用七天实测估算，不影响正在执行的 CFX 回填。
- 正式观测从实际启动时刻记录，保留两流索引和核验截止点、UTC 边界 finalized 后的查验、HTTP 状态、请求量、重试及库成本。联合环境未启动，两个真实 UTC 午夜尚待观察。
