"""Provision a private Coffee Lab container stack on a local Docker engine."""

from __future__ import annotations

import base64
import fcntl
import hashlib
import json
import os
import re
import secrets
import socket
import stat
import subprocess
import tempfile
import time
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path
from typing import BinaryIO
from urllib.error import URLError
from urllib.request import ProxyHandler, build_opener

from deploy.build.build_release import ROOT, source_build_args, stage
from deploy.errors import RecoveryRequired

COMPOSE = ROOT / "deploy/docker/compose.yaml"
DEFAULT_STATE = Path.home() / ".config/coffee-lab/container"
DEFAULT_PORT = 4104
RELAY_PORT = 4105


@dataclass(frozen=True)
class ContainerSettings:
    state: Path
    port: int

    def __post_init__(self) -> None:
        state = self.state.expanduser().absolute()
        if state.resolve() != state or state.is_relative_to(ROOT):
            raise ValueError("Choose a non-symlinked state directory outside the repository")
        if not 1024 <= self.port <= 65535 or self.port == RELAY_PORT:
            raise ValueError("Choose an unprivileged port other than 4105")

        object.__setattr__(self, "state", state)

    @property
    def project(self) -> str:
        # Different state directories always use separate Docker resources.
        digest = hashlib.sha256(os.fsencode(self.state)).hexdigest()[:16]
        return f"coffee-lab-{digest}"

    @property
    def image(self) -> str:
        return f"coffee-lab-private:{self.project}"

    @property
    def database_volume(self) -> str:
        return f"{self.project}_database"

    @property
    def recovery_file(self) -> Path:
        return self.state / "recovery.json"

    @property
    def url(self) -> str:
        return f"http://127.0.0.1:{self.port}"


def docker_environment(settings: ContainerSettings) -> dict[str, str]:
    """Ignore inherited Compose overrides and never select a remote Docker daemon."""

    environment = {
        key: value
        for key, value in os.environ.items()
        if not key.startswith(("COMPOSE_", "COFFEE_LAB_"))
        and key
        not in ("DOCKER_HOST", "DOCKER_CONTEXT", "DOCKER_DEFAULT_PLATFORM", "BUILDX_BUILDER")
    }
    environment.update(
        COFFEE_LAB_STATE=str(settings.state),
        COFFEE_LAB_PORT=str(settings.port),
        COFFEE_LAB_IMAGE=settings.image,
    )
    return environment


def run_docker(
    settings: ContainerSettings,
    *args: str,
    capture: bool = False,
    input_file: BinaryIO | None = None,
) -> str:
    completed = subprocess.run(
        ["docker", *args],
        env=docker_environment(settings),
        check=True,
        text=True,
        stdout=subprocess.PIPE if capture else None,
        stdin=input_file,
    )
    return completed.stdout or ""


def compose(
    settings: ContainerSettings,
    *args: str,
    capture: bool = False,
    input_file: BinaryIO | None = None,
) -> str:
    return run_docker(
        settings,
        "compose",
        "--env-file",
        os.devnull,
        "--project-name",
        settings.project,
        "--file",
        str(COMPOSE),
        *args,
        capture=capture,
        input_file=input_file,
    )


def read_state(settings: ContainerSettings) -> dict | None:
    """Refuse incomplete, insecure or unrelated state, rather than overwriting it."""

    if not settings.state.exists():
        return None

    directory = settings.state.lstat()
    if (
        not stat.S_ISDIR(directory.st_mode)
        or directory.st_uid != os.geteuid()
        or directory.st_mode & 0o077
    ):
        raise ValueError("Deployment state must be a private owner-controlled directory")

    for name in ("manifest.json", "app.env", "db.env"):
        path = settings.state / name
        info = path.lstat()
        if not stat.S_ISREG(info.st_mode) or info.st_uid != os.geteuid() or info.st_mode & 0o077:
            raise ValueError(f"Deployment file {name} must be a private regular file")

    manifest = json.loads((settings.state / "manifest.json").read_text())
    expected = {"version": 1, "project": settings.project, "port": settings.port}
    if not isinstance(manifest, dict) or set(manifest) != {*expected, "ready"}:
        raise ValueError("Unknown deployment state format")

    if any(manifest.get(key) != value for key, value in expected.items()):
        raise ValueError("Use the same state directory and port as the existing deployment")

    if type(manifest["ready"]) is not bool:
        raise ValueError("Invalid deployment status")

    validate_environment(settings)
    return manifest


