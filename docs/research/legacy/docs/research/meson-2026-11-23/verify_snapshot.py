"""Offline assertions for the bounded Meson evidence snapshot; no network or DB.

Run from any directory. Writes summary.json next to this file.
Checks saved RPC evidence, not the completeness of historical indexing.
"""
import collections
import json
from decimal import Decimal
from pathlib import Path

ROOT = Path(__file__).resolve().parent
PROXY = '0x25ab3efd52e6470681ce037cd546dc60726948d3'
RELEASE = '0x1145b3fe'
EXECUTE = '0x264849e7'
TRANSFER = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef'
TOPICS = {
    RELEASE: '0xfa628b578e095243f0544bfad9255f49d79d03a5bbf6c85875d05a215e247ad2',
    EXECUTE: '0x8d92c805c252261fcfff21ee60740eb8a38922469a7e6ee396976d57c22fc1c9',
}


def read(name):
    return json.loads((ROOT / name).read_text())


def symbol(encoded):
    data = bytes.fromhex(encoded[2:])
    if len(data) == 32:
        return data.rstrip(b'\x00').decode()
    offset = int.from_bytes(data[:32], 'big')
    size = int.from_bytes(data[offset:offset + 32], 'big')
    return data[offset + 32:offset + 32 + size].decode()


def units(raw, decimals):
    return format(Decimal(raw) / (Decimal(10) ** decimals), 'f')


