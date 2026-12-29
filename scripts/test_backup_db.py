import stat
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

from backup_db import write_archive


def command(code):
    return [sys.executable, "-c", code]


class BackupTest(unittest.TestCase):
    def test_private_verified_archive_cannot_overwrite_existing_file(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "backup.dump"
            dump = command("print('example archive')")
            listing = command("import sys; assert sys.stdin.read() == 'example archive\\n'")
            write_archive(path, dump, listing)
            self.assertEqual(path.read_text(), "example archive\n")
            self.assertEqual(stat.S_IMODE(path.stat().st_mode), 0o600)
            with self.assertRaises(FileExistsError):
                write_archive(path, command("print('replacement')"), listing)
            self.assertEqual(path.read_text(), "example archive\n")

    def test_size_cap_does_not_publish_partial_archive(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "backup.dump"
            with self.assertRaises(ValueError):
                write_archive(
                    path, command("print('x'*100)"), command("print('verified')"), max_bytes=10
                )
            self.assertFalse(path.exists())

    def test_failed_validation_cannot_leave_a_published_archive(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "backup.dump"
            with self.assertRaises(subprocess.CalledProcessError):
                write_archive(
                    path, command("print('damaged archive')"), command("raise SystemExit(1)")
                )
            self.assertFalse(path.exists())
            self.assertEqual(list(Path(directory).iterdir()), [])


if __name__ == "__main__":
    unittest.main()
