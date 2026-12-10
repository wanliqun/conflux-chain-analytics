# Iteration 05 · Vertical Slice Acceptance Design

## 独立枚举与边界

首发核验使用 epoch `162118060–162118161`，对应 `[2026-12-08T07:56:01Z, 2026-12-08T08:00:49Z)`。以 Core mainnet chain ID `1029`、创世哈希及 finalized 数值上界确认网络。取首尾边界 pivot 和各自直接前驱，核对父哈希与 `previous.timestamp < target <= at.timestamp`。在已确认 pivot 时间单调的前提下，这四个相邻锚点证明该固定窗口的两次 lower bound，包含相同时间戳处理。

内部 Core Endpoint 的访问和该段历史留存已实测。用户已确认相关 RPC 直接读取独立节点。基础方法为 `cfx_getStatus`、`cfx_clientVersion`、`cfx_epochNumber`、`cfx_getBlockByEpochNumber`、`cfx_getLogs` 和 `cfx_getTransactionReceipt`，缺少物理块时间时补 `cfx_getBlockByHash`。分段 `getLogs` 每段至多 16 个 epoch，要求返回完整结果或显式错误。若节点限制导致截断，按受影响范围改用已实测可用的 `cfx_getEpochReceipts`。本轮额外在两端 epoch 用该方法复算块内日志位置。[权限与独立性状态](core-reconciliation.md#来源独立性与验收状态)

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

5. I05-T02 在首发核验后的隔离数据库上推进连续范围。使用 [I03 恢复用例](../03-cfx-indexing/plan.md#i03-t04-验证) 比较故障注入与完整扫描，核对 HTTP 在新增核验前后的覆盖和统计变化。保留验收证据后清理隔离环境。

## 复跑增量与恢复

先按上文在两个隔离 Compose project 恢复固定快照，分别使用回环端口 `19382`、`19383`。用同一个固定 `review.json` 执行只读 `prepare`。登记前确认审批仍适用于隔离库及精确 Data Version。真实 HTTP 拟合从容器内访问 `http:3000`。以下命令在仓库根目录以 `set -e` 执行。示例的 project 名称为 `cca-i05-recovery`、`cca-i05-clean`，`evidence` 为可读的宿主机临时路径。`before-review.json`、`registered.json` 由上文的固定窗步骤生成。

```sh
docker build --target build -t cca-phase1-acceptance .
cp "$iteration/core-reconciliation.json" "$iteration/core-rpc.json.gz" "$evidence/"
docker run --rm --network cca-i05-recovery_default -v "$evidence:/evidence:ro" \
  cca-phase1-acceptance node test/accept-cfx-phase1-http.mjs /evidence > "$evidence/fixed-http.json"
docker run --rm --network cca-i05-recovery_default cca-phase1-acceptance \
  node test/accept-cfx-phase1-increment.mjs recover > "$evidence/recovered.json"
docker run --rm --network cca-i05-clean_default cca-phase1-acceptance \
  node test/accept-cfx-phase1-increment.mjs clean > "$evidence/clean.json"
jq -S '.db' "$evidence/recovered.json" > "$evidence/recovered-db.json"
jq -S '.db' "$evidence/clean.json" > "$evidence/clean-db.json"
cmp "$evidence/recovered-db.json" "$evidence/clean-db.json"
jq '.adjacent' "$evidence/recovered.json" > "$evidence/adjacent.json"
```

每个进程只允许固定范围、最多 16 次公共 RPC。两条扫描路径顺序执行。脚本在到达目标 Checkpoint 后停止 Indexer，用测试预加载器控制断点及注入断源，并保存实际请求和退出状态。另用 `TMPDIR=/private/tmp bash test/verify-cfx-indexer.sh` 补跑事务内中断与幂等重扫。只重放独立核验证据时，可直接从压缩归档提取 `.recovered.adjacent`，避免任何在线请求。

```sh
python3 "$iteration/reconcile.py" --rpc-capture "$iteration/increment-core-rpc.json.gz" \
  --window 162118162 162118193 1796716849 1796716948 --snapshot "$evidence/adjacent.json" \
  > "$evidence/increment-core-reconciliation.json"
cmp "$iteration/increment-core-reconciliation.json" "$evidence/increment-core-reconciliation.json"
jq '.review' "$evidence/increment-core-reconciliation.json" > "$evidence/increment-review.json"
```

在线复跑独立对账用 `--fullnode --trace "$evidence/increment-core-rpc.json"` 替换 `--rpc-capture`，并注入获授权的 `CCA_INDEPENDENT_CORE_ENDPOINT`。三个分离的检查分别为比较缺失、多出、重复和载荷，核对四个 UTC 边界锚点，再对本地快照执行 `prepare`。在两库都用只读角色核对版本后，按当次授权的版本与真实证据引用登记。下面是恢复库的示例，干净库只需替换 project 与端口。

```sh
export CCA_HTTP_PORT=19382
version=c5cc8558248a9e621f6ec817777386a21a9f5a72551b1b8b3b5e53bcdf37c50f
docker compose -p cca-i05-recovery run --rm -T --no-deps \
  -e DATABASE_URL=postgres://analytics_http:local_http@postgres:5432/analytics \
  -v "$evidence/increment-review.json:/tmp/review.json:ro" migrate \
  node dist/src/analytics/review-cfx.js prepare /tmp/review.json > "$evidence/increment-prepared.json"
jq -e --arg version "$version" '.dataVersion == $version and .resolution.unresolved == 0 and (.scans | length == 2)' \
  "$evidence/increment-prepared.json"
docker compose -p cca-i05-recovery run --rm -T --no-deps \
  -v "$evidence/increment-review.json:/tmp/review.json:ro" migrate \
  node dist/src/analytics/review-cfx.js register /tmp/review.json \
  "$version" "${CCA_REVIEW_REFERENCE:?}" > "$evidence/increment-registered.json"
cp "$evidence/recovered.json" "$evidence/increment-run.json"
docker run --rm --network cca-i05-recovery_default -e CCA_HTTP_INCREMENT=1 -v "$evidence:/evidence:ro" \
  cca-phase1-acceptance node test/accept-cfx-phase1-http.mjs /evidence > "$evidence/increment-http.json"
```

导出核验行与结果后，用 `docker compose -p <隔离项目名> down --volumes` 清理对应验收库。核验与故障证据归档见 [Acceptance](acceptance.md)。
