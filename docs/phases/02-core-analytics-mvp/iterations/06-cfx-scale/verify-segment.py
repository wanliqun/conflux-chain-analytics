import argparse
import gzip
import hashlib
import json
import os
from pathlib import Path
import signal
import subprocess
import sys
import time
from urllib.error import HTTPError
from urllib.parse import urlsplit
from urllib.request import Request, build_opener


sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parents[3] /
                      '01-foundation-vertical-slice/iterations/05-vertical-slice-acceptance'))
import reconcile as phase1


RULE = 'cfx-core-finalized-i06-t02-v1'
EMITTER = phase1.oracle.EMITTER
LOG_RANGES = (16, 64, 256)


def timeout(_signum, _frame):
    raise TimeoutError('independent RPC wall budget exceeded')


def require(condition, message):
    if not condition:
        raise ValueError(message)


def sha(data):
    return hashlib.sha256(data).hexdigest()


def fingerprint(url):
    return sha((url if urlsplit(url).path else url + '/').encode())


def encode(data):
    return json.dumps(data, ensure_ascii=False, indent=2, sort_keys=True, allow_nan=False).encode() + b'\n'


def write(directory, name, data):
    path = directory / name
    path.write_bytes(encode(data))
    return sha(path.read_bytes())


def approval(data):
    first, last, utc_from, utc_to = (data[field] for field in ('first', 'last', 'utcFrom', 'utcTo'))
    require(all(type(number) is int for number in (first, last, utc_from, utc_to)) and
            155_140_000 <= first <= last < 2 ** 63 and last - first < 256 and 0 < utc_from < utc_to,
            'approval requires a bounded chain and UTC interval')
    require(data['rule'] == RULE and data['chainId'] == 1029 and data['registration'] == 'isolated-only' and
            isinstance(data['authority'], str) and bool(data['authority'].strip()), 'invalid approval or rule')
    require(all(isinstance(data[field], str) and len(bytes.fromhex(data[field])) == 32
                for field in ('scanSource', 'independentSource')) and data['scanSource'] != data['independentSource'],
            'approval requires separate source identities')
    budget = data['budget']
    for field, limit in (('requests', 64), ('wallSeconds', 75), ('responseBytes', 12 * 1024 ** 2)):
        require(type(budget[field]) is int and 0 < budget[field] <= limit, f'invalid {field} budget')
    require(data['logSpan'] in LOG_RANGES and data['project'].startswith('cca-i06-t02-') and
            data['project'].replace('-', '').isalnum() and data['image'].startswith('cca-i06-t02:'),
            'approval requires a supported log span and dedicated local Compose project')
    return first, last, utc_from, utc_to


