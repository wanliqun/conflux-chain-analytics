import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {decodeToken, prepareTokenWindow, tokenTopics, type TokenWindow} from '../src/crossspace/token.js';
import {prepareOrigin} from '../src/crossspace/token-store.js';
import {collectTokenWindow} from '../src/crossspace/token-collection.js';
import {nextGap} from '../src/crossspace/sync.js';

const fixture = (name: string) => JSON.parse(readFileSync(`docs/research/legacy/testdata/crossspace/${name}.json`, 'utf8'));
const log = fixture('token_core_six_decimal');
const hash = (index: number) => '0x' + index.toString(16).padStart(64, '0');

test('Token resume skips existing ranges but refuses conflicts and inconsistent anchors', () => {
  const {lower, upper} = window().boundary;
  const head = {first_epoch: '10', end_epoch: '11', status: 'verified', lower, upper};
  const tail = {...head, first_epoch: '12', end_epoch: '14'};
  assert.deepEqual(nextGap([head, tail], 10n, 18n), {first: 11n, stop: 12n, previous: upper, following: lower});
  assert.throws(() => nextGap([head, {...tail, first_epoch: '11'}], 10n, 18n), /anchors/);
  assert.throws(() => nextGap([{...head, status: 'conflict'}], 10n, 18n), /disputed/);
});

function window(): TokenWindow {
  const epoch = Number(log.epochNumber);
  const pivot = (index: number) => ({epoch: String(epoch + index), hash: hash(10 + index), parentHash: hash(9 + index), timestamp: String(100 + index)});
  return {
    network: 'conflux-mainnet', finalizedEpoch: String(epoch + 1), scan: {full: [log], split: [log]},
    boundary: {utcFrom: '100', utcTo: '101', lower: {at: pivot(0), previous: pivot(-1)}, upper: {at: pivot(1), previous: pivot(0)}},
    observations: [{
      log, pivot: pivot(0), receipt: {
        transactionHash: log.transactionHash, blockHash: log.blockHash, epochNumber: log.epochNumber,
        outcomeStatus: '0x0', logs: [...Array(4).fill({address: '0x0888000000000000000000000000000000000006', topics: [], data: '0x'}), log],
      },
      unit: {asset: 'core:0x8413ff0697e5588e6012faf165a1e9baf4e211cf', epoch: String(epoch), pivotHash: hash(10), result: hash(6)},
    }],
  };
}

test('legacy Core receipt fixtures agree with Go endpoints, origins and exact integers, not latest decimals', () => {
  for (const name of ['token_core_to_espace', 'token_espace_to_core']) {
    const {receipt} = fixture(name);
    const expected = fixture(name + '.expected');
    assert.deepEqual(decodeToken(receipt.logs[0], receipt.outcome_status), {
      event: expected.event_identity.name, direction: expected.direction, asset: expected.token_address,
      source: expected.source_address, destination: expected.destination_address, amountRaw: expected.amount_raw,
    });
  }
  const {transaction, receipt} = fixture('cfx_core_to_espace');
  const input = {transaction: {...transaction, status: '0x0', blockHash: transaction.block_hash,
    epochHeight: '0x1', transactionIndex: transaction.transaction_index}, logIndex: '0x0', transactionLogIndex: '0x0',
    receipt: {transactionHash: transaction.hash, blockHash: transaction.block_hash, epochNumber: transaction.epoch,
      outcomeStatus: receipt.outcome_status, logs: receipt.logs}};
  const origin = prepareOrigin(input);
  assert.equal(origin.origin, 'core:0x1386b4185a223ef49592233b69291bbe5a80c527');
  assert.equal(origin.epoch, BigInt(transaction.epoch).toString());
  assert.throws(() => prepareOrigin({...input, transactionLogIndex: '0x1'}), /Call/);
  assert.throws(() => prepareOrigin({...input, receipt: {...input.receipt, transactionHash: hash(1)}}), /evidence/);
});

test('synthetic withdrawals invert stream direction without changing asset origin; only completion events count', () => {
  for (const [name, topic] of Object.entries(tokenTopics)) {
    const fact = decodeToken({...log, topics: [topic, ...log.topics.slice(1)]}, '0x0')!;
    const forward = name.endsWith('ToEvm');
    assert.equal(fact.source.split(':')[0], forward ? 'core' : 'espace');
    assert.equal(fact.destination.split(':')[0], forward ? 'espace' : 'core');
    assert.equal(fact.asset.split(':')[0], ['CrossToEvm','WithdrawFromEvm'].includes(name) ? 'core' : 'espace');
  }
  assert.equal(decodeToken({...log, topics: [hash(2)]}, '0x0'), null);
  assert.equal(decodeToken({...log, address: '0x' + '0'.repeat(40)}, '0x0'), null);
  assert.throws(() => decodeToken(log, '0x1'), /successful/);
  assert.throws(() => decodeToken({...log, data: '0x1234'}, '0x0'), /ABI/);
});

