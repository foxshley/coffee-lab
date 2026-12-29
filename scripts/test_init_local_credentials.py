import stat
import tempfile
import unittest
from pathlib import Path

from init_local_credentials import initialize


class LocalCredentialsTest(unittest.TestCase):
    def test_private_password_is_generated_and_not_overwritten(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "password"
            self.assertTrue(initialize(path))
            original = path.read_bytes()
            self.assertEqual(stat.S_IMODE(path.stat().st_mode), 0o600)
            self.assertEqual(len(original.strip()), 64)
            self.assertFalse(initialize(path))
            self.assertEqual(path.read_bytes(), original)

    def test_refuses_public_file_and_symlink(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "password"
            initialize(path)
            path.chmod(0o644)
            with self.assertRaises(ValueError):
                initialize(path)
            link = Path(directory) / "link"
            link.symlink_to(path)
            with self.assertRaises(ValueError):
                initialize(link)
