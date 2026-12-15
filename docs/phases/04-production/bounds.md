# B3 · 校准前定位完整秒边界

仅在[校准预算](coverage.md)另行批准、已确认目标缺段、[统一计量](meter.md)初始化后运行。两次命令串行使用原 `CCA_CALIBRATION_DIRECTORY`。示例是 12 月 14 日 UTC 第一小时，不是执行授权。

```sh
node dist/src/run-calibration-bounds.js core 2026-12-14T00:00:00Z 2026-12-14T01:00:00Z
node dist/src/run-calibration-bounds.js espace 2026-12-14T00:00:00Z 2026-12-14T01:00:00Z
```

Core 复用 finalized pivot 定位，计入 CFX；eSpace 复用链身份检查和区块读取，计入 Meson。定位需要读取目标窗外的搜索锚点和前驱，不采集业务事件。两路都核对边界与前驱的父哈希、时间，返回首个不早于起止时刻的 `first` 和 `endExclusive`、相应哈希。若 `empty` 为 true，没有落入该 UTC 窗口的高度，不运行采集，也不据此登记覆盖。

保留原始输出。若排他锚点 `exclusiveUtc` 超过次日零点，结果只提示缩短窗口，不提供采集高度。Core 两个十进制高度供 CFX、Token 共用；eSpace 两个高度供 Meson、OFT 共用，分别填写[任务参数](meter.md)，不把两条链的高度互换。按已有覆盖扣除有效段，不跨缺口重扫。若未 finalized、锚点冲突或计量暂停，不手工猜高度、不绕过预算。
