# I07-T03 · Meson Decoder 与固定回归

**2026-12-10 · Decoder 子范围完成，待评审。** 此提交基于 I07-T02 Archive 证据 `4593851`，以独立本地分支交付。调用方提供已选定 Event ABI 的成功规范 eSpace 主网日志。Decoder 覆盖 Meson 代理的 `SwapReleased` 与 `SwapExecuted`，按 v1 布局验证方向，提取本地资产索引、对手链编码和协议毛额，金额始终使用 `bigint`。[Decoder](../../../../../src/meson/decoder.ts) · [固定回归](../../../../../test/meson-decoder.test.ts) · [Archive 样本](i07-t02-archive.md)

## 边界与语义

- 事件键使用 eSpace 主网、协议、代理、规范 tx hash 和整数日志位置。块哈希保留用于链位置核对。相同编码的两个独立事件有两个键，重复投递或补入资产／单位证据保留原键。已知 topic 的畸形 ABI 或方向矛盾会报错，其他合约、非业务 topic 或已移除日志跳过。当前尚无事实写入事务参与这项回归。
- 取得 v1 索引后，由调用方按**事件位置**提供有证据的资产与整数倍率。未知映射保留索引、对手链与编码毛额。仅金额单位未知时保留资产，金额保持不可用。未知编码版本保留原始事件、版本及身份，暂停解析索引和金额。没有按 Token 名称或 decimals 自动猜测倍率。已支持 Event ABI 与实际 Implementation 的适用范围仍由上游证据选择。
- 常规或精简调用可以发出同一种完成事件。Decoder 只使用完成日志需要的字段，订单、远端角色与 calldata 的有效性各自保留在证据层。区块时间、成功回执和真实代理／Implementation 的入口验证由上游承担。Indexer 接入、生产资产解析、跨页恢复、数据库回放与独立小窗对账留在 I07-T03 其余范围。[I07-T03 计划](../../plan.md#task)

## 验证记录

- 固定 Go `6677cb31e5c913da14d6a811b5ff795d80e939bd` 的常规夹具与 73 条精简向量进入同一 TypeScript 解码入口，重复输入归并后为 75 个事件，输出与独立回执复算的 26 个资产／方向／对手链／精度分组逐项匹配。72 个精简样本块哈希来自 T01 的归档记录，按 73 条夹具的交易与日志位置对照生成，并单独保存在测试目录。与源码、向量重复保存的内容限于提供规范块身份所需的哈希。[分组预期](regression-groups.json) · [块哈希](../../../../../test/fixtures/meson/compact-block-hashes.json) · [I07-T01 固定 Go 测试](historical-evidence.md#复跑与本次结果)
- 固定 A0 同编码两次计数、同 tx 不同 log、同事件重复投递、补证不改键、未知资产／金额／版本、错误 ABI／方向、最大 `uint40`、六位与 18 位倍率及 UCT 四位特例。近端 Archive 的窗内四笔及第一轮窗外三笔 PoD 回执进入同一回归，校验方向、对手链、索引 32 和历史资产及金额。两个压缩记录均由测试现场读取。
- 在临时目录使用 Node `24.22.3` 与锁定依赖，`tsc -p tsconfig.json` 通过。`node --test 'dist/test/**/*.test.js'` 共 24 项通过，其中 6 项 Meson。用固定 Go 夹具和迁移证据包离线重跑 `verify-history.py`。未运行数据库集成或在线 Indexer。
