# A0 / A1 修复开发方案

版本：v0.2，待用户批准后实施  
日期：2026-11-26  
代码核对基线：`30937b5`  
范围：Meson 历史操作与计数修复；CrossSpace Token 金额精度修复。

## 1. 决策摘要

1. A0 统一按 **Conflux 侧已验证完成操作** 计数。操作标识只取稳定链上位置，不取订单 ID、编码金额或地址。远端地址、订单 ID 可未知。
2. 保留一张操作事实表，增加必要的原始事件留存、解析状态和历史金额规则。暂不建设完整订单、支付分项或双端到账系统。
3. A1 按事件对应资产、历史状态及桥合约单位规则解析精度。原生 CFX 继续使用独立规则。名称不是金额单位的依据。
4. A0 / A1 在共享模型契约确定后并行开发。新规则在隔离数据库中重建；事实、日汇总和 checkpoint 必须属于同一数据版本。
5. 发布按“协议 × 资产 × 历史区间 × 指标”验收。扫描完成、操作可计数、金额可发布是三个不同状态。独立链上事件对账是完整性验收的必要条件。

已确认的产品约束：直接修改现有 `transfer_count`、接口文档和测试；不保留旧口径兼容层。不新增完整订单数、实际到账、费用或完成率指标。A0/A1 之外的指标扩展不纳入本计划。

本轮审批范围为第 7 节的七项开发任务：批准后才开始实现，每项任务一个 commit，最终提交到同一个 PR。当前仅修订计划，不修改生产代码、SQL、正式接口契约，不提交或推送。

### 1.1 收紧首期实现

- 复用现有索引循环、事实表、checkpoint、协议版本配置和四个 MCP 工具；仅增加修复所需字段、待解析存储和专用命令。
- 原始证据采用“成功事实的必要 provenance + 数据库待解析项 + 持久化扫描清单/证据归档”，不要求再复制一套全量事件仓库。所有候选事件都必须可核对；未知事件及原因必须耐久保存。
- 资产按历史状态自动解析，在事实中保存当时单位及证据；历史区间缓存复用现有版本配置或扩展现有元数据存储。不建设通用资产注册平台。
- 重建采用专用命令、分段 checkpoint 和构建清单；发布资格采用简单的已验收范围记录和服务端校验，不建设任务调度或发布管理平台。
- 不实现任意历史资产的自动单位推断。遇到未证实的历史精度变化或不可比单位，明确阻止跨区间金额汇总。只有实际核实存在且规则明确的变化才实现必要转换。
- 完整性核验、真实 MySQL、故障恢复和金额发布条件保持不变。减少的是通用基础设施，不是修复范围或验收要求。

## 2. 当前实现与证据

| 已核实的实现 | 影响 | 必须修改的位置 |
| --- | --- | --- |
| Meson 索引入口仍可调用 `SkipSimpleRelease`，排除两个精简 selector | 本地事实在解码前丢失 | `cmd/indexer/main.go`；`internal/protocol/meson/skip.go:22` |
| `DecodeScanLogs` 要求双方地址；缺订单 ID 时回退为 `encodedSwap` | 无法表示远端未知；编码被误当关联身份 | `internal/protocol/meson/source.go:89`、`:96` |
| `Correlate` 按 SwapID 合并；`InsertTx` 再按订单 ID 和方向去重 | 两笔不同完成操作可能在任一层合并 | `internal/protocol/meson/decoder.go:153`；`internal/repository/transfer.go:31` |
| `ComputeFactKey` 包含 `ProtocolTransferID`；模型和数据库要求双方地址非空 | 后补订单可能改变身份；仅改 SQL 无法支持未知地址 | `internal/model/transfer.go:69`、`:109`；`migrations/001_foundation.up.sql:16` |
| Meson 查询遇到空金额就跳过整条事实；地址直接进入集合；summary 另有金额计算路径 | 金额未知会影响次数；空地址会成为一个“地址”；遗漏 summary 会造成口径分裂 | `internal/aggregate/crosschain.go:45`；`internal/service/meson.go:138`；`internal/aggregate/persist.go` |
| Meson 已按历史块解析 Token 地址和 decimals，但换算还依赖 symbol 白名单及特殊资产规则 | 自动发现已有基础，金额规则仍不能推广到任意 Token | `internal/protocol/meson/assets.go:15`、`:149`、`:159`；`asset_ranges.go` |
| CrossSpace `newFact` 为 native 和 token 都赋值 18；元数据补采只调用 `symbol()` | 非 18 位资产的展示量可能错误；既有元数据可能继承错误精度 | `internal/protocol/crossspace/decoder.go:253`；`cmd/indexer/token_metadata.go:69` |
| `token_metadata` 只按空间和地址保存一行；聚合路径会采用组内某条记录的 decimals | 无法表达历史精度区间；混合单位不能直接相加 | `migrations/005_token_metadata.up.sql`；`internal/aggregate/crossspace.go:120`；`internal/repository/stats.go` |