class Rpc:
    def __init__(self, policy, endpoint=None, capture=None):
        self.policy = policy
        self.endpoint = endpoint
        self.capture = capture
        self.trace = []
        self.started = time.monotonic()
        self.last_start = float('-inf')
        self.bytes = 0
        self.finalized = None
        self.opener = build_opener(phase1.NoRedirect())
        if endpoint is not None:
            require(urlsplit(endpoint).scheme == 'https' and fingerprint(endpoint) == policy['independentSource'],
                    'live independent RPC differs from approved source')

    def call(self, method, params):
        budget = self.policy['budget']
        first, last = self.policy['first'], self.policy['last']
        elapsed = time.monotonic() - self.started
        require(len(self.trace) < budget['requests'] and elapsed < budget['wallSeconds'], 'independent RPC budget exceeded')
        if method == 'cfx_getBlockByEpochNumber':
            epoch = int(params[0], 16)
            require((epoch == 0 or first - 1 <= epoch <= last + 1) and params[1:] == [False], 'pivot outside approval')
        elif method == 'cfx_getLogs':
            request_filter, = params
            low, high = int(request_filter['fromEpoch'], 16), int(request_filter['toEpoch'], 16)
            require(first <= low <= high <= last and high - low < max(LOG_RANGES) and
                    request_filter['address'] == EMITTER, 'log range outside approval')
        elif method == 'cfx_getEpochReceipts':
            require(int(params[0], 16) in (first, last) and params[1:] == [False], 'epoch receipts outside approval')
        else:
            require(method in ('cfx_getStatus', 'cfx_clientVersion', 'cfx_epochNumber', 'cfx_getBlockByHash',
                               'cfx_getTransactionReceipt'), 'independent method not allowed')
        request = dict(jsonrpc='2.0', id=len(self.trace) + 1, method=method, params=params)
        if self.capture is not None:
            require(len(self.trace) < len(self.capture), 'incomplete independent RPC capture')
            row = self.capture[len(self.trace)]
            require(row['request'] == request, 'independent RPC capture differs from replay')
            self.trace.append(row)
        else:
            time.sleep(max(0, self.last_start + 1 - time.monotonic()))
            self.last_start = time.monotonic()
            remaining = budget['wallSeconds'] - (self.last_start - self.started)
            require(remaining > 0, 'independent RPC time budget exceeded')
            row = dict(request=request, startedMs=(self.last_start - self.started) * 1000, responseBytes=0)
            self.trace.append(row)
            old_handler = signal.signal(signal.SIGALRM, timeout)
            signal.setitimer(signal.ITIMER_REAL, remaining)
            try:
                with self.opener.open(Request(self.endpoint, encode(request), {'Content-Type': 'application/json'}),
                                      timeout=min(8, remaining)) as response:
                    row['httpStatus'] = response.status
                    raw = response.read(budget['responseBytes'] - self.bytes + 1)
                    row['responseBytes'] = len(raw)
                    row['body'] = raw.decode('utf-8')
            except HTTPError as error:
                row['httpStatus'] = error.code
            except Exception as error:
                row['transportError'] = type(error).__name__
                raise RuntimeError(f'{method} independent transport failure') from None
            finally:
                signal.setitimer(signal.ITIMER_REAL, 0)
                signal.signal(signal.SIGALRM, old_handler)
                row['elapsedMs'] = (time.monotonic() - self.last_start) * 1000
        self.bytes += row['responseBytes']
        require(self.bytes <= budget['responseBytes'] and row['startedMs'] + row['elapsedMs'] <= budget['wallSeconds'] * 1000,
                'independent RPC response budget exceeded')
        require(row['httpStatus'] == 200, f"{method} independent HTTP {row['httpStatus']}")
        require(len(row['body'].encode('utf-8')) == row['responseBytes'], 'RPC body length differs from capture')
        payload = json.loads(row['body'])
        require(payload.get('jsonrpc') == '2.0' and payload.get('id') == request['id'], 'invalid RPC envelope')
        require('error' not in payload and payload.get('result') is not None,
                f"{method} independent RPC error {payload.get('error', {}).get('code')}")
        if method == 'cfx_epochNumber':
            self.finalized = int(payload['result'], 16)
            require(self.finalized >= last + 1, 'upper UTC boundary is not finalized')
        return payload['result']

    def collect(self):
        first, last, utc_from, utc_to = approval(self.policy)
        span = self.policy['logSpan']
        physical_calls = self.call
        pending = []

        def read(method, params):
            if method != 'cfx_getLogs' or span == 16:
                return physical_calls(method, params)
            filters, = params
            low, high = int(filters['fromEpoch'], 16), int(filters['toEpoch'], 16)
            if not pending:
                end = min(low + span - 1, last)
                group = physical_calls(method, [dict(filters, toEpoch=hex(end))])
                require(isinstance(group, list) and all(low <= int(log['epochNumber'], 16) <= end for log in group),
                        'independent response outside requested segment')
                pending.extend((start, [log for log in group
                                      if start <= int(log['epochNumber'], 16) <= min(start + 15, end)])
                               for start in range(low, end + 1, 16))
            start, logs = pending.pop(0)
            require(start == low and all(int(log['epochNumber'], 16) <= high for log in logs), 'unexpected segment cursor')
            return logs

        logs, pivots, node = phase1.read_fullnode(read, first, last, utc_from, utc_to)
        phase1.check_epoch_receipts(read, logs, pivots, first, last)
        proof = phase1.cfx_review_input(pivots, first, last, utc_from, utc_to)
        return logs, phase1.decoded_facts(logs, pivots, utc_from, utc_to), proof, node


def compare(snapshot, logs, facts, policy):
    require(snapshot['scans'] and all(scan['sourceId'] == scan['finalSourceId'] == policy['scanSource']
                                     for scan in snapshot['scans']), 'snapshot scan source differs from approval')
    require(len(snapshot['dataVersion']) == 64 and len(bytes.fromhex(snapshot['dataVersion'])) == 32,
            'snapshot data version invalid')
    rows = snapshot['rows']
    comparison = phase1.oracle.compare([row['raw_log'] for row in rows], logs)
    require(not any(comparison[key] for key in ('missing', 'extra', 'payload_conflicts')) and
            comparison['duplicates'] == [0, 0], f'independent event reconciliation differs: {comparison}')
    expected = {(fact['block_hash'], int(fact['log_index'])) for fact in facts}
    observed = []
    for row in rows:
        raw = row['raw_log']
        event_key = phase1.oracle.event_key(raw)
        require(event_key == (row['block_hash'], int(row['log_index'])) and int(raw['epochNumber'], 16) == int(row['epoch']) and
                raw['transactionHash'] == row['tx_hash'] and int(raw['transactionLogIndex'], 16) == int(row['tx_log_index']),
                'indexed event metadata differs from its raw log')
        resolved = event_key in expected
        require(row['parse_status'] == ('resolved' if resolved else 'raw-only') and row['parse_error'] is None and
                (row['fact'] is not None) == resolved, 'independent resolution differs')
        if resolved:
            fields = ('block_hash', 'log_index', 'epoch', 'tx_hash', 'tx_log_index', 'physical_timestamp')
            observed.append({**row['fact'], **{field: row[field] for field in fields}})
    require(phase1.sort_facts(facts) == phase1.sort_facts(observed), 'independent business facts differ')
    return comparison


