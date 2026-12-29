import hashlib
import tempfile
import unittest
from dataclasses import replace
from pathlib import Path
from unittest.mock import patch

from deploy.pi import provision as installer


class SetupTest(unittest.TestCase):
    def settings(self):
        return installer.Settings(
            Path("/tmp/release"),
            "0" * 64,
            Path("/tmp/tunnel"),
            "0" * 64,
            Path("/tmp/app.env"),
            Path("/tmp/key"),
            Path("/tmp/jwks"),
            "coffee_app",
            "coffee_db",
        )

    def test_check_never_installs_or_creates_database(self):
        with (
            patch(
                "deploy.pi.provision.preflight",
                return_value=installer.PreparedConfig("template", "profile", "key", "jwks"),
            ),
            patch("deploy.pi.provision.run") as run,
            patch("deploy.pi.provision.generate_config.write_config") as write,
        ):
            installer.setup(self.settings(), check_only=True, start=False)
            run.assert_not_called()
            write.assert_not_called()

    def test_failed_preflight_makes_no_changes(self):
        with (
            patch("deploy.pi.provision.preflight", side_effect=ValueError("unsafe host")),
            patch("deploy.pi.provision.run") as run,
            patch("deploy.pi.provision.generate_config.write_config") as write,
        ):
            with self.assertRaises(ValueError):
                installer.setup(self.settings(), check_only=False, start=True)
            run.assert_not_called()
            write.assert_not_called()

    def test_setup_creates_private_config_and_migrates_without_starting(self):
        template = installer.generate_config.TEMPLATE.read_text()
        with tempfile.TemporaryDirectory() as directory:
            config = Path(directory) / "config"
            with (
                patch("deploy.pi.provision.CONFIG", config),
                patch(
                    "deploy.pi.provision.preflight",
                    return_value=installer.PreparedConfig(template, "profile", "key", "jwks"),
                ),
                patch("deploy.pi.provision.run") as run,
                patch("deploy.pi.provision.os.chown"),
                patch("deploy.pi.provision.grp.getgrnam") as group,
                patch("deploy.pi.provision.generate_config.create_role") as role,
                patch("deploy.pi.provision.restore_database") as restore,
            ):
                group.return_value.gr_gid = 123
                installer.setup(self.settings(), check_only=False, start=False)
                self.assertTrue((config / "app.env").exists())
                self.assertEqual((config / "app.env").stat().st_mode & 0o777, 0o600)
                role.assert_called_once()
                restore.assert_called_once_with(self.settings())
                commands = [call.args[0][0] for call in run.call_args_list]
                self.assertEqual(commands, ["python3", "systemd-run"])

    def test_restore_failure_never_starts_services(self):
        template = installer.generate_config.TEMPLATE.read_text()
        with tempfile.TemporaryDirectory() as directory:
            with (
                patch("deploy.pi.provision.CONFIG", Path(directory) / "config"),
                patch(
                    "deploy.pi.provision.preflight",
                    return_value=installer.PreparedConfig(template, "profile", "key", "jwks"),
                ),
                patch("deploy.pi.provision.run") as run,
                patch("deploy.pi.provision.os.chown"),
                patch("deploy.pi.provision.grp.getgrnam") as group,
                patch("deploy.pi.provision.generate_config.create_role"),
                patch(
                    "deploy.pi.provision.restore_database",
                    side_effect=RuntimeError("restore failed"),
                ),
            ):
                group.return_value.gr_gid = 123
                with self.assertRaises(RuntimeError):
                    installer.setup(self.settings(), check_only=False, start=True)
                self.assertEqual([call.args[0][0] for call in run.call_args_list], ["python3"])

    def test_tunnel_profile_only_targets_loopback_and_known_issuer(self):
        app = {
            "COFFEE_LAB_MCP_RESOURCE": "https://api.openai.com/v1/mcp/tunnel_fixture",
            "COFFEE_LAB_MCP_ISSUER": "https://issuer.example.net/",
        }
        profile = installer.tunnel_profile(app)
        self.assertIn("https://issuer.example.net", profile)
        self.assertIn("http://127.0.0.1:4318/mcp", profile)
        self.assertIn("file:/run/credentials/coffee-lab-tunnel.service/runtime.key", profile)
        app["COFFEE_LAB_MCP_ISSUER"] = "http://issuer.example.net/"
        with self.assertRaises(ValueError):
            installer.tunnel_profile(app)

    def test_setup_settings_refuse_unknown_fields(self):
        example = (installer.generate_config.HERE / "config/setup.toml.example").read_text()
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "setup.toml"
            path.write_text(example + '\nunknown = "invalid"\n')
            path.chmod(0o600)
            with self.assertRaises(ValueError):
                installer.Settings.load(path)

    def test_settings_load_with_private_permissions(self):
        example = (installer.generate_config.HERE / "config/setup.toml.example").read_text()
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "setup.toml"
            path.write_text(example)
            path.chmod(0o600)
            self.assertEqual(installer.Settings.load(path).db_role, "coffee_lab_app")
            path.chmod(0o644)
            with self.assertRaises(ValueError):
                installer.Settings.load(path)

    def configured_template(self):
        template = installer.generate_config.TEMPLATE.read_text()
        replacements = {
            "REPLACE_HOST.REPLACE_TAILNET.ts.net": "coffee-pi.example.ts.net",
            "REPLACE_EXACT_OWNER_LOGIN": "owner@example.net",
            "REPLACE_ISSUER": "issuer.example.net",
            "REPLACE_TUNNEL_ID": "tunnel_fixture",
            "REPLACE_OWNER_SUBJECT": "fixture-owner",
            "REPLACE_PUBLIC_OAUTH_CLIENT_ID": "fixture-client",
        }

        for placeholder, value in replacements.items():
            template = template.replace(placeholder, value)

        return template

    def test_read_template_accepts_the_canonical_tailnet_origin(self):
        template = self.configured_template()

        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "app.settings.env"
            path.write_text(template)
            path.chmod(0o600)

            original, settings = installer.read_template(path)

            self.assertEqual(original, template)
            self.assertEqual(settings["COFFEE_LAB_WEB_ORIGIN"], "https://coffee-pi.example.ts.net")

            for invalid_origin in (
                "http://coffee-pi.example.ts.net",
                "https://coffee-pi.example.ts.net:443",
                "https://coffee-pi.example.ts.net:8443",
                "https://coffee-pi.example.ts.net/",
                "https://coffee-pi.example.net",
            ):
                with self.subTest(origin=invalid_origin):
                    path.write_text(
                        template.replace("https://coffee-pi.example.ts.net", invalid_origin)
                    )
                    with self.assertRaises(ValueError):
                        installer.read_template(path)

    def test_preflight_validates_real_configuration_files(self):
        with tempfile.TemporaryDirectory() as folder:
            directory = Path(folder)
            release = directory / "release.tar.gz"
            tunnel = directory / "tunnel.zip"
            app_settings = directory / "app.settings.env"
            key_file = directory / "tunnel.key"
            jwks = directory / "public-jwks.json"

            release.write_bytes(b"fixture release")
            tunnel.write_bytes(b"fixture tunnel")
            app_settings.write_text(self.configured_template())
            key_file.write_text("fixture")
            jwks.write_text('{"keys":[{"kty":"RSA","n":"fixture","e":"AQAB"}]}')

            for path in (app_settings, key_file, jwks):
                path.chmod(0o600)

            settings = replace(
                self.settings(),
                release=release,
                release_sha256=hashlib.sha256(release.read_bytes()).hexdigest(),
                tunnel=tunnel,
                tunnel_sha256=hashlib.sha256(tunnel.read_bytes()).hexdigest(),
                app_settings=app_settings,
                tunnel_key=key_file,
                jwks=jwks,
            )

            # Mock only the host and database checks. The parser, checksum
            # verification and file-permission checks run against real fixtures.
            with (
                patch.object(installer, "check_host"),
                patch.object(installer, "assert_unused_database") as check_database,
            ):
                prepared = installer.preflight(settings)

                self.assertIn("https://issuer.example.net", prepared.tunnel_profile)
                self.assertEqual(prepared.public_jwks, jwks.read_text())
                check_database.assert_called_once_with(settings)

                jwks.write_text('{"keys":[{"kty":"RSA","d":"fixture"}]}')
                with self.assertRaisesRegex(ValueError, "only public signing keys"):
                    installer.preflight(settings)

                release.write_bytes(b"changed fixture")
                with self.assertRaisesRegex(ValueError, "checksum mismatch"):
                    installer.preflight(settings)

    def test_activation_requires_healthy_power(self):
        with (
            patch.object(installer, "power_ok", return_value=False),
            patch.object(installer, "run") as run,
        ):
            with self.assertRaisesRegex(ValueError, "Power became unhealthy"):
                installer.activate_services()

            run.assert_not_called()

    def test_activation_starts_watchdog_before_app(self):
        with (
            patch.object(installer, "power_ok", return_value=True),
            patch.object(installer, "run") as run,
        ):
            installer.activate_services()

            commands = [call.args[0] for call in run.call_args_list]
            self.assertEqual(
                commands,
                [
                    ["systemctl", "enable", "--now", "coffee-lab-watchdog.timer"],
                    [
                        "systemctl",
                        "enable",
                        "--now",
                        "coffee-lab.service",
                        "coffee-lab-tunnel.service",
                    ],
                    ["systemctl", "enable", "--now", "coffee-lab-backup.timer"],
                ],
            )
