# B2 · 12 月 14 日校准计量

**工具就绪不等于获得授权。** 仅用于 [#33 申请](coverage.md) 的本地隔离校准，不用于常驻服务。未批准主网额度、未核对本地库与限额卷、未确认缺段边界时不要启动。若审批范围更小，不能直接使用此固定上限。

## 一次预算，逐项运行

准备单个持久化、支持硬链接和 fsync 的隔离卷，硬容量不超过 5 GiB。PG 数据、WAL、OFT 证据、日志和账本都要在同一卷。设置 `CCA_CALIBRATION_DIRECTORY` 为卷上空目录绝对路径；所有任务、重启和边界探测共用该目录。程序检查目录所在卷的总容量和可用量，不证明外置数据库与 WAL 在同一卷，需预检挂载。剩余不足 64 MiB 停止。只在临时隔离数据库使用对应任务角色，禁用其他采集进程、自动重启及直连旧命令。

1. 获批后只运行一次 `node dist/src/run-calibration.js init`。从此刻计连续 6 小时，不包含暂停豁免。`node dist/src/run-calibration.js status` 无 RPC，显示分流、分方法累计尝试、失败、已读取响应体字节及耗时毫秒。用量含预检、重试、失败及无法确认的预扣。字节不含 HTTP 头，中断请求可能没有完整响应。库/WAL 增长、有效秒、未决事件另按业务输出记录。
2. 逐次运行 `node dist/src/run-calibration.js <任务>`，不要同时启动。所有参数为十进制半开窗口；先确认其为 2026-12-14 UTC 内的缺段。入口核对主网、finalized 和完整秒后才启动对应业务命令；只允许 `main.confluxrpc.com` 与 `evm.confluxrpc.com` 的 HTTPS 根路径和既有只读方法。边界与前驱、网络身份和 finalized 预检也计费。
3. 首 15 分钟结束前若已不足一次完整超时则暂停。人工复核通过且已满 15 分钟后，使用 `node dist/src/run-calibration.js review "复核记录"`，再以原参数续跑。复核不会重置费用或时间。不要用 `review` 解除故障。

|任务|请求上限及额外设置|
|---|---|
|`cfx`、`verify`、`origin`|合计 3,000。`CCA_CROSS_START_EPOCH`、`CCA_CROSS_END_EPOCH`。先 `cfx` 探测单 epoch `cfx_scanLogs` 并采集，随后运行[核验](cfx-verification.md)和[发起人](cross.md)。索引需要空流或原起点的连续检查点。|
|`token`|3,000，含 eSpace 单位查询。沿用同一组 epoch 参数。[Token](cross.md)|
|`meson`|4,000。独立空 Meson 流或本次原检查点，不接七天快照。`CCA_MESON_START_BLOCK`、`CCA_MESON_END_BLOCK`，不设前缀。按 [Meson](meson.md) 启用双资产，`CCA_MESON_BUDGET_FILE` 为上述目录中的 `meson.json`。|
|`oft`|8,000。按 [OFT](oft.md) 准备已登记种子、`CCA_OFT_START_BLOCK`、`CCA_OFT_END_BLOCK`，`CCA_OFT_DIRECTORY` 等于计量目录。|

Meson 和 OFT 原有分流本地预算仍须分别初始化一次，仅初始化预算、不启动各自的直连 worker；两层限制取更严格者，统一账本另包含探测。每次实际读取前持久预扣，串行且间隔至少 1.05 秒，超时 8 秒（OFT 10 秒）。任一分流达上限不再发请求，总数不超过 18,000。保留已有 Core 有限重试及 eSpace 范围缩窗，限流、链不符、证据冲突和未恢复错误停机，不切源。

进程异常退出遗留 `calibration.lock`、`pending` 或 `stopped` 时停止所有任务，保留原目录，核对存活进程、最后请求、检查点与存储；不得删除账本、换目录、重置预算或自行解除。正常退出重启复用原账本。

OFT 校准首次 `init` 时同时设置 `CCA_CALIBRATION_DIRECTORY` 和 `CCA_OFT_DIRECTORY`，同指唯一计量目录。分账文件名中的块号是**首次**排他终点。延长同一获批日期内的校准窗口时，只更新 `CCA_OFT_END_BLOCK`，仍执行 `node dist/src/run-calibration.js oft`，不改起点、额度、时长，不再 `init`。预检前要求唯一、有效且未暂停的原分账；不能用 `follow`、软链接或多个分账。指定校准目录后禁止直连 `sync.js run`。普通非校准同步的命名方式不变。

## 验证

12/15 实际预检：Docker Desktop VirtioFS 返回 `bsize=2097152`、`frsize=4096`、`blocks=1144822`。`df -k` 为 4,579,288 KiB，与 `blocks × frsize` 相符。按文件系统计数单位复核总量和可用量，不使用首选传输大小。Node 24 标准构建 78/78 通过，覆盖恰好 5 GiB、超一块、恰好剩 64 MiB、少一块及无效单位。校准库和 `pg_wal`、账本、业务日志共用该限额卷，未改变上限。

2026-12-15，禁外网 Node 24.23.0，`npm test` 71/71，含计量专项 5/5。模拟 Core 重试、Token eSpace、OFT 正常响应及限流；跨进程锁、重启累计、未确认预扣、时钟、分流额度、复核和存储失败均有断言。128 MiB 临时卷运行 `init`、`status`，超额卷拒绝初始化，无 RPC。未启动真实业务校准或访问生产，未验证实际存储挂载及 6 小时运行。
