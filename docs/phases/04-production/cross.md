# A1 · Token 增量与 CFX 发起人

从 [Phase 3 固定证据](../03-delivery/acceptance.md)扩展到分段运行。两个独立进程均需要 `DATABASE_URL`、`CCA_CONFURA_ENDPOINT`、`CCA_CROSS_START_EPOCH`（正十进制，完整秒首 epoch）。指定 `CCA_CROSS_END_EPOCH` 处理 finalized 半开窗口后退出；省略时持续轮询，空闲等 30 秒。仅在批准 RPC 和数据库预算后启动，进程不替代外部资源限额。按模式持有独占会话锁。

- `node dist/src/crossspace/run-sync.js token` 另需 `CCA_ESPACE_ENDPOINT`。以 verified 窗口作检查点，按 epoch 补洞，核对相邻锚点。每段最多 2,048 epoch，超过 48 条缩窗。按原属空间取事件高度 decimals，eSpace 另核链、finalized 和块哈希、时间。核验全窗与拆分扫描、回执和独立复算后才登记。登记角色需读取和写入 Token 窗口与冲突记录，不使用 HTTP 角色。
- `node dist/src/crossspace/run-sync.js origin` 在已有 CFX 索引上每批最多取 48 条缺证 Call。交叉核对交易、回执及原始日志，逐条登记，重复运行不再请求已补证位置。需要读取 CFX 原始事件和事实，读写 `cfx_call_origin`。不替代 CFX 索引或覆盖核验；历史模式应在对应 CFX 采集结束后跑。

进度见标准输出。历史精度不可用、单秒超限、锚点冲突或补证不匹配时停止，排查后以原配置恢复。不要手动推进边界或改写证据。

2026-12-15：禁外网 Node 24.23.0、临时 PostgreSQL 17，TypeScript 构建和 `node --test dist/test/{confura-core,token,core-address,cross-space-service}.test.js` 27/27 通过。`node --test test/cross-space.integration.mjs` 1/1 通过：复用 Core 70683492 账本、重启跳过、同秒边界保护、合成 CFX 发起人不一致拒绝与补证、同窗 HTTP 联合去重。未新增主网读取；eSpace 实网历史单位、真实同窗及持续性留待授权验收。
