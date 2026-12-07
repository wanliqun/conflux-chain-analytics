# 旧项目迁移资产清单

归档日期为 2026-12-07。旧仓库为 `wanliqun/conflux-mcp-demo`，接收方为 `Conflux-Chain/conflux-chain-analytics`。业务语义与兼容边界见[已通过初评的评估报告](LEGACY_ASSESSMENT.md)，Go 与 TypeScript 对照方法见该报告第 10 节。

**固定 Go 版本为 `6677cb31e5c913da14d6a811b5ff795d80e939bd`。** 可通过此提交取得源码、已跟踪夹具与场景。PR #1 的 head 与此版本相同，合并时间为 2026-11-26T06:31:09Z。本次保存了 PR 的 Validation 原文，以及 12 月 4 日测试日志中可复核的包级结果。隔离验收使用 MySQL 8.0.46，范围为 Meson block 55,217,140–161,801,340 和 CrossSpace Token epoch 38,651,664–161,801,340。[提交](https://github.com/wanliqun/conflux-mcp-demo/commit/6677cb31e5c913da14d6a811b5ff795d80e939bd) · [PR #1](https://github.com/wanliqun/conflux-mcp-demo/pull/1) · [验收记录副本](docs/research/GO_REFERENCE_VALIDATION.md)

## 新项目架构决策：服务协议与业务逻辑解耦

2026-12-07 确认，适用于 `Conflux-Chain/conflux-chain-analytics`。本节记录迁移时作出的新项目决策。旧 Go 实现及其验收仍以本清单所列固定提交为准。

**长期架构原则。** Conflux Chain Analytics 是独立、协议无关的链上数据索引与分析服务。统计口径和计算逻辑由 Analytics Service 统一实现，该层不依赖 HTTP 框架或 MCP SDK。Interface 层负责协议适配，将请求转换为服务调用，并将结果转换为协议响应。今后如有实际需求，MCP Server、CLI 或其他接口可调用同一 Analytics Service，复用已有统计逻辑。

**Q4 交付决策。** 首期提供 HTTP API，以 OpenAPI 描述接口，通过 Conflux MCP Hub 已有的 OpenAPI 接入机制对接。评审时考虑了以下两种方案。

| 候选方案 | 决策依据与结果 |
|---|---|
| 原生 MCP Server 接入 Hub | Hub 需要额外开发原生 MCP 上游集成，两个项目须协调开发和交付。首期暂缓，后续按实际需求重新评估。 |
| HTTP API + OpenAPI 接入 Hub | 已采用。复用 Hub 现有机制，减少跨项目依赖和协调成本，降低 Q4 交付风险。 |

首期只实现所需的 HTTP 协议适配，不建设通用协议适配框架。业务独立性由 Analytics Service 的职责和依赖边界保证。具体框架选型留待后续设计。

## 交接件

本机仓库外的交付目录为 `~/Downloads/conflux-legacy-research-2026-12-07/`。目录含本清单、两个压缩包及 `SHA256SUMS`。接收方可以直接取包，按下面的摘要验收。远端共享存储地址尚未登记。保持包名和摘要随档案流转，即可在授权存储变更时定位同一份内容。

| 文件 | SHA-256 | 内容与获取方式 |
|---|---|---|
| `legacy-inputs.tar.gz` | `855fdf4ecf31d1a8677661f9072788f17998662922b36ba31c2e2c9de2bc05f2` | 44 个文件，新项目优先接收。13 份研究／验收文档、6 个证据索引或复算文件、25 个来自固定提交的规范、夹具及场景文件。 |
| `meson-evidence-2026-11-23.tar.gz` | `90fed115d6347097650d35185982e734e2dd256659e0116b08afd13e94b9941c` | 39 个文件，需要逐笔复核时另取。保持 11 月 23 日证据包原目录和全部字节。与小包重合的 6 个成员按同一哈希校验。 |

两个包均按旧仓库相对路径存放。研究资料相互引用时可沿用相对路径。评估报告中的 Go、SQL 和运维实现链接对应固定提交；只拿小包时可在该提交的 GitHub 树中按原路径查阅。校验完整归档可在交付目录执行：

```sh
shasum -a 256 -c SHA256SUMS
mkdir -p legacy-review
tar -xzf legacy-inputs.tar.gz -C legacy-review
tar -xzf meson-evidence-2026-11-23.tar.gz -C legacy-review
(cd legacy-review/docs/research/meson-2026-11-23 && shasum -a 256 -c SHA256SUMS)
```