2026-11-25 在临时副本运行已有 `verify_snapshot.py`，离线校验通过：73 次操作、438 个已归档 RPC 响应，含同编码的两笔真实付款。没有刷新链上响应，也没有访问当前生产数据库。2026-11-26 仅复核代码基线与计划，该验证只证明这批归档样本的一致性。

证据目录：[Meson 研究证据包](research/meson-2026-11-23/README.md)。73 条必须作为固定回归集，不能用作全部历史漏记的分母。

[早期独立评估](MESON_INDEPENDENT_REVIEW_CONCLUSION.md)中的“有订单 ID 按订单去重”和“只回填两个 selector”不作为实施方案。当前方案统一按操作计数，并重扫普通与精简路径；原研究文件作为历史材料保留。

## 3. 先固定共享契约

### 3.1 操作、订单与金额

| 项目 | 本阶段定义 |
| --- | --- |
| Meson 操作 | 一个已核验部署上的有效 `SwapExecuted` 或 `SwapReleased` 完成事件。按方法、方向和历史实现验证；不把 Posted/Locked/Cancelled 等生命周期事件另算完成操作。 |
| `transfer_count` | 查询范围内可计数操作的去重数量。有无订单 ID 使用同一规则。若同一订单发生两次真实完成操作，计 2。它不是唯一订单数，也不是所有付款阶段的总数。 |
| `operation_id` | Meson 使用 `hash(network_id, space, protocol, emitting_contract, tx_hash, business_log_index)`。序列化格式、地址大小写和数值格式固定。当前支持一个完成事件对应一项操作；新版本若不满足，须先定义映射。 |
| `fact_key` | Meson 事实键取上述稳定操作标识。禁止包含后补的订单 ID、地址、symbol、精度、金额或解码版本。CrossSpace 已有事件键不因精度修复变化。 |
| `protocol_transfer_id` | 保留为可空、可后补的订单关联字段。不得回退为 `encodedSwap`，也不得作为操作去重条件。 |
| Meson `token_volume` | 已观测完成操作对应的**协议编码毛额**，换算到经验证的本地资产单位。不是实际扣款或到账；相同编码的独立完成操作分别贡献毛额。 |
| CrossSpace Token 金额 | 对应桥事件数值，按该历史版本的单位规则及资产精度解释。核实为 Token 基础单位时，原始整数保持不变。 |
| 地址 | 入向要求可验证的 Conflux 收款角色；出向要求可验证的 Conflux 发起/付款角色，并记录具体角色。不能统称“用户”，不能无条件用 `tx.from` 代替。 |

同一完成事件的重复扫描、RPC 重试和订单补全均不增计。交易 hash 相同而业务日志位置不同的操作不能仅按交易合并。ERC20 Transfer 只作为佐证，不另外增加 Meson 次数。

### 3.2 最小数据改造

以下为拟新增或调整的逻辑字段，T1 中固定 SQL、Go 和 MCP 的具体类型；仅在实际使用路径需要时落库。

| 数据 | 设计 |
| --- | --- |
| 操作事实 | 保留 `transfer_facts`；增加稳定操作标识所需的网络、事件合约与证据位置。Meson 的 source/destination 使用可空类型，校验本地必填、远端可空；写 SQL NULL，JSON 显式 `null`。 |
| 金额资格 | 增加 `amount_status`、`amount_basis`、`amount_rule_id` 和原因。Meson 换算未知时 `amount_raw = NULL`；编码整数保留在证据中。CrossSpace 可保留已确认的事件原始整数，但 decimals 未知时不得生成展示金额。 |
| 原始事件与待解析项 | 待解析表保存网络、合约、块/epoch、block hash、交易/日志位置、topics/data、方法/版本、证据引用、解析状态、错误码、重试次数和最后处理时间。成功事实保存必要证据；扫描清单关联全部候选事件的归档，不能仅依赖临时 skip 文件。 |
| 历史资产与单位 | 记录协议部署、token index/桥资产映射、链/空间/地址、decimals、换算规则及证据。优先按事件历史状态读取并记录，已核实不变区间才缓存复用；需要持久化区间时扩展现有元数据表。当前名称缓存及旧 decimals 不作为历史精度真值。 |
| 重建与覆盖清单 | 保存 `build_id`、代码/规则/指标版本、配置摘要、部署起点、固定截止点、分段状态、未解析项和发布状态。扫描 checkpoint 与解析积压分别管理。 |

