#!/usr/bin/env python3
"""Reusable atomic PostgreSQL archive publication."""

import os
import subprocess
import tempfile
from pathlib import Path


def fsync_directory(directory: Path) -> None:
    descriptor = os.open(directory, os.O_RDONLY | os.O_DIRECTORY)
    try:
        os.fsync(descriptor)
    finally:
        os.close(descriptor)


def write_archive(
    destination: Path,
    dump_command: list[str],
    verify_command: list[str],
    *,
    cwd: Path | None = None,
    max_bytes: int | None = None,
) -> None:
    """Create and verify a private archive, then publish it without replacement."""
    destination = destination.expanduser().absolute()
    if not destination.parent.is_dir():
        raise ValueError("destination directory does not exist")
    if destination.exists() or destination.is_symlink():
        raise FileExistsError("backup already exists; choose a fresh destination")
    temporary = None
    try:
        with tempfile.NamedTemporaryFile(
            prefix=".coffee-lab-backup-", dir=destination.parent, delete=False
        ) as output:
            temporary = Path(output.name)
            os.fchmod(output.fileno(), 0o600)
            if max_bytes is None:
                subprocess.run(dump_command, cwd=cwd, stdout=output, check=True)
            else:
                if max_bytes <= 0:
                    raise ValueError("backup size cap must be positive")
                with subprocess.Popen(dump_command, cwd=cwd, stdout=subprocess.PIPE) as process:
                    assert process.stdout is not None
                    total = 0
                    try:
                        while chunk := process.stdout.read(1024 * 1024):
                            total += len(chunk)
                            if total > max_bytes:
                                raise ValueError("backup exceeded reserved available space")
                            output.write(chunk)
                        if process.wait():
                            raise subprocess.CalledProcessError(process.returncode, dump_command)
                    except BaseException:
                        if process.poll() is None:
                            process.kill()
                            process.wait()
                        raise
            output.flush()
            os.fsync(output.fileno())
        if temporary.stat().st_size == 0:
            raise ValueError("the archive is empty")
        with temporary.open("rb") as contents:
            subprocess.run(
                verify_command, cwd=cwd, stdin=contents, stdout=subprocess.DEVNULL, check=True
            )
        # O_EXCL-like publication through a hardlink; never replace an existing archive.
        os.link(temporary, destination)
        fsync_directory(destination.parent)
    finally:
        if temporary is not None:
            temporary.unlink(missing_ok=True)
