#!/usr/bin/env python3
"""Pull the latest verified private archive from a trusted SSH host, without overwrite."""

from __future__ import annotations

import argparse
import hashlib
import os
import re
import subprocess
import tempfile
from pathlib import Path
from typing import BinaryIO, Protocol

from backup_archive import fsync_directory

REMOTE_BACKUPS = "/var/lib/coffee-lab-backups"
FILENAME = re.compile(r"coffee-lab-\d{8}T\d{12}Z\.dump")
TARGET = re.compile(r"[a-z_][a-z0-9_-]*@[a-zA-Z0-9][a-zA-Z0-9.-]*")


class BackupSource(Protocol):
    def latest(self) -> tuple[str, str]: ...
    def copy(self, name: str, output: BinaryIO) -> None: ...


class SSHBackupSource:
    """Uses only an existing owner's trusted SSH identity and strict host checks."""

    def __init__(self, target: str):
        if not TARGET.fullmatch(target):
            raise ValueError("SSH target must be an explicit user@hostname")
        self.base = [
            "ssh",
            "-o",
            "BatchMode=yes",
            "-o",
            "StrictHostKeyChecking=yes",
            "-o",
            "ConnectTimeout=10",
            "-o",
            "ServerAliveInterval=5",
            "-o",
            "ServerAliveCountMax=3",
            "--",
            target,
        ]

    def latest(self) -> tuple[str, str]:
        result = subprocess.check_output(
            [
                *self.base,
                f"find {REMOTE_BACKUPS} -maxdepth 1 -type f -name 'coffee-lab-*.dump.sha256' -printf '%f\\n' | LC_ALL=C sort",
            ],
            text=True,
            timeout=30,
        )
        names = [
            name.removesuffix(".sha256")
            for name in result.splitlines()
            if name.endswith(".sha256") and FILENAME.fullmatch(name.removesuffix(".sha256"))
        ]
        if not names:
            raise FileNotFoundError("no verified archive found on host")
        name = names[-1]
        output = subprocess.check_output(
            [*self.base, f"cat -- {REMOTE_BACKUPS}/{name}.sha256"], text=True, timeout=30
        )
        parts = output.split()
        if len(parts) != 2 or parts[1] != name or not re.fullmatch(r"[0-9a-f]{64}", parts[0]):
            raise ValueError("invalid remote checksum")
        return name, parts[0]

    def copy(self, name: str, output: BinaryIO) -> None:
        if not FILENAME.fullmatch(name):
            raise ValueError("unexpected backup filename")
        subprocess.run(
            [*self.base, f"cat -- {REMOTE_BACKUPS}/{name}"], stdout=output, check=True, timeout=300
        )


def file_digest(path: Path) -> str:
    with path.open("rb") as archive:
        return hashlib.file_digest(archive, "sha256").hexdigest()


def pull_latest(source: BackupSource, destination: Path) -> tuple[Path, bool]:
    if not destination.is_dir() or destination.is_symlink():
        raise ValueError("destination must be an existing private directory")
    if destination.stat().st_mode & 0o077:
        raise ValueError("destination directory must be private (0700)")
    name, digest = source.latest()
    if not FILENAME.fullmatch(name) or not re.fullmatch(r"[0-9a-f]{64}", digest):
        raise ValueError("unexpected remote archive identity")
    final = destination / name
    if final.exists() or final.is_symlink():
        if final.is_symlink() or not final.is_file() or file_digest(final) != digest:
            raise FileExistsError("destination archive differs; no overwrite")
        return final, False
    with tempfile.NamedTemporaryFile(prefix=".pull-", dir=destination, delete=False) as output:
        temporary = Path(output.name)
        try:
            os.fchmod(output.fileno(), 0o600)
            source.copy(name, output)
            output.flush()
            os.fsync(output.fileno())
            if temporary.stat().st_size == 0 or file_digest(temporary) != digest:
                raise ValueError("transferred archive failed integrity verification")
            os.link(temporary, final)
            fsync_directory(destination)
            return final, True
        finally:
            temporary.unlink(missing_ok=True)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--ssh-target", required=True)
    parser.add_argument("--directory", type=Path, required=True)
    args = parser.parse_args()
    try:
        path, created = pull_latest(SSHBackupSource(args.ssh_target), args.directory.expanduser())
        print(("Verified copied backup: " if created else "Already verified: ") + path.name)
    except (
        OSError,
        ValueError,
        subprocess.CalledProcessError,
        subprocess.TimeoutExpired,
        IndexError,
    ) as exc:
        parser.exit(1, f"Backup replication failed: {exc}\n")


if __name__ == "__main__":
    main()
