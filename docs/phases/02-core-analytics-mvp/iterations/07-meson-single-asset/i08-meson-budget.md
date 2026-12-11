# I08 · Meson 联合运行的持久预算

**2026-12-10 · 本地预检通过。** #18 的 `run-live` 以单进程计数并定期输出摘要，重启前未输出的请求不在摘要中。本后续提交将联合验收的 52 小时和 8,000 次请求绑定到同一个持久文件。每个真实请求在发包前先持久预扣。硬崩溃后的无结果记录保持已扣并暂停。此轮新增真实 RPC **0**。启动真实请求须等联合库与 Core 追赶预算就绪。[#18 持续运行准备](i08-meson-runtime.md)

## 初始化与启动

给 Meson worker 挂载独占持久目录，例如宿主机 `/srv/cca-i08/meson-run` 到容器 `/var/lib/cca/meson-run`。容器运行身份须可写，重建容器时挂载同一目录。暂存文件与目标在同一目录，文件模式 `0600`。使用支持原子替换、文件及目录 `fsync` 的本地持久卷。在上述状态目录可用且联合运行获准发请求时执行一次 `init`。它从初始化的 UTC 墙钟计算绝对截止，停机也计入 52 小时。由主聊天另行记录双流正式观测起点。

```sh
# DATABASE_URL 设为联合隔离库 Indexer 身份
# CCA_MESON_VERIFIER_DATABASE_URL 设为同一库的核验身份
export CCA_MESON_BUDGET_FILE=/var/lib/cca/meson-run/budget.json
export CCA_MESON_START_BLOCK=162160037
export CCA_MESON_SEGMENT_BLOCKS=256 CCA_MESON_MIN_SEGMENT_BLOCKS=128
export CCA_MESON_POLL_MS=120000
export CCA_MESON_MAX_REQUESTS=8000 CCA_MESON_MAX_RUNTIME_MS=187200000
node dist/src/meson/run-budget.js init
node dist/src/meson/run-live.js
```

入口固定唯一 Archive `https://evm.confluxrpc.com`，串行发送，起点至少间隔 1,050 ms，无 batch。启动持有原 Meson 会话锁 `191670660458870786`。配置总额在每次启动时原样传入，实际可用次数和时间由文件扣减。进程使用原 PostgreSQL checkpoint 恢复。只读取账本时可运行 `node dist/src/meson/run-budget.js status`。

## 停止与继续

| 持久状态或退出码 | 处理 |
|---|---|
| 正常信号停止，退出 `0` | 核对 `status`，直接重用原路径和原配置运行 `run-live.js`。 |
| 明确的瞬时超时或传输故障，退出 `74` | 失败请求已扣。查端点与 Core 共用限流情况，确认恢复条件后重用原命令，不自动重启。 |
| HTTP 429、RPC `-32005` 或上次尝试没有持久结果，退出 `75` | 保持暂停。节点与两流协调后，由持有 Indexer 库权限的操作人记录 `ack`，再按原命令启动。未证实结果的尝试依然扣减。 |
| 绝对截止或累计请求耗尽，退出 `0` | 停止当前批准的运行。`init` 拒绝覆盖。额外时段或次数需要单独授权。 |
| 其他失败或无可信持久文件 | 停止，排查并核对预算文件、数据库或卷。预算文件丢失时，段末 stdout 无法重建可证实的剩余额度。 |

```sh
node dist/src/meson/run-budget.js status
# 仅在人工核对暂停原因并允许继续后执行
node dist/src/meson/run-budget.js ack '填写真实核对结论及继续授权'
node dist/src/meson/run-live.js
```

首个成功记录的 `finalized` 高度为 Meson 自己的追赶目标。checkpoint 达到该高度时记录 `catchupCompleted`，后续请求计为 `continuous`。达到目标的整个段计入追赶。两类请求都计入 8,000。该记录用于单流成本，双流正式观测仍由主聊天在两流追赶后记时。机器停机期间按原截止流逝。部署应保持系统时间可信。发现墙钟早于最后一次持久活动时停止，断电和 NTP 配置仍由目标环境验证。预算核对应以 `status` 的 `totalUsed`、`remainingRequests` 与 `deadline` 为准。

## 本地验证

- 回环 mock 收到请求后实际 `SIGKILL` 子进程。新进程读取到已扣的第 1 次，原截止不变，因无结果保持暂停。记录核对后下一真实 mock 请求使用第 2 个编号。未模拟整机断电。
- HTTP 429 和 `-32005` 各验证了一次持久暂停。新实例未发送后续 mock 请求。503 保留扣减并记为瞬时失败。模拟重新打开文件后的到期和时钟回拨均停止。
- 使用真实 `run-live.js` 对隔离恢复库运行过期预算预检，正常退出，真实请求和预扣均为零。Node 24 构建及 `npm test` 36/36 通过。[预算测试](../../../../../test/meson-live-budget.test.ts)
