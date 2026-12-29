#!/usr/bin/env python3
"""Generate private release configuration and provision a new database role."""

from __future__ import annotations

import argparse
import base64
import os
import re
import secrets
import stat
import subprocess
import tempfile
from pathlib import Path
from urllib.parse import urlsplit

HERE = Path(__file__).resolve().parent
PROJECT = HERE.parents[1]
TEMPLATE = HERE / "config/app.env.example"
GENERATED_FIELDS = ("DATABASE_URL", "SECRET_KEY_BASE", "RELEASE_COOKIE")
IDENTIFIER = re.compile(r"[a-z_][a-z0-9_]{0,62}")


def identifier(value: str) -> str:
    if not IDENTIFIER.fullmatch(value):
        raise ValueError("Use a lowercase PostgreSQL identifier of at most 63 characters")
    return value


def render_config(template: str, role: str, database: str) -> str:
    """Generate credentials in memory and replace exactly the generated fields."""
    role, database = identifier(role), identifier(database)

    values = {
        "DATABASE_URL": "ecto://"
        + role
        + ":"
        + secrets.token_hex(32)
        + "@127.0.0.1:5432/"
        + database,
        "SECRET_KEY_BASE": base64.b64encode(secrets.token_bytes(64)).decode("ascii"),
        "RELEASE_COOKIE": secrets.token_hex(32),
    }

    counts = {key: 0 for key in GENERATED_FIELDS}
    lines = []

    for line in template.splitlines():
        key, _, _ = line.partition("=")
        if key in values:
            counts[key] += 1
            line = f"{key}={values[key]}"
        lines.append(line)

    if any(count != 1 for count in counts.values()):
        raise ValueError("Template must contain exactly one of every generated field")
    return "\n".join(lines) + "\n"


def private_parent(path: Path) -> Path:
    parent = path.parent.resolve(strict=True)
    info = parent.stat()

    if not stat.S_ISDIR(info.st_mode) or info.st_uid != os.geteuid() or info.st_mode & 0o022:
        raise ValueError(
            "Destination directory must be owned by the current user and not writable by others"
        )
    return parent / path.name


def write_config(destination: Path, content: str) -> None:
    """Publish a complete private file without replacing an existing destination."""
    destination = private_parent(destination.expanduser())
    if destination.is_relative_to(PROJECT):
        raise ValueError("Generated configuration must be outside the repository")

    temp = None
    try:
        with tempfile.NamedTemporaryFile(
            dir=destination.parent, prefix=".coffee-lab-config-", delete=False
        ) as out:
            temp = Path(out.name)
            os.fchmod(out.fileno(), 0o600)
            out.write(content.encode())
            out.flush()
            os.fsync(out.fileno())

        # A hard link publishes the completed file atomically and fails if it exists.
        os.link(temp, destination)
        fd = os.open(destination.parent, os.O_RDONLY | os.O_DIRECTORY)
        try:
            os.fsync(fd)
        finally:
            os.close(fd)
    finally:
        if temp is not None:
            temp.unlink(missing_ok=True)


def read_private(path: Path) -> str:
    path = private_parent(path.expanduser())
    info = path.lstat()

    if not stat.S_ISREG(info.st_mode) or info.st_uid != os.geteuid() or info.st_mode & 0o077:
        raise ValueError("Configuration must be a private regular file owned by the current user")
    return path.read_text()


def database_credentials(config: str) -> tuple[str, str]:
    lines = [
        line.removeprefix("DATABASE_URL=")
        for line in config.splitlines()
        if line.startswith("DATABASE_URL=")
    ]

    if len(lines) != 1:
        raise ValueError("Configuration must contain one database URL")

    url = urlsplit(lines[0])
    if (
        url.scheme != "ecto"
        or url.hostname != "127.0.0.1"
        or url.port != 5432
        or url.query
        or url.fragment
        or not re.fullmatch(r"[0-9a-f]{64}", url.password or "")
    ):
        raise ValueError("Expected the generated local PostgreSQL URL")
    identifier(url.path.removeprefix("/"))
    return identifier(url.username or ""), url.password


def create_role(config: str) -> None:
    """Provision a new login with no administrative database privileges."""
    role, password = database_credentials(config)

    if os.geteuid() != 0:
        raise ValueError("Run role creation as root")

    command = [
        "runuser",
        "-u",
        "postgres",
        "--",
        "env",
        "-i",
        "PATH=/usr/bin:/bin",
        "HOME=/var/lib/postgresql",
        "PGHOST=/var/run/postgresql",
        "PGPORT=5432",
        "PGUSER=postgres",
        "createuser",
        "--pwprompt",
        "--login",
        "--no-superuser",
        "--no-createdb",
        "--no-createrole",
        "--no-replication",
        "--no-bypassrls",
        "--",
        role,
    ]

    # Pass the generated password through stdin, never command-line arguments.
    result = subprocess.run(
        command, input=password + "\n" + password + "\n", text=True, capture_output=True
    )

    if result.returncode != 0:
        raise ValueError(
            "Database role creation failed. Check PostgreSQL and whether the role already exists."
        )


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)

    generate = commands.add_parser("generate", help="create a new private app.env")
    generate.add_argument("--output", required=True, type=Path)
    generate.add_argument("--db-role", required=True)
    generate.add_argument("--database", required=True)
    generate.add_argument(
        "--template",
        type=Path,
        help="optional private configuration with existing provider settings",
    )

    provision = commands.add_parser(
        "create-role", help="create a fresh database role from generated app.env"
    )
    provision.add_argument("--config", required=True, type=Path)
    args = parser.parse_args()

    try:
        if args.command == "generate":
            template = read_private(args.template) if args.template else TEMPLATE.read_text()
            write_config(args.output, render_config(template, args.db_role, args.database))
            print("Private configuration generated. Existing files are never overwritten.")
        else:
            create_role(read_private(args.config))
            print("Database role created. No database was created or migrated.")
    except (OSError, ValueError):
        parser.exit(
            1,
            "Configuration generation or role creation failed. Check the path, permissions, input names and existing role.\n",
        )


if __name__ == "__main__":
    main()