实施细节：

- SQL 查询改用可空读写类型；同步调整模型校验、JSON 编解码、fixture、过滤、summary、stats、日汇总和 MCP schema。不能仅放宽数据库列。
- 空值不得格式化为 `espace:`、空串、零地址或 `unknown`；远端空值不进入地址去重集合。合法的“0 decimals”和“金额为 0”不能被当作未知。
- 保留已验证协议身份与原生地址的类型差异；不能把非 EVM 协议身份冒充原生钱包地址。
- 单位未知不等于操作无效：本地角色、资产和方法均已确认的事实可计数；仅金额被阻止。连操作语义或资产身份都未确认的事件只进入待解析集，不伪造事实。
- 同一原始事件、事实及解析状态之间保留关联。未知金额后来转为已知时更新同一事实，不插入新操作，也不再次增加次数。

### 3.3 查询与发布契约

保留四个现有 MCP 工具，并同步调整它们的 schema、文本结果、结构化结果和示例：

- 返回指标版本、`build_id`、已核验覆盖区间。继续保留同步时间，但不将 `data_as_of` / checkpoint 当作业务完整性证明。
- 对相同过滤条件及每个返回分组，提供 `operation_count`、`amount_verified_count`、`remote_address_known_count` 及未知数量。分母是可计数操作数；无法形成操作的候选事件单独披露，不能隐藏在该分母之外。
- 远端地址指标只统计已知值，同时返回身份覆盖情况；本地地址指标不因远端未知而漏计。双方参与地址数是已知端点集合的大小，不能解释为完整用户数。
- 金额发布使用服务端资格检查。被请求资产/区间尚未验收时，单项金额查询返回明确的 `DATA_NOT_READY`；多资产 summary 中该资产金额显式 `null` 并附原因。不得返回 0 或把已知子集合合计冒充总额。
- 一个资产验收通过不代表其他资产通过。比较期和本期都必须满足对应金额资格；否则不输出变化率。元数据补齐和待解析重试在后台完成，MCP 请求不发链上 RPC。
- 未解析事件若连资产或时间归属都不能确认，就不能断言它不影响某个分组。应阻止受影响范围的完整性声明和金额发布，直到能划定缺口；不能只检查已有事实中的金额状态。

## 4. A0 开发方案

### A0-1：方法与本地角色解析

建立“部署/实现区间 × selector × 完成事件 × 方向 × 本地角色来源”的测试矩阵。普通调用、精简调用分别验证。

1. 替换两类精简调用的排除逻辑。验证交易和回执成功、业务事件所属合约、calldata 编码与事件编码一致，以及 Conflux 方向。
2. `simpleRelease`：验证 calldata recipient 与对应本地资产 Transfer 的接收方一致；远端 initiator 未知则保留 NULL。
3. `simpleExecuteSwap`：按历史方法语义及可唯一匹配的资产流验证本地付款角色。73 条中付款方等于 `tx.from` 只是样本事实，不能变成通用回退规则。
4. 普通 `executeSwap` 保留已发布状态/`postSwap` 证据解析。其付款可能发生在先前阶段，不能强制要求执行交易内出现扣款 Transfer。
5. 单笔含多个业务事件或多个 Transfer 时，按资产、方法、角色和事件位置关联。不能唯一匹配就保存歧义原因，不任取第一条。间接调用必须有足够的调用/事件证据；不支持的路径列入缺口。
6. 回执中已取得的实付佐证可写入 metadata（资产、原始整数、Transfer 位置）。它只用于验证角色和诊断，不替换编码毛额，不因此扩展为实际到账 API。

同块升级、同块资产注册变化要使用交易/日志顺序判断。块末 storage/`eth_call` 或前一块状态不足以证明块内所有调用的版本。无法解析的边界单独阻止验收，不把整块强归到一个版本。

### A0-2：统一幂等与统计

