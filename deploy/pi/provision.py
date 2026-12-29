"""Fresh installation workflow for a dedicated Raspberry Pi."""

from __future__ import annotations

import argparse
import grp
import json
import os
import pwd
import re
import shutil
import subprocess
import tempfile
import tomllib
from dataclasses import dataclass
from pathlib import Path
from urllib.parse import urlsplit

from deploy.pi import generate_config, install

ROOT = Path(__file__).resolve().parents[2]
CONFIG = Path("/etc/coffee-lab")
RELEASE = Path("/opt/coffee-lab/current")
OPS = Path("/opt/coffee-lab/ops")
DEFAULT_SETTINGS = CONFIG / "setup.toml"
UNITS = (
    "coffee-lab.service",
    "coffee-lab-tunnel.service",
    "coffee-lab-watchdog.timer",
    "coffee-lab-backup.timer",
)
REQUIRED = {
    "release",
    "release_sha256",
    "tunnel",
    "tunnel_sha256",
    "app_settings",
    "tunnel_key",
    "jwks",
    "db_role",
    "database",
}
OPTIONAL = {"migration_bundle", "backup_reader"}


@dataclass(frozen=True)
class Settings:
    """Paths and database names required for a fresh Pi installation."""

    release: Path
    release_sha256: str
    tunnel: Path
    tunnel_sha256: str
    app_settings: Path
    tunnel_key: Path
    jwks: Path
    db_role: str
    database: str
    migration_bundle: Path | None = None
    backup_reader: str | None = None

    @classmethod
    def load(cls, path: Path) -> Settings:
        raw = tomllib.loads(generate_config.read_private(path))

        if REQUIRED - raw.keys() or raw.keys() - REQUIRED - OPTIONAL:
            raise ValueError("Setup settings have missing or unknown fields")
        if any(not isinstance(value, str) or not value for value in raw.values()):
            raise ValueError("Setup settings must contain nonempty strings")

        for field in (
            "release",
            "tunnel",
            "app_settings",
            "tunnel_key",
            "jwks",
            "migration_bundle",
        ):
            if field in raw:
                raw[field] = Path(raw[field]).expanduser()
                if not raw[field].is_absolute():
                    raise ValueError(f"{field} must be an absolute path")

        for name in ("db_role", "database"):
            if not re.fullmatch(r"[a-z][a-z0-9_]{0,62}", raw[name]):
                raise ValueError(f"{name} must be a lowercase PostgreSQL identifier")

        return cls(**raw)


def read_template(path: Path) -> tuple[str, dict[str, str]]:
    """Validate owner-only runtime settings before generating any credentials."""

    text = generate_config.read_private(path)
    parsed = parse_application_settings(text)

    validate_owner_settings(parsed)

    return text, parsed


def parse_application_settings(text: str) -> dict[str, str]:
    """Read the supported environment fields without evaluating shell syntax."""

    allowed = {
        line.partition("=")[0]
        for line in generate_config.TEMPLATE.read_text().splitlines()
        if "=" in line and not line.startswith("#")
    }
    parsed: dict[str, str] = {}

    for line in text.splitlines():
        if not line.strip() or line.lstrip().startswith("#"):
            continue

        key, separator, value = line.partition("=")
        if not separator or key not in allowed or key in parsed:
            raise ValueError("Invalid or duplicate application setting")

        # Generated fields are replaced on the target, never copied from the template.
        if key in generate_config.GENERATED_FIELDS:
            parsed[key] = ""
            continue

        value = value.strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in ("'", '"'):
            value = value[1:-1]

        if not value or "REPLACE_" in value or any(c in value for c in '\n\r\x00"\\'):
            raise ValueError(f"Missing or invalid application setting: {key}")

        parsed[key] = value

    if set(parsed) != allowed:
        raise ValueError("Application settings must contain all template fields")

    return parsed


