import contextlib
import fcntl
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import signal
import subprocess
import sys
import time
from urllib.request import Request, build_opener


ORIGINAL_RUNTIME_MS = 14 * 3600 * 1000
RECOVERY_RUNTIME_MS = 10 * 3600 * 1000


def validate_grant_interval(grant):
    started = grant['started']
    deadline = grant['deadline']
    if grant.get('recoveryStarted') is None:
        if deadline - started != ORIGINAL_RUNTIME_MS:
            raise AssertionError('original grant must authorize the 14-hour execution interval')
        return deadline
    previous_deadline = grant.get('previousDeadline')
    recovery_started = grant['recoveryStarted']
    if previous_deadline is None or previous_deadline - started != ORIGINAL_RUNTIME_MS:
        raise AssertionError('recovery grant must preserve the original 14-hour interval')
    if recovery_started < previous_deadline:
        raise AssertionError('recovery grant must start after the previous deadline')
    if deadline - recovery_started != RECOVERY_RUNTIME_MS:
        raise AssertionError('recovery grant must authorize the approved 10-hour interval')
    if not isinstance(grant.get('recoveryAuthorized'), str) or not grant['recoveryAuthorized'].strip():
        raise AssertionError('recovery grant must record its authorization')
    return deadline


root = Path(sys.argv[1]).resolve()
source = Path(sys.argv[2]).resolve()
sys.dont_write_bytecode = True
spec = importlib.util.spec_from_file_location('cfx_segment', str(source))
segment = importlib.util.module_from_spec(spec)
spec.loader.exec_module(segment)
grant = json.loads((root / 'grant.json').read_text())
first, end, utc_from, utc_to = (grant[key] for key in ('first', 'end', 'utcFrom', 'utcTo'))
assert (first, end, utc_from, utc_to, grant['batch'], grant['logSpan']) == (161979360, 162160037, 1796256000, 1796860800, 256, 64)
assert grant['project'] == 'cca-i06-t02-full7' and grant['image'] == 'cca-i06-t02:hour'
assert grant['independentMax'] == 25000 and grant['spacingMs'] == 1000
deadline = validate_grant_interval(grant) / 1000
endpoint = os.environ['CCA_INDEPENDENT_CORE_ENDPOINT']
anchors = json.loads((root / 'anchors.json').read_text())
assert segment.fingerprint(endpoint) == anchors['sourceFingerprint']['independent']
assert segment.fingerprint('https://main.confluxrpc.com/') == anchors['sourceFingerprint']['public']
assert all(anchors['candidate'][i]['at']['epoch'] == point for i, point in enumerate((first, end)))
assert all(anchors['candidate'][i]['utc'] == point for i, point in enumerate((utc_from, utc_to)))
project = grant['project']
container = f'{project}-postgres-1'
journal = root / 'independent.jsonl'


def require(condition, message):
    if not condition:
        raise RuntimeError(message)


def append(file, row):
    with file.open('a') as output:
        output.write(json.dumps(row, separators=(',', ':')) + '\n')
        output.flush()


def deadline_check():
    require(time.time() < deadline, '14-hour wall budget exhausted')


def stop(_signum, _frame):
    raise TimeoutError('14-hour wall budget exhausted')


class Meter:
    def __init__(self):
        rows = [json.loads(line) for line in journal.read_text().splitlines()] if journal.exists() else []
        attempts = [row for row in rows if row['kind'] == 'attempt']
        self.count = len(attempts)
        self.last = attempts[-1]['started'] if attempts else 0
        self.bytes = sum(row.get('bytes', 0) for row in rows if row['kind'] == 'result')
        self.opener = build_opener(segment.phase1.NoRedirect())

    @contextlib.contextmanager
    def open(self, request, timeout):
        require(request.full_url == endpoint and request.get_method() == 'POST', 'wrong independent RPC source')
        require(self.count < grant['independentMax'], 'independent RPC count budget exhausted')
        require(self.bytes < grant['independentBytes'], 'independent RPC bytes budget exhausted')
        time.sleep(max(0, self.last + grant['spacingMs'] / 1000 - time.time()))
        deadline_check()
        self.last = time.time()
        self.count += 1
        payload = json.loads(request.data)
        append(journal, dict(kind='attempt', number=self.count, started=self.last, method=payload['method'], params=payload['params']))
        evidence = dict(kind='result', number=self.count, bytes=0)
        try:
            with self.opener.open(request, timeout=min(timeout, deadline - time.time())) as response:
                evidence['http'] = response.status
                yield Response(self, response, evidence)
        except Exception as error:
            evidence['failure'] = type(error).__name__
            if hasattr(error, 'code'):
                evidence['http'] = error.code
            raise
        finally:
            evidence['durationMs'] = (time.time() - self.last) * 1000
            append(journal, evidence)


