import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import setup as installer


class SetupTest(unittest.TestCase):
    def settings(self):
        return installer.Settings(Path("/tmp/release"), "0" * 64, Path("/tmp/tunnel"),
                                  "0" * 64, Path("/tmp/app.env"), Path("/tmp/key"),
                                  Path("/tmp/jwks"), "coffee_app", "coffee_db")

    def test_check_never_installs_or_creates_database(self):
        with patch("setup.preflight", return_value=("template", "profile", "key", "jwks")), \
                patch("setup.run") as run, patch("setup.generate_config.write_config") as write:
            installer.setup(self.settings(), check_only=True, start=False)
            run.assert_not_called()
            write.assert_not_called()

    def test_failed_preflight_makes_no_changes(self):
        with patch("setup.preflight", side_effect=ValueError("unsafe host")), \
                patch("setup.run") as run, patch("setup.generate_config.write_config") as write:
            with self.assertRaises(ValueError):
                installer.setup(self.settings(), check_only=False, start=True)
            run.assert_not_called()
            write.assert_not_called()

    def test_setup_creates_private_config_and_migrates_without_starting(self):
        template = installer.generate_config.TEMPLATE.read_text()
        with tempfile.TemporaryDirectory() as directory:
            config = Path(directory) / "config"
            with patch("setup.CONFIG", config), \
                    patch("setup.preflight", return_value=(template, "profile", "key", "jwks")), \
                    patch("setup.run") as run, patch("setup.os.chown"), \
                    patch("setup.grp.getgrnam") as group, \
                    patch("setup.generate_config.create_role") as role, \
                    patch("setup.restore_database") as restore:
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
            with patch("setup.CONFIG", Path(directory) / "config"), \
                    patch("setup.preflight", return_value=(template, "profile", "key", "jwks")), \
                    patch("setup.run") as run, patch("setup.os.chown"), \
                    patch("setup.grp.getgrnam") as group, \
                    patch("setup.generate_config.create_role"), \
                    patch("setup.restore_database", side_effect=RuntimeError("restore failed")):
                group.return_value.gr_gid = 123
                with self.assertRaises(RuntimeError):
                    installer.setup(self.settings(), check_only=False, start=True)
                self.assertEqual([call.args[0][0] for call in run.call_args_list], ["python3"])

    def test_tunnel_profile_only_targets_loopback_and_known_issuer(self):
        app = {"COFFEE_LAB_MCP_RESOURCE": "https://api.openai.com/v1/mcp/tunnel_fixture",
               "COFFEE_LAB_MCP_ISSUER": "https://issuer.example.net/"}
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
            path.write_text(example + "\nunknown = \"invalid\"\n")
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
