"""Regression tests for the target dispatcher, TUI and portable installation."""

import contextlib
import io
import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from deploy import cli, remote, wizard
from deploy.docker import provision as container


class ContainerTest(unittest.TestCase):
    def settings(self, directory):
        return container.ContainerSettings(Path(directory).resolve() / "state", 45140)

    def test_check_never_creates_state(self):
        with tempfile.TemporaryDirectory() as folder:
            settings = self.settings(folder)
            with (
                patch.object(container, "check_engine"),
                patch.object(container, "run_docker", return_value=""),
                patch.object(container.socket, "socket"),
                contextlib.redirect_stdout(io.StringIO()),
            ):
                container.deploy(settings, action="check")

            self.assertFalse(settings.state.exists())

    def test_credentials_are_private_and_stable(self):
        with tempfile.TemporaryDirectory() as folder:
            settings = self.settings(folder)
            initial = container.initialize_state(settings)

            self.assertFalse(initial["ready"])
            self.assertEqual(container.read_state(settings), initial)
            self.assertEqual(settings.state.stat().st_mode & 0o777, 0o700)
            for filename in ("app.env", "db.env", "manifest.json"):
                self.assertEqual((settings.state / filename).stat().st_mode & 0o777, 0o600)

            with self.assertRaises(FileExistsError):
                container.initialize_state(settings)

            self.assertEqual(container.read_state(settings), initial)

    def test_changed_database_url_is_rejected(self):
        with tempfile.TemporaryDirectory() as folder:
            settings = self.settings(folder)
            container.initialize_state(settings)
            path = settings.state / "app.env"
            path.write_text(path.read_text().replace("@db:5432", "@external.example:5432"))

            with self.assertRaisesRegex(ValueError, "Invalid generated app"):
                container.read_state(settings)

    def test_existing_state_rejects_different_port(self):
        with tempfile.TemporaryDirectory() as folder:
            settings = self.settings(folder)
            container.initialize_state(settings)

            with self.assertRaisesRegex(ValueError, "same state directory and port"):
                container.read_state(container.ContainerSettings(settings.state, 45141))

    def test_ready_stack_is_not_reinstalled(self):
        with tempfile.TemporaryDirectory() as folder:
            settings = self.settings(folder)
            manifest = container.initialize_state(settings)
            container.mark_ready(settings, manifest)

            with (
                patch.object(container, "preflight", return_value=container.read_state(settings)),
                patch.object(container, "build_image") as build,
                patch.object(container, "compose") as compose,
                contextlib.redirect_stdout(io.StringIO()),
            ):
                container.deploy(settings, action="install")

            build.assert_not_called()
            compose.assert_not_called()

    def test_ready_stack_requires_the_existing_database_volume(self):
        with tempfile.TemporaryDirectory() as folder:
            settings = self.settings(folder)
            container.initialize_state(settings)
            container.mark_ready(
                settings, json.loads((settings.state / "manifest.json").read_text())
            )

            with (
                patch.object(container, "check_engine"),
                patch.object(container, "run_docker", return_value="") as docker,
            ):
                container.preflight(settings)

            docker.assert_any_call(
                settings, "volume", "inspect", f"{settings.project}_database", capture=True
            )

    def test_remote_docker_environment_is_not_inherited(self):
        settings = container.ContainerSettings(Path("/tmp/coffee-lab-example").resolve(), 45140)
        with patch.dict(
            os.environ,
            {
                "DOCKER_HOST": "ssh://unrelated",
                "COMPOSE_FILE": "/tmp/other.yaml",
                "BUILDX_BUILDER": "remote",
                "COFFEE_LAB_PORT": "9000",
            },
        ):
            environment = container.docker_environment(settings)

        self.assertNotIn("DOCKER_HOST", environment)
        self.assertNotIn("COMPOSE_FILE", environment)
        self.assertNotIn("BUILDX_BUILDER", environment)
        self.assertEqual(environment["COFFEE_LAB_PORT"], "45140")

    def test_setup_lock_refuses_parallel_operations(self):
        with tempfile.TemporaryDirectory() as folder:
            settings = self.settings(folder)
            container.initialize_state(settings)

            with container.installation_lock(settings):
                with self.assertRaisesRegex(ValueError, "already running"):
                    with container.installation_lock(settings):
                        self.fail("Concurrent installation lock was acquired")


class RemoteTest(unittest.TestCase):
    def test_remote_command_quotes_checkout_and_enforces_host_key(self):
        command = remote.command(
            "pi@example.net", "/srv/coffee lab", "/home/pi/coffee state", 45140, "check"
        )
        self.assertIn("StrictHostKeyChecking=yes", command)
        self.assertIn("BatchMode=yes", command)
        self.assertIn("cd '/srv/coffee lab'", command[-1])
        self.assertIn("--state-dir '/home/pi/coffee state'", command[-1])
        self.assertTrue(command[-1].endswith("--check"))

    def test_unsafe_host_and_relative_checkout_are_rejected(self):
        for host in ("-oProxyCommand=bad", "user@host;bad", "host space"):
            with self.subTest(host=host), self.assertRaises(ValueError):
                remote.command(host, "/srv/coffee", None, 45140, "start")

        with self.assertRaises(ValueError):
            remote.command("host", "relative/path", None, 45140, "start")

    def test_pi_flag_remains_backwards_compatible(self):
        args = cli.parser().parse_args(["--check", "--config", "/etc/coffee-lab/setup.toml"])
        with (
            patch.object(cli.pi.Settings, "load", return_value="settings"),
            patch.object(cli.pi, "setup") as setup,
        ):
            cli.dispatch(args)

        setup.assert_called_once_with("settings", check_only=True, start=False)


class WizardTest(unittest.TestCase):
    def test_plain_picker_can_cancel(self):
        with patch("builtins.input", return_value="q"), contextlib.redirect_stdout(io.StringIO()):
            self.assertEqual(wizard.plain_picker("Choose", wizard.TARGETS), "exit")

    def test_numbered_selection(self):
        with patch("builtins.input", return_value="2"), contextlib.redirect_stdout(io.StringIO()):
            self.assertEqual(wizard.plain_picker("Choose", wizard.TARGETS), "docker")

    def test_cancelled_interactive_menu_never_dispatches(self):
        with patch.object(wizard, "pick", return_value="exit"):
            self.assertIsNone(cli.interactive(cli.parser()))

    def test_draw_does_not_overlap_footer_in_normal_terminal(self):
        class Window:
            def __init__(self):
                self.rows = {}

            def getmaxyx(self):
                return 30, 88

            def erase(self):
                self.rows = {}

            def addnstr(self, row, column, text, length, style):
                self.rows[row] = text[:length]

            def refresh(self):
                pass

        window = Window()
        wizard.draw(window, "Choose a deployment target", wizard.TARGETS, 1, 0, (0, 0, 0))
        self.assertIn("Local Docker", "\n".join(window.rows.values()))
        self.assertIn("Q  Quit", window.rows[28])
        self.assertIn("COFFEE LAB", window.rows[1])


if __name__ == "__main__":
    unittest.main()
