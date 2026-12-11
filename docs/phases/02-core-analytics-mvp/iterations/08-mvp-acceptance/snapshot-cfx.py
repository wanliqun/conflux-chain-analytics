import fcntl
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import time


PROJECT = 'cca-i06-t02-full7'
POSTGRES = PROJECT + '-postgres-1'
INDEXER = 'cca-i06-full-index'
TABLES = ('checkpoint', 'verification', 'raw_event', 'fact')


def require(condition, message):
    if not condition:
        raise RuntimeError(message)


def load(path):
    return json.loads(path.read_text())


def run(*arguments, **kwargs):
    return subprocess.run(['docker', *arguments], check=True, **kwargs)


def digest(path):
    checksum = hashlib.sha256()
    with path.open('rb') as source:
        for chunk in iter(lambda: source.read(1024 * 1024), b''):
            checksum.update(chunk)
    return checksum.hexdigest()


def check_chain(rows, first, end, row_bounds):
    position = first
    for row in rows:
        lower, upper = row_bounds(row)
        require(lower == position and lower < upper <= end, 'gap, overlap or invalid segment in frozen coverage')
        position = upper
    require(position == end, 'frozen coverage does not reach the approved endpoint')


def db_state(container=POSTGRES):
    sql = '''
    SELECT json_build_object(
      'checkpoints', (SELECT json_agg(json_build_array(first_epoch,last_epoch,scan_completed,next_cursor,upper_pivot_hash,upper_pivot_timestamp) ORDER BY first_epoch,last_epoch) FROM analytics.cfx_checkpoint),
      'verification', (SELECT json_agg(json_build_array(first_epoch,last_epoch,utc_from,utc_to,status,evidence->>'dataVersion') ORDER BY utc_from NULLS FIRST,first_epoch,last_epoch) FROM analytics.cfx_verification),
      'raw', (SELECT count(*) FROM analytics.cfx_raw_event),
      'unresolved', (SELECT count(*) FROM analytics.cfx_raw_event WHERE parse_status='unresolved'),
      'facts', (SELECT count(*) FROM analytics.cfx_fact),
      'bytes', pg_database_size(current_database()),
      'wal', pg_current_wal_insert_lsn(),
      'version', current_setting('server_version')
    );'''
    result = run('exec', '-u', 'postgres', '-e', 'PGOPTIONS=-c statement_timeout=30000 -c default_transaction_read_only=on',
                 container, 'psql', '-XAtq', '-v', 'ON_ERROR_STOP=1', '-U', 'analytics', '-d', 'analytics', '-c', sql,
                 stdout=subprocess.PIPE, timeout=45)
    return json.loads(result.stdout)


def check_environment():
    socket = os.environ.get('DOCKER_HOST') or run('context', 'inspect', '--format', '{{.Endpoints.docker.Host}}',
                                                 stdout=subprocess.PIPE, text=True, timeout=20).stdout.strip()
    require(socket.startswith('unix://'), 'snapshot requires local Docker')
    index, database = json.loads(run('inspect', INDEXER, POSTGRES, stdout=subprocess.PIPE, timeout=20).stdout)
    require(index['State']['Status'] == 'exited' and index['State']['ExitCode'] == 0, 'frozen index is not finished successfully')
    require(database['Config']['Labels']['com.docker.compose.project'] == PROJECT, 'wrong source database project')
    network = database['NetworkSettings']
    require(set(network['Networks']) == {PROJECT + '_default'} and not any(network['Ports'].values()), 'source database is not isolated')


def evidence(root, grant):
    require(load(root / 'verified-complete.json')['end'] == grant['end'], 'verification did not finish the frozen range')
    report = load(root / 'http-complete.json')
    require(report['complete']['status'] == 'complete' and report['partial']['status'] == 'partial' and
            report['noEvidence']['status'] == 'unavailable', 'HTTP coverage checks did not pass')
    require([(row['concurrency'], row['successful'], row['attempts']) for row in report['bench']] == [(1, 40, 40), (4, 40, 40)],
            'HTTP benchmarks did not finish successfully')
    rows = [json.loads(line) for line in (root / 'verified.jsonl').read_text().splitlines()]
    check_chain(rows, grant['first'], grant['end'], lambda row: (row['first'], row['end']))
    check_chain(rows, grant['utcFrom'], grant['utcTo'], lambda row: (row['utcFrom'], row['utcTo']))
    require(report['complete']['quality']['verification'] and
            sorted(row['dataVersion'] for row in report['complete']['quality']['verification']) == sorted(row['dataVersion'] for row in rows),
            'HTTP and reconciliation Data Version differ')
    return rows


