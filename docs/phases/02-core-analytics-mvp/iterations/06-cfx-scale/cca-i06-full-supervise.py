import json
import os
from pathlib import Path
import subprocess
import sys
import time


root = Path(sys.argv[1]).resolve()
grant = json.loads((root / 'grant.json').read_text())
deadline = grant['deadline'] / 1000
report = root / 'http-wrapper.log'
while not (root / 'verified-complete.json').exists():
    if time.time() >= deadline:
        raise TimeoutError('CFX verification did not complete inside the wall budget')
    try:
        os.kill(int((root / 'verification.pid').read_text()), 0)
    except ProcessLookupError:
        raise RuntimeError('CFX verifier exited before completion; inspect verification.log') from None
    time.sleep(15)
assert grant['project'] == 'cca-i06-t02-full7' and grant['image'] == 'cca-i06-t02:hour'
with report.open('ab') as output:
    subprocess.run(['docker', 'run', '--rm', '--pull=never', '--network', f"{grant['project']}_default", '--user', '0:0',
                    '-v', f'{root}:/evidence', '-v', f'{root}/cca-i06-full-http.mjs:/app/i06-full-http.mjs:ro',
                    '-e', 'DATABASE_URL=postgres://analytics_http:local_http@postgres:5432/analytics', grant['image'],
                    'node', 'i06-full-http.mjs'], stdout=output, stderr=output, check=True,
                   timeout=max(1, min(600, deadline - time.time())))
