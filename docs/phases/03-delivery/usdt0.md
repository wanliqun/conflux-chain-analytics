# CC-03 · USDT0 本地收发

2026-12-15：公开资料只确定候选入口。**尚无可发布方向**；部署清单不能证明历史 peer、精度或实际成交。

[LayerZero](https://docs.layerzero.network/v2/deployments/chains/conflux) 和 [USDT0](https://docs.usdt0.to/technical-documentation/deployments) 列出 Conflux eSpace 主网 chain ID 1030、EID 30212。[部署审计](https://raw.githubusercontent.com/GuardianAudits/Audits/main/USDT0/2025-11-10_USDT0_CNHT0_Conflux_Deployment.pdf) 的候选 Token 为 `0xaf37e8b6c9ed7f6318979f56fc287d76c30847ff`，OFT 为 `0xc57efa1c7113d98bda6f9f249471704ece5dd84a`。仅后者的 [IOFT](https://github.com/LayerZero-Labs/devtools/blob/4973ba8bef7b0fdf7268469abea3ea50dbd4bbd8/packages/oft-evm/contracts/interfaces/IOFT.sol) 完成事件为候选。

- `OFTSent.amountSentLD` 是本地扣款；同事件 `amountReceivedLD` 不是对端到账证据。`OFTReceived.amountReceivedLD` 是本地接收。按方向和对端 EID 分开统计，不推断双端完成。两者均为本地最小单位，不再按 shared decimals 缩放。
- GUID 和本地地址为 indexed，EID 在 data 第一字。交易内 Transfer、Endpoint、compose 和重试记录不另计。同方向 GUID 出现不同日志时停止登记，不猜测哪笔有效。
- 核对历史部署与实现、`oftVersion()`、`token()`、`endpoint()`、`peers(eid)`、本地与共享精度、对端 chain ID 和 EID。仅在实际生效区间、finalized 边界、分段日志和成功交易回执经独立复算后绑定证据和数据版本。未登记窗口不可用，不补零。

## 小窗与查询

用 `node dist/src/oft/replay.js LEDGER.jsonl FIRST_BLOCK END_EXCLUSIVE --proof` 离线核对，不连接数据库。除事件重放外，账本需含首块、末块及每个事件块的 Token/OFT 代理和实现代码、实现槽、`token()`、`endpoint()`、`eid()`、`oftVersion()`、本地和共享精度、转换率，以及各对端 `peers(eid)`。按 [#26 固定账本](oft-window.jsonl.gz) 锁定部署，缺证或不符则失败。仅核对这些块，不推断连续部署期。

解压上述账本，传入 `162386980 162387480 --proof` 应返回 `no_sample`。有事件时只返回 `candidate_only` 及分方向样本，仍须独立确认对端 chain ID、EID、peer 和有效区间，不自动登记。

`collectOftWindow` 仅接受注入的只读来源。单次最多 500 个 block、8 个候选事件；校验主网身份、finalized、UTC 整秒边界、日志分段、交易和回执。`storeOftWindow` 保存候选并返回 SHA-256。索引和 HTTP 角色均不能写 `oft_review`。核验者按窗口版本、方向、对端 EID 登记，附本地样本交易及独立证据包 SHA-256。该包须保留上述部署、历史状态、原始调用、对端映射和复算过程。同范围不同版本阻断原登记。只有至少一个同路线同单位的登记窗口实际包含指定样本，才允许统计该方向。

`GET /v1/cross-chain/usdt0/summary?from=2026-12-03T00:00:00Z&to=2026-12-04T00:00:00Z`。`complete` 只针对列出的路线方向。没有已核验路线时返回 `unavailable` 和 `no_verified_route`。已有 Phase 2 Meson 七日账本没有 OFT 完成事件，不能作为发布样本。

离线复算：`node dist/src/oft/replay.js LEDGER.jsonl FIRST_BLOCK END_EXCLUSIVE`。账本每行含 `method`、`params`、`result`。命令核对事件和交易，输出窗口及版本，默认不连接数据库。使用隔离 Indexer 连接并追加预期版本参数才会保存候选；不会写核验登记。读取上限见 [统一授权](plan.md#主网小窗)。无样本方向保持关闭，不自动扩窗。

固定回归：`npm run build && node --test dist/test/oft.test.js dist/test/app.test.js`。`test/oft.integration.mjs` 仅用于已迁移的隔离空库，使用本地 HTTP、Indexer 和核验者连接变量 `DATABASE_URL`、`CCA_INDEXER_DATABASE_URL`、`CCA_OFT_VERIFIER_DATABASE_URL`。合成记录不构成主网证据。
