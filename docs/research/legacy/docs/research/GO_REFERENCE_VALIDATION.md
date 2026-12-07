# Go 参考实现的历史验收凭据

## PR #1 的隔离验收记录

2026-12-07 只读提取 PR 正文的 Validation 节。head 为 `6677cb31e5c913da14d6a811b5ff795d80e939bd`，合并时间为 `2026-11-26T06:31:09Z`。以下为 PR 作者记录的原文。[原始 PR](https://github.com/wanliqun/conflux-mcp-demo/pull/1)

> - Rebuilt both affected streams in isolated MySQL 8.0.46 through finalized height 161801340. Independent chain log enumeration matched all 94,211 Meson completion events from eSpace block 55217140 and all 505,542 CrossSpace token events from Core epoch 38651664. Event identities and payloads had zero discrepancies or duplicates. Both unresolved queues were empty at completion.
> - Recomputed 25,671 Meson daily groups and 11,698 CrossSpace token daily groups with zero discrepancies. All 73 archived Meson samples were recovered. The rebuilt data retains separate operations for three encodings shared by different transactions. Historical contract factors, posting or release receipts, and an allowance state check corroborated amount units for all 39 observed implementation and asset combinations across 16 Meson implementation intervals.
> - Validated CrossSpace precision on 36 historical samples covering all 19 assets. The isolated MCP returned 4 CNHC across two six-decimal events, rejected an amount request outside the verified interval, and returned 56 CFX across the three recovered native Meson operations.
> - Meson resumed on a persistent MySQL volume after the original temporary volume filled. CrossSpace restart after a committed page produced identical facts, daily groups, and final checkpoint to an uninterrupted run of the same range. The Go suite with MySQL integration tests, build, and diff checks passed.
>
> Verification records were registered in the isolated database for the fully covered UTC days. The rebuild and validation were performed in isolation.

## 2026-12-04 常规测试日志索引

以下结果从当时的 go test JSONL 归档提取。只保留包名、结果和跳过的测试名。输出行与执行环境信息留在本机。测试命令、Go 版本及首次运行的回环限制见[评估报告第 6 节](../../LEGACY_ASSESSMENT.md)。

正式复跑源日志 SHA-256 为 `98e10066ceef3bf1777684c985168c9f42f31cf3938fdb28c8de06fc932d3b7d`。

| Go 包（相对模块根） | 包结果 | 通过的测试／子测试 | 跳过 |
|---|---|---:|---|
| `cmd/indexer` | pass | 16 | TestMySQLRetryMesonEvents |
| `cmd/meson-audit` | 无测试文件 | 0 | — |
| `cmd/server` | 无测试文件 | 0 | — |
| `internal/aggregate` | pass | 8 | — |
| `internal/config` | pass | 3 | — |
| `internal/datasource/confura` | pass | 7 | — |
| `internal/datasource/mesonexplorer` | pass | 1 | — |
| `internal/indexer` | pass | 6 | — |
| `internal/mcp` | pass | 3 | — |
| `internal/model` | pass | 4 | — |
| `internal/observability` | pass | 8 | — |
| `internal/protocol` | 无测试文件 | 0 | — |
| `internal/protocol/crossspace` | pass | 19 | — |
| `internal/protocol/meson` | pass | 32 | — |
| `internal/reconciliation` | pass | 3 | — |
| `internal/repository` | pass | 5 | TestMySQLBridgeEventReplay |
| `internal/service` | pass | 6 | — |
