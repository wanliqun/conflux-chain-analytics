# Iteration 04 · Analytics & HTTP API Design

## CFX 查询

一个 `REPEATABLE READ READ ONLY` 事务内读取 Checkpoint、解析与核验状态、业务事实和交易样本。核验区间与请求相交后合并重叠或相邻分段。SQL 用 UTC 业务时间与已核验的 epoch 双重过滤，对共同事实集合做 numeric SUM、COUNT 和 UTC 日分桶。日结果披露实际使用的有效分段，证据引用使用相同过滤并限制为五条。Observed Time Range 从请求内的事实派生。Resolution 依据可复核的核验边界收集相关 unresolved epoch，剩余无法映射的 unresolved 记录令 `unknown` 为 true。Freshness 使用整个流的连续已完成 Checkpoint 和最新有效核验右边界。后者排除冲突及受待解析记录影响的核验，可跨越历史缺口。

查询边界接受 UTC RFC 3339 至纳秒精度。由于链时间按整秒记录，SQL 的下界与排他的上界均向上取整到秒。原请求与有效区间保留各自的时间精度。金额在 Drip 数值上计算，展示量以 18 位精度转换成十进制字符串。

## 受控核验登记

复用 CFX verification 表。证据包含人工复核引用、左右边界的 pivot 和直接前驱、相关完整 Checkpoint、已观察的解析状态及数据 SHA-256。两次 lower bound 决定纳入的半开 epoch 范围。若两边界落在同一 epoch，仍校验其前驱及关联的完整 Checkpoint。登记前校验覆盖连续性、pivot 边界、待解析和未解决冲突。复核者先取得版本，确认后以具备权限的账号在防止并发修改的事务内重新计算版本并登记。

读取只采用具备当前证据格式且可复核的 verified 记录。Indexer 正常写入或检测到冲突时沿用同事务失效机制。HTTP 身份保持只读，Indexer 可登记冲突及撤销核验。生产独立验证由复核者确认并提供证据引用。

## HTTP 适配

Fastify 只负责请求参数校验、30 天跨度限制、调用 `CfxAnalyticsService`、错误映射和 JSON 序列化。`GET /v1/cross-space/cfx/summary` 使用稳定 operationId `getCrossSpaceCfxSummary`。合法业务查询无论 `complete`、`partial` 或 `unavailable` 均返回 200。参数错误返回 400，数据库或 Analytics Service 不可用返回 503。`/healthz` 仅表达进程存活，`/readyz` 表达数据库可读性。OpenAPI 3.0 文档从 `/openapi.json` 导出，HTTP 继续使用数据库只读账号。

Fastify 拒绝额外或重复参数。静态 OpenAPI 3.0.3 使用具备显式类型的 `nullable` 字段，构建阶段的测试工具验证实际导出的文档和响应。服务仅用于受控内部环境，由网络边界限制访问，应用尚无鉴权。连接池连接超时 2 秒，客户端每次 SQL 等待上限 2 秒，Analytics 只读事务的 PostgreSQL `statement_timeout` 为 2 秒。单次请求可包含多条 SQL，完整 HTTP 请求预算和生产访问控制留待目标环境实测验收。