## A. 应纳入 Git 的资产

下表路径以旧仓库为根。原先只在工作区的资料按现有路径暂存，供独立审查。版本标签沿用原作者日期；SHA-256 固定此次交付字节。`MIGRATION_MANIFEST.md` 自身的摘要另存于交付目录的校验文件，避免循环引用。

| 路径 | 来源、用途及适用范围 | SHA-256 |
|---|---|---|
| [LEGACY_ASSESSMENT.md](LEGACY_ASSESSMENT.md) | 12-04 初评通过的综合评估；从这里进入，不把草案当成验收。 | `c7e24a6e26e2314f93c536e67fafb97cefb7b6b140891c140e89691809255d27` |
| [docs/PROJECT_BRIEF_FOR_PRODUCT_EXPLORATION.md](docs/PROJECT_BRIEF_FOR_PRODUCT_EXPLORATION.md) | 11-20 产品问题与受众假设；用于需求溯源。 | `a5b07c4b4179701c15b905d4a66fc4da27c952a560dd406d61fadbe1159d98b9` |
| [docs/ANALYTICS_EXPANSION_RESEARCH.md](docs/ANALYTICS_EXPANSION_RESEARCH.md) | 11-19 扩展指标与数据依赖研究；候选场景。 | `7f36c650fb011311c55db24a7c9c84227644c7d4ee210b9b6735607d97079f9a` |
| [docs/TEAM_DISCUSSION.md](docs/TEAM_DISCUSSION.md) | v0.2 早期讨论；供查提议和后来取舍。 | `ff34115d90cb3651afb4ea47d9f8633328e779f09fb8daf8ba96845db7180a42` |
| [docs/Conflux_链上分析_组内评审稿_v0.4.md](docs/Conflux_链上分析_组内评审稿_v0.4.md) | v0.4 旧 Q4 范围草案。 | `1509f553783e05024f867ee3ee590701588a03c75a993cea61a66c7347115bcc` |
| [docs/Conflux_链上分析_组内评审稿_v0.5.md](docs/Conflux_链上分析_组内评审稿_v0.5.md) | v0.5 评审过渡稿；保留修订顺序。 | `9c96175b814de0f580753e423403ff2ff75224df2cc8126031221f323ef654e9` |
| [docs/Conflux_链上分析_组内评审稿_v0.6.md](docs/Conflux_链上分析_组内评审稿_v0.6.md) | v0.6 11-24 的已确认事项与范围边界。 | `a0d83fa2acfffd74297154afea9a2aaa120cb708f7ce91f23b4eb684c96edba8` |
| [docs/ANALYTICS_DEVELOPMENT_PLAN.md](docs/ANALYTICS_DEVELOPMENT_PLAN.md) | v0.5，11-26 更新；指标路线与历史决定。 | `6bc6fe4c963b411abd4a3aeab309cd942eb474f5882e7b321ce9da675f3b1805` |
| [docs/A0_A1_REPAIR_PLAN.md](docs/A0_A1_REPAIR_PLAN.md) | v0.2，基于 30937b5 的修复计划；实际验收另见 PR。 | `f359730f1b131dc4ba86a35cfd234c9bdb94e3aa578eecae76f350cce2ee95ef` |
| [docs/MESON_RESEARCH_REVIEW.md](docs/MESON_RESEARCH_REVIEW.md) | 11-23 问题、证据、假设与讨论选项。 | `e8433730125ac1465a229d6fbdd183cf2f4b95a70a0513ba7dfcd10429ed6705` |
| [docs/MESON_INDEPENDENT_REVIEW_BRIEF.md](docs/MESON_INDEPENDENT_REVIEW_BRIEF.md) | 11-23 交给独立评审人的问题和样本，调查基线 30937b5。 | `43d1e4944e1eebc4e83f4f711d74b67f9bca8d5ba47a42b11233042b71cbd47c` |
| [docs/MESON_INDEPENDENT_REVIEW_CONCLUSION.md](docs/MESON_INDEPENDENT_REVIEW_CONCLUSION.md) | 11-23 独立评审意见；以随后采用的计划和实现核对。 | `8db02270e17689fbc76c34c25d52991b99ef6b57e8a35d5ba2527184dd4a0659` |
| [docs/research/GO_REFERENCE_VALIDATION.md](docs/research/GO_REFERENCE_VALIDATION.md) | 12-07 提取 PR #1 的 Validation 原文及 12-04 已有测试日志的逐包摘要。 | `90ab57acfc6bcebb7bac7a354243fa1c567cc9656246e1772e36e081a2b692d7` |
| [docs/research/meson-2026-11-23/README.md](docs/research/meson-2026-11-23/README.md) | 原始归档索引、来源、时间和取证边界。 | `c7d3617fdb2a2f7d39ccd9bf062839b333552f5e622d5dccd29339886f65109f` |
| [docs/research/meson-2026-11-23/SHA256SUMS](docs/research/meson-2026-11-23/SHA256SUMS) | 原包 38 个成员的 SHA-256，包括原始输入及离线脚本。 | `60c0b7088bb6c4dfe23511c5b57eebd03c49ad1b5a9babb3697b864f534c704c` |
| [docs/research/meson-2026-11-23/provenance.json](docs/research/meson-2026-11-23/provenance.json) | 跳过日志来源及原始哈希、去重键和时间范围。 | `d2dac71509e48e6b7d6f1ce65be4c32f59b3f319afc1b5123c44d852eee6a2f3` |
| [docs/research/meson-2026-11-23/summary.json](docs/research/meson-2026-11-23/summary.json) | 73 例汇总结论及交易反例；离线验证脚本的预期输出。 | `edaa83c8b9c4f72037e583a8e18332e2ab062d4c72c4b49d4cc731b5872863a4` |
| [docs/research/meson-2026-11-23/verify_snapshot.py](docs/research/meson-2026-11-23/verify_snapshot.py) | 离线断言；依赖完整原始包。 | `e5e1846520ae1fc19650cf89f3f9a97cf13abe4ec4f80d94313be35b400248c7` |
| [docs/research/meson-2026-11-23/probe_snapshot.py](docs/research/meson-2026-11-23/probe_snapshot.py) | 从原始响应生成逐笔分析；归档回放使用默认离线模式。 | `4d2fcf8bf03e246074cd2124f1692bf8cb67e93b278b05da0909837ca2fd8fda` |