- `Correlate` 改为完成操作提取与事件去重；去掉按 SwapID 选最高生命周期的方式。订单信息只补充关联。
- 删除 `InsertTx` 中按 `protocol_transfer_id + direction` 排除完成记录的查询。使用数据库唯一操作键裁决并发重复，不仅依赖应用内缓存。
- 页面提交继续保持原始事件/待解析项、事实、聚合变动与 checkpoint 的事务一致性。只有新操作增加次数；补订单不改次数或金额。
- 待解析金额补齐、规则修正或历史金额改动时，对受影响日分组从事实重新计算，事务替换汇总。防止把 UPDATE 当成新 INSERT 再加次数。重算需与增量写入串行化或加锁，不能覆盖并发新增。
- 测试 MySQL 驱动 `RowsAffected` / `clientFoundRows` 行为；是否“新插入”必须可靠判定。普通重复写、并发重复写、更新同一事实分开处理。
- 事实查询、内存 summary、持久化日统计共享计数资格和金额资格。未知金额不能被所有指标统一跳过；地址计数排除 NULL。

### A0-3：自动发现资产

- 从已核验协议业务事件提取本地 token index，在对应历史状态解析注册资产。自动生成资产发现记录，不要求按 USDT/USDC 等名称逐个配置。
- 以网络、空间、合约地址和有效区间识别资产；同名不同地址不合并。symbol 查询失败可以单独重试，不阻止已确认的精度和单位规则。
- `assetAmountFactor` 改为按实际历史实现、编码版本和资产类别选择的规则。规则可复用于满足同样条件的新增资产；特殊历史资产继续保留证据化例外。
- 不把现有稳定币六位编码规则推广到任意 index/版本；decimals 本身也不足以证明协议编码单位。未知规则保存原始事件、编码整数和原因，暂停金额发布。
- RPC 临时错误进入重试；语义不支持进入待核验。任何结果只有持久化成功后才能推进扫描进度。扫描请求整体失败或返回不完整时不得推进区间完成状态。

## 5. A1 开发方案

### A1-1：确定金额所属资产和历史单位

1. 从 CrossSpace 已支持桥合约的 Token 事件及现有事实生成资产候选集。扫描历史时继续发现新增资产，不能只以旧事实为全集。
2. 对每个事件版本验证 token topic 指向哪一空间、原始资产还是映射资产，以及事件数值采用哪一侧单位。不能按方向猜测 decimals，也不能用同名另一合约的精度。
3. 根据事件对应状态调用 `decimals()`，严格解码返回值，支持 0～255；空返回、回退失败、越界或错误 ABI 单独标记。核验桥是否进行额外缩放，再决定换算方式。
4. Core 的 epoch、block number、block hash 和 eSpace block 分别保存；历史调用使用 RPC 支持的正确状态坐标。不能把现有通用 `BlockNumber` 直接当作另一空间的历史状态参数。
5. 代理升级、实现替换、Token 映射变更按有效区间解析；缓存必须带区间/版本。不得以当前 `latest` 值、既有 `MAX(token_decimals)` 或旧记录中的 18 回填全历史。
6. 证明某段精度不变需要不可变实现、历史代码/状态等证据；只抽首尾两个值不足以排除中途变化。证据不足时逐事件查询或缩小可发布区间。

### A1-2：修复、回算及单位一致性

- `newFact` 仅为 native CFX 指定已知的 18 位；Token 精度由历史解析结果填充，未知为 NULL。
- 保留事件原始整数。若确认问题仅为 decimals 错误，只修精度与展示，不乘除原始整数；如果桥事件本身采用缩放单位，则按核验规则另存规范金额及转换证据，不能靠反算旧展示值修复。
- 生成受影响清单：空间/地址、历史区间、原值、修正值、事实数、受影响日汇总和证据。原为 18 且核验仍为 18 的记录也标记已核验；不能默认豁免。
- 按资产和单位版本重建日统计，不再让某条记录的 decimals 覆盖整个分组。默认拒绝混合未知或不可比单位；若核实同一资产确有历史 decimals 变化且数量语义可比，再实现该规则所需的精确整数转换并在接口注明聚合单位。明细始终保留原整数和原精度，不预建通用跨单位归一化引擎。
- 同名不同资产、发生重定义而不可比的单位不得通过上述公式强行合并。请求跨越不可比区间时返回明确的单位冲突，或要求选择可比区间。
- 使用 `big.Int` 和十进制字符串；不用 float64。聚合整数可能超过 uint256 的 78 位，不能套用单笔金额宽度或 MySQL 有限精度 DECIMAL；在迁移中核验汇总字段容量与溢出处理。
- 在相同冻结数据范围比较修复前后：操作标识、次数、地址集合不变；纯精度修复的原始整数不变；变化仅在单位和派生展示。native CFX 明细及其单独汇总必须一致。

