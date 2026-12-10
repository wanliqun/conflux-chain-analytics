# Iteration 05 · Vertical Slice Acceptance Design

## 独立枚举与边界

首发核验使用 epoch `162118060–162118161`，对应 `[2026-12-08T07:56:01Z, 2026-12-08T08:00:49Z)`。以 Core mainnet chain ID `1029`、创世哈希及 finalized 数值上界确认网络。取首尾边界 pivot 和各自直接前驱，核对父哈希与 `previous.timestamp < target <= at.timestamp`。在已确认 pivot 时间单调的前提下，这四个相邻锚点证明该固定窗口的两次 lower bound，包含相同时间戳处理。

内部 Core Endpoint 的访问和该段历史留存已实测。发布核验要求与 Confura 独立的后端。基础方法为 `cfx_getStatus`、`cfx_clientVersion`、`cfx_epochNumber`、`cfx_getBlockByEpochNumber`、`cfx_getLogs` 和 `cfx_getTransactionReceipt`，缺少物理块时间时补 `cfx_getBlockByHash`。分段 `getLogs` 每段至多 16 个 epoch，要求返回完整结果或显式错误。若节点限制导致截断，按受影响范围改用已实测可用的 `cfx_getEpochReceipts`。本轮额外在两端 epoch 用该方法复算块内日志位置。[权限与独立性状态](core-reconciliation.md#来源独立性与验收状态)

按 CrossSpaceCall 地址枚举全部日志，逐 `(blockHash, logIndex)` 对齐发出者、原始 topics/data、交易身份、交易内位置和物理时间。独立脚本用协议签名重算 topic、严格解码并复核正金额交易回执，用独立 pivot 时钟和任意精度整数复算方向、金额、次数和 UTC 日。允许已记录的地址格式和 `transactionIndex` 差异。记录差异的实际原因，未知或核心载荷差异须处理后才能登记核验。[I01-T04](../../../../research/crossspace-cfx/i01-t04.md) · [UTC 决策](../../../../decisions.md#utc-coverage-与-confura-开发基线)

## 执行顺序

1. 使用候选 TS 提交在隔离环境复跑已有真主网索引验收。脚本会从正式 Indexer 导出 `fixed.db`，包含固定范围内的原始事件、事实与 Checkpoint。其公共 Confura 结果用于采集候选。生产 Confura 部署和分页契约另行复验。

   ```sh
   evidence=$(mktemp -d /private/tmp/cca-i05-release.XXXXXX)
   TMPDIR=/private/tmp bash test/verify-cfx-mainnet.sh > "$evidence/mainnet.json"
   jq '.fixed.db' "$evidence/mainnet.json" > "$evidence/snapshot.json"
   ```

2. 将已授权端点注入 `CCA_INDEPENDENT_CORE_ENDPOINT`。本地仓库的 `.env.i05-fullnodes` 已记录地址，可用 `set -a` 和 `source .env.i05-fullnodes` 导入，再执行 `set +a`。Python 需要系统信任链。本次 macOS Python 3.7 使用 `SSL_CERT_FILE=/etc/ssl/cert.pem`。`--trace` 保存逐请求证据，最多 32 次请求，每次传输超时 8 秒。复核双方日志和事实差异，并请节点负责人确认实际查询路径。若窗口、节点或历史可用性有变化，保存失败证据并更新该次验收条件。

   ```sh
   iteration=docs/phases/01-foundation-vertical-slice/iterations/05-vertical-slice-acceptance
   python3 "$iteration/reconcile.py" --fullnode --with-epoch-receipts --snapshot "$evidence/snapshot.json" \
     --trace "$evidence/fullnode-rpc.json" > "$evidence/reconciliation.json"
   jq -e '.review' "$evidence/reconciliation.json" > "$evidence/review.json"
   shasum -a 256 "$evidence"/*.json
   ```

3. 在新的隔离 Compose 数据库中恢复已比较的候选快照。让只读 HTTP 运行并确认同窗 `unavailable`。以 HTTP 数据库身份 `prepare` 获取 `dataVersion`。人工复核独立结果、范围和版本后，由授权数据库所有者以同一输入执行 `register`。下列连接名称和密码为本地 Compose 测试账号，真实环境通过受控配置注入。

   ```sh
   export CCA_HTTP_PORT=19382 CCA_CONFURA_ENDPOINT='' CCA_CFX_START_EPOCH=''
   docker compose -p cca-i05-review build migrate
   docker compose -p cca-i05-review up --wait http
   snapshot_b64=$(jq -c . "$evidence/snapshot.json" | base64 | tr -d '\n')
   docker compose -p cca-i05-review exec -T -e PGPASSWORD=local_migrator postgres \
     psql -X -v ON_ERROR_STOP=1 -v snapshot_b64="$snapshot_b64" \
     -h 127.0.0.1 -U analytics_migrator -d analytics <<'SQL'
   BEGIN;
   SELECT convert_from(decode(:'snapshot_b64', 'base64'), 'UTF8') AS snapshot \gset
   INSERT INTO analytics.cfx_checkpoint SELECT * FROM jsonb_populate_recordset(NULL::analytics.cfx_checkpoint, :'snapshot'::jsonb -> 'checkpoints');
   INSERT INTO analytics.cfx_raw_event SELECT * FROM jsonb_populate_recordset(NULL::analytics.cfx_raw_event, :'snapshot'::jsonb -> 'raw');
   INSERT INTO analytics.cfx_fact SELECT * FROM jsonb_populate_recordset(NULL::analytics.cfx_fact, :'snapshot'::jsonb -> 'facts');
   COMMIT;
   SQL
   url='http://127.0.0.1:19382/v1/cross-space/cfx/summary?from=2026-12-08T07:56:01Z&to=2026-12-08T08:00:49Z'
   curl -fsS "$url" > "$evidence/before-review.json"
   jq -e '.status == "unavailable" and .metrics == null' "$evidence/before-review.json"
   docker compose -p cca-i05-review run --rm -T --no-deps \
     -e DATABASE_URL=postgres://analytics_http:local_http@postgres:5432/analytics \
     -v "$evidence/review.json:/tmp/review.json:ro" migrate \
     node dist/src/analytics/review-cfx.js prepare /tmp/review.json > "$evidence/prepared.json"
   ```

4. 在独立对账人工复核完成后，将实际批准的版本和证据引用提供给登记命令。登记后请求同窗，从响应的交易哈希、物理块及日志位置追溯独立 RPC 归档中的真实 Core 回执。保存 HTTP 响应、OpenAPI、核验引用和实测差异。

   ```sh
   docker compose -p cca-i05-review run --rm -T --no-deps \
     -v "$evidence/review.json:/tmp/review.json:ro" migrate \
     node dist/src/analytics/review-cfx.js register /tmp/review.json \
     "${CCA_APPROVED_DATA_VERSION:?}" "${CCA_REVIEW_REFERENCE:?}" > "$evidence/registered.json"
   curl -fsS "$url" > "$evidence/after-review.json"
   curl -fsS http://127.0.0.1:19382/openapi.json > "$evidence/openapi.json"
   jq -e '.status == "complete" and .metrics.coreToEspace.amount.raw == "50000000000000000000"
     and .metrics.espaceToCore.amount.raw == "599999580000000000000"
     and .metrics.netToEspace.raw == "-549999580000000000000"
     and .metrics.coreToEspace.count == "1" and .metrics.espaceToCore.count == "1"
     and (.daily | length == 1) and .daily[0].day == "2026-12-08"
     and (.samples | length == 2)' "$evidence/after-review.json"
   ```

5. I05-T02 获得首发证据后，在可复用数据库上推进连续范围。使用 [I03 恢复用例](../03-cfx-indexing/plan.md#i03-t04-验证) 比较故障注入与完整扫描，核对 HTTP 在新增核验前后的覆盖和统计变化。保留验收证据后清理隔离环境。