`MESON_INDEPENDENT_REVIEW_BRIEF.md` 的归档版将一处本机绝对目录改为旧仓库标识；原文件 SHA-256 为 `ca4369f5bcc3534374bb0c2037221346aa8bb32edf9a64832e94ffe30cd3ff03`。保留 v0.2、v0.4、v0.5 等早期讨论材料用于追溯取舍；产品决策优先引用 v0.6、后续开发计划与最终验收。

**已在 Git 的复用材料。** 下列 25 个文件按固定提交导出，归档中保持原内容。引用采用“仓库＋完整提交＋路径”，无需将旧服务实现引入新项目。目录树对象可用 `git ls-tree` 核对。

| 固定提交路径 | 数量 | 用途及限制 |
|---|---:|---|
| `SPEC.md`、`docs/USE_CASES.md`、`docs/METRICS.md`、`docs/MCP_TOOLS.md`、`docs/protocols/{crossspace,meson}.md` | 6 | 原始规范、场景、指标和协议发现。旧 MCP 契约仅作输入输出参照，修订的口径依评估报告 §4–5 |
| `testdata/crossspace/` | 10 | 树 `46c4d62ac1516f7abd0db721f6e8e9b48975679e`。双向 CFX／Token 原始与 expected 文件、六位精度输入和来源说明；测试实际断言见评估 §6 |
| `testdata/meson/` | 6 | 树 `ceeaf4a5f2067a4e296ef557bae2f8ab2281056a`。普通入／出各一组 raw／expected，`compact/events.jsonl` 的 73 个向量和 README。与原始审计日志的观察层级不同 |
| `tests/scenarios/` | 3 | 树 `17810fc48f611e36852223e71e8f12b4a473ec0b`。U01–U14 场景和验收说明，作为用例目录 |