def snapshot(root, grant):
    check_environment()
    verified = evidence(root, grant)
    state = db_state()
    checkpoints = state['checkpoints'] or []
    require(len(checkpoints) == 706 and all(row[2] for row in checkpoints), 'expected 706 closed checkpoints')
    check_chain(checkpoints, grant['first'], grant['end'], lambda row: (row[0], row[1] + 1))
    terminal = load(root / 'anchors.json')['candidate'][1]['previous']
    require(checkpoints[-1][4:6] == [terminal['hash'], terminal['timestamp']], 'terminal checkpoint differs from approved Pivot')
    expected = [[row['first'] - 1, row['end'], row['utcFrom'], row['utcTo'], 'verified', row['dataVersion']] for row in verified]
    require(state['verification'] == expected and state['unresolved'] == 0 and state['bytes'] <= grant['dbMax'] and
            state['facts'] == sum(row['facts'] for row in verified) and state['raw'] == sum(row['logs'] for row in verified),
            'database differs from verified evidence or contains unresolved data')
    settings = ['--data-only', '--no-owner', '--no-acl', '--serializable-deferrable']
    for table in TABLES:
        settings += ['--table', 'analytics.cfx_' + table]
    dump = root / 'cfx-full7.dump'
    temporary = dump.with_suffix('.partial')
    with temporary.open('wb') as handle:
        run('exec', '-u', 'postgres', POSTGRES, 'pg_dump', '-U', 'analytics', '-d', 'analytics', '-Fc', *settings,
            stdout=handle, timeout=180)
        handle.flush()
        os.fsync(handle.fileno())
    after = db_state()
    require(all(after[key] == state[key] for key in ('checkpoints', 'verification', 'raw', 'unresolved', 'facts')), 'source database changed during snapshot')
    proof_files = ('grant.json', 'anchors.json', 'public.jsonl', 'batches.jsonl', 'independent.jsonl', 'verified.jsonl',
                   'verified-complete.json', 'http-complete.json')
    manifest = dict(dump=dump.name, snapshotSha256=digest(temporary), snapshotBytes=temporary.stat().st_size,
                    evidenceSha256={name: digest(root / name) for name in proof_files},
                    database=state, first=grant['first'], end=grant['end'], utcFrom=grant['utcFrom'], utcTo=grant['utcTo'],
                    capturedAt=time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime()))
    os.replace(temporary, dump)
    manifest_path = root / 'cfx-full7-snapshot.json'
    partial = manifest_path.with_suffix('.partial')
    with partial.open('w') as handle:
        json.dump(manifest, handle, indent=2)
        handle.write('\n')
        handle.flush()
        os.fsync(handle.fileno())
    os.replace(partial, manifest_path)
    print(manifest_path, flush=True)


def run_snapshot(root):
    grant = load(root / 'grant.json')
    require((grant['project'], grant['first'], grant['end'], grant['utcFrom'], grant['utcTo'], grant['batch']) ==
            (PROJECT, 161979360, 162160037, 1796256000, 1796860800, 256), 'wrong frozen grant')
    with (root / 'snapshot.lock').open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        manifest_path = root / 'cfx-full7-snapshot.json'
        if manifest_path.exists():
            require(digest(root / 'cfx-full7.dump') == load(manifest_path)['snapshotSha256'], 'published snapshot changed')
            return
        while not (root / 'http-complete.json').exists():
            require(time.time() < (grant['deadline'] / 1000) + 60, 'no successful HTTP evidence before frozen execution budget ended')
            supervisor = int((root / 'supervisor.pid').read_text())
            try:
                os.kill(supervisor, 0)
            except ProcessLookupError:
                raise RuntimeError('HTTP supervisor stopped without publishing result; retain partial run evidence') from None
            time.sleep(15)
        snapshot(root, grant)


if __name__ == '__main__':
    run_snapshot(Path(sys.argv[1]).resolve())
