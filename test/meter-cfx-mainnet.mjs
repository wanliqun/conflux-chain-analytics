// Preloaded only by the acceptance harness. Forward the Indexer's JSON-RPC requests as sent.
import { setTimeout as delay } from 'node:timers/promises';
import assert from 'node:assert/strict';

const endpoint = new URL(process.env.CCA_CONFURA_ENDPOINT).href;
assert.equal(endpoint, 'https://main.confluxrpc.com/');
const first = BigInt(process.env.ACCEPT_CFX_FIRST);
const last = BigInt(process.env.ACCEPT_CFX_LAST);
const cap = Number(process.env.ACCEPT_CFX_REQUESTS);
const upstream = globalThis.fetch;
let attempts = 0;
let statusRead = false;
const fault = process.env.ACCEPT_CFX_FAULT;
let scans = 0;

async function hold(signal) {
  await delay(60_000, undefined, { signal });
  throw new Error('acceptance RPC hold timed out');
}

globalThis.fetch = async (input, init) => {
  assert.equal(new URL(input).href, endpoint);
  const request = JSON.parse(init.body);
  const { method, params } = request;
  if (method === 'cfx_getStatus' && statusRead) {
    // The Indexer continues polling by design. Let the harness stop it at the committed batch boundary.
    await delay(60_000, undefined, { signal: init.signal });
    throw new Error('acceptance batch already used its status request');
  }
  switch (method) {
    case 'cfx_getStatus':
      assert.deepEqual(params, []);
      break;
    case 'cfx_epochNumber':
      assert.deepEqual(params, ['latest_finalized']);
      break;
    case 'cfx_getBlockByEpochNumber': {
      const epoch = BigInt(params[0]);
      assert.ok(epoch === 0n || (epoch >= first - 1n && epoch <= last));
      assert.equal(params[1], false);
      break;
    }
    case 'cfx_scanLogs': {
      const [page] = params;
      assert.equal(BigInt(page.filter.fromEpoch), first);
      assert.equal(BigInt(page.filter.toEpoch), last);
      assert.equal(page.reverse, false);
      assert.equal(page.filter.address, 'cfx:aaejuaaaaaaaaaaaaaaaaaaaaaaaaaaaa2sn102vjv');
      scans++;
      if (fault === 'outage') {
        process.send({ request, injected: fault });
        throw new TypeError('injected upstream disconnect');
      }
      if (fault === 'after-page' && scans === 2) {
        process.send({ request, injected: fault });
        await hold(init.signal);
      }
      break;
    }
    default:
      throw new Error(`unexpected acceptance RPC ${method}`);
  }
  assert.ok(attempts < cap, 'mainnet Indexer request budget exhausted');
  attempts++;
  const start = performance.now();
  let response;
  try {
    response = await upstream(input, init);
  } catch (error) {
    process.send({request, transportError: error.name, elapsedMs: Math.round(performance.now() - start)});
    throw error;
  }
  const payload = await response.clone().json().catch(() => null);
  if (method === 'cfx_getStatus' && response.ok && payload?.result) statusRead = true;
  process.send({request, httpStatus: response.status, response: payload, elapsedMs: Math.round(performance.now() - start)});
  if (method === 'cfx_scanLogs' && fault === 'before-page' && response.ok && payload?.result?.logs?.length) {
    process.send({ request, injected: fault });
    await hold(init.signal);
  }
  return response;
};
