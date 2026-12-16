# C1 · 受控环境发布手册

以下是获准后的步骤，不是生产授权。目标假设：独立 PostgreSQL 17 集群、专库 `analytics`、Compose v2、持久磁盘及受控代理。不要叠加开发用 `compose.yaml`，不要在共享集群直接执行角色脚本。目标环境、资源限额和备份恢复点待确认。

## 准备与迁移

1. 从合入所需索引入口和 008 的版本构建 Dockerfile，记录提交、镜像摘要并预拉镜像。设 `CCA_IMAGE` 为该摘要引用，`CCA_CONFIG_DIR`、`CCA_STATE_DIR` 为宿主机绝对路径。后者预建 `meson`、`oft` 子目录，仅容器 node 用户可写，和数据库一起备份。配置目录 0700，文件 0600，不入库、不输出完整 Compose 配置。
2. 先停写入者，备份库、角色与账本，在隔离副本试恢复。查 `pg_roles`、成员、对象所有者及额外授权；业务角色不得持有 DDL 或跨流登记权限。既有 `analytics` 和 `analytics_migrations` schema 必须归 `analytics_migrator`，迁移历史不能同时出现在两个 schema。DBA 用受控连接执行 `psql -X -d analytics -f db/provision.sql`。脚本不设口令；通过密钥管理系统设置或轮换全部登录凭据，特别是旧开发口令。远程连接验证 TLS 与服务器身份。
3. 每个服务有同名 `.env`，只注入本服务 `DATABASE_URL` 和下表变量，使用 URL 编码凭据。先准备 `migrate.env`、`http.env`，未启用的 profile 不放凭据。`dc() { docker compose -f compose.production.yaml "$@"; }`。检查 `dc config --quiet`。执行 `dc run --rm migrate`，再由迁移角色运行 `psql -X -d analytics -f db/review-roles.sql`。不要将迁移凭据交给工作进程。
4. 008 按已知 006 函数体识别 `3cddf8d` 和修订版，原子升级，不重放 006。异常函数、触发器或既有 verified 和 conflict 重叠会阻止升级。保持停写、核对账本和版本，提交冲突处置审批，不手改迁移历史或自动删证据。回退使用配套快照和旧镜像，不降级保护函数。

## 启动顺序

|服务|数据库角色及额外配置|
|---|---|
|migrate / http|分别为 analytics_migrator / analytics_http；只映射回环 `CCA_HTTP_PORT`（默认 3000），对外由代理鉴权限流|
|cfx|analytics_indexer；`CCA_CONFURA_ENDPOINT`、`CCA_CFX_START_EPOCH`|
|token / origin / verify|analytics_cross_review；`CCA_CONFURA_ENDPOINT`、`CCA_CROSS_START_EPOCH`，历史任务加 `CCA_CROSS_END_EPOCH`；token 另加 `CCA_ESPACE_ENDPOINT`|
|meson|analytics_indexer；`CCA_MESON_VERIFIER_DATABASE_URL` 用 analytics_meson_review，`CCA_MESON_START_BLOCK`、`CCA_MESON_MAX_REQUESTS`、`CCA_MESON_MAX_RUNTIME_MS`、`CCA_MESON_USDT0_IMPLEMENTATION=0xe7cd86e13ac4309349f30b3435a9d337750fc82d`|
|oft|analytics_indexer；`CCA_OFT_VERIFIER_DATABASE_URL` 用 analytics_oft_review，`CCA_OFT_START_BLOCK`、`CCA_OFT_MAX_REQUESTS`、`CCA_OFT_RUNTIME_MS`，历史任务加 `CCA_OFT_END_BLOCK`|

`dc up -d http` 不启动采集。`curl -fsS http://127.0.0.1:3000/readyz` 验库，`/healthz` 仅验进程。按 `/openapi.json` 核对六条查询。先复用已有有效段，空库按各流说明离线播种。OFT 例：`dc run --rm -v "$PWD/docs/phases/03-delivery:/seed:ro" oft node dist/src/oft/seed.js /seed`。确认完整镜像含相应入口，持久预算首次才运行 `dc run --rm meson node dist/src/meson/run-budget.js init` 或 `dc run --rm oft node dist/src/oft/sync.js init`。

**单独批准 RPC 和写库后**，先落实累计计量、限速、超限停机，特别是 Core 没有内置全局硬限额。按批准流单独 `dc up -d 服务名`，不启用全部 profile。先采 CFX 再补 origin、verify，Token 独立进行。历史结束后检查缺口再切追头；历史预算不可充当追头授权。工作进程故障不自动重启，防止冲突循环或超额。

## 观测与恢复

**整库恢复到空集群时注意顺序**：`pg_dump -Fc` 不包含集群登录角色，而 `db/provision.sql` 会创建 schema。不要先跑全套初始化或迁移再导入完整归档。以下仅适用于可信备份、已批准且隔离的新目标，禁止覆盖在用库。

1. 停写，保留源库和原账本。记录镜像、备份摘要、迁移历史、`db/progress.sql`、同一截止点的盘点 JSON 与各流证据。单独保护角色、密钥、预算和待发布文件；数据库回滚不能回滚已消耗额度。
2. 在空集群先恢复经过审查的角色定义（不带 schema）并创建空 `analytics` 库。核对 `db/provision.sql` 列出的六个登录角色、成员关系和最小权限。不要导入未审查的超级用户或沿用开发密码。
3. DBA 确认连接指向隔离目标，将 `BACKUP_FILE` 设为已核对摘要的可信归档路径，执行 `pg_restore --single-transaction --exit-on-error -d analytics "$BACKUP_FILE"`，保留所有权与 ACL。失败停止，不用 `--clean` 覆盖源库。再执行 `db/provision.sql`，按上文迁移步骤核对版本，最后由迁移角色执行 `db/review-roles.sql`。
4. 先禁用所有采集入口。对比进度、盘点与业务结果，匹配数据库引用的归档摘要。缺证、冲突、预算不一致时保持停写；通过后仍需另行授权切流。见[本地恢复实测](rehearsal.md)。

每分钟检查 `dc --profile '*' ps -a`、`dc --profile '*' logs --since 5m --tail 100` 和 HTTP 状态；用只读角色执行 `psql -X -d analytics -f db/progress.sql`。最大高度不代表连续覆盖。对照 finalized、分段缺口和验证滞后；若上游推进而检查点连续三个轮询周期不动、出现冲突、429、磁盘不足或 5xx 持续，暂停对应流，保留错误时间、版本、预算、待处理段，勿泄露 DSN。确认原因和剩余额度后以原配置和持久卷重启，核对首段边界、重复和冲突；禁止清预算、跳检查点。数据库恢复须先在副本匹配账本与版本。

2026-12-15：`bash test/verify-upgrade.sh` 使用 Node 24 镜像、隔离 PostgreSQL 17，验证空库、原始 006、历史冲突拒绝、重复迁移、角色与表锁、进度 SQL、只读 HTTP 探针。Compose 八服务静态解析通过。该检查未执行目标部署或主网；部署后记录两次 UTC 日切、恢复、实际验证窗口成本、成功率、p95、追头和验证延迟。
