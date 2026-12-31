"""Regression tests for the target dispatcher, TUI and portable installation."""

import contextlib
import curses
import io
import os
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import patch

from deploy import cli, remote, wizard
from deploy.docker import provision as container
from deploy.terminal_process import MAX_LINES, OutputBuffer, TerminalOperation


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
                patch.object(container, "database_volume_exists", return_value=True),
                patch.object(container, "image_exists", return_value=True),
                patch.object(container, "build_image") as build,
                patch.object(container, "compose") as compose,
                contextlib.redirect_stdout(io.StringIO()),
            ):
                container.deploy(settings, action="install")

            build.assert_not_called()
            compose.assert_not_called()

    def test_missing_image_rebuilds_without_reinitializing_state(self):
        with tempfile.TemporaryDirectory() as folder:
            settings = self.settings(folder)
            container.mark_ready(settings, container.initialize_state(settings))
            original = (settings.state / "db.env").read_bytes()

            with (
                patch.object(container, "check_engine"),
                patch.object(container, "database_volume_exists", return_value=True),
                patch.object(container, "image_exists", return_value=False),
                patch.object(container, "run_docker", return_value=""),
                patch.object(container, "build_image") as build,
                patch.object(container, "prepare_database") as prepare,
                patch.object(container, "compose"),
                patch.object(container, "verify_web"),
                contextlib.redirect_stdout(io.StringIO()),
            ):
                container.deploy(settings, action="start")

            build.assert_called_once_with(settings)
            prepare.assert_called_once()
            self.assertEqual((settings.state / "db.env").read_bytes(), original)

    def test_ready_stack_requires_the_existing_database_volume(self):
        with tempfile.TemporaryDirectory() as folder:
            settings = self.settings(folder)
            container.mark_ready(settings, container.initialize_state(settings))

            with (
                patch.object(container, "check_engine"),
                patch.object(container, "run_docker", return_value="") as docker,
                self.assertRaisesRegex(ValueError, "Database volume is missing"),
            ):
                container.preflight(settings)

            docker.assert_called_once_with(
                settings,
                "volume",
                "ls",
                "-q",
                "--filter",
                f"name={settings.database_volume}",
                capture=True,
            )

    def test_recovery_marker_blocks_normal_start(self):
        with tempfile.TemporaryDirectory() as folder:
            settings = self.settings(folder)
            container.mark_ready(settings, container.initialize_state(settings))
            settings.recovery_file.write_text("{}")

            with (
                patch.object(container, "check_engine"),
                patch.object(container, "compose") as compose,
                self.assertRaisesRegex(ValueError, "recovery is incomplete"),
            ):
                container.deploy(settings, action="start")

            compose.assert_not_called()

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

    def test_remote_forwards_only_public_source_settings(self):
        with patch.dict(
            os.environ,
            {
                "COFFEE_LAB_SOURCE_URL": "https://example.com/source.tar.gz",
                "COFFEE_LAB_REQUIRE_SOURCE": "1",
                "COFFEE_LAB_SECRET": "synthetic-secret",
            },
            clear=True,
        ):
            command = remote.command("host", "/srv/coffee", None, 45140, "start")

        self.assertIn(
            "exec env COFFEE_LAB_SOURCE_URL=https://example.com/source.tar.gz", command[-1]
        )
        self.assertIn("COFFEE_LAB_REQUIRE_SOURCE=1", command[-1])
        self.assertNotIn("synthetic-secret", command[-1])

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
    def test_cancelled_interactive_menu_never_dispatches(self):
        with patch.object(wizard, "run", return_value=None):
            self.assertIsNone(cli.interactive(cli.parser()))

    def test_normal_docker_form_manages_state_automatically(self):
        form = wizard.FormState(cli.configuration_fields("docker"))
        self.assertEqual(form.result(), {"port": "4104"})
        form.handle_key("\x15")
        for character in "45140":
            form.handle_key(character)
        self.assertEqual(form.handle_key("\n"), "review")
        self.assertEqual(form.result(), {"port": "45140"})

    def test_recovery_menu_requires_explicit_choice_and_backup_path(self):
        fields = cli.configuration_fields("docker", "recover-restore")
        self.assertEqual([field.key for field in fields], ["port", "backup"])
        selection = wizard.Selection(
            "docker", "recover-restore", {"port": "4104", "backup": "/tmp/test backup.dump"}
        )
        args = cli.parser().parse_args(cli.selection_arguments(selection))
        self.assertEqual(args.action, "recover-restore")
        self.assertEqual(args.backup, "/tmp/test backup.dump")
        self.assertIsNone(args.state_dir)

    def test_contextual_restore_retains_target_and_port(self):
        selection = wizard.Selection(
            "ssh",
            "start",
            {"host": "pi@example.net", "checkout": "/srv/coffee-lab", "port": "45140"},
        )
        with (
            patch.object(wizard, "graphical_picker", return_value="recover-restore"),
            patch.object(wizard, "edit_form", return_value={"backup": "/srv/backup.dump"}),
            patch.object(wizard, "review", return_value="proceed"),
            patch.object(wizard, "run_operation", return_value="back") as operation,
        ):
            outcome = wizard.recover_in_place(
                None,
                selection,
                cli.configuration_fields,
                cli.validate_selection,
                cli.selection_arguments,
                (0, 0, 0),
            )
        self.assertEqual(outcome, "back")
        invoked = operation.call_args.args[1]
        self.assertEqual(invoked.target, selection.target)
        self.assertEqual(invoked.action, "recover-restore")
        self.assertEqual(invoked.values, {**selection.values, "backup": "/srv/backup.dump"})

    def test_contextual_empty_recovery_requires_review_without_reentering_port(self):
        selection = wizard.Selection("docker", "start", {"port": "45140"})
        with (
            patch.object(wizard, "graphical_picker", return_value="recover-empty"),
            patch.object(wizard, "edit_form") as form,
            patch.object(wizard, "review", return_value="cancel"),
            patch.object(wizard, "run_operation") as operation,
        ):
            outcome = wizard.recover_in_place(
                None,
                selection,
                cli.configuration_fields,
                cli.validate_selection,
                cli.selection_arguments,
                (0, 0, 0),
            )
        self.assertEqual(outcome, "back")
        form.assert_not_called()
        operation.assert_not_called()

    def test_missing_database_exit_opens_contextual_recovery_instead_of_result_screen(self):
        from deploy.errors import RECOVERY_REQUIRED_EXIT

        selection = wizard.Selection("docker", "start", {"port": "4104"})
        with (
            patch.object(wizard, "set_cursor"),
            patch.object(wizard, "draw_operation", return_value=0),
            patch.object(wizard, "read_key", return_value=None),
        ):
            outcome = wizard.run_operation(
                None,
                selection,
                [sys.executable, "-c", f"raise SystemExit({RECOVERY_REQUIRED_EXIT})"],
                (0, 0, 0),
            )
        self.assertEqual(outcome, "recover")

    def test_form_supports_cursor_movement_and_deletion(self):
        form = wizard.FormState([wizard.Field("port", "Port", "4104")])
        form.handle_key(curses.KEY_LEFT)
        form.handle_key(curses.KEY_BACKSPACE)
        form.handle_key("9")
        form.handle_key(curses.KEY_DC)
        self.assertEqual(form.result(), {"port": "419"})

    def test_form_escape_returns_back_without_dispatch(self):
        form = wizard.FormState(cli.configuration_fields("pi"))
        self.assertEqual(form.handle_key("\x1b"), "back")

    def test_invalid_port_is_reported_before_dispatch(self):
        selection = wizard.Selection(
            "docker", "check", {"state_dir": "/tmp/coffee-test", "port": "4105"}
        )
        with self.assertRaisesRegex(ValueError, "other than 4105"):
            cli.validate_selection(selection)

    def test_ssh_form_validation_and_arguments_preserve_spaces(self):
        selection = wizard.Selection(
            "ssh",
            "check",
            {
                "host": "user@server",
                "checkout": "/srv/coffee lab",
                "state_dir": "",
                "port": "45140",
            },
        )
        cli.validate_selection(selection)
        args = cli.parser().parse_args(cli.selection_arguments(selection))
        self.assertEqual(args.checkout, "/srv/coffee lab")
        self.assertIsNone(args.state_dir)
        self.assertEqual(args.action, "check")

    def test_review_in_small_window_requires_resize(self):
        class SmallWindow:
            def erase(self):
                pass

            def getmaxyx(self):
                return 12, 40

            def addnstr(self, *args):
                pass

            def refresh(self):
                pass

        fields = cli.configuration_fields("ssh")
        values = {item.key: item.initial for item in fields}
        self.assertFalse(
            wizard.draw_review(SmallWindow(), "ssh", "check", fields, values, 0, (0, 0, 0))
        )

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
        self.assertIn("Q Quit", window.rows[28])
        self.assertIn("COFFEE LAB", window.rows[1])


