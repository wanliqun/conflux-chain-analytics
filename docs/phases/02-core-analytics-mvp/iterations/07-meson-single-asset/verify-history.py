"""Compare archived Meson receipts with the pinned Go fixture inputs, offline.

Run after checking the archive hashes. The only subprocesses hash ABI signatures
with Foundry cast. Use normal Python execution so the assertions stay enabled.
"""

import argparse
from collections import Counter, defaultdict
import json
from pathlib import Path
import subprocess

PROXY = '0x25ab3efd52e6470681ce037cd546dc60726948d3'
IMPLEMENTATION_SLOT = '0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc'
TRANSFER = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef'
ESPACE = '0x01f7'
POD = '0xdd3d867db5ca13e5f055dd4484648fdddf3248eb'
RELEASE = 'SwapReleased'
EXECUTE = 'SwapExecuted'


def read_json(path):
    return json.loads(path.read_text())


def read_jsonl(path):
    return [json.loads(line) for line in path.read_text().splitlines()]


def event_key(log):
    return log['transactionHash'], int(log['logIndex'], 16)


def word_address(word):
    assert len(word) == 66 and word.startswith('0x' + '0' * 24), word
    return '0x' + word[-40:]


def abi_hashes(bundle):
    abi = read_json(bundle / 'Meson-abi-1.14.0.json')['abi']
    names = {
        RELEASE: '0xfa628b578e095243f0544bfad9255f49d79d03a5bbf6c85875d05a215e247ad2',
        EXECUTE: '0x8d92c805c252261fcfff21ee60740eb8a38922469a7e6ee396976d57c22fc1c9',
        'directRelease': '0xab115fd8',
        'directExecuteSwap': '0xc8173c44',
        'simpleExecuteSwap': '0x264849e7',
        'tokenForIndex': '0xff378719',
    }
    hashes = {}
    for entry in abi:
        name = entry.get('name')
        if name not in names:
            continue
        arguments = entry['inputs']
        signature = '{}({})'.format(name, ','.join(arg['type'] for arg in arguments))
        command = 'sig'
        if name in (RELEASE, EXECUTE):
            assert entry['type'] == 'event' and entry['anonymous'] is False
            assert arguments == [{'indexed': True, 'internalType': 'uint256',
                                  'name': 'encodedSwap', 'type': 'uint256'}], arguments
            command = 'keccak'
        assert name not in hashes, name
        hashes[name] = subprocess.check_output(['cast', command, signature], text=True).strip()
    assert hashes == names, hashes
    assert all(entry.get('name') != 'simpleRelease' for entry in abi)
    hashes['simpleRelease'] = subprocess.check_output(
        ['cast', 'sig', 'simpleRelease(uint256,address)'], text=True).strip()
    assert hashes['simpleRelease'] == '0x1145b3fe'
    return hashes


def decode(calldata, event_name):
    word = bytes.fromhex(calldata[10:74])
    assert len(word) == 32 and word[0] == 1
    in_chain, out_chain = '0x' + word[29:31].hex(), '0x' + word[26:28].hex()
    if event_name == RELEASE:
        assert out_chain == ESPACE and in_chain != ESPACE
        direction, counterparty, index = 'inbound', in_chain, word[28]
    else:
        assert in_chain == ESPACE and out_chain != ESPACE
        direction, counterparty, index = 'outbound', out_chain, word[31]
    return direction, counterparty, index, int.from_bytes(word[1:6], 'big')


def verify_direct(fixtures, abi):
    operations = []
    expected_cases = [
        ('inbound_001', RELEASE, 'directRelease', '0x003c', 70_000_000_000),
        ('outbound_001', EXECUTE, 'directExecuteSwap', '0x01f5', 20_000_000_000),
    ]
    for name, event, method, chain, amount in expected_cases:
        case = read_json(fixtures / (name + '.json'))
        expected = read_json(fixtures / (name + '.expected.json'))
        receipt, tx = case['receipt'], case['espace_transaction']
        assert receipt['status'] == tx['status'] == '0x1' and tx['to'] == PROXY
        calldata = tx['input']
        assert calldata[:10] == abi[method] and len(calldata) == 330
        completion, = [log for log in receipt['logs'] if log['address'] == PROXY]
        assert completion['topics'] == [abi[event], '0x' + calldata[10:74]]
        assert completion['data'] == '0x'
        assert (tx['hash'], tx['block_number'], completion['log_index']) == (
            expected['tx_hash'], expected['block_number'], expected['log_index'])
        direction, counterparty, index, gross = decode(calldata, event)
        assert (direction, counterparty, index, gross) == (expected['direction'], chain, 32, amount)
        chain_field = 'source_chain' if event == RELEASE else 'destination_chain'
        assert expected[chain_field] == counterparty
        assert expected['amount_raw'] == str(gross) and expected['token_decimals'] == 6
        transfer, = [log for log in receipt['logs'] if log['topics'][0] == TRANSFER]
        assert transfer['address'] == POD and expected['token_address'] == 'espace:' + POD
        sender, recipient = map(word_address, transfer['topics'][1:])
        if event == RELEASE:
            assert sender == PROXY and recipient == word_address('0x' + calldata[-64:])
            assert expected['destination_address'] == 'espace:' + recipient
        else:
            assert recipient == PROXY and sender == tx['from']
            assert expected['source_address'] == 'espace:' + sender
        assert int(transfer['data'], 16) == gross
        operations.append(('espace:' + POD, direction, counterparty, 6, gross))
        print(name, tx['hash'], completion['log_index'], direction, counterparty, index, gross)
    return operations


