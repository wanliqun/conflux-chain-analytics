# I07-T01 · Meson 历史证据与固定回归

**2026-12-10 · 离线复核完成，待成果评审** · [Phase 2 Plan](../../plan.md#task) · [Phase 2 Design](../../design.md#meson-从证据到最小闭环) · [P2-AC-02](../../spec.md#阶段验收)

两笔常规入出和 73 条精简操作都可由归档回执复算。精简样本有 63 次 `SwapReleased`、10 次 `SwapExecuted`，其中两笔成功释放共用一个编码、实际分别付款。ABI 1.14.0 缺少旧样本中的 `simpleRelease`。首发资产、近期部署和独立数据路径仍待 I07-T02 实证。此 Task 在冻结规划 `40827a0cf356fb567d6539e82f9708a09ee2fe8a` 上独立交付，未执行链 RPC 或数据库操作。TypeScript 对照随 I07-T03 建立。

## 历史入口、方法与适用位置

历史 eSpace 代理为 `0x25ab3efd52e6470681ce037cd546dc60726948d3`。精简样本的实施槽请求绑定到交易所在块的块末状态，使用 EIP-1967 Implementation 槽 `0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc`。下表的首尾是样本外沿。区间内每个已观测点来自具体交易，其间部署连续性和精确升级位置未知。[精简样本来源及原始文件索引](../../../../research/legacy/docs/research/meson-2026-11-23/README.md)

| 块末 Implementation | 样本方法 | 笔数 | 首末样本 block |
|---|---|---:|---|
| `0x0fed0533cb32fff40c2d53e819a4c6f68d86c91b` | `simpleRelease` | 1 | 73,167,793 |
| `0xce901f374f45a4d7e3a04bb4041d76b43837e31d` | `simpleRelease` | 62 | 85,358,615–90,663,130 |
| `0x6bb2195a38d8d7ec9d30cb77557eb09a363beacf` | `simpleExecuteSwap` | 7 | 131,567,940–133,747,150 |
| `0xb4e1a2f4622ae30e7b70b7bbc00467cde289b71b` | `simpleExecuteSwap` | 3 | 152,189,335–154,589,970 |

`rpc-release-trace.json` 与 `rpc-traces.json` 的执行 trace，各确认一笔实际由代理 delegatecall 到第一行和第三行的 Implementation。`rpc-details.json` 保存这两个历史 runtime。按原始字节计算的 Keccak-256 分别为 `0x8853d9bfd8e96994f14a9a3c3a6f0f4a23a46e115bce0d29ef8bf068add0a5b8` 和 `0x89efe41a4cb4b63b9b5f13cc3cfc89a0cf213856f044ded2cfd65328d2f229a0`。两笔常规夹具只有交易和精选回执日志，Implementation 未留存。[归档索引](../../../../research/legacy/docs/research/meson-2026-11-23/README.md#文件说明) · [常规夹具](../../../../research/legacy/testdata/meson/README.md)

| 归档路径 | 可固定的 ABI 或 calldata | 回执业务事件 |
|---|---|---|
| 常规入向 `inbound_001` | `directRelease(uint256,bytes32,bytes32,address,address)` · `0xab115fd8` | `SwapReleased(uint256)`，topic0 `0xfa628b578e095243f0544bfad9255f49d79d03a5bbf6c85875d05a215e247ad2` |
| 常规出向 `outbound_001` | `directExecuteSwap(uint256,bytes32,bytes32,address,address)` · `0xc8173c44` | `SwapExecuted(uint256)`，topic0 `0x8d92c805c252261fcfff21ee60740eb8a38922469a7e6ee396976d57c22fc1c9` |
| 精简入向 | `simpleRelease(uint256,address)` · `0x1145b3fe`，来自历史 calldata、trace 和 runtime 线索，ABI 1.14.0 缺该条目 | 同入向常规 |
| 精简出向 | `simpleExecuteSwap(uint256)` · `0x264849e7` | 同出向常规 |

本批完成事件的第二个 topic 是索引化 `uint256 encodedSwap`，事件 `data` 为空。按 32 字节从零计，字节 0 是版本，1–5 为无符号毛额，6–15 为 salt，16–20 为编码费用，21–25 为到期值，26–27／28 为出链／资产索引，29–30／31 为入链／资产索引。样本的 Meson eSpace 编码是 `0x01f7`，归档 eSpace EVM 交易的 `chainId` 为 `0x406`。入向取出链一侧的本地资产索引与入链对手编码，出向取入链一侧的本地资产索引与出链对手编码。本批精简样本共见到 18 个方向和对手链编码组合，编码名称及近期适用性留给 T02。[固定 Go 编码与协议说明](../../../../research/legacy/docs/protocols/meson.md) · [逐向量复算](verify-history.py)

## 资产、金额与 A0 反例

下表精简点位通过交易块末 `tokenForIndex(uint8)`（`0xff378719`）、该 Token 的 `decimals()`／`symbol()` 以及回执 `Transfer` 交叉确认。表内毛额是版本 1 本批低索引 ERC20 样本的协议六位展示值，Token raw 毛额为协议 `uint40` 乘 `10^(decimals−6)`。实际本地 ERC20 量来自回执 `Transfer` raw 除以 `10^decimals`。这些金额按资产和方向单独统计。[归档汇总](../../../../research/legacy/docs/research/meson-2026-11-23/summary.json) · [固定 Go 的换算分支](https://github.com/wanliqun/conflux-mcp-demo/blob/6677cb31e5c913da14d6a811b5ff795d80e939bd/internal/protocol/meson/assets.go)

| 资产索引、历史地址及精度 | 方向 | 笔数及样本 block | 协议毛额 | 本地 ERC20 量 |
|---|---|---|---:|---:|
| 32 · PoD · `0xdd3d867db5ca13e5f055dd4484648fdddf3248eb` · 6 | 入 | 28 · 73,167,793–90,663,130 | 368940.572899 | 368935.972899 |
| 33 · USDC · `0x6963efed0ab40f6c3d7bda44a05dcf1437c44372` · 18 | 入 | 6 · 85,386,109–86,972,755 | 69.960772 | 68.196206 |
| 33 · 同上 | 出 | 6 · 131,567,940–132,271,515 | 263.225 | 263.225 |
| 34 · USDT · `0xfe97e85d13abd9c1c33384e796f10b73905637ce` · 18 | 入 | 29 · 85,358,615–86,829,305 | 1901.930882 | 1844.881513 |
| 34 · 同上 | 出 | 1 · 133,747,150 | 1020.387917 | 1020.387917 |
| 2 · USDT0 · `0xaf37e8b6c9ed7f6318979f56fc287d76c30847ff` · 6 | 出 | 3 · 152,189,335–154,589,970 | 32.64 | 32.64 |

常规 PoD 夹具补了一对历史双向正例。入向在 block 157,331,845 的日志 `0x2`，对手编码 `0x003c`，毛额 raw `70000000000`。出向在 block 157,331,255 的日志 `0x1`，对手编码 `0x01f5`，毛额 raw `20000000000`。两笔的本地角色由 `Transfer` 加 calldata 或交易发送方复核。旧 Go 的常规夹具解码还使用 Explorer 的 `from_to`、订单 ID 和创建时间，同时写入 PoD 常量。夹具的 Token raw 碰巧等于协议 raw，且没有同块注册表快照或规范块时间。T03 复用回执和布局断言，生产身份、资产及日期由各自的规范证据决定。[入向原始与预期](../../../../research/legacy/testdata/meson/inbound_001.json) · [出向原始与预期](../../../../research/legacy/testdata/meson/outbound_001.json) · [旧 Go 夹具入口](https://github.com/wanliqun/conflux-mcp-demo/blob/6677cb31e5c913da14d6a811b5ff795d80e939bd/internal/protocol/meson/decoder.go#L99)

- **同编码仍有两次操作。** `0x262140a4df0182b8833bec5eef69e6a07fc527f1b6ff0ab74170c7676ee64f94`（85,358,615，日志 `0x1e`）和 `0x3cc63321a891a9ede94046b5b0b830a6d1aad92655e9412dea847bb862c82214`（85,358,650，日志 `0x13`）各有独立的成功回执。两笔都使用编码 `0x0100064fa4338000000000009addc58f00000293780065795ccb01f722232902`，给同一收款人各付 `105.213851` USDT。按 CC-01 计 **2**，编码毛额合计 `211.765350`，本地付款合计 `210.427702` USDT。订单是否相同仍未知。固定 Go 把 73 个精简向量各投递两遍，返回 73 个不同事实。生产对照以链／协议及规范交易和日志位置为锚，重放及补入订单或远端角色都保持同一操作。[A0 样本](../../../../research/legacy/docs/MESON_RESEARCH_REVIEW.md#52-同编码同收款人确实发生两次付款) · [CC-01](../../../../requirements.md#cross-chain) · [AD-04](../../../../architecture.md#ad-04-data-model)
- **Explorer 缺证仍可确定本地操作。** 两笔精简交易按 tx hash 和编码搜索共四次未命中，已知有效 ID 的查询命中。入向角色由 calldata recipient 与代理向该地址的资产流确认。十笔精简出向的本地付款者来自转入代理的唯一匹配 `Transfer`，这十笔恰好都等于 `tx.from`。对照回放还保留了授权 caller 模拟成功及更换 caller 后拒绝的响应。模拟对应历史块的块末状态，无法还原原交易前状态。间接调用、多笔业务日志共用一个回执和远端链端的角色仍需另有证据。[证据包索引](../../../../research/legacy/docs/research/meson-2026-11-23/README.md)
- **毛额、净付款和换出的原生币分开。** 63 次精简释放的 ERC20 实际付款与 SDK 1.16.5 的费用与换原生币公式在本批样本吻合。三笔 trace 分别有 1、100、100 CFX 的附带原生付款，合计 201 CFX。它们属于各自 ERC20 释放中的附带资产流。旧验收报告所记 56 CFX 是另一组原生资产完成操作。版本 1、索引 255、四位精度 UCT 直接采用协议 raw，以及原生 CFX 依赖历史 `_isCoreToken` 和 `_amountFactor`，是固定 Go 中的专项分支与单测证据，本批 73 条均为 ERC20 完成操作。若资产身份已证实而金额换算缺证，保留可确认次数，金额标为不可用并给原因。历史映射缺证时保留原始事件，待证实资产后再归入该资产。[历史验证](../../../../research/legacy/LEGACY_ASSESSMENT.md#6-测试与验证现状) · [旧 Go 验收](../../../../research/legacy/docs/research/GO_REFERENCE_VALIDATION.md)

### 历史结论的边界

归档夹具来自 9 月 22 日；214 行跳过记录来自 9 月 27–30 日的本地历史跳过日志，11 月 23 日取证；日志记录时间是观察时间，不能直接用来划分事件日期。离线复核只证明保存的输入和这些样本。历史隔离验收称 block 55,217,140–161,801,340 上有 94,211 条完成事件，对账零差异，覆盖 16 个 Implementation 区间与 39 个实现和资产组合。归档缺独立枚举的原始分段报告及部分金额证据，当前只能引用该次验收结论。近期部署、升级、完整 coverage、远端到账和生产缺口均待相应实证。[迁移清单及缺件](../../../../research/legacy/MIGRATION_MANIFEST.md#d-缺失未留存及恢复边界) · [历史 Go 验收记录](../../../../research/legacy/docs/research/GO_REFERENCE_VALIDATION.md) · [归档来源](../../../../research/legacy/docs/research/meson-2026-11-23/provenance.json)

## 复跑与本次结果

- **输入校验通过。** 交接清单与仓库迁移清单逐字节相同。交接目录 3 项 SHA-256 与清单列出的两个包摘要匹配。小包 44 文件与本仓库逐字节一致，其中 19 项清单摘要、25 项固定 Go 文件和 3 个子树 ID 全部匹配。全包 39 文件、1,413,361 字节，38 项成员摘要通过，小包与全包重合的 6 个文件完全一致。精简向量 SHA-256 `fe0d85dfdc7474490545c53275f4bbf203070d368ab0e9433fa4f50647174a1b`，固定 ABI SHA-256 `ea189b9b989229983792c52be9c1fc84a87ec32d8901fd42861b2836bb4f93fd`。[迁移清单](../../../../research/legacy/MIGRATION_MANIFEST.md) · [完整证据成员摘要](../../../../research/legacy/docs/research/meson-2026-11-23/SHA256SUMS)
- **独立回执复算通过。** Python 3.7 与 Foundry `cast` 1.5.1 在临时目录校验事件 topic、方法 selector、两份常规回执，以及精简夹具全部 73 行与原包的请求、回执、calldata 和资产元数据一致性。历史脚本重算通过，438 份批量 RPC 响应均有结果，`snapshot-analysis.json` 和 `summary.json` 字节与原档相同。三份 trace 复算得附带原生付款合计 201 CFX。`cast` 只执行本地 `sig` 和 `keccak` 子命令。[逐向量复算](verify-history.py) · [原包复算](../../../../research/legacy/docs/research/meson-2026-11-23/README.md#可复现命令)
- **固定 Go 对照通过。** `6677cb31e5c913da14d6a811b5ff795d80e939bd` 的 `git archive` 在临时目录执行 15 项定向测试，包含双向常规夹具、精简向量重复投递、同编码不同完成事件、注册表未知／冲突、精度及原生／UCT 换算、操作键和模型的可选证据。仓库测试使用 SQL mock。运行时取 Go 1.23.0 缓存工具链的 `bin/go`，宿主默认二进制是 Go 1.22.12，直接用其 `GOTOOLCHAIN=local` 会在版本检查退出。在线集成、历史数据库恢复和真实端点均未运行。补证保持计数是 T03 的跨层回归要求，本 Task 的 Go 模型测试仅验证可选字段与身份，未运行持久化补证事务。[固定 Go 树](https://github.com/wanliqun/conflux-mcp-demo/tree/6677cb31e5c913da14d6a811b5ff795d80e939bd)

- **交付检查通过。** 33 个本地文件链接和锚点通过。在临时副本把一条精简向量的毛额改动 1 个 raw 单位，逐向量脚本在该事件处拒绝。

从本项目工作树根目录运行下列命令。先按迁移清单校验外部交接包，再在临时目录展开历史数据和 Go 源码。归档脚本按默认模式读取已保存响应。

```sh
repo_root="$PWD"
i07_handoff="$HOME/Downloads/conflux-legacy-research-2026-12-07"
i07_go_repo="$HOME/Downloads/workspace/conflux-mcp-demo"
i07_commit=6677cb31e5c913da14d6a811b5ff795d80e939bd
i07_review=$(mktemp -d)
mkdir -p "$i07_review/legacy" "$i07_review/meson" "$i07_review/go"
(cd "$i07_handoff" && shasum -a 256 -c SHA256SUMS)
cmp "$i07_handoff/MIGRATION_MANIFEST.md" docs/research/legacy/MIGRATION_MANIFEST.md
tar -xzf "$i07_handoff/legacy-inputs.tar.gz" -C "$i07_review/legacy"
tar -xzf "$i07_handoff/meson-evidence-2026-11-23.tar.gz" -C "$i07_review/meson"
git -C "$i07_go_repo" archive "$i07_commit" > "$i07_review/go.tar"
tar -xf "$i07_review/go.tar" -C "$i07_review/go"
diff -rq "$i07_review/legacy/testdata/meson" "$i07_review/go/testdata/meson"
i07_bundle="$i07_review/meson/docs/research/meson-2026-11-23"
(cd "$i07_bundle" && shasum -a 256 -c SHA256SUMS &&
  python3 probe_snapshot.py && python3 verify_snapshot.py && shasum -a 256 -c SHA256SUMS)
python3 "$repo_root/docs/phases/02-core-analytics-mvp/iterations/07-meson-single-asset/verify-history.py" \
  "$i07_bundle" "$i07_review/go/testdata/meson"
```

在 `$i07_review/go` 以本机 Go 1.23.0 二进制和预先缓存的 `go.sum` 依赖运行以下定向回归。当前环境中 `i07_go` 可设为 `/Users/conflux/go/pkg/mod/golang.org/toolchain@v0.0.1-go1.23.0.darwin-arm64/bin/go`。

```sh
cd "$i07_review/go"
export GOTOOLCHAIN=local GOPROXY=off GOSUMDB=off GOWORK=off GOFLAGS=-mod=readonly
export GOCACHE="$i07_review/go-cache"
"$i07_go" test -count=1 -v ./internal/protocol/meson \
  -run '^(TestDecodeInboundAndOutboundFixtures|TestEncodedSwapLayout|TestArchivedCompactOperations|TestAssetsUseConfluxSideIndexAndRealDecimals|TestAssetsFailOnUnregisteredOrUnsupportedToken|TestHistoricalNativeAssetUsesVerifiedFactor|TestHistoricalUCTUsesRawUnitsDespiteFourDecimals|TestAssetRangeDoesNotExtrapolateAndRejectsMismatch|TestAssetRangesRejectOverlapAndMissingEvidence|TestDecodeScanLogsKeepsIndependentExecutionsByEvent|TestRealPostedExecutionUsesHistoricalInitiator)$'
"$i07_go" test -count=1 -v ./internal/repository ./internal/model \
  -run '^(TestMesonDistinctCompletionIsInserted|TestTransferInsertIsIdempotentByFactKey|TestComputeFactKeyIsDeterministicForEquivalentLogIndexValues|TestMesonOptionalEvidence)$'
```

## 交接

按 [I07-T02 取证清单](t02-evidence.md) 复查来源契约、实际部署和双向资产的历史单位。两流共有的 7 天 UTC 窗口待取证后协调冻结。
