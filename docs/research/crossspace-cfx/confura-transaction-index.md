# Confura Core 日志交易序号差异

**交接稿 · 2026-12-09**

同一 finalized 块的两个公共入口对三条 CrossSpaceCall 日志返回不同的 `transactionIndex`。请 Confura 负责人确认 `cfx_getLogs` 备用入口的序号语义和产生差异的链路。

1. 向 `https://main.confluxrpc.com` 调用 `cfx_scanLogs`，请求 `[{"filter":{"fromEpoch":"0x9a9b9ac","toEpoch":"0x9a9b9ac","address":"cfx:aaejuaaaaaaaaaaaaaaaaaaaaaaaaaaaa2sn102vjv"},"limit":3,"reverse":false}]`。
2. 向 `https://main.confluxrpc.org` 调用 `cfx_getLogs`，原始取证请求为 `[{"fromEpoch":"0x9a9b9ac","toEpoch":"0x9a9b9de","address":"cfx:aaejuaaaaaaaaaaaaaaaaaaaaaaaaaaaa2sn102vjv"}]`。取返回的首块 `0x889f0e7bd1d8ed702fb3da5534f5f0d29ea9ef61558404b98b98a0de50882425`。
3. 在备用入口取该块（`cfx_getBlockByHash`，第二参 `false`）及两笔 Core Receipt（`cfx_getTransactionReceipt`）。同块交易列表从零开始为 `0x2bd3b4e3b28246aabc7cdb3762336caf60973e9b740342792db57a9c6eede475` 和 `0xa09db9984e06f675b3205159c27bf34e0b807a664998d6c6de11ec1238165790`。

| 块内 logIndex | ScanLogs transactionIndex | 备用 getLogs transactionIndex | 备用 Receipt index |
|---|---|---|---|
| 0、1 | 0 | 3 | 0 |
| 2 | 1 | 4 | 1 |

交易哈希、交易内日志位置、topics 和 data 一致。两个入口的 Core 块交易列表相同。Analytics 保留源字段，以规范日志位置作为事件身份；当前 CFX 统计不受序号差异影响。源端根因待确认。[主入口原始请求 small-3](i01-t02-mainnet-rpc.jsonl.gz) · [备用入口 backup-left-logs 及两笔回执](i01-t04-mainnet-rpc.jsonl.gz)
