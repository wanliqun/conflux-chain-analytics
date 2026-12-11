import ast
import copy
from pathlib import Path
import unittest


directory = Path(__file__).resolve().parent
source = ast.parse((directory / 'cca-i06-full-verify.py').read_text())
function = next(node for node in source.body
                if isinstance(node, ast.FunctionDef) and node.name == 'validate_grant_interval')
namespace = {'ORIGINAL_RUNTIME_MS': 14 * 3600 * 1000, 'RECOVERY_RUNTIME_MS': 10 * 3600 * 1000}
exec(compile(ast.Module(body=[function], type_ignores=[]), str(directory / 'cca-i06-full-verify.py'), 'exec'), namespace)
validate_grant_interval = namespace['validate_grant_interval']


class GrantIntervalTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.original = {'started': 1_000, 'deadline': 1_000 + 14 * 3600 * 1000}
        cls.recovery = {
            **cls.original,
            'previousDeadline': cls.original['deadline'],
            'recoveryStarted': cls.original['deadline'] + 2_500,
            'deadline': cls.original['deadline'] + 2_500 + 10 * 3600 * 1000,
            'recoveryAuthorized': 'test-approved-recovery',
        }

    def test_accepts_original_interval(self):
        self.assertEqual(validate_grant_interval(self.original), self.original['deadline'])

    def test_accepts_approved_recovery_interval(self):
        self.assertEqual(validate_grant_interval(self.recovery), self.recovery['deadline'])

    def test_rejects_recovery_with_original_duration(self):
        invalid = copy.deepcopy(self.recovery)
        invalid['deadline'] = invalid['recoveryStarted'] + 14 * 3600 * 1000
        with self.assertRaises(AssertionError):
            validate_grant_interval(invalid)

    def test_rejects_recovery_without_authorization(self):
        invalid = copy.deepcopy(self.recovery)
        invalid.pop('recoveryAuthorized')
        with self.assertRaises(AssertionError):
            validate_grant_interval(invalid)


if __name__ == '__main__':
    unittest.main()
