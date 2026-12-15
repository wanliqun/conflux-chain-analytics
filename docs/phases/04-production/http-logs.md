# C4 · HTTP 错误日志

按[部署指南](deploy.md)查看 `dc logs --timestamps --since 5m --tail 100 http`。每次 HTTP 500/503 在 stderr 输出一条 JSON。只记录进程内生成的 `requestId`、路由模板 `route`、状态码 `status` 和固定分类 `reason`。不启用访问日志，不记录原始异常、URL、参数、请求头或响应内容。

- `database_unavailable`：`/readyz` 数据库探测失败，核对数据库健康和 HTTP 角色连接。
- `service_unconfigured`：路由缺少业务服务，核对服务装配和镜像版本。
- `query_failed`：业务查询抛错，核对数据库权限、查询耗时和迁移版本。
- `internal_error`：未处理的请求错误（含响应序列化失败），按路由和时间排查。

2026-12-15，`a722398` 默认 Fastify 日志关闭。回环 HTTP 复现四个错误响应、零条错误记录。修复后禁外网 Node 24.23.0 执行 `npm test`，构建及 67/67 通过。回环请求覆盖上述四类错误，逐条核对字段，模拟的 DSN 密码、请求头、请求 ID 和查询参数中的敏感值未输出；200、400 不记错误。数据库故障为模拟，未访问生产环境。
