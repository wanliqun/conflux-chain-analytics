# Phase 3 交付计划

2026-12-15 用户授权 Q4 Delivery Sprint：以 `main@ac01f83` 并行开发，按独立业务增量提交 Ready for Review PR，人工验收与合并。授权限本阶段；新增主网读取集中申请，不含生产操作。

| 工作流 | 顺序与检查 | 状态 |
| --- | --- | --- |
| A · 006 | A1 四事件、历史精度及重放 → A2 Token 汇总与用户去重，检查跨日与跨空间 | 固定与隔离验证通过，待评审、主网补证 |
| B · 无新迁移 | B1 本地用户、日趋势 → B2 多资产，检查角色、映射及分项守恒 | [B1 #22](https://github.com/wanliqun/conflux-chain-analytics/pull/22) → [B2 #23](https://github.com/wanliqun/conflux-chain-analytics/pull/23) 已合入 `7726a1d`，USDT0 金额待主网补证 |
| C · 008（如需） | C1 核实部署和路线 → C2 本地事件与查询，逐方向核对回执、金额及重复日志 | 研究中 |
| 集成 | 核对迁移顺序、数据库权限、HTTP 与 OpenAPI，按 [Spec](spec.md) 区分固定和主网证据 | 进行中 |

目标：12 月 19 日前完成 A/B 核心，22 日前综合交付。30 天生产覆盖单独验收。见 [设计](design.md)。

## A · Cross Space Token 与用户

`GET /v1/cross-space/tokens/summary` 和 `GET /v1/cross-space/users/summary` 使用 `?from=2026-12-08T07:56:01Z&to=2026-12-08T08:00:49Z` 形式的 UTC 参数。没有已登记 Token 小窗时不报零。组合地址只取两流交集；没有经核验的 Core 交易时，Call 的映射地址不充当发起者。

`collectTokenWindow` 接受受限只读来源和历史单位取证函数。固定 finalized 上界，按完整 UTC 秒选择最多 2,048 个 epoch、48 条完成日志；同源整窗与拆分对照，逐笔核对回执及 pivot。缺单位保留计数。`node dist/src/crossspace/review.js prepare tokens FORM.json` 输出待核对事实和版本，核对原始账本、部署区间、单位来源和独立业务复算后，由授权核验者以 `register tokens FORM.json DATA_VERSION REFERENCE` 登记。`origin` 使用同样流程登记 CFX 交易与回执。表单结构见 [TokenWindow](../../../src/crossspace/token.ts) 和 [OriginEvidence](../../../src/crossspace/token-store.ts)。登记不证明手工提供的外部材料真实，不替代采集。

2026-12-15，Node 24.23.0 单测 58/58。两类历史 Token 回执与旧预期对照；另两类事件、历史精度和采集边界用模拟验证。全新 PostgreSQL 17 应用 001–006，`node --test test/cross-space.integration.mjs` 用合成窗口及真实回环 HTTP 验证权限、重放、冲突失效、跨日、共同覆盖和 OpenAPI。未新增主网读取，真实路线及历史单位未验收。

2026-12-15，[PR #24](https://github.com/wanliqun/conflux-chain-analytics/pull/24) P1：在 `97c7fdd` 复现冲突后扩大窗口仍可登记。006 现在拒绝与冲突窗口按 epoch 或 UTC 重叠的新版本；查询将此类历史重叠窗口整体排除，不计入事实、验证记录或最新覆盖。隔离环境重新构建，单测 58/58、集成 1/1 通过，覆盖包含、部分重叠、相邻及旧数据共存。仅验证新建库；已执行旧 006 的库不会自动更新触发器函数。

## B1 · Meson PoD 用户与趋势

`GET /v1/cross-chain/meson/summary?from=2026-12-03T00:00:00Z&to=2026-12-10T00:00:00Z` 新增 `users`、`daily`。按 eSpace 本地转账端点去重，未知端点另计，不推断自然人。日桶只包含有效区间。无覆盖时两项为 `null`。

2026-12-15，禁外网 Node 24.23.0 构建及单测 47/47。空 PostgreSQL 17 按 001–005 迁移，Indexer 用 `readMesonLedger` 和 `indexMesonWindow` 离线重放 [I07 账本](../02-core-analytics-mvp/iterations/07-meson-single-asset/meson-full7-rpc.jsonl.gz)，隔离库 owner 用 `registerMesonWindow` 核验 23 段。只读角色运行 `node test/meson-delivery.integration.mjs`，从 209 份原始回执独立复算：PoD 入 56、出 99，收款、付款与并集各 1 个地址，七日日桶与期间毛额一致。真实回环 HTTP、OpenAPI、部分覆盖、零活动与缺口通过。复用既有主网证据，未新增 RPC，不代表其他资产金额或生产覆盖已核验。

## B2 · Meson 第二资产

`GET /v1/cross-chain/meson/assets/summary?asset=0xaf37e8b6c9ed7f6318979f56fc287d76c30847ff&from=2026-12-03T00:00:00Z&to=2026-12-10T00:00:00Z`。使用 eSpace 合约地址选 USDT0 或 PoD，原接口不变。仅有 PoD 登记的旧段不能为 USDT0 作证，固定窗在空库离线重放并重新登记，不改写旧库。

2026-12-15，沿用 B1 隔离步骤，Node 24 单测 49/49。23 段、54 份 USDT0 回执按历史索引和本地资产流复算。真实 HTTP/OpenAPI 验证入 18、出 36，收款 10、付款 17、并集 24，逐日、对手链、样本均相符。没有这 54 笔同期精度与实现槽证据，故返回 `partial`，有活动的未证金额为 `null`。`CCA_MESON_USDT0_IMPLEMENTATION` 默认关闭；仅经授权并确认部署实现后启用历史查询。模拟精度与实现分支通过，不代表真实金额通过。此处的 USDT0 是 Meson 资产，不证明 LayerZero 路线。
