// Run against the local dev chain described in i01-t03.md.
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { join } = require('node:path');
const { Conflux, address } = require('js-conflux-sdk');

const url = 'http://127.0.0.1:19539';
const coreChainId = 62601;
const evmChainId = 62602;
const cfx = new Conflux({ url, networkId: coreChainId });
const contractHex = '0x0888000000000000000000000000000000000006';
const contract = address.encodeCfxAddress(contractHex, coreChainId);
const signatures = {
  Call: 'Call(bytes20,bytes20,uint256,uint256,bytes)',
  Outcome: 'Outcome(bool)',
  Withdraw: 'Withdraw(bytes20,address,uint256,uint256)',
  Create: 'Create(bytes20,bytes20,uint256,uint256,bytes)',
};
const topics = new Map(Object.entries(signatures).map(([name, sig]) =>
  [execFileSync('cast', ['keccak', sig], { encoding: 'utf8' }).trim(), name]));
const calldata = (signature, ...args) =>
  execFileSync('cast', ['calldata', signature, ...args], { encoding: 'utf8' }).trim();

async function rpc(method, params = []) {
  const request = { jsonrpc: '2.0', id: method, method, params };
  const reply = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
    redirect: 'error',
    signal: AbortSignal.timeout(5000),
  });
  const response = await reply.json();
  assert.equal(response.error, undefined, JSON.stringify(response.error));
  return response.result;
}

function eventNames(logs) {
  return logs.map(log => topics.get(log.topics[0]));
}

async function main() {
  const chain = await rpc('cfx_getStatus');
  assert.equal(Number(chain.chainId), coreChainId);
  assert.equal(Number(chain.networkId), coreChainId);
  assert.equal(Number(chain.ethereumSpaceChainId), evmChainId);
  const devKey = process.env.CCA_DEV_GENESIS_KEY;
  assert.match(devKey ?? '', /^0x[0-9a-fA-F]{64}$/, 'Set CCA_DEV_GENESIS_KEY for the isolated test chain');
  const sender = cfx.wallet.addPrivateKey(devKey);
  assert.ok(BigInt(await rpc('cfx_getBalance', [sender.address, 'latest_state'])) > 10n ** 18n);
  const source = join(__dirname, 'i01-t03-dev.sol');
  const artifacts = JSON.parse(execFileSync('solc', [
    '--evm-version', 'paris', '--combined-json', 'bin', source,
  ], { encoding: 'utf8' })).contracts;
  const bytecode = name => '0x' + Object.entries(artifacts)
    .find(([key]) => key.endsWith(':' + name))[1].bin;
  const results = [];

  async function run(name, to, data, value, success, expectedEvents, expectedAmounts) {
    const hash = await cfx.sendTransaction({
      from: sender.address, to, data, value,
      gas: 2_000_000, gasPrice: 1_000_000_000, storageLimit: 32_768,
    });
    let receipt;
    for (let i = 0; i < 80 && !receipt; i++) {
      await new Promise(resolve => setTimeout(resolve, 250));
      receipt = await rpc('cfx_getTransactionReceipt', [hash]);
    }
    assert.ok(receipt, name + ' receipt timeout');
    assert.equal(receipt.outcomeStatus, success ? '0x0' : '0x1', name);
    const logs = await rpc('cfx_getLogs', [{ blockHashes: [receipt.blockHash], address: contract }]);
    const canonical = logs.filter(log => log.transactionHash === hash);
    const isCrossSpace = log => address.simplifyCfxAddress(log.address).toLowerCase() === contract.toLowerCase();
    const payload = log => ({ topics: log.topics, data: log.data });
    const receiptEvents = receipt.logs.filter(isCrossSpace);
    assert.ok(canonical.every(isCrossSpace));
    assert.deepEqual(canonical.map(payload), receiptEvents.map(payload), name);
    assert.deepEqual(eventNames(canonical), expectedEvents, name);
    const amounts = canonical.filter(log => topics.get(log.topics[0]) !== 'Outcome')
      .map(log => BigInt('0x' + log.data.slice(2, 66)).toString());
    assert.deepEqual(amounts, expectedAmounts.map(String), name);
    for (const log of canonical.filter(log => topics.get(log.topics[0]) === 'Outcome')) {
      assert.equal(BigInt(log.data), 1n, name);
    }
    const trace = await rpc('trace_transaction', [hash]);
    assert.ok(Array.isArray(trace) && trace.length > 0, name + ' trace');
    results.push({ name, hash, receipt, canonical, trace });
    return { receipt, canonical };
  }

  const driver = (await run('deploy_driver', undefined, bytecode('CoreDriver'), 0, true, [], [])).receipt.contractCreated;
  const create = await run('create_success', contract, calldata('createEVM(bytes)', bytecode('EvmReceiver')),
    7, true, ['Create', 'Outcome'], [7]);
  // indexed bytes20 uses right-side padding.
  const receiver = create.canonical[0].topics[2].slice(0, 42);
  await run('transfer', contract, calldata('transferEVM(bytes20)', address.cfxMappedEVMSpaceAddress(sender.address)),
    10, true, ['Call', 'Outcome'], [10]);
  await run('call_success', driver, calldata('callSuccess(bytes20)', receiver),
    1, true, ['Call', 'Outcome'], [1]);
  // Direct CrossSpaceCall failure makes the Core transaction fail.
  await run('direct_failure', contract, calldata('callEVM(bytes20,bytes)', receiver, calldata('reject()')),
    2, false, [], []);
  await run('call_caught', driver, calldata('catchFailure(bytes20)', receiver),
    2, true, [], []);
  await run('mixed', driver, calldata('mixed(bytes20)', receiver),
    6, true, ['Call', 'Outcome', 'Call', 'Outcome'], [1, 3]);
  await run('ancestor_revert', driver, calldata('revertAfterSuccess(bytes20)', receiver),
    1, false, [], []);
  await run('withdraw_success', contract, calldata('withdrawFromMapped(uint256)', '2'),
    0, true, ['Withdraw'], [2]);
  await run('withdraw_insufficient', contract, calldata('withdrawFromMapped(uint256)', '100000'),
    0, false, [], []);
  await run('create_failure_caught', driver, calldata('catchCreateFailure(bytes)', bytecode('RevertingConstructor')),
    5, true, [], []);
  const version = await rpc('cfx_clientVersion');
  console.log(JSON.stringify({ version, chain, results }, null, 2));
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
