# 历史研究资料

Phase 1 原生 CFX 取证包括 [I01-T01 验证输入与版本](crossspace-cfx/i01-t01.md)、[I01-T02 主网分页与冻结窗口](crossspace-cfx/i01-t02.md)、[I01-T03 CrossSpaceCall 完成证据](crossspace-cfx/i01-t03.md)及 [I01-T04 固定窄窗对账](crossspace-cfx/i01-t04.md)。

UTC 时间口径及覆盖推导见 [Core 事件时间与 UTC 覆盖](crossspace-cfx/utc-coverage.md)。

先读[旧项目评估](legacy/LEGACY_ASSESSMENT.md)了解统计口径和修订，再用[迁移清单](legacy/MIGRATION_MANIFEST.md)定位原件、版本和缺口。旧 SPEC、Plan、架构和技术选型只说明当时的实现与取舍。新项目沿用的约束以[已确认决策](../decisions.md)为准。

| 想核对的问题 | 入口 |
|---|---|
| 旧项目针对哪些用户问题，范围怎样演变？ | [产品探索简报](legacy/docs/PROJECT_BRIEF_FOR_PRODUCT_EXPLORATION.md) · [v0.6 组内评审稿](legacy/docs/Conflux_链上分析_组内评审稿_v0.6.md) |
| 如何解释跨空间转移和 Meson 指标？ | [CrossSpace 协议](legacy/docs/protocols/crossspace.md) · [Meson 协议](legacy/docs/protocols/meson.md) · [Meson 独立评审结论](legacy/docs/MESON_INDEPENDENT_REVIEW_CONCLUSION.md) |
| 哪些输入可以回放，旧实现实际验证过什么？ | [CrossSpace 夹具](legacy/testdata/crossspace/README.md) · [Meson 夹具](legacy/testdata/meson/README.md) · [U01–U14 场景](legacy/tests/scenarios/README.md) · [Go 验收记录](legacy/docs/research/GO_REFERENCE_VALIDATION.md) |
| 怎样复核 Meson 单笔交易？ | [证据包索引](legacy/docs/research/meson-2026-11-23/README.md)列有原始输入、派生结果和采集边界。逐笔回放需要完整包。 |

## 取件与校验

`legacy/` 按旧仓库路径保存小包的 44 个成员，另附交付清单与[交付件 SHA-256](legacy/SHA256SUMS)。在交付目录 `~/Downloads/conflux-legacy-research-2026-12-07/` 运行 `shasum -a 256 -c SHA256SUMS` 可校验清单和两个压缩包。共享存储地址待登记。

完整包 `meson-evidence-2026-11-23.tar.gz` 保存在该交付目录。39 个成员中，6 个索引、摘要或脚本亦随小包提供。其余 33 个文件按需从完整包读取。复算步骤见迁移清单。归档内文档保留原始字节；指向旧实现的相对链接可按旧仓库路径在[固定 Go 提交的文件树](https://github.com/wanliqun/conflux-mcp-demo/tree/6677cb31e5c913da14d6a811b5ff795d80e939bd)查阅。

## 证据边界

旧 Go 隔离验收记录覆盖 Meson block 55,217,140–161,801,340 与 CrossSpace Token epoch 38,651,664–161,801,340。单笔快照仅覆盖当时留存的请求和响应。分段枚举报告、部分单位核验与恢复日志已缺失。旧数据库卷只有名称线索，内容未经核验。

交付材料缺少 U01–U14 在同一真实库上的完整响应、生产性能基线和生产切换证明。TypeScript 对照与独立链上复核将在实施后产生新证据。详细来源和缺口见[迁移清单 B、D 节](legacy/MIGRATION_MANIFEST.md)。