def environment_fields(path: Path) -> dict[str, str]:
    fields = {}
    for line in path.read_text().splitlines():
        name, separator, value = line.partition("=")
        if not separator or name in fields:
            raise ValueError("Invalid generated runtime environment")
        fields[name] = value

    return fields


def validate_environment(settings: ContainerSettings) -> None:
    """Reject changed connection details rather than migrating an unrelated database."""

    database = environment_fields(settings.state / "db.env")
    app = environment_fields(settings.state / "app.env")
    database_secret = database.get("COFFEE_LAB_APP_DB_SECRET", "")
    admin_secret = database.get("POSTGRES_PASSWORD", "")

    if (
        set(database)
        != {"POSTGRES_USER", "POSTGRES_DB", "POSTGRES_PASSWORD", "COFFEE_LAB_APP_DB_SECRET"}
        or database["POSTGRES_USER"] != "postgres"
        or database["POSTGRES_DB"] != "postgres"
        or not re.fullmatch(r"[0-9a-f]{64}", database_secret)
        or not re.fullmatch(r"[0-9a-f]{64}", admin_secret)
        or admin_secret == database_secret
    ):
        raise ValueError("Invalid generated database configuration")

    expected = {
        "PHX_SERVER": "true",
        "PHX_HOST": "127.0.0.1",
        "COFFEE_LAB_WEB_MODE": "local",
        "COFFEE_LAB_LOCAL_MCP": "0",
        "PORT": str(settings.port),
        "DATABASE_URL": f"ecto://coffee_lab:{database_secret}@db:5432/coffee_lab",
        "POOL_SIZE": "5",
    }
    if (
        set(app) != {*expected, "SECRET_KEY_BASE", "RELEASE_COOKIE"}
        or any(app.get(name) != value for name, value in expected.items())
        or not re.fullmatch(r"[A-Za-z0-9+/]{86}==", app.get("SECRET_KEY_BASE", ""))
        or not re.fullmatch(r"[0-9a-f]{64}", app.get("RELEASE_COOKIE", ""))
    ):
        raise ValueError("Invalid generated app configuration")


def write_private(path: Path, text: str) -> None:
    """Exclusively create an owner-readable file."""

    descriptor = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(descriptor, "w") as stream:
        stream.write(text)
        stream.flush()
        os.fsync(stream.fileno())


def initialize_state(settings: ContainerSettings) -> dict:
    """Keep generated credentials outside the checkout and preserve them on restart."""

    settings.state.mkdir(mode=0o700, parents=True, exist_ok=False)
    database_secret = secrets.token_hex(32)
    admin_secret = secrets.token_hex(32)
    signing_key = base64.b64encode(secrets.token_bytes(64)).decode("ascii")
    cookie = secrets.token_hex(32)

    write_private(
        settings.state / "db.env",
        "\n".join(
            (
                "POSTGRES_USER=postgres",
                "POSTGRES_DB=postgres",
                f"POSTGRES_PASSWORD={admin_secret}",
                f"COFFEE_LAB_APP_DB_SECRET={database_secret}",
                "",
            )
        ),
    )
    write_private(
        settings.state / "app.env",
        "\n".join(
            (
                "PHX_SERVER=true",
                "PHX_HOST=127.0.0.1",
                "COFFEE_LAB_WEB_MODE=local",
                "COFFEE_LAB_LOCAL_MCP=0",
                f"PORT={settings.port}",
                f"DATABASE_URL=ecto://coffee_lab:{database_secret}@db:5432/coffee_lab",
                f"SECRET_KEY_BASE={signing_key}",
                f"RELEASE_COOKIE={cookie}",
                "POOL_SIZE=5",
                "",
            )
        ),
    )

    manifest = {"version": 1, "project": settings.project, "port": settings.port, "ready": False}
    write_private(settings.state / "manifest.json", json.dumps(manifest) + "\n")
    return manifest


