import hashlib
import tempfile
import unittest
from pathlib import Path

from pull_native_backup import SSHBackupSource, pull_latest


class FakeSource:
    name = "coffee-lab-20261229T120000000000Z.dump"

    def __init__(self, data=b"example", digest=None):
        self.data = data
        self.digest = digest or hashlib.sha256(data).hexdigest()

    def latest(self):
        return self.name, self.digest

    def copy(self, name, output):
        output.write(self.data)


class PullTest(unittest.TestCase):
    def test_copy_duplicate_and_mismatch(self):
        with tempfile.TemporaryDirectory() as directory:
            destination = Path(directory)
            path, created = pull_latest(FakeSource(), destination)
            self.assertTrue(created)
            self.assertEqual(path.stat().st_mode & 0o777, 0o600)
            self.assertEqual(path.read_bytes(), b"example")
            self.assertFalse(pull_latest(FakeSource(), destination)[1])
            with self.assertRaises(FileExistsError):
                pull_latest(FakeSource(b"different"), destination)
            self.assertEqual(path.read_bytes(), b"example")

    def test_mismatch_leaves_no_files(self):
        with tempfile.TemporaryDirectory() as directory:
            with self.assertRaises(ValueError):
                pull_latest(FakeSource(digest="0" * 64), Path(directory))
            self.assertEqual(list(Path(directory).iterdir()), [])

    def test_ssh_target_rejects_injection(self):
        for target in ("-oProxyCommand=x", "pi@foo;cmd", "pi@", "foo", "pi@foo/bar"):
            with self.assertRaises(ValueError):
                SSHBackupSource(target)


if __name__ == "__main__":
    unittest.main()