class Response:
    def __init__(self, meter, response, evidence):
        self.meter = meter
        self.response = response
        self.evidence = evidence
        self.status = response.status

    def read(self, requested):
        remaining = grant['independentBytes'] - self.meter.bytes
        data = self.response.read(min(remaining + 1, requested))
        self.evidence['bytes'] += len(data)
        self.meter.bytes += len(data)
        require(self.meter.bytes <= grant['independentBytes'], 'independent RPC bytes budget exhausted')
        payload = json.loads(data)
        if 'error' in payload:
            self.evidence['rpcCode'] = payload['error'].get('code')
        return data


def frozen_state():
    inspected, = json.loads(subprocess.check_output(['docker', 'inspect', container]))
    settings = inspected['NetworkSettings']
    require(set(settings['Networks']) == {f'{project}_default'} and not any(settings['Ports'].values()), 'unsafe database configuration')
    return subprocess.run(['docker', 'exec', '-i', '-e', 'PGPASSWORD=local_http', container,
                           'psql', '-XAt', '-h', '127.0.0.1', '-U', 'analytics_http', '-d', 'analytics',
                           '-v', 'ON_ERROR_STOP=1'], input='''
        SELECT COALESCE(max(last_epoch)::text, '') FROM analytics.cfx_checkpoint WHERE scan_completed;
        SELECT pg_database_size(current_database());
        SELECT evidence ->> 'dataVersion' FROM analytics.cfx_verification WHERE status = 'verified' ORDER BY utc_to;
    ''', stdout=subprocess.PIPE, text=True, check=True, timeout=30).stdout.splitlines()


def wait_index():
    while True:
        deadline_check()
        [status] = json.loads(subprocess.check_output(['docker', 'inspect', 'cca-i06-full-index']))
        task = status['State']
        if not task['Running']:
            require(task['ExitCode'] == 0, 'indexer stopped; preserve its checkpoint and resume after investigation')
            break
        time.sleep(15)
    last, bytes_used, *_ = frozen_state()
    require(int(last) == end - 1 and int(bytes_used) < grant['dbMax'], 'frozen index incomplete or database budget exceeded')


def plan_upper(meter, start):
    position = min(start + 256, end)
    if position == end:
        return position, utc_to
    planner = root / 'planner.jsonl'
    known = {row['epoch']: row for row in (json.loads(line) for line in planner.read_text().splitlines())} if planner.exists() else {}

    def get(epoch):
        if epoch in known:
            return known[epoch]
        payload = dict(jsonrpc='2.0', id=1, method='cfx_getBlockByEpochNumber', params=[hex(epoch), False])
        request = Request(endpoint, json.dumps(payload).encode(), {'Content-Type':'application/json'})
        with meter.open(request, timeout=8) as response:
            result = json.loads(response.read(2 * 1024 ** 2))
        require(result['id'] == 1 and result['jsonrpc'] == '2.0' and 'error' not in result,
                f"boundary planner RPC {result.get('error', {}).get('code')}")
        result = result['result']
        require(int(result['epochNumber'], 16) == epoch, 'boundary planner received a different epoch')
        block = dict(epoch=epoch, timestamp=int(result['timestamp'], 16), hash=result['hash'], parentHash=result['parentHash'])
        append(planner, block)
        return block

    while position > start:
        at, previous = get(position), get(position - 1)
        require(at['parentHash'] == previous['hash'] and at['timestamp'] >= previous['timestamp'], 'inconsistent finalized planner Pivot')
        if at['timestamp'] > previous['timestamp']:
            return position, at['timestamp']
        position -= 1
    raise RuntimeError('cannot find closed UTC boundary in one segment')