def main():
    records = read('skipped-events-snapshot.json')
    rpc = {r['id']: r for r in read('snapshot-rpc.json')}
    metadata = {r['id']: r for r in read('snapshot-metadata.json')}
    assert len(records) == 73 and len(rpc) == 219 and len(metadata) == 219
    assert all('result' in r and 'error' not in r for r in [*rpc.values(), *metadata.values()])
    assert len({(r['log']['transactionHash'], r['log']['logIndex']) for r in records}) == 73
    counts = collections.Counter(r['selector'] for r in records)
    assert counts == {RELEASE: 63, EXECUTE: 10}
    groups = {}
    fee_cross_checks = []
    implementations = collections.Counter()
    by_encoded = collections.defaultdict(list)
    local_addresses = {RELEASE: set(), EXECUTE: set()}
    for i, record in enumerate(records):
        log = record['log']; selector = record['selector']
        tx = rpc[f'{i}:transaction']['result']
        receipt = rpc[f'{i}:receipt']['result']
        assert receipt['status'] == '0x1'
        assert receipt['transactionHash'] == tx['hash'] == log['transactionHash']
        assert receipt['blockHash'] == tx['blockHash'] == log['blockHash']
        assert receipt['blockNumber'] == tx['blockNumber'] == log['blockNumber']
        assert tx['to'] == PROXY and tx['input'] == record['input']
        assert tx['input'][:10] == selector and len(log['topics']) == 2
        assert log['topics'][0] == TOPICS[selector] and log['data'] == '0x'
        assert tx['input'][10:74] == log['topics'][1][2:]
        matching = [e for e in receipt['logs'] if e['logIndex'] == log['logIndex']]
        assert len(matching) == 1
        assert all(matching[0][k] == log[k] for k in ['address', 'topics', 'data', 'blockHash'])
        business = [e for e in receipt['logs'] if e['address'] == PROXY and e['topics'][0] in TOPICS.values()]
        assert len(business) == 1
        transfers = [e for e in receipt['logs'] if e['topics'] and e['topics'][0] == TRANSFER]
        assert len(transfers) == 1 and len(transfers[0]['topics']) == 3
        transfer = transfers[0]
        token = transfer['address']
        assert token == '0x' + metadata[f'{i}:registry']['result'][-40:]
        source, destination = ['0x' + t[-40:] for t in transfer['topics'][1:]]
        if selector == RELEASE:
            assert len(tx['input']) == 138 and tx['input'][74:98] == '0' * 24
            assert source == PROXY and destination == '0x' + tx['input'][-40:]
            local_address = destination
            direction = 'inbound'
        else:
            assert len(tx['input']) == 74 and source == tx['from'] and destination == PROXY
            local_address = source
            direction = 'outbound'
        local_addresses[selector].add(local_address)
        encoded = bytes.fromhex(log['topics'][1][2:])
        assert encoded[0] == 1
        assert encoded[26:28].hex() == '01f7' if selector == RELEASE else encoded[29:31].hex() == '01f7'
        decimals = int(metadata[f'{i}:decimals:{token}']['result'], 16)
        name = symbol(metadata[f'{i}:symbol:{token}']['result'])
        if selector == RELEASE:
            # Corroboration only: mesonfi-sdk 1.16.5 lib/Swap.js, getters
            # serviceFee/amountForCoreToken/receive. This is NOT proof that
            # every historical runtime implements that SDK version.
            assert encoded[31] < 191 and decimals >= 6
            salt = '0x' + encoded[6:16].hex()
            amount = int.from_bytes(encoded[1:6], 'big')
            fee = int.from_bytes(encoded[16:21], 'big')
            service = 0 if int(salt[2], 16) & 4 else max(amount // 2000, 500000)
            core = int(salt[11:14], 16) * 100000 if (int(salt[2], 16) & 8 and int(salt[3], 16) & 4) else 0
            assert not (int(salt[2], 16) & 8 and (int(salt[3], 16) & 6) == 2), 'share branch not covered'
            assert (amount - fee - service - core) * 10**(decimals - 6) == int(transfer['data'], 16)
            fee_cross_checks.append(dict(index=i, encoded_fee=units(fee, 6),
                sdk_service_fee=units(service, 6), sdk_amount_for_native=units(core, 6)))
        key = (direction, token, name, decimals)
        group = groups.setdefault(key, {'count': 0, 'encoded_raw': 0, 'local_raw': 0, 'encoded_fee_raw': 0})
        group['count'] += 1
        group['encoded_raw'] += int.from_bytes(encoded[1:6], 'big')
        group['encoded_fee_raw'] += int.from_bytes(encoded[16:21], 'big')
        group['local_raw'] += int(transfer['data'], 16)
        implementations[(selector, '0x' + rpc[f'{i}:implementation']['result'][-40:])] += 1
        by_encoded[log['topics'][1]].append(dict(index=i, tx=tx['hash'], block=int(tx['blockNumber'], 16),
            local_address=local_address, token=token, local_amount=units(int(transfer['data'], 16), decimals)))
    assert len(local_addresses[RELEASE]) == 37 and len(local_addresses[EXECUTE]) == 4
    duplicates = [{'encoded': k, 'operations': v} for k, v in by_encoded.items() if len(v) > 1]
    assert len(by_encoded) == 72 and len(duplicates) == 1
    assert len(duplicates[0]['operations']) == 2
    assert {r['local_amount'] for r in duplicates[0]['operations']} == {'105.213851'}
    native = []
    for i, expected in [(26, 10**18), (34, 100 * 10**18), (47, 100 * 10**18)]:
        traces = read(f'trace-{i}.json')['result']
        recipient = '0x' + records[i]['input'][-40:]
        for trace in traces:
            assert trace['transactionHash'] == records[i]['log']['transactionHash']
        transfers = [t for t in traces if t['type'] == 'call' and t['action']['callType'] == 'call'
            and t['action']['from'] == PROXY and t['action']['to'] == recipient
            and int(t['action']['value'], 16) > 0]
        assert len(transfers) == 1 and transfers[0]['valid'] is True and 'error' not in transfers[0]
        assert int(transfers[0]['action']['value'], 16) == expected
        native.append({'index': i, 'tx': records[i]['log']['transactionHash'], 'recipient': recipient,
                       'cfx': units(expected, 18)})
    summary = {
        'scope': 'Local historical skip-journal snapshot; not a full-history or current-production audit',
        'verified_operations': 73, 'inbound_releases': 63, 'outbound_executions': 10,
        'distinct_encodings': len(by_encoded), 'rpc_responses_verified': len(rpc) + len(metadata),
        'block_min': min(int(r['log']['blockNumber'], 16) for r in records),
        'block_max': max(int(r['log']['blockNumber'], 16) for r in records),
        'local_receivers_in_snapshot': 37, 'local_payers_in_snapshot': 4,
        'groups': [dict(direction=k[0], token=k[1], symbol=k[2], decimals=k[3], count=v['count'],
            encoded_gross=units(v['encoded_raw'], 6), encoded_fee=units(v['encoded_fee_raw'], 6),
            local_erc20=units(v['local_raw'], k[3])) for k, v in sorted(groups.items())],
        'block_end_implementations': [dict(selector=k[0], implementation=k[1], count=v)
            for k, v in sorted(implementations.items())],
        'duplicate_encodings_with_distinct_payments': duplicates,
        'native_transfers_verified': native,
        'native_cfx_total_for_three_traces': '201',
        'sdk_1_16_5_fee_formula_cross_checks': fee_cross_checks,
    }
    (ROOT / 'summary.json').write_text(json.dumps(summary, indent=2, ensure_ascii=False) + '\n')
    print('PASS: 73 operations, 438 RPC responses, receipt/calldata/asset/local-address consistency;')
    print('1 repeated encoding with 2 payments; 3 verified native transfers (201 CFX).')


if __name__ == '__main__':
    main()
