"""Host preparation tests. No package installation or network access."""

import contextlib
import io
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from deploy import cli, dependencies, remote, wizard


class DependencyDispatchTest(unittest.TestCase):
    def test_optional_tailscale_defaults_to_off(self):
        fields = cli.configuration_fields("pi", "dependencies")
        form = wizard.FormState(fields)
        selection = wizard.Selection("pi", "dependencies", form.result())

        cli.validate_selection(selection)
        self.assertEqual(cli.selection_arguments(selection), ["--target", "pi", "--dependencies"])

        form.handle_key(" ")
        selection = wizard.Selection("pi", "dependencies", form.result())
        args = cli.parser().parse_args(cli.selection_arguments(selection))
        self.assertTrue(args.with_tailscale)
        with patch.object(dependencies, "install") as install:
            cli.dispatch(args)
        install.assert_called_once_with("pi", True)

    def test_tailscale_cannot_be_enabled_during_normal_deployment(self):
        args = cli.parser().parse_args(["--target", "docker", "--start", "--with-tailscale"])
        with self.assertRaisesRegex(ValueError, "requires --dependencies"):
            cli.dispatch(args)

    def test_remote_install_keeps_strict_host_verification(self):
        command = remote.command(
            "user@server", "/srv/coffee lab", None, 4104, "dependencies", with_tailscale=True
        )
        self.assertIn("StrictHostKeyChecking=yes", command)
        self.assertTrue(command[-1].endswith("--dependencies --with-tailscale"))
        self.assertIn("cd '/srv/coffee lab'", command[-1])


class LinuxDependencyTest(unittest.TestCase):
    def test_pi_rejects_unsupported_architecture(self):
        with (
            patch.object(
                dependencies.platform,
                "freedesktop_os_release",
                return_value={"ID": "debian", "VERSION_CODENAME": "trixie"},
            ),
            patch.object(dependencies.platform, "machine", return_value="x86_64"),
        ):
            with self.assertRaisesRegex(ValueError, "architecture"):
                dependencies.linux_distribution("pi")

    def test_pi_power_gate_precedes_every_installation_write(self):
        with (
            patch.object(dependencies, "linux_distribution", return_value=("debian", "trixie")),
            patch.object(dependencies, "installed", return_value=False),
            patch.object(dependencies.shutil, "which", return_value=None),
            patch.object(dependencies.pi, "power_ok", return_value=False),
            patch.object(dependencies, "apt") as apt,
            patch.object(dependencies, "add_repository") as add_repository,
        ):
            with self.assertRaisesRegex(ValueError, "Unhealthy Pi power"):
                dependencies.install_linux("pi", True)

        apt.assert_not_called()
        add_repository.assert_not_called()

    def test_existing_pi_packages_are_untouched_even_when_power_is_unhealthy(self):
        with (
            patch.object(dependencies, "linux_distribution", return_value=("debian", "trixie")),
            patch.object(dependencies, "installed", return_value=True),
            patch.object(dependencies.shutil, "which", return_value="/usr/bin/tailscale"),
            patch.object(dependencies.pi, "power_ok") as power,
            patch.object(dependencies, "apt") as apt,
            contextlib.redirect_stdout(io.StringIO()),
        ):
            dependencies.install_linux("pi", True)

        power.assert_not_called()
        apt.assert_not_called()

    def test_pi_installs_missing_runtime_packages_without_tailscale_by_default(self):
        with (
            patch.object(dependencies, "linux_distribution", return_value=("debian", "trixie")),
            patch.object(dependencies, "installed", side_effect=lambda p: p != "libsctp1"),
            patch.object(dependencies.pi, "power_ok", return_value=True),
            patch.object(dependencies.os, "geteuid", return_value=0),
            patch.object(dependencies, "apt") as apt,
            patch.object(dependencies, "add_repository") as repository,
            contextlib.redirect_stdout(io.StringIO()),
        ):
            dependencies.install_linux("pi", False)

        apt.assert_any_call(
            "install", "-y", "--no-install-recommends", "--no-remove", "--no-upgrade", "libsctp1"
        )
        repository.assert_not_called()

    def test_fresh_docker_and_opt_in_tailscale_use_signed_vendor_repositories(self):
        with (
            patch.object(dependencies, "linux_distribution", return_value=("ubuntu", "noble")),
            patch.object(dependencies, "installed", return_value=False),
            patch.object(dependencies.shutil, "which", return_value=None),
            patch.object(dependencies.os, "geteuid", return_value=0),
            patch.object(dependencies, "apt") as apt,
            patch.object(dependencies, "check_repository"),
            patch.object(dependencies, "add_repository") as add_repository,
            contextlib.redirect_stdout(io.StringIO()),
        ):
            dependencies.install_linux("docker", True)

        repositories = [call.args[0] for call in add_repository.call_args_list]
        self.assertEqual([repo.name for repo in repositories], ["docker", "tailscale"])
        self.assertIn(
            b"Signed-By: /etc/apt/keyrings/coffee-lab-docker.asc", repositories[0].source()
        )
        self.assertIn(b"Suites: noble", repositories[1].source())
        apt.assert_any_call(
            "install",
            "-y",
            "--no-install-recommends",
            "--no-remove",
            "--no-upgrade",
            *dependencies.DOCKER_PACKAGES,
        )
        apt.assert_any_call(
            "install",
            "-y",
            "--no-install-recommends",
            "--no-remove",
            "--no-upgrade",
            "tailscale",
            "iproute2",
        )

    def test_existing_container_runtime_is_not_replaced(self):
        with (
            patch.object(dependencies, "linux_distribution", return_value=("debian", "trixie")),
            patch.object(dependencies, "installed", return_value=True),
            patch.object(dependencies.shutil, "which", return_value=None),
            patch.object(dependencies, "apt") as apt,
        ):
            with self.assertRaisesRegex(ValueError, "Existing container runtime"):
                dependencies.install_linux("docker", False)
        apt.assert_not_called()

    def test_existing_repository_file_is_never_overwritten(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "example.sources"
            path.write_bytes(b"existing")
            with patch.object(dependencies, "assert_root_controlled"):
                with self.assertRaisesRegex(ValueError, "differs"):
                    dependencies.write_new_file(path, b"replacement")
            self.assertEqual(path.read_bytes(), b"existing")


class MacDependencyTest(unittest.TestCase):
    def test_installed_clients_are_preserved(self):
        with (
            patch.object(dependencies.shutil, "which", return_value="/usr/local/bin/installed"),
            patch.object(dependencies, "compose_available", return_value=True),
            patch.object(dependencies.subprocess, "run") as run,
            contextlib.redirect_stdout(io.StringIO()),
        ):
            dependencies.install_macos(True)

        run.assert_not_called()

    def test_no_tailscale_cask_without_opt_in(self):
        with (
            patch.object(
                dependencies.shutil,
                "which",
                side_effect=lambda tool: "/opt/homebrew/bin/brew" if tool == "brew" else None,
            ),
            patch.object(dependencies.Path, "exists", return_value=False),
            patch.object(dependencies.os, "geteuid", return_value=501),
            patch.object(dependencies.subprocess, "run") as run,
            contextlib.redirect_stdout(io.StringIO()),
        ):
            dependencies.install_macos(False)

        run.assert_called_once_with(
            ["brew", "install", "--cask", "docker-desktop"],
            check=True,
            stdin=dependencies.subprocess.DEVNULL,
        )