def register(meter, lower, upper, start_seconds, end_seconds, directory):
    remaining = min(75, int(deadline - time.time()))
    require(remaining > 0 and end_seconds > start_seconds, 'registration requires closed UTC range within budget')
    policy = dict(authority='2026-12-10 authorized I06-T03 frozen full-window isolated CFX backfill',
                  rule=segment.RULE, chainId=1029, registration='isolated-only', first=lower, last=upper - 1,
                  utcFrom=start_seconds, utcTo=end_seconds, logSpan=64, project=project, image=grant['image'],
                  scanSource=anchors['sourceFingerprint']['public'], independentSource=anchors['sourceFingerprint']['independent'],
                  budget=dict(requests=64, wallSeconds=remaining, responseBytes=12 * 1024 ** 2))
    segment.approval(policy)
    directory.mkdir(mode=0o700)
    approval_hash = segment.write(directory, 'approval.json', policy)
    rpc = segment.Rpc(policy, endpoint=endpoint)
    rpc.opener = meter
    try:
        logs, facts, proof, node = rpc.collect()
        for boundary, anchor in [(proof['lower'], anchors['candidate'][0]), (proof['upper'], anchors['candidate'][1])]:
            if int(boundary['at']['epoch']) == anchor['at']['epoch']:
                require(boundary['at']['hash'] == anchor['at']['hash'] and boundary['previous']['hash'] == anchor['previous']['hash'],
                        'live boundary differs from frozen endpoint evidence')
        snapshot = segment.db_command(policy, 'http', proof, 'snapshot')
        comparison = segment.compare(snapshot, logs, facts, policy)
        snapshot_hash = segment.write(directory, 'snapshot.json', snapshot)
        trace_hash = segment.write(directory, 'independent-rpc.json', dict(approvalSha256=approval_hash, trace=rpc.trace))
        data = dict(rule=segment.RULE, approvalSha256=approval_hash, independentSha256=trace_hash, snapshotSha256=snapshot_hash,
                    proof=proof, node=node, finalized=rpc.finalized, dataVersion=snapshot['dataVersion'],
                    logs=len(logs), facts=len(facts), requests=len(rpc.trace), responseBytes=rpc.bytes, comparison=comparison)
        report_hash = segment.write(directory, 'reconciliation.json', data)
        deadline_check()
        evidence = f'{segment.RULE}; approval={approval_hash}; rpc={trace_hash}; reconciliation={report_hash}'
        result = segment.db_command(policy, 'migrator', proof, 'register-stable', snapshot['dataVersion'], evidence)
        require(result['dataVersion'] == data['dataVersion'], 'registered different version')
        segment.write(directory, 'registration.json', result)
        return data
    except Exception as error:
        segment.write(directory, 'failure.json', dict(error=str(error)))
        raise
    finally:
        segment.write(directory, 'independent-rpc.json', dict(approvalSha256=approval_hash, trace=rpc.trace))


def main():
    signal.signal(signal.SIGALRM, stop)
    signal.alarm(max(1, int(deadline - time.time())))
    wait_index()
    meter = Meter()
    position, seconds = first, utc_from
    _, _, *existing = frozen_state()
    completed = root / 'verified.jsonl'
    for row in completed.read_text().splitlines() if completed.exists() else []:
        record = json.loads(row)
        require(record['first'] == position and record['utcFrom'] == seconds and record['dataVersion'] in existing,
                'completed segment journal disagrees with active database records')
        position, seconds = record['end'], record['utcTo']
    while position < end:
        deadline_check()
        upper, upper_seconds = plan_upper(meter, position)
        key = f'{position}-{upper}'
        prior = sorted(root.glob(key + '-*'))
        reusable = next((item for item in prior if (item / 'registration.json').exists() and
                         json.loads((item / 'registration.json').read_text())['dataVersion'] in existing), None)
        if reusable:
            data = json.loads((reusable / 'reconciliation.json').read_text())
        else:
            data = register(meter, position, upper, seconds, upper_seconds, root / (key + f'-{len(prior) + 1:04d}'))
        row = dict(first=position, end=upper, utcFrom=seconds, utcTo=upper_seconds, logs=data['logs'], facts=data['facts'],
                   dataVersion=data['dataVersion'], requests=meter.count, responseBytes=meter.bytes)
        append(completed, row)
        print(json.dumps(row), flush=True)
        position, seconds = upper, upper_seconds
        if end - position < 256 or len(existing) % 16 == 0:
            _, size, *_ = frozen_state()
            require(int(size) < grant['dbMax'], 'database budget exceeded')
        existing.append(data['dataVersion'])
    require(position == end and seconds == utc_to, 'trusted coverage ended before the approved upper boundary')
    segment.write(root, 'verified-complete.json', dict(first=first, end=end, utcFrom=utc_from, utcTo=utc_to,
                       independentRequests=meter.count, independentBytes=meter.bytes, endTime=time.time()))


if __name__ == '__main__':
    with (root / 'verification.lock').open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        main()
