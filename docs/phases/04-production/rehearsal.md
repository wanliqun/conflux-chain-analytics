# C3 · 生产 Compose 离线演练

2026-12-15，`main@a722398` 的标准运行镜像 `sha256:9391a8d345f4b1e5498517d59269704e25bec24ae8bbb521643d441402c6f2a1` 在本机通过新库部署和重启演练。此结论限本地，不是生产发布或连续同步验收。

## C5 · 真实校准库离线还原

12/15，`2974e33` 的部署脚本，使用已停写的本地主网校准库。按[整库恢复顺序](deploy.md)将 PostgreSQL 17 自定义归档（220227 B，SHA-256 `f0348fb8d14a3e6cc9d4e416cc1e6c11cf7faca2026f524a7d31103d61df8a8d`）恢复到无外网、无宿主端口、仅回环的全新 PG17 临时实例。角色按六个名称重建，不复制凭据；只读挂载独立复制的 31 份 OFT 证据，未复制运行预算或启动写入者。

- 前后均有 8 条迁移、60 份 Meson live 证据、64 条 OFT 方向登记（含固定种子），HTTP 角色均无 `cfx_fact` 插入权。
- 首次 `db/progress.sql` 对比仅 OFT 两行顺序不同。对分组显式排序后 `psql -qXAt` 输出逐字节一致。`run-inventory.js 2026-12-15T00:00:00Z 3` 两份 JSON 的 SHA-256 均为 `e783ed87ac60c978b2798c958019c7baf8f8e2b0bb7ef77c1f482ce6529d0ec8`，均为部分覆盖。
- HTTP 构建 `8856953175d6`，12/14 UTC `[00:00,04:00)` 六路均 200 complete，31 份归档重放与双向版本、摘要和相邻哈希一致。`test/meson-window.integration.mjs` 复算 USDT0 4 笔、3 地址，PoD 0 笔。未验证生产密钥、写入恢复、切流、RTO/RPO 或真实日切。

## 复跑

使用本机 Unix socket Docker、支持 `!reset` 的 Compose（本次 v5.5.0）、已缓存 `postgres:17-bookworm`、Bash、OpenSSL 和 gzip。容器 `node` 必须能写入宿主当前用户的私有 0700 状态目录。仅使用可信的本地构建镜像。仓库根目录执行：

```bash
image=$(docker build -q .) && bash test/verify-production.sh "$image"
```

构建阶段可拉取锁定依赖。`docker build --network none` 在本机无法完成 `npm ci`，未用旧镜像替代。若已有本次代码的本地运行镜像，直接传镜像 ID 给脚本。演练不拉镜像、不读取部署配置；临时 PostgreSQL 17 使用 `--network none`，以随机项目名加载 [生产 Compose](../../../compose.production.yaml)，仅覆盖运行服务的网络为数据库共享回环并去掉 HTTP 端口映射。随机密码、匿名数据库卷和临时状态在结束后清理。

## 证据和边界

- [演练脚本](../../../test/verify-production.sh) 执行生产分权、迁移 001–008 和核验授权，检查 HTTP 不可写表、索引者不能登记两类跨链证据、核验者不能跨流登记。使用普通 Indexer 和独立核验账号导入 [Meson](meson.md) 和 [Plasma](oft.md) 离线账本。
- Compose 健康检查通过。移除 HTTP 容器、重启同一 PostgreSQL、重建 HTTP 后，不重播种、不重置预算。两次均通过只读进度 SQL、健康探针、OpenAPI 路径和[六条真实 HTTP 查询](../../../test/rehearsal-http.mjs)。
- Meson 23 段双资产，检查点 `162160037`，冲突 0，PoD 入 56、出 99，USDT0 毛额入 50581.176161、出 56812.405826，24 个参与地址。Plasma 两向排他块 `162170426`，本地入 499.998、出 500.54。三条 Cross Space 查询无数据，均为 `unavailable` 且不补零。
- Meson 只读取预算状态；OFT 使用生产入口运行已登记的半开区间 `[162170300,162170426)`，两流持久预算累计请求均为 0。未启动需要新增读取的采集任务，未核验生产代理、主网追头、真实日切、灾备还原、30 天覆盖或 Hub 实装。旧 006 沿用[既有升级验证](deploy.md)。
