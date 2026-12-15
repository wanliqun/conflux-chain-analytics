# Phase 3 交付计划

2026-12-15 用户授权 Q4 Delivery Sprint：以 `main@ac01f83` 并行开发，按独立业务增量提交 Ready for Review PR，人工验收与合并。授权限本阶段；新增主网读取集中申请，不含生产操作。

| 工作流 | 顺序与检查 | 状态 |
| --- | --- | --- |
| A · 006 | A1 四事件、历史精度及重放 → A2 Token 汇总与用户去重，检查跨日与跨空间 | [#24](https://github.com/wanliqun/conflux-chain-analytics/pull/24) 已合并，Core 六位样本通过，不代表其他方向 |
| B · 无新迁移 | B1 本地用户、日趋势 → B2 多资产，检查角色、映射及分项守恒 | #22、#23、[历史金额补证 #26](https://github.com/wanliqun/conflux-chain-analytics/pull/26) 已验收合并 |
| C · 007 | [USDT0 本地收发](usdt0.md) 按方向检查 peer、回执、金额及重复日志 | #25、[#27](https://github.com/wanliqun/conflux-chain-analytics/pull/27)、[Plasma 双向 #28](https://github.com/wanliqun/conflux-chain-analytics/pull/28) 已合入 `3136ded` |
| 集成 | 核对迁移顺序、数据库权限、HTTP 与 OpenAPI，按 [Spec](spec.md) 区分固定和主网证据 | [同库验收](acceptance.md) 12/12 通过，主网累计 310/630，待阶段验收 |

目标：12 月 19 日前完成 A/B 核心，22 日前综合交付。30 天生产覆盖单独验收。见 [设计](design.md)。

## 12 月 15 日联合检查

禁外网 Node 24.23.0 构建与测试 63/63；同一空 PostgreSQL 17 按序应用 001–007。`test/cross-space.integration.mjs`、`test/oft.integration.mjs` 使用合成窗口验证受控登记、幂等、冲突失效及回环 HTTP；`test/meson-delivery.integration.mjs` 对照 I07 主网历史账本。运行 `dist/src/http.js`，六个 GET 均通过真实 HTTP 和 OpenAPI 响应检查。固定 12 月 3–10 日查询中 PoD 完整、Meson USDT0 金额缺证；隔离库的 Cross Space 和 OFT 没有该窗覆盖，按预期不可用。不等于六路均有真实主网业务数据。

## 主网小窗

2026-12-15 已授权。仅 `https://main.confluxrpc.com`（Core）及 `https://evm.confluxrpc.com`（eSpace）。总计不超过 630 次、30 分钟，串行、请求起点间隔至少 1.05 秒，单次超时 8 秒，不批量。含链身份、finalized、失败与重试，重启沿用累计预算；限流、来源或证据冲突即停。只读公开链数据，本地账本与隔离库核验，不操作生产。

- A 最多 300 次：Core 固定样本与最多 2,048 epoch 小窗，日志、区块、交易、回执、历史合约和单位；eSpace 单位须证明对应区块，不以最新值替代。
- B 最多 230 次：仅补查 54 笔既有 USDT0 的规范区块、精度与代理实现，不重扫七日。
- C 最多 100 次：eSpace 候选日志、部署版本、peer、单位和交易回执；每个取证窗最多 500 块、8 条完成事件。只发布通过核验的方向。

12 月 15 日首轮 A/B/C 用量 9/7/0。A：Core `[70683492,70683493)`，固定六位样本回执第 5 条日志与历史精度复算 `2000000 / 10^6 = 2`，两个跨空间地址。空 PostgreSQL 17 重复登记两次，真实 HTTP Token 与 User 分项一致；没有同期 CFX 覆盖，联合用户不可用。仅单 epoch，不作多段完整性证明。本地 A 账本 SHA256 `317864cb2cdd40f9a71239f537beb35d1ff2bf30f2c1ab500cf125b42c327616`。

B：eSpace 块 161983335 规范哈希、精度 6 与 Meson 实现匹配，但 USDT0 的 EIP-1967 实现为 `0xe7cd86e13ac4309349f30b3435a9d337750fc82d`，不是候选 `0x2346d88699182f7c15cbfaa6e8824995eafab67a`。本地 B 账本 SHA256 `e7a142fa456d2b65063c3c2bb87c971668f07dbdeb3b718206fbc159bcc8a0d8`。按冲突即停规则中止，不替换白名单，不发布金额；须独立确认历史实现及有效区间。C 未启动。

生产 30 天按各流已核验截止点向前分段回填，增量从相同边界续接。部署前确认归档保留、限流、分角色权限、实际缺口、两次 UTC 日切和恢复；先用小窗实测估算回填工期。生产配置、部署与回填均未授权。

## 恢复核验

12 月 15 日再次获批用公开 Scan 定位成交，在 C 剩余 64 次内另开 30 分钟。LayerZero Scan 两次公开查询；第 267–310 次 RPC 仅查 eSpace 定向窗，首末起点相差 296.279 秒，最小间隔 1.099 秒。A/B/C 累计 9/221/80，已停止读取。Node 24.23.0 构建、隔离 PostgreSQL 17 迁移 001–007、真实回环 HTTP 与 OpenAPI 通过。按方向登记、重复登记、错误摘要拒绝、覆盖缺口、冲突失效均通过。未启用生产路线。

12 月 15 日 #26 合并后，CC-03 新增离线 `--proof` 核对。禁外网 Node 24 构建、OFT 定向测试 6/6 通过。真实窗口部署和精度匹配，结果 `no_sample`；双向金额和 peer 变化仅为模拟回归。无新增 RPC。

2026-12-15 获批从第 17 次恢复，另计 30 分钟，累计上限不变。A/B/C 共 9/221/36 次，最短间隔 1.1 秒。停止新增读取。

[OFT 账本](oft-window.jsonl.gz) 解压后用 `node dist/src/oft/replay.js LEDGER.jsonl 162386980 162387480` 复算，整窗、分段都无事件，不登记。首尾 `token()` 指向 USDT0，EID 30212，本地和共享精度均为 6。原候选 `0x2346…b67a` 是 **OFT** 实现，不是 Token 实现；不据此推断升级。

[Meson 补充账本](meson-units.jsonl.gz) 解压 SHA256 `1b471179478ab3dcdc075f2134df490760cb47c473a374b735fbd5f7ed3e7f69`。54 笔的 53 个事件块逐块核对规范哈希、交易位置、历史精度 6、Meson 和 Token 实现槽。首末样本块另核对 OFT 槽、Token 代理及实现代码摘要，与 OFT 窗一致。仅证明采样块，不外推连续部署期。

复算：将解压补充账本接在 I07 原始 JSONL 后，在新隔离库按 B1 重放，`indexMesonWindow` 第五参数为 `true`，登记 23 段。以 `CCA_MESON_USDT0_IMPLEMENTATION=0xe7cd86e13ac4309349f30b3435a9d337750fc82d` 运行 `node test/meson-delivery.integration.mjs`。Node 24 / PostgreSQL 17 实测 HTTP 和 OpenAPI 通过：七日入 18 笔毛额 50581.176161、出 36 笔 56812.405826、24 个地址，按日与对手链复算一致。入向本地实付 50570.090218，不等同毛额。另一空库仅重放原账本、不开启单位查询，仍为 `partial`，54 笔金额缺证。默认不开启，不改旧库。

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
