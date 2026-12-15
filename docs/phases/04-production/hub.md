# Hub 交接 · C2

从目标实例 `GET /openapi.json` 导入 OpenAPI 3.0.3 的六个 GET。以 operationId 映射只读工具，不维护第二份 schema。服务本身无鉴权，仅允许 Hub 通过受控内网或已鉴权代理访问；地址由部署者指定，不接受用户提供的上游 URL。接入方负责工具注册和鉴权。以下在本机回环示例上运行，生产地址待定。

```bash
base=http://127.0.0.1:3000
curl -fsS "$base/readyz"
curl -fsS "$base/openapi.json"
window='from=2026-12-03T00:00:00Z&to=2026-12-10T00:00:00Z'
curl -fsS "$base/v1/cross-space/cfx/summary?$window"
curl -fsS "$base/v1/cross-space/tokens/summary?$window"
curl -fsS "$base/v1/cross-space/users/summary?$window"
curl -fsS "$base/v1/cross-chain/meson/summary?$window"
curl -fsS "$base/v1/cross-chain/meson/assets/summary?$window&asset=0xaf37e8b6c9ed7f6318979f56fc287d76c30847ff"
curl -fsS "$base/v1/cross-chain/usdt0/summary?$window"
```

`from` 含、`to` 不含，传 UTC 整秒，最长 30 天。`asset` 是 eSpace 合约地址，示例选 USDT0，不传符号。金额与计数保留原始字符串，精度按响应解释。

|工具路径片段|回答什么|避免误读|
|---|---|---|
|cross-space/cfx|正值 Call 与 Withdraw，净入 eSpace 为前者减后者|不计 Create|
|cross-space/tokens|按资产的双向流量及净额|不跨资产求和|
|cross-space/users|分项和共同覆盖下的去重地址|读 `combined.status`，不能相加或当作人数|
|cross-chain/meson|PoD 本地完成次数及金额|不是所有资产汇总|
|cross-chain/meson/assets|单资产 Release 入、Execute 出及地址和日趋势|`encodedGross` 是编码毛额，不是实收|
|cross-chain/usdt0|按路线方向的本地 OFT 金额|本阶段限已核验 Plasma 方向，不证明远端到账|

200 仍须读状态及各分项、路线的有效区间和缺口。`complete` 才能回答整窗；`partial` 同时展示缺口和实际统计区间；`unavailable` 保留 null，不能填零。400 修改参数，5xx 报查询失败，不转为无活动。不要将跨链和跨空间流量相加或推断资金路径。

交接检查：按[固定回归结果](../03-delivery/acceptance.md)对比同一证据版本，不要求新实例复现旧库数字。示例窗不保证六路均完整。接入后由 Hub 对照直连 HTTP 核对同窗金额、地址去重、缺口及错误透传；尚未在目标环境执行。