## 6. 历史重建与独立对账

### 6.1 先验证可行性，再承诺时间

为 Meson 和 CrossSpace 各部署建立清单：网络/空间、合约、部署交易、首个有效位置、升级区间、资产变更点、日志 API、历史状态 API 和可访问范围。部署起点不能取“第一条已存事实”。若协议有替换部署，逐个核实，不默认当前配置已完整覆盖。

选择早期、中期、近期、升级边界及高密度区间试扫，测量日志量、回执/状态调用量、限流/重试率、吞吐、数据库与证据存储增长。输出全量成本区间和不可访问区间；采样可估算成本，不能证明完整性。此工作完成后确定重建时间、资源和可发布历史边界。

### 6.2 分段重建

1. 记录现有版本和范围；备份数据库及 `indexer_cache`，在隔离环境验证恢复。保留原研究证据，不覆盖原快照。
2. 为新构建创建独立 MySQL 数据库及缓存命名空间，使用本次迁移。A0/A1 共享同一模型版本；按协议/部署使用独立任务和 checkpoint。不在旧库中混写新计数。
3. 各空间冻结 finalized 截止点；跨空间截止坐标分别保存并说明共同观察时间。按部署和区间建任务，保存事件证据及分段清单。允许并行，但禁止两个任务无锁覆盖同一汇总分组。
4. 回放所有支持路径，不仅处理 73 个样本或两个精简 selector。解析成功、金额未知、语义待核验都须有持久化结果。修复解析器后可重试待解析项，无需把扫描 checkpoint 倒退来掩盖积压。
5. 分段完成后从新事实全量重算日汇总，对照增量结果。再次回放重叠区间和全部基准集；重复采集不改变事实集合、次数或金额。
6. 在真实 MySQL 注入进程退出和事务失败，覆盖提交前、提交后、客户端未收到确认、待解析重试和聚合重算。重启结果应与无故障重建一致。
7. 冻结边界通过独立对账后追赶增量，再对账至新的 finalized 截止点。扫描与发布使用不同状态，不把“已扫到链头”视为验收。
8. 所有必要验收通过后，短暂停写并核对最终边界，再切换服务与索引器到同一新数据库/构建。保留旧库备份用于恢复，不向用户同时提供旧指标口径。

CrossSpace native CFX 可按原规则回放；它不是 A1 修复对象，但新构建必须保留同范围结果。禁止删除现有 Docker 数据卷或缓存作为重建步骤。

切换失败或已发布范围出现规则冲突时，先撤销对应发布资格，再恢复一致的代码、数据库和缓存快照。不能只回退 checkpoint 或 SQL 列定义。若发现 finalized 区间的 block hash 改变，停止该区间发布，重新核对规范链并重建受影响事实和汇总，不能继续保留两份证据为两次操作。

### 6.3 独立链上事件核对

新增独立核验工具。它按已核实部署和 topic，使用直接链上日志区间查询/receipt 枚举，不复用业务索引器的 selector 排除、订单关联或事实过滤。优先使用第二 RPC 提供方交叉核验，至少采用独立枚举路径；若仍依赖同一服务，披露共同数据源风险。

核验工具必须记录每个查询区间、端点、分页/截断处理和重试结果；对超限区间递归切分，检查区间衔接与边界日志。另盘点部署内未知 topic/版本，判断是否存在尚未纳入支持范围的业务事件。当前 `reconcile` 命令仅核对 CrossSpace native CFX 的日参考值，不能替代本次 Meson/Token 事件集合验收。

核验不仅比较总数，而是比较集合：

- `E`：冻结范围内规范链上的候选业务事件集合，以网络、合约、tx hash、log index 标识，另验 block hash。
- `O`：已生成可计数操作的事件集合；金额未知但操作已核验的事件也在 O 中。
- `Q`：已留存、尚不能形成操作的事件集合，每条有原因、证据与重试状态。
- `X`：经独立证据确认不属于所声明完成操作范围的事件集合。不得用“缺订单/远端地址”或“编码重复”作排除理由。