def mark_ready(settings: ContainerSettings, manifest: dict) -> None:
    """Atomically publish completion only after migrations succeed."""

    path = settings.state / "manifest.json"
    with tempfile.NamedTemporaryFile(mode="w", dir=settings.state, delete=False) as stream:
        temporary = Path(stream.name)
        try:
            json.dump({**manifest, "ready": True}, stream)
            stream.write("\n")
            stream.flush()
            os.fsync(stream.fileno())
            os.replace(temporary, path)
        finally:
            temporary.unlink(missing_ok=True)


def check_engine(settings: ContainerSettings) -> None:
    context = run_docker(
        settings, "context", "inspect", "--format", "{{.Endpoints.docker.Host}}", capture=True
    ).strip()
    if not context.startswith("unix://"):
        raise ValueError(
            "Docker must use a local Unix socket. Choose the SSH target for remote hosts"
        )

    version = run_docker(settings, "info", "--format", "{{.ServerVersion}}", capture=True).strip()
    major = re.match(r"([0-9]+)\.", version)
    if not major or int(major[1]) < 28:
        # Older Docker releases can expose localhost-published ports to LAN peers.
        raise ValueError("Docker Engine 28 or newer is required for private port publishing")

    run_docker(settings, "compose", "version", capture=True)
    architecture = run_docker(
        settings, "info", "--format", "{{.Architecture}}", capture=True
    ).strip()
    if architecture not in ("aarch64", "arm64", "x86_64", "amd64"):
        raise ValueError("Coffee Lab containers require an ARM64 or x86_64 Linux engine")


def database_volume_exists(settings: ContainerSettings) -> bool:
    names = run_docker(
        settings,
        "volume",
        "ls",
        "-q",
        "--filter",
        f"name={settings.database_volume}",
        capture=True,
    ).splitlines()
    return settings.database_volume in names


def image_exists(settings: ContainerSettings) -> bool:
    names = run_docker(
        settings,
        "image",
        "ls",
        "--filter",
        f"reference={settings.image}",
        "--format",
        "{{.Repository}}:{{.Tag}}",
        capture=True,
    ).splitlines()
    return settings.image in names


def check_port(settings: ContainerSettings) -> None:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as listener:
        # A recently closed connection may still be in TIME_WAIT. An active
        # listener is still rejected because SO_REUSEPORT is not enabled.
        listener.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        try:
            listener.bind(("127.0.0.1", settings.port))
        except OSError as error:
            raise ValueError("The requested loopback port is already in use") from error


def require_database(settings: ContainerSettings, manifest: dict | None) -> None:
    if settings.recovery_file.exists() or settings.recovery_file.is_symlink():
        raise RecoveryRequired("Database recovery is incomplete. Resume the recovery operation.")
    if manifest and manifest["ready"] and not database_volume_exists(settings):
        raise RecoveryRequired(
            "Database volume is missing. Choose Restore database backup or "
            "Initialize empty database from the setup menu. No data was changed."
        )


def preflight(settings: ContainerSettings) -> dict | None:
    check_engine(settings)
    manifest = read_state(settings)
    require_database(settings, manifest)

    if manifest is None:
        # Do not adopt a volume or container left by an unrelated installation.
        labels = f"com.docker.compose.project={settings.project}"
        containers = run_docker(settings, "ps", "-aq", "--filter", f"label={labels}", capture=True)
        volumes = run_docker(
            settings, "volume", "ls", "-q", "--filter", f"label={labels}", capture=True
        )
        if containers.strip() or volumes.strip():
            raise ValueError("Existing Docker resources found without matching deployment state")

        check_port(settings)

    return manifest


