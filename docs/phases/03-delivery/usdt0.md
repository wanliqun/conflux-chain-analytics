# CC-03 · USDT0 本地收发

2026-12-15：仅 [Plasma 双向小窗](#plasma-双向小窗) 已通过主网样本和隔离验证，已合入 [#28](https://github.com/wanliqun/conflux-chain-analytics/pull/28)。其余方向未核验。

[LayerZero](https://docs.layerzero.network/v2/deployments/chains/conflux) 和 [USDT0](https://docs.usdt0.to/technical-documentation/deployments) 列出 Conflux eSpace 主网 chain ID 1030、EID 30212。[部署审计](https://raw.githubusercontent.com/GuardianAudits/Audits/main/USDT0/2025-11-10_USDT0_CNHT0_Conflux_Deployment.pdf) 的候选 Token 为 `0xaf37e8b6c9ed7f6318979f56fc287d76c30847ff`，OFT 为 `0xc57efa1c7113d98bda6f9f249471704ece5dd84a`。仅后者的 [IOFT](https://github.com/LayerZero-Labs/devtools/blob/4973ba8bef7b0fdf7268469abea3ea50dbd4bbd8/packages/oft-evm/contracts/interfaces/IOFT.sol) 完成事件为候选。

- `OFTSent.amountSentLD` 是本地扣款；同事件 `amountReceivedLD` 不是对端到账证据。`OFTReceived.amountReceivedLD` 是本地接收。按方向和对端 EID 分开统计，不推断双端完成。两者均为本地最小单位，不再按 shared decimals 缩放。
- GUID 和本地地址为 indexed，EID 在 data 第一字。交易内 Transfer、Endpoint、compose 和重试记录不另计。同方向 GUID 出现不同日志时停止登记，不猜测哪笔有效。
- 核对历史部署与实现、`oftVersion()`、`token()`、`endpoint()`、`peers(eid)`、本地与共享精度、对端 chain ID 和 EID。仅在实际生效区间、finalized 边界、分段日志和成功交易回执经独立复算后绑定证据和数据版本。未登记窗口不可用，不补零。

## Plasma 双向小窗

`GET /v1/cross-chain/usdt0/summary?from=2026-12-10T09:11:50Z&to=2026-12-10T09:18:09Z`。仅 `[162170300,162170426)`，本地接收 1 笔 `499.998`、发送 1 笔 `500.54` USDT0；不代表远端结算或其他时段。

[LayerZero 部署页](https://docs.layerzero.network/v2/deployments/chains/plasma) 对应 Plasma 主网 chain ID 9745、EID 30383。[Scan](https://scan.layerzero-api.com/v1/messages/oapp/30212/0xc57efa1c7113d98bda6f9f249471704ece5dd84a?limit=50) 的[两条消息摘录](plasma-scan.json.gz)按 GUID、方向、本地交易及区块哈希匹配[原始 RPC](plasma-rpc.jsonl.gz)。不使用 Scan 的应用标签认定资产。对端 `0x02ca37966753bdddf11216b73b16c1de756a7cf9` 与两个事件块的 `peers(30383)` 一致，窗口内两代理均未见 `Upgraded` 或 `PeerSet` 日志。以 USDT0 铸销 Transfer 独立复算本地金额，并与这两笔消息的 payload 比对；不假设其他交易也无费用。

验收：构建后，在新迁移的隔离空库中使用下述三个本地连接运行 `node test/oft-plasma.integration.mjs`。测试校验原始摘要、执行 `--proof`、按方向登记并查询，最后故意加入冲突版本验证失效，不用于初始化服务库。

接入：解压 RPC 账本，以 `162170300 162170426` 执行下述重放，确认版本 `c014d512a0702771efb66718ffd120c5025d45bdb9f9053033ae12b318a1bd44` 后由 Indexer 保存候选。受控核验者在独占的空闲连接上调用 `registerPlasmaReview(client, direction, approvedEvidence)`，每次仅登记 `inbound` 或 `outbound`。证据摘要 `78d63dba5844cd26756b34c9b62073beb3e45b41607d701f9fa77e057ec5335f` 绑定账本、Scan、版本及链映射，算法见测试。该函数自管事务，不在 HTTP 启动时执行。

## 小窗与查询

用 `node dist/src/oft/replay.js LEDGER.jsonl FIRST_BLOCK END_EXCLUSIVE --proof` 离线核对，不连接数据库。除事件重放外，账本需含首块、末块及每个事件块的 Token/OFT 代理和实现代码、实现槽、`token()`、`endpoint()`、`eid()`、`oftVersion()`、本地和共享精度、转换率，以及各对端 `peers(eid)`。按 [#26 固定账本](oft-window.jsonl.gz) 锁定部署，缺证或不符则失败。仅核对这些块，不推断连续部署期。

解压上述账本，传入 `162386980 162387480 --proof` 应返回 `no_sample`。有事件时只返回 `candidate_only` 及分方向样本，仍须独立确认对端 chain ID、EID、peer 和有效区间，不自动登记。

`collectOftWindow` 仅接受注入的只读来源。单次最多 500 个 block、8 个候选事件；校验主网身份、finalized、UTC 整秒边界、日志分段、交易和回执。`storeOftWindow` 保存候选并返回 SHA-256。索引和 HTTP 角色均不能写 `oft_review`。核验者按窗口版本、方向、对端 EID 登记，附本地样本交易及独立证据包 SHA-256。该包须保留上述部署、历史状态、原始调用、对端映射和复算过程。同范围不同版本阻断原登记。只有至少一个同路线同单位的登记窗口实际包含指定样本，才允许统计该方向。

`GET /v1/cross-chain/usdt0/summary?from=2026-12-03T00:00:00Z&to=2026-12-04T00:00:00Z`。`complete` 只针对列出的路线方向。没有已核验路线时返回 `unavailable` 和 `no_verified_route`。已有 Phase 2 Meson 七日账本没有 OFT 完成事件，不能作为发布样本。

离线复算：`node dist/src/oft/replay.js LEDGER.jsonl FIRST_BLOCK END_EXCLUSIVE`。账本每行含 `method`、`params`、`result`。命令核对事件和交易，输出窗口及版本，默认不连接数据库。使用隔离 Indexer 连接并追加预期版本参数才会保存候选；不会写核验登记。读取上限见 [统一授权](plan.md#主网小窗)。无样本方向保持关闭，不自动扩窗。

固定回归：`npm run build && node --test dist/test/oft.test.js dist/test/app.test.js`。`test/oft.integration.mjs` 仅用于已迁移的隔离空库，使用本地 HTTP、Indexer 和核验者连接变量 `DATABASE_URL`、`CCA_INDEXER_DATABASE_URL`、`CCA_OFT_VERIFIER_DATABASE_URL`。合成记录不构成主网证据。
