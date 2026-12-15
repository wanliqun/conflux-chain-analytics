# Phase 3 交付计划

2026-12-15 用户授权 Q4 Delivery Sprint：以 `main@ac01f83` 并行开发，按独立业务增量提交 Ready for Review PR，人工验收与合并。授权限本阶段；新增主网读取集中申请，不含生产操作。

| 工作流 | 顺序与检查 | 状态 |
| --- | --- | --- |
| A · 006 | A1 四事件、历史精度及重放 → A2 Token 汇总与用户去重，检查跨日与跨空间 | 实施中 |
| B · 无新迁移 | B1 本地用户、日趋势 → B2 多资产，检查角色、映射及分项守恒 | [B1 #22](https://github.com/wanliqun/conflux-chain-analytics/pull/22) → B2 次数、用户与趋势待评审，金额待主网补证 |
| C · 008（如需） | C1 核实部署和路线 → C2 本地事件与查询，逐方向核对回执、金额及重复日志 | 研究中 |
| 集成 | 核对迁移顺序、数据库权限、HTTP 与 OpenAPI，按 [Spec](spec.md) 区分固定和主网证据 | 进行中 |

目标：12 月 19 日前完成 A/B 核心，22 日前综合交付。30 天生产覆盖单独验收。见 [设计](design.md)。

## B1 · Meson PoD 用户与趋势

`GET /v1/cross-chain/meson/summary?from=2026-12-03T00:00:00Z&to=2026-12-10T00:00:00Z` 新增 `users`、`daily`。按 eSpace 本地转账端点去重，未知端点另计，不推断自然人。日桶只包含有效区间。无覆盖时两项为 `null`。

2026-12-15，禁外网 Node 24.23.0 构建及单测 47/47。空 PostgreSQL 17 按 001–005 迁移，Indexer 用 `readMesonLedger` 和 `indexMesonWindow` 离线重放 [I07 账本](../02-core-analytics-mvp/iterations/07-meson-single-asset/meson-full7-rpc.jsonl.gz)，隔离库 owner 用 `registerMesonWindow` 核验 23 段。只读角色运行 `node test/meson-delivery.integration.mjs`，从 209 份原始回执独立复算：PoD 入 56、出 99，收款、付款与并集各 1 个地址，七日日桶与期间毛额一致。真实回环 HTTP、OpenAPI、部分覆盖、零活动与缺口通过。复用既有主网证据，未新增 RPC，不代表其他资产金额或生产覆盖已核验。

## B2 · Meson 第二资产

`GET /v1/cross-chain/meson/assets/summary?asset=0xaf37e8b6c9ed7f6318979f56fc287d76c30847ff&from=2026-12-03T00:00:00Z&to=2026-12-10T00:00:00Z`。使用 eSpace 合约地址选 USDT0 或 PoD，原接口不变。仅有 PoD 登记的旧段不能为 USDT0 作证，固定窗在空库离线重放并重新登记，不改写旧库。

2026-12-15，沿用 B1 隔离步骤，Node 24 单测 49/49。23 段、54 份 USDT0 回执按历史索引和本地资产流复算。真实 HTTP/OpenAPI 验证入 18、出 36，收款 10、付款 17、并集 24，逐日、对手链、样本均相符。没有这 54 笔同期精度与实现槽证据，故返回 `partial`，有活动的未证金额为 `null`。`CCA_MESON_USDT0_IMPLEMENTATION` 默认关闭；仅经授权并确认部署实现后启用历史查询。模拟精度与实现分支通过，不代表真实金额通过。此处的 USDT0 是 Meson 资产，不证明 LayerZero 路线。