def validate_owner_settings(settings: dict[str, str]) -> None:
    """Enforce the private, loopback-only deployment configuration."""

    expected = {
        "COFFEE_LAB_WEB_MODE": "owner_proxy",
        "COFFEE_LAB_LOCAL_MCP": "1",
        "COFFEE_LAB_MCP_AUTH_MODE": "oauth",
        "PHX_SERVER": "true",
        "PHX_HOST": "127.0.0.1",
        "COFFEE_LAB_MCP_PORT": "4318",
        "COFFEE_LAB_MCP_JWKS_FILE": str(CONFIG / "auth0-jwks.json"),
    }

    for name, value in expected.items():
        if settings[name] != value:
            raise ValueError(f"Setup requires {name}={value}")

    validate_tailnet_origin(settings["COFFEE_LAB_WEB_ORIGIN"])

    login = settings["COFFEE_LAB_WEB_OWNER_LOGIN"]
    if not re.fullmatch(r"[!-~]{1,320}", login) or "," in login:
        raise ValueError("Set the exact owner Tailscale login")


def validate_tailnet_origin(value: str) -> None:
    """Accept only the canonical HTTPS hostname, without a port or path."""

    origin = urlsplit(value)
    hostname = origin.hostname or ""
    labels = hostname.split(".")

    valid_hostname = (
        len(labels) >= 4
        and labels[-2:] == ["ts", "net"]
        and all(re.fullmatch(r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?", label) for label in labels)
    )

    # The HTTPS origin implicitly uses port 443. A literal port, path, query,
    # user information or fragment would differ from the canonical origin.
    if not valid_hostname or value != f"https://{hostname}":
        raise ValueError("Owner web origin must be the exact HTTPS tailnet hostname")


def tunnel_profile(app: dict[str, str]) -> str:
    """Bind the tunnel to the configured resource and trusted OAuth issuer."""
    tunnel = re.fullmatch(
        r"https://api\.openai\.com/v1/mcp/(tunnel_[a-zA-Z0-9_-]+)", app["COFFEE_LAB_MCP_RESOURCE"]
    )
    issuer = urlsplit(app["COFFEE_LAB_MCP_ISSUER"])

    if (
        not tunnel
        or issuer.scheme != "https"
        or not issuer.hostname
        or issuer.username
        or issuer.password
        or issuer.port not in (443, None)
        or issuer.path != "/"
        or issuer.query
        or issuer.fragment
        or not re.fullmatch(r"[a-zA-Z0-9.-]+", issuer.hostname)
    ):
        raise ValueError("Invalid OAuth resource or issuer URL")

    template = (generate_config.HERE / "config/tunnel.yaml.example").read_text()
    return template.replace("REPLACE_TUNNEL_ID", tunnel[1]).replace(
        "https://REPLACE_ISSUER", f"https://{issuer.hostname}"
    )


def run(args: list[str]) -> None:
    subprocess.run(args, check=True)


def as_postgres(*args: str) -> list[str]:
    """Run administrative commands as the local PostgreSQL OS account."""
    # Clear inherited connection settings so a remote database cannot be selected.
    return [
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
        *args,
    ]


def assert_unused_database(settings: Settings) -> None:
    """Refuse to modify an existing database or role."""
    generate_config.identifier(settings.db_role)
    generate_config.identifier(settings.database)

    query = (
        "SELECT (SELECT count(*) FROM pg_roles WHERE rolname="
        f"'{settings.db_role}') + (SELECT count(*) FROM pg_database WHERE datname='{settings.database}')"
    )
    result = subprocess.check_output(
        as_postgres("psql", "-XAt", "-d", "postgres", "-c", query), text=True
    )

    if result.strip() != "0":
        raise ValueError("Choose a new PostgreSQL role and database. Setup never replaces either.")


def power_ok() -> bool:
    """Use the same power gate as the installed service."""

    result = subprocess.run(["python3", str(generate_config.HERE / "watchdog.py"), "--gate"])
    return result.returncode == 0


def check_host() -> None:
    """Check hardware, managed paths and existing services without installing anything."""
    if os.geteuid() != 0 or os.uname().sysname != "Linux" or os.uname().machine != "aarch64":
        raise ValueError("Setup requires root on the Linux ARM64 host")

    if not power_ok():
        raise ValueError("Unhealthy power or safety latch. Setup stopped before making changes.")

    # A fresh setup must never adopt or replace an existing installation.
    for base in (Path("/opt/coffee-lab"), Path("/opt/coffee-lab-tunnel")):
        install.assert_root_controlled(base)
        if (base / "current").exists() or (base / "current").is_symlink():
            raise ValueError(
                "Existing installation detected. Use the migration or upgrade procedure."
            )

    install.assert_root_controlled(CONFIG)
    targets = (
        CONFIG / "app.env",
        CONFIG / "backup.env",
        CONFIG / "tunnel.key",
        CONFIG / "auth0-jwks.json",
        CONFIG / "tunnel/profile.yaml",
    )
    for target in targets:
        install.assert_root_controlled(target)
        if target.exists() or target.is_symlink():
            raise ValueError("Existing configuration detected. Setup will not replace it.")

    for unit in UNITS:
        if subprocess.run(["systemctl", "is-active", "--quiet", unit]).returncode == 0:
            raise ValueError("Coffee Lab services are running")

    for unit in (generate_config.HERE / "systemd").glob("coffee-lab*"):
        target = Path("/etc/systemd/system") / unit.name
        install.assert_root_controlled(target)
        if target.exists() or target.is_symlink():
            raise ValueError("Existing systemd units detected. Review migration first.")


@dataclass(frozen=True, repr=False)
class PreparedConfig:
    """Validated private configuration held in memory until installation."""

    app_template: str
    tunnel_profile: str
    tunnel_key: str
    public_jwks: str


def preflight(settings: Settings) -> PreparedConfig:
    """Validate every installation input before writing to the target host."""
    check_host()

    install.verify_sha256(settings.release, settings.release_sha256)
    install.verify_sha256(settings.tunnel, settings.tunnel_sha256)

    template, app = read_template(settings.app_settings)
    profile = tunnel_profile(app)

    key = generate_config.read_private(settings.tunnel_key).strip()
    if not key or any(c.isspace() for c in key):
        raise ValueError("Invalid tunnel key file")

    jwks = generate_config.read_private(settings.jwks)
    # Reject all private or symmetric key fields before the file is installed.
    decoded = json.loads(jwks)
    keys = decoded.get("keys") if isinstance(decoded, dict) else None
    if (
        not isinstance(keys, list)
        or not keys
        or any(
            not isinstance(item, dict) or item.keys() & {"d", "p", "q", "dp", "dq", "qi", "k"}
            for item in keys
        )
    ):
        raise ValueError("JWKS must contain only public signing keys")

    check_migration_bundle(settings)
    assert_unused_database(settings)

    return PreparedConfig(template, profile, key, jwks)


def check_migration_bundle(settings: Settings) -> None:
    """Check archive integrity and PostgreSQL compatibility before restoring."""
    bundle = settings.migration_bundle
    if bundle is None:
        return

    for filename in ("coffee-lab.dump", "manifest.json"):
        source = bundle / filename
        if not source.is_file() or source.is_symlink():
            raise ValueError("Incomplete migration bundle")

    run(
        [
            "python3",
            str(ROOT / "scripts/migration_bundle.py"),
            "verify",
            "--bundle",
            str(bundle),
        ]
    )
    manifest = json.loads((bundle / "manifest.json").read_text())

    server_version = subprocess.check_output(
        as_postgres("psql", "-XAt", "-d", "postgres", "-c", "SHOW server_version_num"),
        text=True,
    )
    if int(server_version.strip()) // 10000 != manifest["postgres_major"]:
        raise ValueError("Migration bundle PostgreSQL major differs from the target")


def restore_database(settings: Settings) -> None:
    """Create an empty database or restore a verified snapshot into a new one."""
    if settings.migration_bundle is None:
        run(as_postgres("createdb", "--owner", settings.db_role, settings.database))
        return

    # Only the PostgreSQL service account should be able to read the staged dump.
    postgres_gid = grp.getgrnam("postgres").gr_gid
    postgres_uid = pwd.getpwnam("postgres").pw_uid

    with tempfile.TemporaryDirectory(prefix="coffee-lab-restore-") as directory:
        private = Path(directory)
        for name in ("coffee-lab.dump", "manifest.json"):
            target = private / name
            shutil.copyfile(settings.migration_bundle / name, target)
            os.chown(target, postgres_uid, postgres_gid)
            target.chmod(0o600)
        os.chown(private, postgres_uid, postgres_gid)

        run(
            as_postgres(
                "python3",
                str(OPS / "migration_bundle.py"),
                "restore",
                "--bundle",
                str(private),
                "--database",
                settings.database,
                "--owner",
                settings.db_role,
            )
        )


def install_artifacts(settings: Settings) -> None:
    """Stage the verified release and tunnel without starting systemd services."""
    command = [
        "python3",
        str(generate_config.HERE / "install.py"),
        "--release",
        str(settings.release),
        "--release-sha256",
        settings.release_sha256,
        "--tunnel",
        str(settings.tunnel),
        "--tunnel-sha256",
        settings.tunnel_sha256,
    ]
    if settings.backup_reader:
        command += ["--backup-reader", settings.backup_reader]

    run(command)


def write_runtime_configuration(settings: Settings, prepared: PreparedConfig) -> str:
    """Write host-only configuration and return the generated app environment."""
    CONFIG.mkdir(mode=0o751, exist_ok=True)
    CONFIG.chmod(0o751)

    app_env = generate_config.render_config(
        prepared.app_template, settings.db_role, settings.database
    )
    generate_config.write_config(CONFIG / "app.env", app_env)
    generate_config.write_config(CONFIG / "backup.env", f"BACKUP_DATABASE={settings.database}\n")
    generate_config.write_config(CONFIG / "tunnel.key", prepared.tunnel_key + "\n")
    generate_config.write_config(CONFIG / "auth0-jwks.json", prepared.public_jwks)

    # The app needs to read public signing keys, but must not alter them.
    os.chown(CONFIG / "auth0-jwks.json", 0, grp.getgrnam("coffee-lab").gr_gid)
    (CONFIG / "auth0-jwks.json").chmod(0o640)

    # The tunnel receives its key through systemd credentials, not its profile.
    profile_dir = CONFIG / "tunnel"
    profile_dir.mkdir(mode=0o750, exist_ok=True)
    os.chown(profile_dir, 0, grp.getgrnam("coffee-tunnel").gr_gid)
    generate_config.write_config(profile_dir / "profile.yaml", prepared.tunnel_profile)
    os.chown(profile_dir / "profile.yaml", 0, grp.getgrnam("coffee-tunnel").gr_gid)
    (profile_dir / "profile.yaml").chmod(0o640)

    return app_env


def migrate_database() -> None:
    """Apply release migrations under the same identity as the running app."""
    run(
        [
            "systemd-run",
            "--wait",
            "--collect",
            "--quiet",
            "--uid=coffee-lab",
            "--gid=coffee-lab",
            "--property=EnvironmentFile=/etc/coffee-lab/app.env",
            "--property=StateDirectory=coffee-lab",
            "--property=StateDirectoryMode=0700",
            "--property=UMask=0077",
            "--setenv=RELEASE_DISTRIBUTION=none",
            "--setenv=RELEASE_TMP=/var/lib/coffee-lab",
            "--setenv=HOME=/var/lib/coffee-lab",
            "--working-directory=/opt/coffee-lab/current",
            str(RELEASE / "bin/coffee_lab"),
            "eval",
            "CoffeeLab.Release.migrate()",
        ]
    )


def activate_services() -> None:
    """Start the watchdog before exposing the application and tunnel."""
    if not power_ok():
        raise ValueError("Power became unhealthy. Services remain inactive.")

    run(["systemctl", "enable", "--now", "coffee-lab-watchdog.timer"])
    run(["systemctl", "enable", "--now", "coffee-lab.service", "coffee-lab-tunnel.service"])
    run(["systemctl", "enable", "--now", "coffee-lab-backup.timer"])


def setup(settings: Settings, *, check_only: bool, start: bool) -> None:
    """Run a fresh installation. Activation is optional and always comes last."""
    prepared = preflight(settings)
    if check_only:
        print("Setup prerequisites passed. No changes made.")
        return

    install_artifacts(settings)
    app_env = write_runtime_configuration(settings, prepared)

    generate_config.create_role(app_env)
    restore_database(settings)
    migrate_database()

    if start:
        activate_services()

    print("Setup complete. Services " + ("started." if start else "installed but inactive."))


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--config",
        type=Path,
        default=DEFAULT_SETTINGS,
        help="private setup.toml (default: /etc/coffee-lab/setup.toml)",
    )
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--check", action="store_true", help="verify prerequisites without changes")
    mode.add_argument("--start", action="store_true", help="enable services after setup")
    args = parser.parse_args()

    try:
        setup(Settings.load(args.config), check_only=args.check, start=args.start)
    except (OSError, ValueError, RuntimeError, subprocess.CalledProcessError) as error:
        parser.exit(1, f"Setup stopped: {error}\n")