要求 `E = O ∪ Q ∪ X`，三者互斥，且数据库不得有 E 之外的已发布操作。O 与事实一一对应；候选 RPC 返回的重复日志在 E 中只保留一次。发现反向多余记录必须检查旧规则残留、非规范块或采集范围错误。

对每个部署、区间、方法、方向、资产生成差异清单。全范围“扫描已解释”要求集合差异为 0；声称某范围操作完整还要求该范围无未解释事件、无 Q、无数据不可访问缺口。部分覆盖可以披露，不能标为全历史完整。

金额另验：Meson 独立解码协议编码毛额及换算规则；CrossSpace 核对桥事件整数和历史精度。实际 Transfer 只在语义允许时作为交叉证据，不能要求 Meson 毛额恒等于实收。日汇总、事实查询和 MCP 同范围结果必须一致。

## 7. 开发任务、依赖与提交方案

### 7.1 七项任务，同一个 PR

优先级表示执行顺序：P0 是防止漏记、错误去重或错误金额的核心修复；P1 是重建与交付验收。P1 同样是本次必做项，不表示可以带缺陷发布。A0/A1 是问题编号，不是优先级。

批准后先做只读预检：核实分支、测试基线、MySQL/RPC 可用性、部署/版本/资产边界，并进行小范围历史试扫。预检不是额外开发任务，不制造空 commit；其最小回归样本和结论随对应任务交付，运行日志与大体积证据保存在版本库外。

| 任务 / 优先级 | 修复范围及主要文件 | 依赖 | 本任务完成标准 | commit 主题 |
| --- | --- | --- | --- | --- |
| T1 / P0：共享数据契约 | 稳定操作身份；远端地址与未确认金额的 NULL；必要 provenance/状态；迁移及 SQL/JSON 读写。涉及 `internal/model`、`internal/repository`、`migrations`，同步调整受类型变更影响的调用点。 | 无 | 同一事件的键不受订单补全影响；NULL 往返正确；迁移和模型测试通过，现有代码可编译。 | `refactor: define stable operation identity and nullable evidence` |
| T2 / P0：Meson 操作恢复与去重 | 替换精简调用跳过逻辑；验证本地角色；移除编码回退及订单级合并；保留普通 execute 的前置付款解析。涉及 `internal/protocol/meson`、`internal/repository/transfer.go`、`cmd/indexer`。 | T1 | 73 条最小证据夹具逐条恢复；同编码不同付款、同订单不同完成事件不合并；同日志重放与补订单不增计；歧义不猜测。 | `fix: preserve verified Meson operations without remote identities` |
| T3 / P0：Meson 资产与未解析记录 | 按历史注册信息自动发现资产；按实现/版本确认单位，解除 symbol 对已知单位的限制；未知事件或金额耐久留存、重试，提交与 checkpoint 一致。涉及 Meson 资产解析、必要待解析存储及索引入口。 | T1；与 T2 集成 | 新 Token 可自动发现；symbol 失败不丢已知数量；未知单位不生成金额；重试补齐不新增操作，失败不能丢记录。 | `fix: resolve Meson assets from historical protocol evidence` |
| T4 / P0：CrossSpace 历史精度 | 去掉 Token 默认 18；按资产所在空间和历史状态解析 decimals/单位；区间缓存隔离；识别受影响事实；保留 native CFX 规则。涉及 `internal/protocol/crossspace`、`cmd/indexer/token_metadata.go`、必要元数据存储。 | T1 | 多精度、映射/升级边界和未知精度测试通过；同输入下次数、地址集合和 native CFX 不变；纯精度修复不改变原始整数。 | `fix: resolve CrossSpace token decimals at historical state` |
| T5 / P0：统一聚合与接口 | summary/stats/日汇总统一资格；NULL 不参与地址去重；未知金额不排除合格操作计数；混合单位拒绝或按已证实规则转换；公开覆盖说明并阻止未验收金额发布。涉及 `internal/aggregate`、`internal/service`、`internal/mcp` 及相应接口文档。 | T2、T3、T4 | 三条计算路径同范围结果一致；金额补齐不增加次数；本期/比较期都执行发布检查；四个工具文本与结构化输出一致。 | `fix: align analytics with operation and amount eligibility` |
| T6 / P1：重建与独立对账工具 | 复用现有索引/检查点增加专用重建入口、构建隔离、日汇总重算；独立枚举链上事件并做双向集合差异；提供可恢复操作流程。涉及 `cmd/indexer`、现有索引/核验包及必要运行文档。 | T5；独立核验工具设计可提前 | 独立库分段重放可恢复，第二次不增计；E/O/Q/X 对账可列出每条缺口与多余事实；无静默截断；不接触现有数据卷。 | `feat: rebuild and reconcile historical bridge analytics` |
| T7 / P1：MySQL 联合验收与交付 | 补充可复现 MySQL 8 集成测试及故障恢复测试入口；执行约定范围的真实重建和独立核验；完善 SPEC、METRICS、MCP_TOOLS、协议文档与必要运行手册。 | T1～T6 | 全部单测/构建通过；真实 MySQL 迁移、并发幂等、重启恢复及事实/日汇总/MCP 对账通过；73 条和 A1 结果逐项交代，剩余缺口明确。 | `test: validate bridge analytics rebuilds and document corrected semantics` |

