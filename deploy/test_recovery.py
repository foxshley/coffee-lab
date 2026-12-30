"""The recovery path cannot replace an existing database or hide an incomplete restore."""

import contextlib
import io
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from deploy.docker import provision as docker
from deploy.docker import recovery


class RecoveryTest(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.addCleanup(self.folder.cleanup)
        self.settings = docker.ContainerSettings(Path(self.folder.name).resolve() / "state", 45140)
        docker.mark_ready(self.settings, docker.initialize_state(self.settings))
        self.credentials = (self.settings.state / "db.env").read_bytes()

        self.stack = contextlib.ExitStack()
        self.addCleanup(self.stack.close)
        for name in ("check_engine", "check_port", "build_image", "prepare_database", "verify_web"):
            setattr(self, name, self.stack.enter_context(patch.object(docker, name)))
        self.exists = self.stack.enter_context(
            patch.object(docker, "database_volume_exists", return_value=False)
        )
        self.services = self.stack.enter_context(
            patch.object(recovery, "project_services", return_value=set())
        )
        self.ownership = self.stack.enter_context(patch.object(recovery, "require_owned_volume"))
        self.empty = self.stack.enter_context(patch.object(recovery, "ensure_empty_database"))
        self.compose = self.stack.enter_context(patch.object(docker, "compose"))
        self.restore = self.stack.enter_context(patch.object(recovery, "restore_archive"))
        self.validate_archive = self.stack.enter_context(patch.object(recovery, "validate_archive"))
        self.stack.enter_context(contextlib.redirect_stdout(io.StringIO()))

    def backup(self):
        path = Path(self.folder.name) / "source.dump"
        path.write_bytes(b"PGDMP synthetic test archive")
        return path

    def test_missing_volume_empty_recovery_migrates_and_starts(self):
        recovery.recover(self.settings, None)

        self.build_image.assert_called_once_with(self.settings)
        self.empty.assert_called_once_with(self.settings)
        self.restore.assert_not_called()
        self.prepare_database.assert_called_once()
        self.verify_web.assert_called_once_with(self.settings)
        self.assertFalse(self.settings.recovery_file.exists())
        self.assertEqual((self.settings.state / "db.env").read_bytes(), self.credentials)

    def test_recovery_refuses_existing_volume(self):
        self.exists.return_value = True
        with self.assertRaisesRegex(ValueError, "Existing Docker data"):
            recovery.recover(self.settings, self.backup())
        self.build_image.assert_not_called()
        self.compose.assert_not_called()

    def test_recovery_refuses_existing_containers(self):
        self.services.return_value = {"db"}
        with self.assertRaisesRegex(ValueError, "Existing Docker data"):
            recovery.recover(self.settings, None)
        self.compose.assert_not_called()

    def test_restore_failure_blocks_start_and_preserves_credentials(self):
        self.restore.side_effect = RuntimeError("invalid archive")
        with self.assertRaisesRegex(RuntimeError, "invalid archive"):
            recovery.recover(self.settings, self.backup())

        self.assertEqual(recovery.read_journal(self.settings)["phase"], "prepared")
        self.prepare_database.assert_not_called()
        self.verify_web.assert_not_called()
        self.assertEqual((self.settings.state / "db.env").read_bytes(), self.credentials)
        with self.assertRaisesRegex(ValueError, "recovery is incomplete"):
            docker.require_database(self.settings, docker.read_state(self.settings))

    def test_retry_requires_same_backup_and_never_overwrites_schema(self):
        source = self.backup()
        self.restore.side_effect = RuntimeError("interrupted")
        with self.assertRaises(RuntimeError):
            recovery.recover(self.settings, source)

        self.exists.return_value = True
        self.services.return_value = {"db"}
        with self.assertRaisesRegex(ValueError, "same operation"):
            recovery.recover(self.settings, None)

        self.empty.side_effect = ValueError("Recovery found an existing schema")
        with self.assertRaisesRegex(ValueError, "existing schema"):
            recovery.recover(self.settings, source)
        self.restore.assert_called_once()
        self.prepare_database.assert_not_called()

    def test_resume_after_restore_does_not_restore_again(self):
        source = self.backup()
        self.prepare_database.side_effect = RuntimeError("migration failed")
        with self.assertRaises(RuntimeError):
            recovery.recover(self.settings, source)

        self.assertEqual(recovery.read_journal(self.settings)["phase"], "restored")
        self.exists.return_value = True
        self.services.return_value = {"db"}
        self.prepare_database.side_effect = None
        recovery.recover(self.settings, source)
        self.restore.assert_called_once()
        self.assertFalse(self.settings.recovery_file.exists())

    def test_invalid_archive_body_never_marks_recovery_or_creates_volume(self):
        self.validate_archive.side_effect = RuntimeError("invalid archive")
        with self.assertRaisesRegex(RuntimeError, "invalid archive"):
            recovery.recover(self.settings, self.backup())
        self.assertFalse(self.settings.recovery_file.exists())
        self.build_image.assert_not_called()
        self.compose.assert_not_called()

    def test_bad_archive_never_creates_resources(self):
        source = self.backup()
        source.write_bytes(b"this is not a backup")
        with self.assertRaisesRegex(ValueError, "custom-format"):
            recovery.recover(self.settings, source)
        self.build_image.assert_not_called()
        self.compose.assert_not_called()


if __name__ == "__main__":
    unittest.main()
