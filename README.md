# Conflux Chain Analytics

Conflux Chain Analytics 是用 TypeScript 建设的独立链上数据索引与分析服务，提供只读 HTTP API 和 OpenAPI。Conflux MCP Hub 是目标调用方。

## 工程入口

- [当前工作与下一步](docs/current.md)
- [Product Blueprint](docs/blueprint.md)
- [Product Roadmap](docs/roadmap.md)
- [Product Architecture](docs/architecture.md)
- [已确认的项目决策](docs/decisions.md)
- [旧 Go 项目的研究与验证资料](docs/research/README.md)
- [AI 开发约定](AGENTS.md) · [工程工作流](docs/workflow.md) · [文档写作规范](docs/doc-writing-guide.md)

## 本地工程基础

使用 Node 24.23.0 运行 `npm ci` 和 `npm test`。使用 Docker Compose 验证 PostgreSQL 迁移和两个进程入口。

```sh
docker compose up --build --wait
curl --fail http://127.0.0.1:3000/healthz
curl --fail http://127.0.0.1:3000/readyz
docker compose run --rm migrate
docker compose down
```

Compose 数据卷保留到显式清理。本地数据库端口留在容器网络内，HTTP 发布到本机回环。可设置 `CCA_HTTP_PORT` 选择其他本机端口。

Compose 的 `provision` 服务初始化 Migrator、Indexer 和 HTTP 账号。Migration 用显式授权开放新增对象。运行 `bash test/verify-db-roles.sh` 可在隔离库验证权限矩阵。

## 本地 CFX Indexer

默认 Compose 只验证数据库连通性。同时设置 Endpoint 和起始 epoch 以启用扫描。起点接受十进制和 `0x` 十六进制，适用 Core 主网 CIP-175 启用后的范围。使用已经核对的读取端点及独立数据库或卷。

| 环境变量 | 用途 |
|---|---|
| `CCA_CONFURA_ENDPOINT` | Core Confura JSON-RPC 地址 |
| `CCA_CFX_START_EPOCH` | 数据库中此流的起始 epoch。已有 Checkpoint 时保持相同起点。 |
| `CCA_CFX_BATCH_EPOCHS` | 每轮冻结的最多 epoch 数，默认 256，范围 1–1024 |
| `CCA_CFX_PAGE_SIZE` | ScanLogs 页大小，默认 100，范围 1–1000 |
| `CCA_CFX_POLL_MS` | 等锁、空闲或临时 RPC 故障后的等待毫秒数，默认 5000 |

进程退出后按现有 Compose 或进程管理器重启。遇到已记录的规范冲突，按 [Iteration 03 运行与恢复设计](docs/phases/01-foundation-vertical-slice/iterations/03-cfx-indexing/design.md#单活与进程恢复)复核证据。

## AI 协作

可以直接说“讨论 Product Blueprint”或“恢复当前工作”。AI 根据 Current 定位活动，按项目工作流和当次授权推进。
