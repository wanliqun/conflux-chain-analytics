# Phase 3 · 综合验收候选

2026-12-15，用户确认 #27、#28 已合并，远端 `main@3136ded`。本增量补齐 Docker 构建所需 Meson、OFT 测试夹具，运行镜像不打包测试账本。建议按 [Spec](spec.md) 验收固定证据上的六条查询，不等同生产发布或 30 天覆盖。

## 一条命令复算

仓库根目录运行 `bash test/verify-phase3.sh`。需要本地 Docker、已缓存 `postgres:17-bookworm`，构建可能拉取 Node 基础镜像与 npm 依赖。构建阶段执行 `npm test`；使用同一运行镜像迁移 001–007、以只读角色启动 HTTP。PostgreSQL 17 数据只存于临时内存卷，运行阶段共享禁外网回环，不映射端口，不访问主网。结束后移除容器。

Node 24.23.0 构建通过；同一数据库、同一 HTTP 实例，以下六个 GET 各测固定窗与 30 天窗，共 12/12 通过 OpenAPI 和业务断言。路径为 `/v1/{名称}/summary`，均为 UTC 半开区间。

| 名称 | 固定证据和结果 | 30 天查询 |
| --- | --- | --- |
| cross-space/cfx | I03 历史快照绑定 I05 版本；12-08 07:56:01–08:00:49，正向 50、反向 599.99958 CFX | partial |
| cross-space/tokens | [Core 原始账本](core-token.jsonl.gz)，2023-05-05 06:57:12–06:57:14，六位精度净入 eSpace 2 | unavailable |
| cross-space/users | 同上，Token 参与地址 2；CFX 与 Token 无交集，联合值为 null | unavailable，CFX 分项 partial |
| cross-chain/meson | 12-03 至 12-10，PoD 入 56、出 99 | partial |
| cross-chain/meson/assets | 同期 23 段，USDT0 毛额入 50581.176161、出 56812.405826，24 个地址 | partial |
| cross-chain/usdt0 | [Plasma](usdt0.md#plasma-双向小窗)，12-10 09:11:50–09:18:09，本地入 499.998、出 500.54 | partial |

30 天请求为 `[2026-11-15,2026-12-15)`，只检验缺口披露，并未采集 30 天数据。CFX 复用已有快照，非重新扫描。联合地址共同覆盖仍只有合成回归。Meson 与 OFT 计量阶段不同，不能将两者与跨空间净量相加或推断资金去向。

## 生产覆盖方案

1. 以批准的发布截止 UTC 为右端，按各链 finalized 边界映射最近 30 天。先用同一完整 UTC 日校准每流请求、字节、耗时、库增长及缺证率，再提交剩余回填预算。历史 [I06 七日索引](../02-core-analytics-mvp/acceptance.md) 已用 9,914 次请求；小窗余额不是回填授权。
2. 优先 Core 同窗：恢复 CFX 缺段，按最多 2,048 epoch 分段采 Token，超事件上限缩窗。按回执补发起人和历史单位；eSpace 精度必须绑定对应块。以覆盖交集验收联合用户，不把映射地址当发起人。
3. eSpace 并行：Meson 使用分段增量路径，不将 I07 固定锚点直接平移。按历史实现和本地资产流逐段复算。OFT 先限 Plasma 已核验方向，按完整秒切至最多 500 块、8 个事件；逐窗核对部署、peer 和事件块。现有登记函数只绑定固定窗口，扩大范围须补充窗口级受控登记，不能复用旧摘要。
4. 按流持久化检查点、账本、版本和缺口，先补历史再追到 finalized。恢复时核对重叠、重复和冲突，证据不符隔离对应段。目标环境另验数据库权限、恢复、两个真实 UTC 日切、7/30 天请求成本、同步延迟及 HTTP 成功率和 p95；未通过不宣称连续覆盖。ShuttleFlow 等 TL 确认。
