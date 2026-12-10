# Iteration 05 · Vertical Slice Acceptance Plan

**2026-12-10 · I05-T01、I05-T02 完成，提交 Phase 1 人工整体验收** · [Spec](spec.md) · [Design 与执行命令](design.md) · [对账证据](core-reconciliation.md) · [Draft PR #10](https://github.com/wanliqun/conflux-chain-analytics/pull/10)

| Task | 当前进度 | 完成条件 |
|---|---|---|
| I05-T01 · 固定回归与首发独立对账 | 三方复算、内部节点枚举和边界校验已完成。人工独立性和指定版本获批，隔离库登记及真实 HTTP 验收完成。 | 节点负责人确认后端独立性。人工复核并授权登记，登记后真实 HTTP 统计与独立回执对齐。 |
| I05-T02 · 增量与恢复验收 | 32 个相邻 finalized epoch 独立对账并登记。进程故障恢复与无故障对照一致。 | 新增已核验范围在 HTTP 可见，恢复与一次性完整运行结果一致。提交 P1-AC-01–04 供人工验收。 |

## 固定版本与输入

- Go 参考提交 `6677cb31e5c913da14d6a811b5ff795d80e939bd`。在临时目录导出固定源码，用 Go 1.23.0 执行旧原生 CFX 夹具、零额和 Withdraw topic 测试，再用 `SelectNativeValueLogs` 和 `DecodeScanLogs` 处理 I01 的 41 条原始输入。账本位置中的物理块哈希来自 Go 的原始输入，旧事实本身没有用它作为主键。[Go 回放入口](replay-go.go)
- TS 候选为 PR #8 合并提交 `e83ecbb5226331e8be62da9640c438072c456bbc`，运行代码与已验收提交 `bc0292f` 一致。Node 24.23.0 和 PostgreSQL 17.12 的最终 I04 回归已通过，本轮对合并候选再次执行存储测试，8 项通过。内部节点对账复用 I03 `9022b4f` 的真实落库归档，SHA-256 为 `9c14234ebe578a6834e8f7a707ec1509bbbabcaaf321ae5ee11554b3979787f0`。[I04 验收文档 PR #9](https://github.com/wanliqun/conflux-chain-analytics/pull/9) 已合入 `main`（`ea2be7d`），Draft PR #10 的基线为 `main`。[TS 实测归档](../03-cfx-indexing/i03-t05-mainnet-evidence.json.gz) · [I04 复跑](../04-analytics-http/acceptance.md#复跑)
- 固定 I01 的归档、ABI 摘要和标准结果。协议依据为固定 Conflux Rust `6e2e837c8271695b139e491f50e586ebd8ed10c8`、I01-T03 可控执行和两笔旧交易的完整回执。I01-T04 使用独立 ABI 解码复算，但其主网日志来源为 Confura。[协议证据](../../../../research/crossspace-cfx/i01-t03.md) · [固定输入及 SHA-256](../../../../research/crossspace-cfx/i01-t04-expected.json)

## 实际结果与差异

三方在同一窄窗得到 41 条原始事件和 2 条正金额业务事实。逐操作核对方向、原始金额、交易哈希、链位置、地址角色和时间。UTC 2026-12-08 的正向为 1 次 `50000000000000000000` Drip，反向为 1 次 `599999580000000000000` Drip，净向 eSpace 为 `-549999580000000000000` Drip。I01-T01 的四份 Go 输入逐字节相同，I01-T04 的复算 JSON 与仓库预期一致。

| 差异 | 结论 |
|---|---|
| 旧归档正向 Call 使用短载荷 | 固定 Go 夹具测试接受短载荷，TS 严格 ABI 将其用于负例。完整重取载荷的正向 1 CFX、反向 2 CFX 通过。已批准严格 ABI；固定主网窗口的两笔事实金额及方向一致。 |
| Go 使用物理时间，TS 使用 epoch pivot 时间 | 已批准采用 Pivot Timestamp，并保存物理时间。两条事实的物理与 pivot 时间恰好相同，固定日桶一致。I01 相邻 epoch 有物理块时间倒序，TS 的跨午夜和相同时间戳另外使用控制输入测试。 |
| 成功判定、Create 和事件身份 | 按批准的 CS-01，只统计正金额规范 `Call` 与 `Withdraw`。TS 按物理块哈希和块内日志位置识别事件。旧 Go 回执谓词混用 Core 与 eSpace 状态的实际历史影响仍无证据，I01-T03 的失败帧回滚研究支持当前规范事件判定。本窗没有 `Create`，有 19 条零额 Call、20 条 Outcome 随原始证据保留。 |
| Confura 入口字段差异 | 41 条地址拼写差异规范化后等价。3 条 `transactionIndex` 差异仍缺少根因，已记录且没有影响规范位置、逐事件载荷和统计。范围内未发现其他未解释的业务事实差异。[差异记录](../../../../research/crossspace-cfx/confura-transaction-index.md) |

## 复跑固定回归

从仓库根目录运行。旧 Go 仓库须包含固定提交，Go `1.23.0` 或兼容版本及项目依赖须可用。命令只读取本地归档。

```sh
set -e
iteration="$PWD/docs/phases/01-foundation-vertical-slice/iterations/05-vertical-slice-acceptance"
scratch=$(mktemp -d /private/tmp/cca-i05-fixed.XXXXXX)
git -C ../conflux-mcp-demo archive 6677cb31e5c913da14d6a811b5ff795d80e939bd | tar -x -C "$scratch"
cp "$iteration/replay-go.go" "$scratch/replay-go.go"
python3 docs/research/crossspace-cfx/verify-i01-t01.py --legacy-repo ../conflux-mcp-demo
python3 docs/research/crossspace-cfx/verify-i01-t04.py > "$scratch/i01-actual.json"
diff -u docs/research/crossspace-cfx/i01-t04-expected.json "$scratch/i01-actual.json"
gzip -dc docs/research/crossspace-cfx/i01-t02-mainnet-rpc.jsonl.gz |
  jq -c 'select((.request_body | fromjson | .id) == "window-large") | .response_body | fromjson | .result.logs' > "$scratch/input.json"
(cd "$scratch" && go test ./internal/protocol/crossspace -run 'TestDecodeRealFixtures/cfx_|TestNativeZeroValueFiltered|TestWithdrawTopic' -v &&
  go run ./replay-go.go < input.json > go-facts.json)
python3 "$iteration/reconcile.py" --go "$scratch/go-facts.json" > "$scratch/comparison.json"
```

本次 `comparison.json` 的 SHA-256 为 `68a37222474741201d145dc677aa40ccbef5b1140d297a3eb43d7e386cc97df4`，输出来源为 `Confura archive`。以同一份 Go 输出离线重放本轮内部 Core 归档可逐字节复现对账报告。

```sh
python3 "$iteration/reconcile.py" --rpc-capture "$iteration/core-rpc.json.gz" \
  --with-epoch-receipts --go "$scratch/go-facts.json" > "$scratch/core-reconciliation.json"
cmp "$iteration/core-reconciliation.json" "$scratch/core-reconciliation.json"
```

本轮实时调用、人工确认及登记见[对账报告](core-reconciliation.md)。P1-AC-01、02 的固定窗证据齐备，P1-AC-03 的内部接口结果及发布缺口见[验收报告](acceptance.md)，P1-AC-04 的结果及被动限流记录见同一报告。