class TerminalOperationTest(unittest.TestCase):
    def test_output_buffer_bounds_and_sanitizes_control_sequences(self):
        output = OutputBuffer()
        output.append(b"\x1b[31mred\x1b[0m\rnext\n")
        self.assertEqual(output.snapshot(), ["red", "next"])
        output.append(("line\n" * (MAX_LINES + 5)).encode())
        self.assertEqual(len(output.snapshot()), MAX_LINES)

    def test_partial_output_preserves_multibyte_characters(self):
        output = OutputBuffer()
        value = "Café".encode("utf-8")
        output.append(value[:-1])
        output.append(value[-1:] + b"\n", final=True)
        self.assertEqual(output.snapshot(), ["Café"])

    def test_subprocess_captures_stdout_stderr_and_exit_status(self):
        operation = TerminalOperation(
            [
                sys.executable,
                "-u",
                "-c",
                "import sys; print('checking'); print('failure', file=sys.stderr); sys.exit(7)",
            ]
        )
        try:
            deadline = time.monotonic() + 5
            while not operation.complete and time.monotonic() < deadline:
                operation.poll()
                time.sleep(0.02)
            self.assertTrue(operation.complete)
            self.assertEqual(operation.returncode, 7)
            self.assertIn("checking", operation.output.snapshot())
            self.assertIn("failure", operation.output.snapshot())
        finally:
            operation.close()

    def test_cancel_signals_only_the_owned_process(self):
        operation = TerminalOperation([sys.executable, "-u", "-c", "import time; time.sleep(60)"])
        try:
            operation.cancel()
            deadline = time.monotonic() + 5
            while not operation.complete and time.monotonic() < deadline:
                operation.poll()
                time.sleep(0.02)
            self.assertTrue(operation.complete)
            self.assertNotEqual(operation.returncode, 0)
            self.assertIsNotNone(operation.cancelled_at)
        finally:
            operation.close()


if __name__ == "__main__":
    unittest.main()
