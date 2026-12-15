# A2 · Meson 多资产同步

**2026-12-15 · 本地交付。** PoD、USDT0 共用完成事件流。先查目标库的 checkpoint、已登记版本和缺口，不按日期盲目复扫。新增主网读取、生产写库及部署均需另行授权。以下是获准后的运行步骤，不是预算。

## 复用七天证据

若 `[161979360,162160037)` 已有有效的 23 段双资产登记，跳过导入和登记。旧 PoD-only 版本不覆盖、不修改登记；USDT0 金额未证时仍不可当作完整覆盖。若目标库为空，可在仓库根目录依次解压 [I07 原账本](../02-core-analytics-mvp/iterations/07-meson-single-asset/meson-full7-rpc.jsonl.gz) 和 [补充账本](../03-delivery/meson-units.jsonl.gz)，合为一个只读挂载文件。运行镜像不带账本。

```sh
gzip -dc docs/phases/02-core-analytics-mvp/iterations/07-meson-single-asset/meson-full7-rpc.jsonl.gz docs/phases/03-delivery/meson-units.jsonl.gz > meson-seed.jsonl
```

两步均将 `CCA_MESON_RPC_LEDGER` 设为该文件在容器中的路径。`DATABASE_URL` 分别使用同库的 Indexer、核验角色。不要用 `run-index.js` 代替离线入口，那是主网采集命令。

1. `node dist/src/meson/run-seed.js` 先验证合并 SHA-256 `f0abe56d52cad5a5bfe93c59dd67838f12ded8c74bfec56116c9ad87c25f8516`。同一合约从断点继续，不重写已提交段；遇到交叠或不同合约停止。
2. `node dist/src/meson/run-register.js` 从本地账本独立复算。核对 `registered` 和 `usdt0Registered` 均为 23，并对照 [Phase 3 七天结果](../03-delivery/acceptance.md)。两条入口均无链上回退。

## 补前缀和追头

沿用 [I08 参数和分权](../02-core-analytics-mvp/iterations/07-meson-single-asset/i08-meson-runtime.md)。两种任务都设置 `CCA_MESON_USDT0_IMPLEMENTATION=0xe7cd86e13ac4309349f30b3435a9d337750fc82d`，按事件块核对映射、实现、精度和本地资产流，不能把这个值当作连续生效的证明。每个任务使用单独的持久化 `CCA_MESON_BUDGET_FILE`，同库同一时间只运行一个 Meson 写入者。

|任务|起点及结束条件|
|---|---|
|补历史前缀|`CCA_MESON_START_BLOCK` 为获批的完整秒起点；设置 `CCA_MESON_PREFIX_END_BLOCK=161979360`。检查 I07 首段登记和接缝哈希，排他上界裁到 12 月 3 日 UTC 零点。`prefix_indexed` 停止，不进入已有范围。|
|持续增量|不设置 `CCA_MESON_PREFIX_END_BLOCK`。只有完整七天快照时从 `162160037` 开始，已有持续流用原 `streamStart`。追到 finalized 后按最小块数轮询。|

每项获批后首次运行 `node dist/src/meson/run-budget.js init`，再运行 `node dist/src/meson/run-live.js`。重启只执行后者，保留原预算文件、起点、单位设置和结束条件。`node dist/src/meson/run-budget.js status` 核对剩余额度；429、未确认请求或冲突停机核查，不自动换预算。`registered:false`、`unresolved` 非空或 API 有缺口均需检查；`prefix_indexed` 只表示索引到界，不保证金额完整。历史单位不符的操作保留计数，相关毛额为 null。

## B7 · 12/15 实际续采与复算

从 `f8fa3c5` 使用原 #33 账本、原实现地址及首小时检查点。12/14 UTC `[01:00,04:00)` 排他块为 162280918，起点 162269447 与已登记末端哈希相同。新增 45 段、386 次请求（含定位与预检）。四小时 `[162265694,162280918)` 共 60 段，60 个有效登记、无冲突，Meson 累计 537 次零失败，统一账本累计 1913 次。3 天盘点两资产均 partial，有效 14400 秒、缺 244800 秒，未决资产与金额均为 0。

在停写的隔离 PG17 副本上，使用 Node 24 构建阶段镜像，`DATABASE_URL` 仅指向 `analytics_http`。执行 `node test/meson-window.integration.mjs 2026-12-14T00:00:00Z 2026-12-14T04:00:00Z`。限同一 UTC 日内整秒半开区间，不读主网。检查两路回环 HTTP 完整覆盖，从原始完成事件的 `encodedSwap` 提取毛额，从回执 Transfer 复算本地地址，对照汇总与日桶。要求两资产中至少一个非空；改用首小时按预期拒绝。单测 79/79，集成检查单独执行。

|资产|入笔数 / 编码毛额|出笔数 / 编码毛额|收款 / 付款 / 去重地址|
|---|---|---|---|
|PoD|0 / 0|0 / 0|0 / 0 / 0|
|USDT0|2 / 3067.352945|2 / 406.983099|2 / 1 / 3|

PoD 本窗只能证明零活动，非空证据沿用 [Phase 3](../03-delivery/acceptance.md)。两份存量库只读比对：过滤 `[161979360,162160037)`，按首块排序输出 `first_block,end_block,data_version,anchor::text`，`psql -At` 的 SHA-256 均为 `2c2bc23a60af0f1298d04c9c845e8331b54834edbeaeac12b682933b4578d437`，重叠 23 段只算一次。I07 另两段未登记，不计。I08 后续 `[162160037,162196200)` 有 144 份不同的 live 账本摘要，冲突表为空。I08 全部 167 段仅登记 PoD，63 条 USDT0 无金额；不得直接算 USDT0 已覆盖。旧段与本次 3 天窗无交集，未改写旧库或重复采集。

## 验证边界

标准 Docker 构建 Node 24 单测 65/65。最初禁网构建因 npm 安装失败，改用标准依赖构建；数据库测试使用禁外网 PostgreSQL 17 临时内存卷。迁移 001–007，独立 Indexer、核验和 HTTP 角色。

仅提供原账本时 `run-seed.js` 拒绝执行；合并账本导入 23 段，重复运行处理 0 段，`run-register.js` 双资产登记均 23 段。以此为起点运行 `node test/meson-live.integration.mjs`：模拟两个前缀段、三个追头段，核对尾段裁剪、历史实现变化、登记中断后无重新采集、同秒覆盖、冲突隔离和回环 HTTP。未新增主网读取，未验证实际 30 天覆盖、长稳或生产环境。