每项任务包含本任务需要的回归测试；不把所有测试推迟到 T7。T7 负责跨模块与真实环境验收。每个 commit 都可编译并通过当时适用的测试，但中间 commit 不作为可独立发布版本。

依赖顺序为：**预检 → T1 →（T2、T3、T4）→ T5 → T6 → T7 → 同一个 PR**。T2/T3 是 Meson 支线，T4 是 CrossSpace 支线；允许独立推进，共享模型与索引入口由同一集成顺序维护。实际提交按 T1～T7 排列，不引入并行分支的 merge commit。

预检后再给开发、历史重建、数据核验分别估时。完整性验收范围优先覆盖部署以来至冻结 finalized 截止点；历史不可读或成本无法满足时报告精确缺口，不能自行缩小范围后宣称全部修复完成。

### 7.2 Git 与交付约束

- 本次批准前只改计划。批准后使用一个 `codex/` 修复分支，每任务一个 commit，最终一个 PR；不拆多个 PR。后续自查修正整理回所属任务的 commit，保持七项任务的可审阅边界。
- 每次仅按明确路径暂存本任务文件，检查 staged diff、文件清单和敏感内容；禁止 `git add .` / `git add -A`。提交前检查无调试代码、无无关格式化和无暂存输出。
- 当前未跟踪的 `config/protocols copy.yaml.bak`、`conflux_analytics.sql`、其他规划/研究草稿、`docs/research/` 原始目录不整体入库，也不删除。大体积 RPC 快照、trace、数据库备份、日志、缓存、临时 PR 正文和本机配置不提交。
- 73 条回归集只提取测试必需的脱敏链上字段和可核验证据，放入规范 `testdata` 路径；完整归档保存在版本库外。不以“测试需要”为由打包全部历史材料。
- 本计划和总路线图作为本地审批资料，默认不随修复 PR 提交；提交正式契约、协议说明与必要运行手册。正式文档和测试不得引用未提交的本地研究文件。
- PR 描述使用英文，按修复后的行为解释问题及影响，不列 A0/A1/T1～T7 对照表，不粘贴聊天记录。最终文案必须与实际实现一致；测试结果和未完成验证如实披露，不能把离线样本验证称为全历史完成。
- 获批后完成代码、测试、隔离重建与 PR 提交。自动合并、生产数据库替换和上线不包含在本次 PR 交付中；第 6 节给出上线所需的后续步骤。
- 外部数据或 MySQL 不可用时继续完成不受影响工作，在 PR 中明确阻塞；PR 可以是待验收草稿，但不能宣称真实 MySQL 或完整历史验收已通过。

### 7.3 英文 PR 描述草案

以下是目标行为描述，当前尚未实现。提交 PR 前依据实际结果重写，不将本草案作为已完成声明。

**Title:** Correct Meson operation accounting and CrossSpace token amounts

Meson analytics currently omit verifiable Conflux operations when a remote address or order relationship cannot be resolved. They can also merge distinct completion events through an encoded swap or order identifier. This change records verified local completion operations with stable event-based identities, preserves unknown remote addresses explicitly, and separates operation deduplication from optional order correlation. Repeated scans and later enrichment do not increase operation counts, while distinct completed operations remain separate.

Token discovery and amount interpretation are based on historical protocol and asset evidence. Meson totals retain their meaning as encoded gross amounts rather than actual receipts. CrossSpace token amounts use the decimals and unit rules applicable to the event instead of assuming 18 decimals. Native CFX retains its separate accounting rules. Unresolved events and amounts remain traceable and retryable, and unverified amounts are withheld from published totals.