@contextmanager
def installation_lock(settings: ContainerSettings):
    path = settings.state / "setup.lock"
    descriptor = os.open(path, os.O_RDWR | os.O_CREAT | os.O_NOFOLLOW, 0o600)
    with os.fdopen(descriptor, "r+") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError as error:
            raise ValueError("Another Coffee Lab setup operation is already running") from error
        yield


def build_image(settings: ContainerSettings) -> None:
    """Build the production release from the same source allowlist as native deployment."""

    with tempfile.TemporaryDirectory(prefix="coffee-lab-container-") as temporary:
        context = Path(temporary)
        stage(context)

        run_docker(
            settings,
            "build",
            "--target",
            "runtime",
            *source_build_args(),
            "--load",
            "--tag",
            settings.image,
            "--file",
            str(context / "deploy/build/Dockerfile"),
            str(context),
        )


def prepare_database(settings: ContainerSettings, manifest: dict) -> None:
    """Run release migrations before either web service is started."""

    compose(settings, "up", "--detach", "--wait", "db")
    compose(
        settings,
        "run",
        "--rm",
        "--no-deps",
        "app",
        "bin/coffee_lab",
        "eval",
        "CoffeeLab.Release.migrate()",
    )
    mark_ready(settings, manifest)


def verify_web(settings: ContainerSettings) -> None:
    """Require the actual host loopback endpoint, not just an active container."""

    opener = build_opener(ProxyHandler({}))
    for _ in range(30):
        try:
            with opener.open(f"{settings.url}/recipes", timeout=2) as response:
                if response.status == 200:
                    return
        except (OSError, URLError):
            pass
        time.sleep(1)

    raise RuntimeError("Coffee Lab did not answer on the configured loopback port")


def stop_deployment(settings: ContainerSettings) -> None:
    """Stopping is safe even when an image or database is missing."""

    check_engine(settings)
    if read_state(settings) is None:
        raise ValueError("There is no installed container deployment to stop")

    with installation_lock(settings):
        if read_state(settings) is None:
            raise RuntimeError("Deployment state disappeared during setup")
        compose(settings, "stop")
        print("Coffee Lab stopped. Existing data and credentials are preserved.")


def deploy(settings: ContainerSettings, *, action: str) -> None:
    if action == "stop":
        stop_deployment(settings)
        return

    manifest = preflight(settings)
    if action == "check":
        if manifest and manifest["ready"] and not image_exists(settings):
            print("App image is missing. Install or start to rebuild it from source.")
        print(f"Docker prerequisites passed for {settings.url}. No changes made.")
        return

    if manifest is None:
        initialize_state(settings)

    with installation_lock(settings):
        # Re-read state after acquiring the lock, including credentials and status.
        manifest = read_state(settings)
        if manifest is None:
            raise RuntimeError("Deployment state disappeared during setup")
        require_database(settings, manifest)

        needs_build = not manifest["ready"] or not image_exists(settings)
        if manifest["ready"] and action == "install" and not needs_build:
            print("Coffee Lab is already installed. No running services were changed.")
            return

        if needs_build:
            if manifest["ready"]:
                # Rebuild a missing image without replacing a healthy volume.
                running = run_docker(
                    settings,
                    "ps",
                    "-q",
                    "--filter",
                    f"label=com.docker.compose.project={settings.project}",
                    "--filter",
                    "label=com.docker.compose.service=app",
                    capture=True,
                )
                if running.strip():
                    raise ValueError("Stop the running app before rebuilding its missing image.")

            build_image(settings)
            require_database(settings, manifest)
            prepare_database(settings, manifest)

        if action == "start":
            compose(settings, "up", "--detach", "--wait")
            verify_web(settings)
            print(f"Coffee Lab is ready at {settings.url}/brew")
        else:
            compose(settings, "stop")
            print("Coffee Lab installed but inactive. Run setup with --start to activate it.")
