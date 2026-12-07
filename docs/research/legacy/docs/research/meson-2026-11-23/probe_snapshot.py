"""Read-only, bounded RPC verification of the saved local skip-journal snapshot.

No database or chain writes. Run --fetch to retrieve evidence, otherwise summarize.
"""
import argparse
import collections
import json
import subprocess
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent
RPC = "https://evm.confluxrpc.com"
PROXY = "0x25ab3efd52e6470681ce037cd546dc60726948d3"
SLOT = "0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc"
TRANSFER = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef"


def fetch(requests, filename):
    target = ROOT / filename
    prior = json.loads(target.read_text()) if target.exists() else []
    results = {r['id']: r for r in prior}
    pending = [r for r in requests if r['id'] not in results or 'error' in results[r['id']]]
    (ROOT / filename.replace('.json', '-requests.json')).write_text(json.dumps(requests, indent=2) + '\n')
    for start in range(0, len(pending), 8):
        batch = pending[start:start+8]
        for attempt in range(3):
            try:
                response = subprocess.run(['curl', '-sS', '--max-time', '30', RPC,
                    '-H', 'Content-Type: application/json', '--data-binary', '@-'],
                    input=json.dumps(batch), universal_newlines=True, capture_output=True, check=True)
                data = json.loads(response.stdout)
                if not isinstance(data, list):
                    raise ValueError(str(data))
                break
            except Exception:
                if attempt == 2:
                    raise
                time.sleep(2)
        for result in data:
            results[result['id']] = result
        target.write_text(json.dumps(list(results.values()), indent=2) + '\n')
        print(f'{filename}: {min(start+8,len(pending))}/{len(pending)}', flush=True)
        time.sleep(0.6)
    return results


def request(key, method, params):
    return dict(jsonrpc='2.0', id=key, method=method, params=params)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--fetch', action='store_true')
    args = parser.parse_args()
    records = json.loads((ROOT / 'skipped-events-snapshot.json').read_text())
    requests = []
    for i, rec in enumerate(records):
        log = rec['log']
        requests.extend([
            request(f'{i}:receipt', 'eth_getTransactionReceipt', [log['transactionHash']]),
            request(f'{i}:transaction', 'eth_getTransactionByHash', [log['transactionHash']]),
            request(f'{i}:implementation', 'eth_getStorageAt', [PROXY, SLOT, log['blockNumber']]),
        ])
    data = fetch(requests, 'snapshot-rpc.json') if args.fetch else {x['id']:x for x in json.loads((ROOT/'snapshot-rpc.json').read_text())}
    requests = []
    for i, rec in enumerate(records):
        log = rec['log']; receipt = data[f'{i}:receipt'].get('result')
        if not receipt:
            continue
        encoded = bytes.fromhex(log['topics'][1][2:])
        index = encoded[28] if rec['selector']=='0x1145b3fe' else encoded[31]
        requests.append(request(f'{i}:registry', 'eth_call', [{'to':PROXY,'data':'0xff378719'+f'{index:064x}'},log['blockNumber']]))
        for token in sorted({l['address'] for l in receipt['logs'] if l['topics'] and l['topics'][0]==TRANSFER}):
            requests.append(request(f'{i}:decimals:{token}', 'eth_call', [{'to':token,'data':'0x313ce567'},log['blockNumber']]))
            requests.append(request(f'{i}:symbol:{token}', 'eth_call', [{'to':token,'data':'0x95d89b41'},log['blockNumber']]))
    metadata = fetch(requests, 'snapshot-metadata.json') if args.fetch else {x['id']:x for x in json.loads((ROOT/'snapshot-metadata.json').read_text())}
    output = []
    for i, rec in enumerate(records):
        log=rec['log']; receipt=data[f'{i}:receipt'].get('result'); tx=data[f'{i}:transaction'].get('result')
        if not receipt or not tx:
            output.append({'index':i,'error':'missing transaction or receipt'});continue
        encoded=bytes.fromhex(log['topics'][1][2:]); amount=int.from_bytes(encoded[1:6],'big')
        registry=metadata.get(f'{i}:registry',{}).get('result','')
        token='0x'+registry[-40:] if len(registry)==66 else None
        transfers=[]
        for event in receipt['logs']:
            if not event['topics'] or event['topics'][0]!=TRANSFER or len(event['topics'])!=3:continue
            dec=metadata.get(f'{i}:decimals:{event["address"]}',{}).get('result')
            transfers.append(dict(token=event['address'],source='0x'+event['topics'][1][-40:],destination='0x'+event['topics'][2][-40:],raw=str(int(event['data'],16)),decimals=int(dec,16) if dec else None,log_index=event['logIndex']))
        output.append(dict(index=i,tx=log['transactionHash'],block=int(log['blockNumber'],16),selector=rec['selector'],status=receipt['status'],sender=tx['from'],input_matches=tx['input']==rec['input'],event_matches=any(e['logIndex']==log['logIndex'] and e['topics']==log['topics'] and e['address']==log['address'] for e in receipt['logs']),implementation=data[f'{i}:implementation'].get('result'),encoded=log['topics'][1],amount=str(amount),fee=str(int.from_bytes(encoded[16:21],'big')),salt=encoded[6:16].hex(),in_chain='0x'+encoded[29:31].hex(),out_chain='0x'+encoded[26:28].hex(),token_index=encoded[28] if rec['selector']=='0x1145b3fe' else encoded[31],registry_token=token,transfers=transfers,business_events=sum(e['address']==PROXY and e['topics'] and e['topics'][0] in ['0xfa628b578e095243f0544bfad9255f49d79d03a5bbf6c85875d05a215e247ad2','0x8d92c805c252261fcfff21ee60740eb8a38922469a7e6ee396976d57c22fc1c9'] for e in receipt['logs'])))
    (ROOT/'snapshot-analysis.json').write_text(json.dumps(output,indent=2)+'\n')
    print('Records:',len(output),'Errors:',sum('error' in r for r in output))
    print('RPC errors:',sum('error' in r for r in [*data.values(),*metadata.values()]))
    print('Implementations:',dict(collections.Counter((r.get('selector'),r.get('implementation')) for r in output)))
    print('Transfer counts:',dict(collections.Counter(len(r.get('transfers',[])) for r in output)))


if __name__ == '__main__':
    main()
