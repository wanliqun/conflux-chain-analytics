from copy import deepcopy
import gzip
import importlib.util
import json
from pathlib import Path
import sys
import unittest


sys.dont_write_bytecode = True
directory = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location('segment', directory / 'verify-segment.py')
segment = importlib.util.module_from_spec(spec)
spec.loader.exec_module(segment)


class SegmentReplay(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        with gzip.open(directory / 'i06-t02-evidence.json.gz', 'rt') as archive:
            evidence = json.load(archive)
        with gzip.open(directory / 'i06-t02-independent-rpc.json.gz', 'rt') as archive:
            cls.capture = json.load(archive)['trace']
        cls.approval = evidence['approval']
        cls.snapshot = evidence['snapshot']
        rpc = segment.Rpc(cls.approval, capture=cls.capture)
        cls.logs, cls.facts, cls.proof, _ = rpc.collect()

    def test_independent_exact_match(self):
        result = segment.compare(self.snapshot, self.logs, self.facts, self.approval)
        self.assertEqual(result['duplicates'], [0, 0])
        self.assertEqual(len(self.logs), 121)
        self.assertEqual(len(self.facts), 7)

    def test_missing_extra_duplicate_and_payload(self):
        altered = deepcopy(self.logs)
        altered[0]['data'] += '00'
        extra = {**self.logs[0], 'logIndex': '0xffff'}
        for logs in (self.logs[1:], self.logs + [extra], self.logs + [self.logs[0]], altered):
            with self.subTest(logs=len(logs)), self.assertRaisesRegex(ValueError, 'event reconciliation differs'):
                segment.compare(self.snapshot, logs, self.facts, self.approval)

    def test_amount_difference_and_wrong_scan_source(self):
        altered = deepcopy(self.snapshot)
        row = next(row for row in altered['rows'] if row['fact'])
        row['fact']['amount_drip'] = '123'
        with self.assertRaisesRegex(ValueError, 'business facts differ'):
            segment.compare(altered, self.logs, self.facts, self.approval)
        altered['scans'][0]['finalSourceId'] = 'a' * 64
        with self.assertRaisesRegex(ValueError, 'scan source differs'):
            segment.compare(altered, self.logs, self.facts, self.approval)

    def test_chain_and_utc_approval_bounds(self):
        for changes in ({'last': self.approval['last'] + 1}, {'utcTo': self.approval['utcFrom']},
                        {'registration': 'production'}):
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                segment.approval({**self.approval, **changes})
        with self.assertRaisesRegex(ValueError, 'pivot outside approval'):
            segment.Rpc(self.approval, capture=[]).call('cfx_getBlockByEpochNumber', [hex(self.approval['first'] - 2), False])

    def test_future_or_malformed_upper_edge_never_verifies(self):
        capture = deepcopy(self.capture)
        row = next(row for row in capture if row['request']['method'] == 'cfx_epochNumber')
        body = json.loads(row['body'])
        body['result'] = hex(self.approval['last'])
        row['body'] = segment.encode(body).decode()
        row['responseBytes'] = len(row['body'].encode())
        with self.assertRaisesRegex(ValueError, 'upper UTC boundary is not finalized'):
            segment.Rpc(self.approval, capture=capture).collect()
        with self.assertRaises(AssertionError):
            grant = {**self.approval, 'utcTo': self.approval['utcTo'] + 60}
            segment.Rpc(grant, capture=self.capture).collect()

    def test_rate_error_and_request_budget(self):
        capture = deepcopy(self.capture)
        row = capture[0]
        row['body'] = segment.encode({'jsonrpc': '2.0', 'id': 1, 'error': {'code': -32005}}).decode()
        row['responseBytes'] = len(row['body'].encode())
        rpc = segment.Rpc(self.approval, capture=capture)
        with self.assertRaisesRegex(ValueError, '-32005'):
            rpc.collect()
        self.assertEqual(len(rpc.trace), 1)
        grant = {**self.approval, 'budget': {**self.approval['budget'], 'requests': 1}}
        with self.assertRaisesRegex(ValueError, 'budget exceeded'):
            segment.Rpc(grant, capture=self.capture).collect()


if __name__ == '__main__':
    unittest.main()