The change aligns summaries, statistics, stored aggregates, and address coverage with these semantics. Historical data is rebuilt in an isolated dataset with resumable checkpoints and independently reconciled against on-chain event identities. The API documentation explains the revised counting rules, unknown values, amount availability, and historical coverage without maintaining the previous counting semantics.

## 8. 必测矩阵与交付门槛

| 验收项 | 必须满足的结果 |
| --- | --- |
| 73 条回归 | 每条有 tx/log、方法、本地角色、资产、毛额规则、远端未知状态和最终处理结果。按现有有效证据预期恢复 73 条操作；任何差异逐条解释，不能仅调整预期数量通过。 |
| 同编码不同付款 | 已有两笔 105.213851 USDT 付款保留为两条操作；相同订单 ID 的两个独立完成事件也不合并。 |
| 幂等与身份补齐 | 相同日志重扫、跨页重复、并发插入、重启重试均不增计；后补订单 ID 不改操作键、不增加行数和汇总。 |
| 普通与复杂路径 | 普通 execute 的前置付款、普通 release、同交易多操作、多 Transfer、间接调用、同块升级覆盖；证据歧义不得猜地址或金额。 |
| NULL 全链路 | MySQL 插入/读取、模型 JSON 往返、聚合和 MCP 全部通过；本地地址缺失拒绝形成合格操作；远端 NULL 不进入 distinct 集合。 |
| 金额未知 | 合格操作仍计数；金额不按 0 发布；解析成功后仅新增应有金额，不增加次数；元数据 symbol 失败独立处理。 |
| 自动资产发现 | 未列名称配置的新 Token 可被发现；同 symbol 不同地址独立；index 重映射和原生资产不混淆；未知单位持久化并可重试。 |
| 精度与历史 | 覆盖 0/4/6/8/18 decimals、大整数、无效返回、RPC 不可读、资产映射/精度变化及跨单位聚合；至少包含真实非 18 位链上样本，合成数据只验证分支。 |
| A1 不变项 | 相同冻结输入下，操作集合、次数、地址集合保持一致；纯精度修复的事件原始整数不变；native CFX 明细和单独汇总一致。 |
| 数据库验收 | 使用与部署一致的 MySQL 8 环境；空库迁移、旧结构升级、NULL/唯一键/并发语义、重建两遍、崩溃恢复、备份恢复均通过。新增 NULL 不能靠填假地址完成降级。 |
| 汇总与接口 | 按 UTC 日期/方向/资产/单位对账；增量汇总＝从事实重算结果＝同范围 MCP 结果。未验收金额在四个工具及比较期中均受控。 |
| 完整性 | 独立 E/O/Q/X 集合对账覆盖整个声明范围，不只是抽样或总数相等；差异和不可访问区间公开。 |

实施时运行 `go test ./...`、`go build ./...`，并补充真实 MySQL 集成测试入口。现有 `go-sqlmock` 测试和读取 SQL 文本的迁移测试不能替代真实 MySQL 验收。链上金额样本按资产、方向、方法、版本和边界分层选择；抽样证明转换语义，独立全范围事件核对证明采集覆盖。

最终交付物：修复代码与可评审提交、迁移与重建工具、固定回归样本、73 条逐项结果、A1 受影响清单、独立事件差异报告、MySQL 恢复与对账报告、可发布范围及剩余缺口。同步更新 `SPEC.md`、`docs/METRICS.md`、`docs/MCP_TOOLS.md`、两份协议文档和运行手册。

## 9. 当前未解决事项与状态

- 当前生产缺口总量、全部历史部署与块内版本边界，尚未重新核实。
- 历史日志与状态的全范围可访问性、实际重建成本、非 18 位 CrossSpace 受影响清单，等待批准后预检及 T4/T6 核实。
- 多操作/间接调用的全历史分布及不能解析的数量，等待重建和独立核对；不能由 73 条样本推广。
- 同编码两笔付款是否属于同一业务订单不阻塞 A0；只要本地完成操作独立，分别计数。

当前仅完成计划 v0.2 和本地代码核对；73 条归档样本离线验证完成于 2026-11-25。未修改 Go/SQL 实现，未执行生产回填、真实 MySQL 验收、提交、推送或发布，也未改变现行 SPEC。等待用户批准第 7 节计划后，从只读预检与 T1 开始。