def db_command(policy, role, proof, action, *parameters):
    project = policy['project']
    local_docker = os.environ.get('DOCKER_HOST') or subprocess.check_output(
        ['docker', 'context', 'inspect', '--format', '{{.Endpoints.docker.Host}}'], text=True).strip()
    require(local_docker.startswith('unix://'), 'verification requires a local Docker Unix socket')
    network = f'{project}_default'
    identifiers = ['docker', 'ps', '-q', '--filter', f'label=com.docker.compose.project={project}',
                   '--filter', 'label=com.docker.compose.service=postgres']
    containers = subprocess.check_output(identifiers, text=True).splitlines()
    require(len(containers) == 1, 'verification requires one isolated Compose PostgreSQL container')
    container, = json.loads(subprocess.check_output(['docker', 'inspect', containers[0]]))
    settings = container['NetworkSettings']
    require(set(settings['Networks']) == {network} and not any(settings['Ports'].values()),
            'verification database must have a private local network and no published port')
    result = subprocess.run(['docker', 'run', '--rm', '--pull=never', '-i', '--network', network,
                             '-e', f'DATABASE_URL=postgres://analytics_{role}:local_{role}@postgres:5432/analytics', policy['image'],
                             'node', 'dist/src/analytics/review-cfx.js', action, '-', *parameters],
                            input=encode(proof), stdout=subprocess.PIPE, check=True, timeout=30)
    return json.loads(result.stdout)


def main():
    parser = argparse.ArgumentParser(description='Reconcile one authorized CFX segment without production writes')
    parser.add_argument('approval', type=Path)
    parser.add_argument('evidence', type=Path)
    parser.add_argument('--replay', type=Path)
    parser.add_argument('--probes', action='store_true', help='Compare other getLogs spans with the baseline capture')
    parser.add_argument('--register', action='store_true', help='Register only after a fresh independent run')
    args = parser.parse_args()
    require(__debug__, 'Python assertions must stay enabled for inherited independent reconciliation')
    require(not (args.replay and args.register), 'archived replay does not grant registration')
    grant = json.loads(args.approval.read_bytes())
    first, last, _, _ = approval(grant)
    args.evidence.mkdir(mode=0o700)
    approval_id = write(args.evidence, 'approval.json', grant)
    saved = None
    if args.replay:
        raw = args.replay.read_bytes()
        saved = json.loads(gzip.decompress(raw) if args.replay.suffix == '.gz' else raw)
        require(saved['approvalSha256'] == approval_id, 'capture approval identity changed')
    rpc = Rpc(grant, endpoint=None if saved else os.environ['CCA_INDEPENDENT_CORE_ENDPOINT'],
              capture=saved['trace'] if saved else None)
    report = dict(rule=RULE, approvalSha256=approval_id, registered=False)
    try:
        logs, facts, proof, node = rpc.collect()
        report.update(node=node, finalized=rpc.finalized, proof=proof, logs=len(logs), facts=len(facts))
        snapshot = db_command(grant, 'http', proof, 'snapshot')
        report['snapshotSha256'] = write(args.evidence, 'snapshot.json', snapshot)
        report['comparison'] = compare(snapshot, logs, facts, grant)
        report['dataVersion'] = snapshot['dataVersion']
        if args.probes:
            report['probes'] = []
            for span in LOG_RANGES:
                if span == grant['logSpan']:
                    continue
                results = []
                offset = len(rpc.trace)
                for start in range(first, last + 1, span):
                    results += rpc.call('cfx_getLogs', [dict(fromEpoch=hex(start), toEpoch=hex(min(start + span - 1, last)),
                                                            address=EMITTER)])
                match = phase1.oracle.compare(logs, results)
                require(not any(match[key] for key in ('missing', 'extra', 'payload_conflicts')) and match['duplicates'] == [0, 0],
                        f'independent getLogs span {span} differs from baseline')
                report['probes'].append(dict(span=span, logs=len(results), requests=len(rpc.trace) - offset))
        if saved:
            require(len(rpc.trace) == len(saved['trace']), 'unused records in independent archive')
        trace_id = write(args.evidence, 'independent-rpc.json', dict(approvalSha256=approval_id, trace=rpc.trace))
        report['independentSha256'] = trace_id
        report['requests'] = len(rpc.trace)
        report['responseBytes'] = rpc.bytes
        report_id = write(args.evidence, 'reconciliation.json', report)
        if args.register:
            reference = f'{RULE}; approval={approval_id}; rpc={trace_id}; reconciliation={report_id}'
            registered = db_command(grant, 'migrator', proof, 'register-stable', snapshot['dataVersion'], reference)
            require(registered['dataVersion'] == snapshot['dataVersion'], 'registered data version differs')
            write(args.evidence, 'registration.json', registered)
    except Exception as error:
        report['failure'] = str(error)
        write(args.evidence, 'failure.json', report)
        raise
    finally:
        write(args.evidence, 'independent-rpc.json', dict(approvalSha256=approval_id, trace=rpc.trace))


if __name__ == '__main__':
    main()
