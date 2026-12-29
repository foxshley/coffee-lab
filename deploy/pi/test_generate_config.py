import base64
import stat
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from generate_config import (
    TEMPLATE,
    create_role,
    database_credentials,
    read_private,
    render_config,
    write_config,
)


class GenerateConfigTest(unittest.TestCase):
    def test_generated_values_are_unique_and_valid(self):
        template = TEMPLATE.read_text()
        first = render_config(template, "coffee_service", "coffee_database")
        second = render_config(template, "coffee_service", "coffee_database")
        self.assertNotEqual(first, second)
        role, password = database_credentials(first)
        self.assertEqual(role, "coffee_service")
        self.assertEqual(len(password), 64)
        settings = dict(
            line.split("=", 1)
            for line in first.splitlines()
            if "=" in line and not line.startswith("#")
        )
        self.assertEqual(len(base64.b64decode(settings["SECRET_KEY_BASE"])), 64)
        self.assertEqual(len(settings["RELEASE_COOKIE"]), 64)
        self.assertIn("COFFEE_LAB_MCP_ISSUER=", first)

    def test_refuses_invalid_identifiers_and_duplicate_fields(self):
        with self.assertRaises(ValueError):
            render_config(TEMPLATE.read_text(), "invalid role", "database")
        with self.assertRaises(ValueError):
            render_config(TEMPLATE.read_text() + "\nDATABASE_URL=\n", "coffee", "database")

    def test_private_file_not_overwritten(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "app.env"
            content = render_config(TEMPLATE.read_text(), "coffee", "database")
            write_config(path, content)
            self.assertEqual(stat.S_IMODE(path.stat().st_mode), 0o600)
            self.assertEqual(read_private(path), content)
            with self.assertRaises(FileExistsError):
                write_config(path, "different")
            self.assertEqual(read_private(path), content)
            path.chmod(0o644)
            with self.assertRaises(ValueError):
                read_private(path)

    def test_password_not_passed_as_command_argument(self):
        content = render_config(TEMPLATE.read_text(), "coffee", "database")
        _, password = database_credentials(content)
        with (
            patch("generate_config.os.geteuid", return_value=0),
            patch("generate_config.subprocess.run") as run,
        ):
            run.return_value.returncode = 0
            create_role(content)
            args, kwargs = run.call_args
            self.assertNotIn(password, " ".join(args[0]))
            self.assertEqual(kwargs["input"], password + "\n" + password + "\n")
            self.assertIn("--no-superuser", args[0])
            self.assertIn("--no-createdb", args[0])
