# A3 · Plasma 双向分段同步

只扩展[已核验路线](../03-delivery/usdt0.md#plasma-双向小窗)的 eSpace 本地完成事件，不登记其他 EID，不推断远端结算。复用 007 的窗口与登记，无新迁移。每段最多 500 块、8 个候选事件，按完整 UTC 秒切分；超限缩窗。先补缺段，再追 finalized。

每段核对主网、分段日志、交易、回执、首末和事件块的实现、精度、Plasma peer，以及两代理的升级和 peer 变更日志。Plasma 本地金额须匹配唯一且未复用的 USDT0 铸销 Transfer；有歧义就停，不猜测费用。空段也核验部署和 peer。窗口版本绑定本地事件，独立证据摘要绑定固定路线证据、版本和本段原始响应。双向登记在同一事务提交，引用固定样本交易而非复制旧段摘要。

## 操作边界

生产写入、主网读取及部署分别等授权。下列操作需要已迁移的同一 PostgreSQL 17 库，通过密钥配置 `DATABASE_URL`（`analytics_indexer`）及 `CCA_OFT_VERIFIER_DATABASE_URL`（`analytics_oft_review`）。后者需连接、schema 使用权、`oft_window` 的 SELECT / MAINTAIN（表锁）及 `oft_review` 的 SELECT / INSERT。HTTP 和普通索引角色不取得核验权限。

1. 已有完整固定登记则跳过。否则将 `docs/phases/03-delivery` 只读挂载到 `/evidence`，运行 `node dist/src/oft/seed.js /evidence`。离线校验固定 RPC 和 Scan 账本、重放并登记，不访问 RPC。核对版本及摘要与原记录相同。
2. 为该流提供独占、持久、支持硬链接和 fsync 的绝对目录 `CCA_OFT_DIRECTORY`。设置十进制正整数 `CCA_OFT_START_BLOCK`、`CCA_OFT_MAX_REQUESTS`、`CCA_OFT_RUNTIME_MS`。可选 `CCA_OFT_END_BLOCK` 为排他上限；不填则持续轮询。起止必须是完整秒边界。使用固定 eSpace archive，串行请求间隔至少 1050 ms，超时 10 s，追平后等待 60 s。不要共用 Meson 的预算目录。
3. 经批准首次运行 `node dist/src/oft/sync.js init`，此时开始计时。再运行 `node dist/src/oft/sync.js run`。仅同一核验会话持有 `(30212,30383)` 锁。按段输出 `first`、`end`、`version`、`evidence`、累计请求和进程方法统计。`end` 是下一块，不是最后一条事件。30 天按完整 500 块空段估算每段 40 请求；事件、缩窗和轮询另计，不能据此自行扩额。
4. 已登记的连续窗口为检查点。新段先持久化 `<evidence>.json.gz` 和 `pending.json.gz`，离线重放、保存候选，再由核验者锁表检查相邻哈希、时间、重叠和 GUID，登记成功才解除待处理标记。中断后保留目录及原配置，重新 `run`，不可重新初始化预算。限流、未记账完成、预算耗尽、证据冲突或缺失时停机核查，保留错误、预算及原始证据，勿清库或跳过缺段。预算包含 catch-up 与追头；新的资源或区间须重新批准。

## B8 · 12/15 同窗续段

从 `2974e33` 修正[校准分账选择](meter.md)：此前延长终点会查找新文件，不能延续原用量。隔离库实测使用构建 `fc478447832e`，沿用首次终点 162269447 的分账，复用 B7 已定位的 eSpace 排他块 162280918。首段从 162269447 开始，新增 23 段。分账 360 → 1281，起始与截止毫秒仍为 1797328475788、1797350075788；另 7 次预检，OFT 总账 374 → 1302，零失败。#33 全局累计 2841/18000，无预扣悬单、停机或待发布段。未重新初始化。

最终构建 `8856953175d6` 增加直连拒绝，Node 24 标准构建 81/81，覆盖重复初始化、配置变化、歧义分账、预扣未完成和原截止时间。停写后使用该构建的 `http.js` 和 PG17 `analytics_http`，回环 `/readyz`、`/openapi.json` 返回 200。按 [Hub 示例](hub.md)查询 12/14 UTC `[00:00,04:00)`，六路均 200 complete，含联合用户及 Plasma 两方向。两方向的 31 个版本与证据引用逐段相同。按证据摘要读取归档，以 `replaySegment` 离线复算版本、摘要和相邻哈希，连续覆盖 `[162265694,162280918)`。事件共 0，与两个方向 HTTP 计数及金额一致。非空金额仍以 [Phase 3 固定方向证据](../03-delivery/usdt0.md#plasma-双向小窗)为准，不推断远端到账。

`run-inventory.js 2026-12-15T00:00:00Z 3` 七项（CFX、Token、联合用户、Meson 双资产、Plasma 双向）均 partial，有效 14400 秒、缺 244800 秒。这是四小时联合验证，不是三天或生产验收。

## 本地验证 · 2026-12-15

基线 `865f43a`。Node 24.23.0、PostgreSQL 17 临时内存卷、禁外网回环，迁移 001–007；`npm run build`、`node --test 'dist/test/**/*.test.js'` 64/64 通过。隔离空库设置[三个本地连接](../03-delivery/usdt0.md#小窗与查询)及 `CCA_OFT_TEST_REVIEW_ROLE=analytics_oft_review` 后，`node test/oft-plasma.integration.mjs` 通过。该测试故意写入冲突，只能在一次性空库运行。

固定账本复算本地入 499.998、出 500.54；错误 peer、升级、铸销金额和断裂锚点被拒。合成相邻空段按完整秒切分，模拟候选写入后中断，重启零 RPC 完成登记，重复运行不重复计算。真实新增区间、连续追头、生产成本及 30 天覆盖未验。
