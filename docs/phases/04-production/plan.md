# 交付计划

2026-12-15 从 `865f43a` 并行启动。#30–#37 已合入 `a722398`，含 #32、#36 的评审修正。每项独立评审，记录专项测试和未验范围。

|任务|本地交付与验证|状态|
|---|---|---|
|B8 OFT 续段与六接口|延长校准窗口复用唯一原分账，核对归档和同窗真实 HTTP|[实测](oft.md)：81/81，新增 23 段，31 段重放一致，四小时 HTTP 6/6 complete；OFT 零事件|
|B7 Meson 续段|复核 I07/I08 存量，续采并独立复算回执、金额、地址与 UTC 日桶|[四小时实测](meson.md)：60 段无冲突，USDT0 4 笔，PoD 0 笔；Node 24 单测 79/79，非空检查通过，空窗负例按预期拒绝|
|B6 非空同窗|复用 #44 Token 段，续采 CFX、补发起人、独立核算金额和地址|`7632dfb` [隔离库实测](coverage.md)：4 小时真实 HTTP 3/3 complete，SQL 一致；不代表 3 天或生产验收|
|B4 校准|#38–#42 已合并。修正 VirtioFS 计数单位；[统一预算](meter.md)内测量 12/14 缺段|[#43](https://github.com/wanliqun/conflux-chain-analytics/pull/43) 78/78；[首小时](coverage.md) 783 次零失败，暂停续跑、SQL 和 HTTP 6/6 通过，仅空窗。|
|B1 存量盘点|只读复用业务覆盖分段；验证缺口、方向、缺证和空库|[#39](https://github.com/wanliqun/conflux-chain-analytics/pull/39) [固定账本及临时库通过](coverage.md)，待实际副本|
|B2 校准保护|验证跨流累计、限速、停机与重启；不启动主网|[#41](https://github.com/wanliqun/conflux-chain-analytics/pull/41) 72/72，含排他锚点跨午夜拒绝|
|B3 校准定位|完整秒 UTC 映射 Core 和 eSpace；复用 B2 计量|[#42](https://github.com/wanliqun/conflux-chain-analytics/pull/42) 依赖 #41，先合 #41，再核对目标分支及差异。模拟边界和禁网失败重启不追加请求通过|
|C5 备份恢复|停写副本整库恢复、进度排序、盘点对比、HTTP 与归档复算|[PG17 离线实测](rehearsal.md)：进度与盘点逐字节相同，四小时 HTTP 6/6 complete；未切流|
|C3 部署演练|隔离 Compose 分权播种、HTTP 和重启恢复|[#40](https://github.com/wanliqun/conflux-chain-analytics/pull/40) 重启前后各 6/6 符合预期|
|C4 运行日志|验证 HTTP 异常可定位且不泄漏配置|[#38](https://github.com/wanliqun/conflux-chain-analytics/pull/38) 4 类 5xx 各一条脱敏记录，200/400 静默|
|A1 Cross Space|Token 回填与增量、CFX 发起人；验证同窗去重、缺证、恢复|[#32](https://github.com/wanliqun/conflux-chain-analytics/pull/32) 27+1 通过，联合用户为合成同窗；[#36](https://github.com/wanliqun/conflux-chain-analytics/pull/36) CFX 自动登记 12/12|
|A2 Meson|多资产持续同步；验证分段、历史单位与冲突|[#34](https://github.com/wanliqun/conflux-chain-analytics/pull/34) 65/65，23 段双资产，模拟前缀和追头通过|
|A3 OFT|Plasma 双向增量登记；验证相邻窗、错误锚点和重放|[#35](https://github.com/wanliqun/conflux-chain-analytics/pull/35) 64/64，持久恢复、双向登记与 HTTP 通过|
|B5 验证窗口|按 3、5、7 天盘点，只补验证所需缺段|[专项结果](coverage.md)：Node 24 标准构建 79/79，隔离 PG17 三窗盘点和 Token 续采通过；3 天未全覆盖。#33 校准约束不变。|
|C1 部署|Compose、角色、健康、进度、错误与恢复|[#37](https://github.com/wanliqun/conflux-chain-analytics/pull/37) 八服务解析，空库和旧 006 升级、冲突拒绝、角色及 HTTP 探针通过|
|C2 Hub|核对六条 OpenAPI、口径与可运行示例|[#31](https://github.com/wanliqun/conflux-chain-analytics/pull/31) Swagger Parser、路径及必填参数 6/6，未接 Hub|

12/15 本地组合检查：从 `2ec153c` 导出临时目录，叠加 `08472df`、`38a904f`、`57e8732`、`292acc4` 相对 `865f43a` 的差异文件，无同路径覆盖。Dockerfile 构建含单测通过，镜像 ID `7c156181f811`。禁外网临时 PG17 以生产角色迁移并离线播种，Meson 到排他块 162160037，冲突 0，OFT 两方向到 162170426，HTTP 角色可查进度。检查各进程入口存在，未启动真实采集。没有合并分支，不是发布镜像。

12/15 第二次组合检查：临时导出 `bf7392a`，叠加 `33991e5`、`3541a99`、`e9fb8c2` 及 `83a1d80` 的边界映射文件。标准镜像 `42cfca62706e` 单测 77/77。`bash test/verify-production.sh` 禁网 PostgreSQL 17 重启前后跨链三路 complete、未播种跨空间三路 unavailable，符合预期，预算零消耗。未合并或投产。

冲刺目标：12/18 前核心同步，12/24 前部署及主要覆盖，12/27 前运行验收，12/31 前交付。新增主网读取、生产写库、部署分别等授权；未授权不执行。真实日切和长期观测在部署后进行。
