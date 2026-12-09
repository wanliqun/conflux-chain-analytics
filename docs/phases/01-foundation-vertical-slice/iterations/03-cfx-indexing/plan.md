# Iteration 03 · CFX Indexing Plan

**2026-12-09 · I03-T01 验收通过，I03-T02 原则通过** · [Spec](spec.md) · [Design](design.md)

本轮评审包含 T01 修正 `f27ed1a` 与 T02 实现及取证 `cb04a23`。[草稿 PR #7](https://github.com/wanliqun/conflux-chain-analytics/pull/7)

| Task | 范围 | 验证与完成条件 |
|---|---|---|
| I03-T01 · Strict CFX Decoder | 规范 topic、ABI 解码、正金额筛选、Create 原始保留、严格负例。 | 修正提交 `f27ed1a` 已通过人工验收。回放 I01 主网及 dev 归档，核对双向金额、短 ABI、零值、同交易多次和原始日志留存。 |
| I03-T02 · Finalized RPC and pivot time | Endpoint 配置、链身份、ScanLogs 分页、pivot 补采和时间边界。 | 人工原则验收通过，按要求在事实生成后补采 pivot。见[验证结果](#i03-t02-验证结果)。 |
| I03-T03 · Persistence and atomic checkpoint | 事件、事实、核验、Checkpoint migration 和幂等约束。 | PostgreSQL 原子页、冲突、重放和恢复测试通过。 |
| I03-T04 · Single-active indexer | advisory lock、页事务、故障恢复和受限重扫。 | 双实例、中断、锁失效和恢复结果与预期一致。 |
| I03-T05 · CFX indexing acceptance | 固定回归、真实同步和可复现故障证据。 | 形成 Iteration 03 验收记录，发布风险保持准确。 |

## I03-T01 执行计划

1. 严格校验 `Call` 和 `Withdraw` 的 indexed 参数与 ABI 载荷，使用 bigint 返回正金额事实。
2. 原始日志中的 `Create` 和 `Outcome` 跳过业务解析。
3. 回放 I01 归档及 ABI 变异用例，使用 Node 24 Docker 构建和测试。

Node 24.23.0 的 Docker 构建通过，6 项测试全部通过，其中 4 项复用 I01 证据和 ABI 变异。本机 Node 26、未安装依赖及 npm DNS 不属于交付环境。

## I03-T02 执行计划

1. 用配置的 Endpoint 校验 Core 主网身份，获取 `latest_finalized` 的数值。扫描会话固定包含两端的 epoch 窗口，保留终点 pivot 身份。
2. 验证 JSON-RPC 响应、空页耗尽和游标推进。传输故障有限重试，明确的 RPC 或协议错误交由调用方处理。
3. 在连续扫描页之间复用同一 epoch 的 pivot，保留原始物理块时间。用 finalized pivot 查找 UTC 左右边界，核对候选与直接前驱。边界定位与独立事件对账各自提供证据。
4. 用 I01 固定归档回放，实测同一公开端点的固定窄窗和补采次数。


## I03-T02 验证结果

- Node 24.23.0 Docker 构建通过，16 项测试通过。回放 I01 实际页及原始游标，使用模拟响应测试空页、上界不足、游标异常、有限重试、相同时间戳和跨午夜物理块。Create 和 Outcome 的非业务 ABI 载荷原样通过扫描页。
- 2026-12-09 公共 Confura Core 主网实测 `0x9a9b9ac–0x9a9ba11`。读到数值 finalized 上界 `0x9aa1a50`。分页为 17、17、7、0，41 条原始日志与 I01 归档逐字段一致，终点 pivot 复查一致。正向 50 CFX，反向 599.99958 CFX，各 1 次。
- 此次共 37 次请求。链身份及 finalized 查询 3 次，ScanLogs 4 次，扫描阶段 15 个不同事件 epoch 各读 1 次 pivot（含预取终点），再复查终点 1 次。UTC 边界定位另外读取 14 次 pivot。半开时间窗 `[2026-12-08T07:56:01Z,2026-12-08T08:00:49Z)` 映射到 epoch `[0x9a9b9ac,0x9a9ba12)`，候选及前驱的时间和父子哈希均匹配。[实测摘要](mainnet-probe.json)
- 对照来自同一公共端点。I01-AC-01、02、04 保持未验证。生产端点须复验契约，可信发布须取得独立 Core 证据并完成对账。I03-T03 将落地事件、事实、核验记录和原子 Checkpoint。

从仓库根目录复跑固定归档测试和只读探测。探测只查询上述历史范围和边界，并将实际 HTTP 尝试限制在 60 次以内。

```sh
docker build --progress=plain -t cca-i03-rpc:local .
docker run --rm -e CCA_CONFURA_ENDPOINT=https://main.confluxrpc.com \
  -v "$PWD/test/probe-confura-mainnet.mjs:/app/test/probe-confura-mainnet.mjs:ro" \
  -v "$PWD/docs/research/crossspace-cfx/i01-t02-mainnet-rpc.jsonl.gz:/app/docs/research/crossspace-cfx/i01-t02-mainnet-rpc.jsonl.gz:ro" \
  -v "$PWD/docs/phases/01-foundation-vertical-slice/iterations/03-cfx-indexing/mainnet-probe.json:/app/docs/phases/01-foundation-vertical-slice/iterations/03-cfx-indexing/mainnet-probe.json:ro" \
  cca-i03-rpc:local node test/probe-confura-mainnet.mjs
```

### 按事实补采复验

Node 24.23.0 容器构建通过，17 项测试通过。用同一端点与固定窗口对照，41 条原始日志及每条事实的金额、方向、epoch 与业务时间一致，双向各 1 次，同属 2026-12-08 UTC。扫描阶段 pivot 请求从 16 次降为 3 次，含终点预取、另一个事实 epoch 及终点复查。身份与 finalized 仍为 3 次，ScanLogs 仍为 4 次，UTC 边界仍为 14 次。总计从 37 次降为 24 次。[优化后实测摘要](mainnet-probe-facts-only.json)
