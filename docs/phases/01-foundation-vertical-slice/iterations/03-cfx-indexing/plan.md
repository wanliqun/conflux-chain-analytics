# Iteration 03 · CFX Indexing Plan

**2026-12-09 · 用户有条件整体验收通过** · [Spec](spec.md) · [Design](design.md)

T01 修正 `f27ed1a` 已验收。T02 实现 `cb04a23` 原则通过，补采优化 `cd8644d` 和 T03 `a79691e` 已通过阶段性验收。[草稿 PR #7](https://github.com/wanliqun/conflux-chain-analytics/pull/7)

| Task | 范围 | 验证与完成条件 |
|---|---|---|
| I03-T01 · Strict CFX Decoder | 规范 topic、ABI 解码、正金额筛选、Create 原始保留、严格负例。 | 修正提交 `f27ed1a` 已通过人工验收。回放 I01 主网及 dev 归档，核对双向金额、短 ABI、零值、同交易多次和原始日志留存。 |
| I03-T02 · Finalized RPC and pivot time | Endpoint 配置、链身份、ScanLogs 分页、pivot 补采和时间边界。 | 人工原则验收通过，按要求在事实生成后补采 pivot。见[验证结果](#i03-t02-验证结果)。 |
| I03-T03 · Persistence and atomic checkpoint | 事件、事实、核验、Checkpoint migration 和幂等约束。 | 隔离 PostgreSQL 验证及人工阶段性验收通过。 |
| I03-T04 · Single-active indexer | advisory lock、页事务、故障恢复和受限重扫。 | 真实 PostgreSQL 双进程验证和人工阶段性验收通过。见 [I03-T04 验证](#i03-t04-验证)。 |
| I03-T05 · CFX indexing acceptance | 固定回归、真实同步和可复现故障证据。 | 固定主网窗与近期重启续扫通过，用户有条件验收 Iteration 03。[整体验收报告](acceptance.md) |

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
- 对照来自同一公共端点。I01-AC-01、02、04 保持未验证。生产端点须复验契约，可信发布须取得独立 Core 证据并完成对账。持久化证据见 [I03-T03 验证](#i03-t03-验证)。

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


## I03-T03 验证

使用 I01 固定主网响应驱动扫描与页准备，再通过实际 Indexer 账号落库。历史 RPC 由归档提供，数据库事务、迁移、权限和故障注入使用真实 PostgreSQL。复跑命令在仓库根目录执行。

```sh
TMPDIR=/private/tmp bash test/verify-cfx-store.sh
TMPDIR=/private/tmp CCA_DB_VERIFY_PORT=19380 bash test/verify-db-roles.sh
```

- PostgreSQL 17.12、Node 24.23.0。Docker 构建及 17 项自动化测试、8 项 CFX 数据库测试均通过。迁移重跑返回 `No migrations to run!`。三角色权限回归、22 条预期拒绝及断库行为通过。
- 固定窗落库 41 条原始日志及 2 条事实。正向 50 CFX，反向 599.99958 CFX，净向 eSpace 为 -549.99958 CFX。原始 Outcome 保留 20 条。独立的合成页复用真实 dev Create 载荷，核对原始保留、错误 ABI 留证、uint256 最大金额及物理时间与业务时间分离。
- 原始事件、事实与 Checkpoint 三处写入失败均整页回滚。重放及 `transactionIndex` 变动保持事实计数，核心载荷冲突保留两份证据并使受影响的核验失效。恢复时复用数据库保存的契约和 cursor，终页空响应及终点复查前保持未完成。

公共 Confura 仍为开发基线，生产契约和独立对账保留为待验证事项。


## I03-T04 验证

I03-T02 pivot 优化及 I03-T03 已由用户确认通过。I03-T04 使用 Node 24.23.0、PostgreSQL 17.12 和可控 Core RPC。原始日志复用 I01 固定主网窗口，故障和部分边界 pivot 通过夹具控制。容器构建及 17 项自动化测试、16 项进程测试、8 项持久化测试通过。三角色权限回归的 22 条拒绝及断库响应通过。以下命令从仓库根目录运行，各自使用隔离 Compose 项目和测试库卷。

```sh
TMPDIR=/private/tmp bash test/verify-cfx-indexer.sh
TMPDIR=/private/tmp bash test/verify-cfx-store.sh
TMPDIR=/private/tmp CCA_DB_VERIFY_PORT=19380 bash test/verify-db-roles.sh
```

- 同时运行两个 Indexer，只有持锁进程开始扫描。用 `pg_terminate_backend` 终止其连接，旧进程以退出码 1 停止，候补进程在新会话获锁并恢复。正常停止 Indexer 后，仍运行的 HTTP 进程返回 `/healthz` 和 `/readyz` 200。
- 用触发器在页事务里阻塞 Checkpoint 更新并发送 `SIGKILL`。进度 cursor 保持空，原始日志和事实均未提交。重启沿用原冻结范围。提交首个 17 条页面后中断，重启发送已保存的 cursor，最终 Checkpoint 与一次完整扫描相符。
- 失效游标、旧裸 cursor、换源和变更页大小均经过原范围前缀校验。连续两段的事实、金额、解析状态及最终终点与一次扫描一致。仅增加一个空 epoch 时，只推进该 epoch。已有 Checkpoint 存在断档时在发起 RPC 前停止。
- 前缀缺失、多出、载荷冲突及 finalized pivot 不一致会保留证据、停止推进并撤销相交核验。独立范围的核验记录保持有效。暂时性 HTTP 503 限次尝试后等待轮询，核验保持有效。
- 对照结果为 41 条原始日志、2 条事实、向 eSpace 净量 -549.99958 CFX。此证据覆盖本地进程恢复。生产 Confura 契约、内部 Core 独立对账及 I01-AC-01、02、04 仍待验证。

I03-T04 已通过人工阶段性验收。I03-T05 使用正式 Indexer 完成两组有界主网验证，整轮结果及剩余覆盖边界见[整体验收报告](acceptance.md)。
