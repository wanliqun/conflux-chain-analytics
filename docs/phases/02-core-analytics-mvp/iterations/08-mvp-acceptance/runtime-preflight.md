# I08-T01 · 双流联合运行预检

2026-12-10，使用 Meson 固定七天候选 `bbc3b32` 在独立 PostgreSQL 17 临时库演练数据恢复和同一 HTTP 进程。没有主网 RPC，没有接入或重启正在运行的 CFX 隔离库。此记录不构成双流运行或日切验收。

## 实测：恢复 Meson，不重做回填

1. 在 Docker 内部网络启动无发布端口的空库，运行已有角色初始化和 `001`–`004` 迁移。用当前固定窗验收代码构建 HTTP。CFX 与 Meson 锁分别为 `288459633760166705` 和 `191670660458870786`，保留独立 Checkpoint 与登记边界。
2. 从 `analytics_i07_replay` 用 PostgreSQL 17 `pg_dump -Fc --data-only --table='analytics.meson_*'` 取得一致快照。不使用 `analytics`：后者含 HTTP 集成测试插入的两个额外流。向空库一次事务恢复；恢复专用管理员临时关闭写入 guard 以导入已封存的事件，恢复后确认触发器已启用。此步骤不用于运行期间写入。
3. 按主键排序比较四表所有行的摘要：1 条 Checkpoint（已到 `162160037`）、23 段、209 条事件、23 条登记全部与源库一致。确认 HTTP 可读事件、HTTP 和 Indexer 都不能插入可信登记。快照 SHA-256：`dd89330ef33d0ef11deae2878a93f6aa4edf1ef08c69e621a4ae258a56ba5b90`。
4. 同一实际 HTTP 进程的 `/readyz` 与 `/openapi.json` 通过，两条业务路由同时可用。Meson 全窗返回 `complete`，事实统计、样本与非时变质量字段同固定回归一致。未装入 CFX 数据，CFX 返回 `unavailable`、指标为 `null`。临时环境已清理，源库不变。

## 实测：Meson 持续候选升级

使用 [Draft PR #18](https://github.com/wanliqun/conflux-chain-analytics/pull/18) 的 `6528216`，在另一空库恢复同一干净快照后应用 `005`。升级前后四表摘要不变；以隔离的 Indexer、核验和 HTTP 角色复跑。`npm test` 32/32；实际回环 HTTP 验证旧七天仍为 `complete`，新段登记失败后可仅用持久证据补登记，冻结段可恢复。同秒跨三段、事务失效和规范冲突均通过，未受影响的旧覆盖保留。延迟响应头和停滞响应体在本次约 8.014／8.015 秒关闭；未复现 I07 的 90.243 秒原因。新增真实主网 RPC 为 0。

Meson 运行入口是 `node dist/src/meson/run-live.js`，Indexer 与核验角色连接同一库。候选从区块 `162160037` 接续，建议分段上限／最小跨度 256／128 块，轮询 120 秒。按请求起点间隔至少 1.05 秒且不批量调用。建议 52 小时／8,000 次 RPC 尚未获新增窗口批准，启动前按实际追赶量复核；重启使用剩余预算，限流停机不自动重启。[配置、资源边界及测试](https://github.com/wanliqun/conflux-chain-analytics/blob/codex/i08-meson-runtime/docs/phases/02-core-analytics-mvp/iterations/07-meson-single-asset/i08-meson-runtime.md)

## 联合运行启动条件

- CFX 完成七天索引及登记后，在安全时点保存一致快照和证据摘要。在另一个隔离环境上用已协调迁移恢复两流，只导入各自的数据表。对比两流规范锚点、Data Version、连续覆盖、查询结果和角色权限。已核验历史不发 RPC 重抓或重复登记。
- 在装入真实 CFX 快照的联合库上复核 `005` 升级结果，验证 CFX 以原末端 Checkpoint 接续，不因部署切换返回到起点。单进程 HTTP 读取两流；各 Indexer 单独运行，保持锁与故障隔离。连续登记复用 CFX 单段复算及 Meson 同源独立业务复算，禁止未授权写入。
- 现有任务的请求数、墙钟和登记授权不能自动外推到新范围。新增运行预检需列出起始位置、截至第二个日切完成的时间上限、公共和独立端点请求预算、最大频率、失败停止条件及预计追赶量。先用七天实测估算，再决定持续运行预算；不影响正在执行的 CFX 回填。
- 正式观测从实际启动时刻记录，保留两流索引和核验截止点、UTC 边界 finalized 后的查验、HTTP 状态、请求量、重试及库成本。联合环境未启动，两个真实 UTC 午夜尚待观察。