def rpc_evidence(bundle, name):
    requests = read_json(bundle / (name + '-requests.json'))
    replies = read_json(bundle / (name + '.json'))
    assert len(requests) == len(replies) == 219
    assert all(entry['jsonrpc'] == '2.0' for entry in requests + replies)
    by_id = {entry['id']: entry for entry in requests}
    results = {entry['id']: entry['result'] for entry in replies if 'error' not in entry}
    assert len(by_id) == 219 and by_id.keys() == results.keys()
    return by_id, results


def verify_compact(fixtures, bundle, abi):
    operations = []
    vectors = {}
    for vector in read_jsonl(fixtures / 'compact/events.jsonl'):
        key = vector['tx'], int(vector['index'], 16)
        assert key not in vectors
        vectors[key] = vector
    journal = read_jsonl(bundle / 'skip-journal.jsonl')
    snapshot = read_json(bundle / 'skipped-events-snapshot.json')
    latest = {event_key(record['log']): record for record in journal}
    assert len(journal) == 214 and len(snapshot) == len(latest) == len(vectors) == 73
    assert {event_key(record['log']) for record in snapshot} == vectors.keys() == latest.keys()
    requests, results = rpc_evidence(bundle, 'snapshot-rpc')
    metadata_requests, metadata = rpc_evidence(bundle, 'snapshot-metadata')
    methods = {abi['simpleRelease']: RELEASE, abi['simpleExecuteSwap']: EXECUTE}
    counts = Counter()
    by_encoding = defaultdict(list)
    by_counterparty = Counter()
    for i, record in enumerate(snapshot):
        log = record['log']
        tx_hash, index = event_key(log)
        assert latest[(tx_hash, index)] == record
        block = log['blockNumber']
        for label, method, params in [
            ('transaction', 'eth_getTransactionByHash', [tx_hash]),
            ('receipt', 'eth_getTransactionReceipt', [tx_hash]),
            ('implementation', 'eth_getStorageAt', [PROXY, IMPLEMENTATION_SLOT, block]),
        ]:
            request = requests[f'{i}:{label}']
            assert (request['method'], request['params']) == (method, params)
        tx, receipt = results[f'{i}:transaction'], results[f'{i}:receipt']
        assert tx['to'] == receipt['to'] == log['address'] == PROXY
        assert tx['hash'] == receipt['transactionHash'] == tx_hash and tx['chainId'] == '0x406'
        assert tx['blockNumber'] == receipt['blockNumber'] == block
        assert tx['blockHash'] == receipt['blockHash'] == log['blockHash']
        assert receipt['status'] == '0x1' and log['removed'] is False
        calldata = tx['input']
        assert calldata == record['input'] and calldata[:10] == record['selector']
        event = methods[record['selector']]
        completion, = [item for item in receipt['logs'] if item['address'] == PROXY
                       and item['topics'] and item['topics'][0] in (abi[RELEASE], abi[EXECUTE])]
        assert event_key(completion) == (tx_hash, index)
        assert completion['blockHash'] == log['blockHash'] and completion['removed'] is False
        encoded = '0x' + calldata[10:74]
        assert completion['topics'] == log['topics'] == [abi[event], encoded]
        assert completion['data'] == log['data'] == '0x'
        direction, counterparty, token_index, gross = decode(calldata, event)
        transfer, = [item for item in receipt['logs'] if item['topics'] and item['topics'][0] == TRANSFER]
        token = transfer['address']
        assert event_key(transfer)[0] == tx_hash and transfer['blockHash'] == log['blockHash']
        assert transfer['removed'] is False
        for label, address, data in [
            ('registry', PROXY, abi['tokenForIndex'] + f'{token_index:064x}'),
            ('decimals:' + token, token, '0x313ce567'),
            ('symbol:' + token, token, '0x95d89b41'),
        ]:
            request = metadata_requests[f'{i}:{label}']
            assert request['method'] == 'eth_call'
            assert request['params'] == [{'to': address, 'data': data}, block]
        assert token == word_address(metadata[f'{i}:registry'])
        decimals = int(metadata[f'{i}:decimals:{token}'], 16)
        assert 0 < token_index < 191 and decimals >= 6
        sender, recipient = map(word_address, transfer['topics'][1:])
        if event == RELEASE:
            assert len(calldata) == 138 and sender == PROXY
            assert recipient == word_address('0x' + calldata[74:])
        else:
            assert len(calldata) == 74 and recipient == PROXY and sender == tx['from']
            assert int(transfer['data'], 16) == gross * 10 ** (decimals - 6)
        assert vectors[(tx_hash, index)] == {
            'tx': tx_hash, 'block': block, 'index': log['logIndex'], 'input': calldata,
            'token': token, 'sender': sender, 'recipient': recipient, 'transferIndex': transfer['logIndex'],
            'transferData': transfer['data'], 'topic': abi[event], 'encoded': encoded,
            'decimals': decimals, 'gross': str(gross * 10 ** (decimals - 6)),
        }, (tx_hash, index)
        operations.append(('espace:' + token, direction, counterparty, decimals, gross * 10 ** (decimals - 6)))
        counts[direction] += 1
        by_encoding[encoded].append((tx_hash, index, int(transfer['data'], 16)))
        by_counterparty[(direction, counterparty)] += 1
    assert counts == {'inbound': 63, 'outbound': 10} and len(by_encoding) == 72
    duplicate, = [payments for payments in by_encoding.values() if len(payments) > 1]
    assert len(duplicate) == 2 and {payment[2] for payment in duplicate} == {105_213_851_000_000_000_000}
    print('Compact vectors:', dict(counts), 'across', len(by_counterparty), 'direction/counterparty pairs')
    print('Repeated encoding, distinct completion keys and ERC20 payments:', duplicate)
    return operations


