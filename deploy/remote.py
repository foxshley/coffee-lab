"""Run the portable installer on an existing, trusted SSH host."""

from __future__ import annotations

import re
import shlex
import subprocess
from pathlib import PurePosixPath

from deploy.build.build_release import public_source_settings
from deploy.errors import RECOVERY_REQUIRED_EXIT, RecoveryRequired

HOST_PATTERN = re.compile(r"(?:[A-Za-z0-9_][A-Za-z0-9_.-]*@)?[A-Za-z0-9][A-Za-z0-9_.-]*")


def validate(host: str, checkout: str, state: str | None) -> None:
    if not HOST_PATTERN.fullmatch(host):
        raise ValueError("Use a hostname, SSH alias or user@host")

    for name, path in (("checkout", checkout), ("state directory", state)):
        if path is not None and (
            not PurePosixPath(path).is_absolute() or any(ord(character) < 32 for character in path)
        ):
            raise ValueError(f"Remote {name} must be an absolute path")


def command(
    host: str,
    checkout: str,
    state: str | None,
    port: int,
    action: str,
    *,
    with_tailscale: bool = False,
    backup: str | None = None,
) -> list[str]:
    """Quote paths and require a previously trusted SSH host key."""

    validate(host, checkout, state)
    arguments = ["python3", "setup.py", "--target", "docker", "--port", str(port)]
    if state is not None:
        arguments.extend(("--state-dir", state))
    if action in ("check", "start", "stop", "dependencies", "recover-empty", "recover-restore"):
        arguments.append(f"--{action}")
    if with_tailscale:
        arguments.append("--with-tailscale")
    if backup is not None:
        if not PurePosixPath(backup).is_absolute() or any(ord(c) < 32 for c in backup):
            raise ValueError("Remote backup must be an absolute path")
        arguments.extend(("--backup", backup))

    settings = public_source_settings()
    if settings:
        arguments = ["env", *(f"{name}={value}" for name, value in settings.items()), *arguments]

    remote = f"cd {shlex.quote(checkout)} && exec {shlex.join(arguments)}"
    return [
        "ssh",
        "-o",
        "BatchMode=yes",
        "-o",
        "StrictHostKeyChecking=yes",
        "-o",
        "ConnectTimeout=10",
        "-T",
        host,
        remote,
    ]


def deploy(
    host: str,
    checkout: str,
    state: str | None,
    port: int,
    action: str,
    *,
    with_tailscale: bool = False,
    backup: str | None = None,
) -> None:
    try:
        subprocess.run(
            command(
                host, checkout, state, port, action, with_tailscale=with_tailscale, backup=backup
            ),
            check=True,
        )
    except subprocess.CalledProcessError as error:
        if error.returncode == RECOVERY_REQUIRED_EXIT:
            raise RecoveryRequired("The remote database requires recovery") from error
        raise

    if action in ("start", "recover-empty", "recover-restore"):
        forwarding = shlex.join(
            [
                "ssh",
                "-N",
                "-o",
                "StrictHostKeyChecking=yes",
                "-o",
                "ExitOnForwardFailure=yes",
                "-L",
                f"127.0.0.1:{port}:127.0.0.1:{port}",
                host,
            ]
        )
        print("\nOpen the private app from this computer using SSH forwarding:")
        print(f"  {forwarding}")
        print(f"  http://127.0.0.1:{port}/brew")