独立枚举脚本 `scripts/reconcile_meson.py`、`docs/BRIDGE_REBUILD.md`、`docs/WITHDRAW_BACKFILL.md` 及源码测试继续按固定提交引用。重建或解释历史差异时可单独调阅。[固定版本文件树](https://github.com/wanliqun/conflux-mcp-demo/tree/6677cb31e5c913da14d6a811b5ff795d80e939bd)

## B. 独立保存的原始数据与验证产物

| 来源或当前位置 | 版本／标识 | 保存与引用 |
|---|---|---|
| `docs/research/meson-2026-11-23/` 完整目录 | 39 个文件、原始合计 1,413,361 字节；包摘要见上表，38 个成员摘要见其 SHA256SUMS | 已另存为完整证据包。含 214 行 skip journal、73 个去重样本、请求和响应、trace、Explorer 正反对照、ABI、反汇编及派生分析。每个成员的文件名、用途和证据边界见[包内 README](docs/research/meson-2026-11-23/README.md)及[成员摘要](docs/research/meson-2026-11-23/SHA256SUMS)。其中 33 个原始或辅助文件只随完整包交接 |
| 本机 Docker named volume `conflux-bridge-rebuild-1126-data` | 11 月隔离验收的持久卷线索。12-07 只读枚举确认该名称存在；库内状态、字节哈希、是否保留最终状态均未核验 | 保留在原卷。后续如需精确历史 SQL 输出，由保管人在隔离环境确认库、schema、范围与授权记录后单独导出，记录导出哈希。PR 与本清单用于定位，卷名本身不证明内容 |
| 根目录 `conflux_analytics.sql` | 2026-10-08 转储，1,175,398,826 字节，SHA-256 `19a16bea2a85c8bdc08afa8f1efd909235cd1c000aa962de016f26af9903c958` | 原地保留，由旧库保管人按需独立备份。可供研究旧数据形态，早于 A0/A1；两个交接包及暂存区均排除此文件 |
| `/private/tmp/conflux-legacy-assessment-tests-local.jsonl` | 12-04 成功复跑的本机源日志，完整摘要见验收记录副本 | 已提取逐包结果和跳过项。原始 stdout 含执行环境细节，保留原位置，长期引用归档摘要；原始日志尚无独立长期存储地址 |

## C. 无须迁移的材料

| 文件／类别 | 处理及依据 |
|---|---|
| `config/protocols copy.yaml.bak` | 旧配置备份，与固定提交注册表有差异，来源及部署状态未经核实。无业务结论依赖该备份。按旧仓库固定版引用权威配置 |
| `.env`、本机配置、`.DS_Store`、临时缓存与构建二进制 | 排除，原地保留。接收方只需业务证据和固定实现引用 |
| `/private/tmp/conflux-legacy-assessment-tests.jsonl`、`/private/tmp/conflux-legacy-assessment-cache/` | 分别为 12-04 回环端口受限时的失败日志和 Go 缓存。环境限制及随后复跑结果已记录 |
| 同一夹具的重复拷贝、再解压目录、旧 Go 可执行文件、运行时交易缓存 | 可按固定 SHA、已保存的原始证据和相对路径重新定位。交接件只保留一份固定版本夹具及有来源的研究原包 |

## D. 缺失、未留存及恢复边界

| 历史证据 | 核对结果及可引用的替代材料 |
|---|---|
| 独立枚举的分段报告 | 历史路径 `/tmp/bridge-independent-meson-conflux.jsonl`、`/tmp/bridge-independent-cross_space.jsonl` 已无文件。本次可引用 PR #1 汇总和固定版本枚举脚本，无法交付原始分段字节或其哈希 |
| 单位与恢复演练的逐项原件 | `/tmp/bridge-full-meson-unit-evidence.json`、`/tmp/bridge-asset-decimals-evidence.json`、`/tmp/bridge-recovery-b-resumed.log` 等原路径缺失。历史临时 SQL 备份 `/tmp/conflux-bridge-rebuild-checkpoint.sql.gz` 亦未找到。现有卷是可能的事实数据来源；即使恢复数据，也无法据此还原原日志字节 |
| 外部查询时的完整上下文 | 11-23 研究只保留部分 Explorer 响应正文和合约源码查询结果，未留全套 HTTP 头、全部原请求或精确交易前状态。范围以原包 README 为准。对未留存字段无法从现有归档还原 |
| 全部 U01–U14 的同一真实库逐场景响应、生产性能基线、生产切换证明 | 本次检查的旧仓库与历史验收记录均未提供这些成套材料；是否曾在别处生成未知。可交接场景规格、隔离验收摘要和指定样例。后续实测应作为新证据单独编号 |

本清单记录可核实的文件、既有验收结果及其边界。12-07 的校验范围为归档、来源与内容一致性；全历史索引、生产数据复核与新实现验收仍以各自的实际运行记录为准。