def verify_groups(operations):
    counts, amounts = Counter(), Counter()
    for asset, direction, chain, decimals, raw in operations:
        key = asset, direction, chain, decimals
        counts[key] += 1
        amounts[key] += raw
    groups = []
    for asset, direction, chain, decimals in sorted(counts):
        key = asset, direction, chain, decimals
        groups.append(dict(asset=asset, direction=direction, counterparty_chain=chain, decimals=decimals,
                           count=counts[key], gross_asset_raw=str(amounts[key])))
    expected = read_json(Path(__file__).with_name('regression-groups.json'))
    assert len(operations) == 75 and len(groups) == 26 and groups == expected
    print('PASS: 75 operations across 26 fixed asset/direction/counterparty groups')


def verify_a0_controls(bundle, abi):
    initial = {entry['id']: entry['result'] for entry in read_json(bundle / 'rpc-initial.json')}
    trace_response = read_json(bundle / 'rpc-traces.json')
    execution = next(entry for entry in trace_response if entry['id'] == 'execution-trace')
    for label, method, trace in [
        ('release', 'simpleRelease', read_json(bundle / 'rpc-release-trace.json')),
        ('execution', 'simpleExecuteSwap', execution),
    ]:
        delegate, = [entry for entry in trace['result'] if entry['type'] == 'call'
                     and entry['action']['callType'] == 'delegatecall'
                     and entry['action']['from'] == PROXY]
        assert delegate['valid'] is True and 'error' not in delegate
        assert delegate['action']['to'] == word_address(initial[label + '-impl'])
        assert delegate['action']['input'][:10] == abi[method]
        for name in (f'simple-{label}-explorer.json', f'{label}-encoded-explorer.json'):
            assert read_json(bundle / name)['error']['message'] == 'Swap not found'
    assert read_json(bundle / 'known-swap-explorer.json')['result']
    controls = {entry['id']: entry for entry in read_json(bundle / 'release-replay-controls.json')}
    assert controls['same-authorized-caller']['result'] == '0x'
    assert 'Caller is not the premium manager' in controls['different-caller']['error']['message']
    print('A0 controls: two proxy delegate calls, four Explorer misses, one ID hit and caller comparison')


def main():
    if not __debug__:
        raise SystemExit('Run without Python optimization so the assertions stay enabled.')
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('bundle', type=Path, help='Unpacked docs/research/meson-2026-11-23 directory')
    parser.add_argument('fixtures', type=Path, help='Pinned testdata/meson directory')
    args = parser.parse_args()
    abi = abi_hashes(args.bundle)
    direct = verify_direct(args.fixtures, abi)
    compact = verify_compact(args.fixtures, args.bundle, abi)
    verify_groups(direct + compact)
    verify_a0_controls(args.bundle, abi)
    print('PASS: fixed ABI topics/selectors, two ordinary receipts and all 73 compact vectors')


if __name__ == '__main__':
    main()