test('synthetic boundary, receipt and historical unit for six-digit fixture enforce version and identity', () => {
  const input = window();
  const expected = prepareTokenWindow(input);
  assert.equal(expected.facts[0].amountRaw, '2000000');
  assert.equal(expected.facts[0].decimals, 6);
  const later = {...input, finalizedEpoch: (BigInt(input.finalizedEpoch) + 100n).toString()};
  assert.deepEqual(prepareTokenWindow(later), expected);
  input.observations.push(structuredClone(input.observations[0]));
  assert.deepEqual(prepareTokenWindow(input), expected);
  input.observations[1].unit = null;
  assert.throws(() => prepareTokenWindow(input), /identity/);
  input.observations.shift();
  const missing = prepareTokenWindow(input);
  assert.equal(missing.facts[0].decimals, null);
  assert.notEqual(missing.dataVersion, expected.dataVersion);
  const stale = window();
  stale.observations[0].unit!.epoch = '0';
  assert.throws(() => prepareTokenWindow(stale), /historical/);
  input.observations[0].receipt.transactionHash = hash(42);
  assert.throws(() => prepareTokenWindow(input), /receipt/);
  input.finalizedEpoch = '0';
  assert.throws(() => prepareTokenWindow(input), /unfinalized/);
});

test('bounded synthetic RPC collection checks chain, finality, split completeness, receipt inventory and units', async () => {
  const first = BigInt(log.epochNumber);
  const end = first + 2n;
  const hex = (value: bigint) => '0x' + value.toString(16);
  const genesis = '0xf6cec5af1ee95f56038fc30589bcfeb4b960075c3c76b8a0eaa6d36e8e623b50';
  let chainId = '0x405';
  let finalized = end;
  let omit = false;
  let scans = 0;
  const original = window().observations[0];
  const mock = {async read<Result>(method: string, params: unknown[]): Promise<Result> {
    if (method === 'cfx_getStatus') return {chainId, networkId: '0x405'} as Result;
    if (method === 'cfx_epochNumber') {
      assert.deepEqual(params, ['latest_finalized']);
      return hex(finalized) as Result;
    }
    if (method === 'cfx_getBlockByEpochNumber') {
      const height = BigInt(String(params[0]));
      const index = Number(height - first) + 10;
      return {height: hex(height), timestamp: hex(height === 0n ? 0n : height - first + 100n),
        hash: height === 0n ? genesis : hash(index), parentHash: height === 0n ? hash(0) : hash(index - 1)} as Result;
    }
    if (method === 'cfx_getLogs') {
      scans++;
      const filter = params[0] as {fromEpoch: string; toEpoch: string; address: string; topics: string[][]};
      assert.equal(filter.address, log.address);
      assert.deepEqual(filter.topics, [Object.values(tokenTopics)]);
      assert.ok(BigInt(filter.fromEpoch) >= first && BigInt(filter.toEpoch) < end);
      return (BigInt(filter.fromEpoch) === first && !(omit && BigInt(filter.toEpoch) === first) ? [log] : []) as Result;
    }
    if (method === 'cfx_getTransactionReceipt') {
      assert.deepEqual(params, [log.transactionHash]);
      return original.receipt as Result;
    }
    throw new Error('unexpected RPC');
  }};
  const input = await collectTokenWindow(mock, first, end, async () => original.unit);
  assert.equal(scans, 3);
  assert.equal(prepareTokenWindow(input).facts[0].decimals, 6);
  const missing = structuredClone(input);
  missing.observations = [];
  assert.throws(() => prepareTokenWindow(missing), /inventory/);
  const extra = structuredClone(input);
  extra.observations[0].receipt.logs.push(log);
  assert.throws(() => prepareTokenWindow(extra), /missing token receipt event/);
  omit = true;
  await assert.rejects(collectTokenWindow(mock, first, end), /split/);
  finalized = first;
  await assert.rejects(collectTokenWindow(mock, first, end), /finalized/);
  chainId = '0x1';
  await assert.rejects(collectTokenWindow(mock, first, end), /mainnet/);
  await assert.rejects(collectTokenWindow(mock, first, first + 2049n), RangeError);
});
