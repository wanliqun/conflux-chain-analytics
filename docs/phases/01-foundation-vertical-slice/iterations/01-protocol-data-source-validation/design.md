# Iteration 01 Design · Protocol & Data Source Validation

**验证方案候选** · [本轮验收条件](spec.md#迭代验收)

## 现有输入

| 输入 | 可用于判断的范围 |
|---|---|
| 旧 Go 固定版本、双向真实夹具及结果 | 2026-09-22 归档的正向夹具含 1 CFX 的 `Call` 和成功 `Outcome`。反向夹具含 2 CFX 的 `Withdraw`。两份是经过摘录的成功回执，缺少全交易上下文和近窗口成败样本。旧 Go 成功语义的代码问题见 A-02。 [双向夹具](../../../../research/legacy/testdata/crossspace/README.md) · [A-02](../../../../decisions.md#a-02-data-source--completion-evidence) |
| 历史反向补扫及 Go 隔离结果 | Withdraw topic 曾在实现与夹具中共同写错。以 ABI 哈希和独立回执复算。11 月的完整对账范围为 Meson 和 Cross Space Token，原生 CFX 使用独立样本和补扫记录。 [旧评估 §§4、6、10](../../../../research/legacy/LEGACY_ASSESSMENT.md) · [Go 验收记录](../../../../research/legacy/docs/research/GO_REFERENCE_VALIDATION.md) |
| 固定 Confura 文档 | 参考版本允许非空末页带 `nextCursor`，描述短页结束和后续空页两种方式。Core cursor 用物理块位置。字段、终止条件和部署差异由目标端点取证。 [Confura 分页契约](https://github.com/Conflux-Chain/confura/blob/cb10826a2aaa6318e76be34d21b192f98a15dedc/doc/PAGINATED_SCAN_LOGS.md#response-and-completion-rules) |

## 完成证据

按拟发布窗口确定生效协议版本，检查 `cross_space.rs` 的事件发出与调用返回逻辑、`frame_return.rs` 的 Substate 回滚及后续 receipt/log RPC 映射。固定源码路径、提交和生效链位置。源码用于提出预期，真实交易用于检查主网可见结果，可控测试用于隔离异常分支。[完成证据专项](../../../../architecture.md#crossspacecall-完成证据专项) · [CrossSpaceCall ABI](https://doc.confluxnetwork.org/docs/core/core-space-basics/internal-contracts/crossSpaceCall/)

| 场景 | 要核对的证据与问题 |
|---|---|
| 正常 `transferEVM`、正金额成功 `callEVM`、零值消息 | 对照每笔 Core 交易的完整 Receipt、按合约枚举的规范日志、ScanLogs 和必要 Trace。确认 `Call`、`Outcome` 的出现及先后顺序，按事件金额识别零值。区分 Core 交易发起者、mapped sender 与 eSpace 收款端。 |
| 带值 `callEVM` 失败，外层回滚或捕获异常后成功 | 比较失败帧的 Trace 与最终规范日志，检查候选 `Call`、`Outcome` 是否保留及外层回执状态。记录足以拒绝错误计数的证据。 |
| 同笔多次操作，包括混合成败 | 保留完整日志顺序和调用帧，包含跨页拆开时的观察。核对每个候选各自的完成证据和唯一位置。若必须配对 `Outcome`，验证其与 `Call`、`Create` 的关系，记录证据不足或歧义的处理。 |
| `Withdraw` | 核对独立 ABI 推导的 topic、正反例的规范日志、映射付款端、Core 收款端、金额和真实 Receipt。检验 `Withdraw` 本身是否足以证明成功。 |
| 带值 `Create` 成功与失败 | 检查部署、价值变动及最终日志。量化拟发布窗口内的样本与金额影响。CS-01 当前计量 `Call` 和 `Withdraw`，范围变化走人工确认。 |
| Core 与 eSpace 回执 | 核对 Core `outcomeStatus` 的成功 `0x0`、失败 `0x1` 和跳过 `0x2` 字段定义，实测两空间可取得的成功及失败回执。eSpace 用 `status`，成功 `0x1`、失败 `0x0`。未知、缺失及字段冲突保留原值和证据。 [Conflux 交易说明](https://doc.confluxnetwork.org/docs/general/conflux-basics/transactions/) |

独立读已 finalized 的主网样本。优先找已发生的复杂失败及混合成败。缺样时以目标协议版本的隔离节点或测试环境复现，保存交易、回执、Trace、日志和复现步骤，标明该场景的主网覆盖缺口。以可复查的局部证据解释正反例，避免将外层成功等同于每个子操作成功。

## 链边界与独立枚举

1. 比较目标 Confura 与独立 Core 来源的网络标识、创世或可信锚点，记录各来源的 `latest_finalized` 数值。用双方已 finalized 的共同范围，保存起止位置和 pivot 哈希。用包含日志的物理块提供时间，与 epoch、pivot 时间分别比对。核对起止附近所有相关块、同 epoch 多块、空窗及 UTC 午夜。若时间顺序不能证明完整性，缩小有效 UTC 区间并披露缺口。
2. 主路径按冻结入参和目标分页契约抓取 CrossSpaceCall。独立路径用另一来源按该合约地址分段调用 `cfx_getLogs`，另从物理块或逐 epoch 回执复核边界和日志位置。独立路径自行取边界，从 ABI 推导 topic 和解码，不共享主路径的 topic 过滤结果、cursor 或业务解码。限流、截断或同后端风险影响取证时，记录限制，优先改用能完整枚举的独立回执路径。
3. 保留 RPC 原始位置并映射到经回执证实的规范事件键。分别比较原始事件集合与符合 CS-01 的事实集合，检查重复和冲突，复算双向 Drip、次数、净量及 UTC 日分桶。保留用于后续代码回归的冻结输入和证据清单。

分页风险以实测为准。缺 cursor、cursor 不前进、字段缺失或范围异常要保留错误响应及进度影响。若换源、游标失效或调整页大小，按架构从可信边界重扫原冻结范围。[AD-03](../../../../architecture.md#ad-03-indexing-architecture)

### I01-T04 的 UTC 覆盖重点

T02 在 `0x9a9ba11–0x9a9ba12` 发现跨 epoch 时间交叠。后一个 epoch 的非 pivot 块时间为 08:00:44 UTC，比前一个 epoch 的末笔日志早 4 秒。I01-T04 应在独立来源复核该反例，并核对候选 UTC 区间两端所有相关的物理块与规范日志。依据实际证据确定核验区间及需要检查的相邻链范围。含午夜的候选用例还需核对 UTC 日归属、空窗及前后连续扫描不丢不重。无法闭合的边界登记为待核验。[I01-T02 窗口证据](../../../../research/crossspace-cfx/i01-t02.md#冻结窗口与-utc-边界)

| 概念 | 用途 |
|---|---|
| Chain Checkpoint | 记录 finalized 链上的扫描进度，以流、数值 epoch 或区块范围及规范块身份为准，带范围内需用的分页 cursor。 |
| Event Time | 取事件所在物理块的时间，用于业务分桶。 |
| Observed Time Range | 已返回事件时间的包络。空结果可没有观测区间。 |
| Verified Time Coverage | 由完整性核验支持的 UTC 半开区间及其缺口，含已核验的空窗。只有证据覆盖该区间时才能发布为完整。 |

最后一条日志的时间戳只参与观测范围与分桶。Verified Time Coverage 由独立核验记录决定。边界查证范围随证据确定。
