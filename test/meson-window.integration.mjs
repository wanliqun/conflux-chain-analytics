import assert from 'node:assert/strict';
import {buildApp} from '../dist/src/app.js';
import {createDatabasePool} from '../dist/src/database.js';
import {MesonAnalyticsService} from '../dist/src/meson/service.js';
import {MESON_COMPLETION_TOPICS, MESON_ESPACE_MAINNET_PROXY} from '../dist/src/meson/decoder.js';
import {ERC20_TRANSFER, POD, USDT0} from '../dist/src/meson/window.js';

const [from, to, ...extra] = process.argv.slice(2);
const start = Date.parse(from), end = Date.parse(to);
assert.ok(!extra.length && start < end && Math.floor(start / 86400000) === Math.floor((end - 1) / 86400000));
for (const value of [from, to]) assert.equal(new Date(value).toISOString().replace('.000Z', 'Z'), value);
assert.ok(start % 1000 === 0 && end % 1000 === 0);
const pool = createDatabasePool('cca-meson-window-check');
const app = buildApp(() => pool.query('SELECT 1'), {meson: new MesonAnalyticsService(pool)});
try {
  const {rows: [role]} = await pool.query('SELECT current_user');
  assert.equal(role.current_user, 'analytics_http');
  const base = await app.listen({host: '127.0.0.1', port: 0});
  let total = 0;
  for (const asset of [POD, USDT0]) {
    const path = asset === POD ? 'meson/summary' : 'meson/assets/summary';
    const params = new URLSearchParams({from, to});
    if (asset === USDT0) params.set('asset', asset);
    const response = await fetch(`${base}/v1/cross-chain/${path}?${params}`);
    assert.equal(response.status, 200);
    const result = await response.json();
    assert.equal(result.status, 'complete');
    assert.equal(result.asset.address, asset);
    assert.deepEqual(result.quality.resolution, {unresolvedAssetCount: '0', unresolvedAmountCount: '0'});
    assert.equal(result.daily.length, 1);
    assert.equal(result.daily[0].day, from.slice(0, 10));
    const {rows} = await pool.query(`SELECT document FROM analytics.meson_event
      WHERE asset=$1 AND event_time >= $2 AND event_time < $3`, [asset, start / 1000, end / 1000]);
    total += rows.length;
    assert.equal(rows.length, rows.filter(({document}) => Object.values(MESON_COMPLETION_TOPICS).includes(document.raw.topics[0])).length);
    const recipients = new Set(), payers = new Set();
    for (const direction of ['inbound', 'outbound']) {
      const inbound = direction === 'inbound';
      const topic = inbound ? MESON_COMPLETION_TOPICS.SwapReleased : MESON_COMPLETION_TOPICS.SwapExecuted;
      const operations = rows.filter(({document}) => document.raw.topics[0] === topic);
      let gross = 0n;
      for (const {document: {raw, evidence}} of operations) {
        assert.equal(raw.address, MESON_ESPACE_MAINNET_PROXY);
        assert.equal(evidence.registry, asset);
        assert.equal(evidence.decimals, 6);
        assert.equal(evidence.receipt.status, '0x1');
        assert.equal(evidence.receipt.blockHash, raw.blockHash);
        assert.equal(evidence.receipt.transactionHash, raw.transactionHash);
        gross += (BigInt(raw.topics[1]) >> 208n) & 0xffffffffffn;
        const flows = evidence.receipt.logs.filter(log => log.address === asset && log.topics[0] === ERC20_TRANSFER &&
          !log.removed && log.topics.length === 3 && log.topics[inbound ? 1 : 2].slice(-40) === MESON_ESPACE_MAINNET_PROXY.slice(2));
        assert.equal(flows.length, 1);
        assert.equal(BigInt(flows[0].logIndex).toString(), evidence.transferIndex);
        (inbound ? recipients : payers).add(flows[0].topics[inbound ? 2 : 1].slice(-40));
      }
      for (const metric of [result.metrics.find(item => item.direction === direction), result.daily[0][direction]]) {
        assert.equal(metric.count, String(operations.length));
        assert.equal(metric.encodedGross.raw, String(gross));
        assert.equal(metric.encodedGross.decimals, 6);
      }
    }
    assert.deepEqual(result.users, {recipients: String(recipients.size), payers: String(payers.size),
      participants: String(new Set([...recipients, ...payers]).size), unknownRecipientOperations: '0', unknownPayerOperations: '0'});
    console.log(JSON.stringify({asset, operations: rows.length, users: result.users, daily: result.daily}));
  }
  assert.ok(total > 0, 'empty Meson window does not verify nonzero activity');
} finally {
  await app.close();
  await pool.end();
}
