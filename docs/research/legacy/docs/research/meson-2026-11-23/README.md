# Meson 研究证据包

取证日期：2026-11-23（Asia/Shanghai）。配套报告：[Meson 疑难点研究](../../MESON_RESEARCH_REVIEW.md)。

## 范围与来源

- 本地停止容器 `conflux-mcp-demo-indexer-meson-1` 的 `/var/cache/conflux-indexer/meson-skipped.jsonl`，通过 `docker cp` 只读复制；未启动服务。原始 214 行存为 `skip-journal.jsonl`，去重后 73 条存为 `skipped-events-snapshot.json`。它是本地历史审计快照，不是当前生产缺口清单。
- 链上 RPC：`https://evm.confluxrpc.com`。只读方法为 `eth_getTransactionByHash`、`eth_getTransactionReceipt`、`eth_getStorageAt`、`eth_call`、`trace_transaction`。没有签名、发送交易或数据库写操作。
- Explorer：`https://explorer.meson.fi/api/v1/search?q=<tx hash 或 encodedSwap>`；有效 ID 对照使用 `/api/v1/swap/<id>`。响应 JSON 保存正文，HTTP 状态来自执行时工具输出，未存完整 HTTP 头。
- ABI：官方包 `mesonfi-contract-abis` 1.14.0 中的 Meson ABI，仅作方法签名参考，不证明它与每个历史 runtime 完全对应。
- SDK：`mesonfi-sdk` 1.16.5 的 `lib/Swap.js` 中 `serviceFee`、`amountForCoreToken`、`receive` 字段规则，仅用于本批样本数值交叉核验，不作为历史合约的唯一事实源。

## 文件说明

| 文件 | 内容 / 证据边界 |
| --- | --- |
| `skip-journal.jsonl` / `skipped-events-snapshot.json` | 原始跳过审计与按 tx hash + log index 去重快照；同一事件可多次被审计 |
| `snapshot-rpc-requests.json` / `snapshot-rpc.json` | 219 请求及响应：73 笔交易、回执、交易块末实现槽 |
| `snapshot-metadata-requests.json` / `snapshot-metadata.json` | 219 请求及响应：历史 tokenForIndex、decimals、symbol |
| `snapshot-analysis.json` | `probe_snapshot.py` 派生的逐笔分析，不是独立证据源 |
| `summary.json` | `verify_snapshot.py` 断言通过后生成：资产总量、重复编码两次付款、三笔 CFX、SDK 费用公式交叉核验 |
| `rpc-initial.json` / `rpc-details.json` | 两个初始样本的 RPC、实现槽及 runtime 等补充数据；JSON-RPC id 标明内容 |
| `rpc-traces.json` / `rpc-release-trace.json` | 初始样本 trace 等。前者保留过一次限流错误；释放 trace 随后成功重试，成功证据在后者 |
| `trace-26.json` / `trace-34.json` / `trace-47.json` | 3 笔原生 CFX 付款，配套 `*-request.json` 保存精确请求 |
| `rpc-replay.json` / `replay-requests.json` | 历史状态只读模拟，不是广播交易，也不代表原交易前完整状态回放 |
| `release-replay-controls.json` / `release-replay-control-requests.json` | 同调用者成功与不同调用者权限拒绝的对照 |
| `simple-*-explorer.json` / `*-encoded-explorer.json` | 两笔样本按交易 hash / 编码查询未命中的响应 |
| `known-swap-explorer.json` | 有效 swap ID 查询成功的正向对照；不是相同搜索方式的成功对照 |
| 四份 `*source-response.json` | ConfluxScan getsourcecode 响应：未验证、源码为空；未保存完整 HTTP 请求，不能据此认定世界上不存在源码 |
| `*-code-disassembly.txt` | 对初始两个历史 runtime 的辅助反汇编，不是形式化验证或全版本安全审计 |
| `Meson-abi-1.14.0.json` | 固定包版本 ABI；对应历史实现仍需核验 |
| `provenance.json` / `SHA256SUMS` | 原始快照计数、去重一致性与证据文件哈希；只能验证归档后未变化，不能独立证明源站真实性 |

## 可复现命令

在仓库根目录运行（Python 3，仅标准库；默认离线，不读数据库）：

```sh
python3 docs/research/meson-2026-11-23/probe_snapshot.py
python3 docs/research/meson-2026-11-23/verify_snapshot.py
```

第二条验证 73 条回执/calldata/资产/地址一致性、重复编码的两次真实付款、三笔原生转账及本批 63 次释放的 SDK 公式交叉核算。断言失败时不应将输出视为有效结论。派生 JSON 已保存，报告中的资产合计取自 `summary.json`。

如需重新获取同一批网络证据：

```sh
python3 docs/research/meson-2026-11-23/probe_snapshot.py --fetch
```

`--fetch` 保留已有成功响应，只请求缺失或错误项，默认不会刷新全部历史响应；要独立复查，应先复制整个证据目录，在副本移走 `snapshot-rpc.json` 和 `snapshot-metadata.json` 再运行。该脚本不抓取 Explorer/补充 trace；相关补充请求文件可以向上述 RPC 只读重放。curl 保持 TLS 验证。不要使用 `python -O`，以免禁用验证断言。

固定外部参考：[普通流程](https://docs.meson.fi/protocol/meson/process)、[Explorer 说明](https://docs.meson.fi/guides/explorer)、[Solidity 链标识](https://docs.meson.fi/implementation/smart-contracts/solidity)、[ABI 包 1.14.0](https://registry.npmjs.org/mesonfi-contract-abis/-/mesonfi-contract-abis-1.14.0.tgz)、[SDK 包 1.16.5](https://registry.npmjs.org/mesonfi-sdk/-/mesonfi-sdk-1.16.5.tgz)。文档可能滞后于历史部署，报告只在明确适用处引用。

## 不能由此推出的结论

没有验证全历史扫描、当前生产库、所有普通调用和间接调用、所有实现的升级边界、远端付款或完整订单关联。块末实现槽不能排除同块升级。两笔同编码付款是否属于同一订单尚未知。3 笔 trace 的 201 CFX 不是全历史原生收款总量。未知地址恢复后对现有去重地址数的净增量尚未计算。
