#!/usr/bin/env python3
"""Create a verified native PostgreSQL archive via local peer authentication."""

import argparse
import hashlib
import os
import re
import shutil
import subprocess
import tempfile
from datetime import datetime, timezone
from pathlib import Path

from backup_archive import fsync_directory, write_archive


def backup(
    database: str,
    directory: Path,
    minimum_free_bytes: int = 1024**3,
    *,
    group_readable: bool = False,
) -> Path:
    if not re.fullmatch(r"[a-z][a-z0-9_]{0,62}", database):
        raise ValueError("invalid simple PostgreSQL database identifier")
    directory = directory.absolute()
    if not directory.is_dir() or directory.is_symlink():
        raise ValueError("backup directory must be a real existing directory")
    available = shutil.disk_usage(directory).free
    if minimum_free_bytes < 0 or available <= minimum_free_bytes:
        raise ValueError("insufficient available space for a backup")
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%S%fZ")
    destination = directory / f"coffee-lab-{stamp}.dump"
    write_archive(
        destination,
        ["pg_dump", "--dbname", database, "--format=custom", "--no-owner", "--no-acl"],
        ["pg_restore", "--file=/dev/null"],
        max_bytes=available - minimum_free_bytes,
    )
    with destination.open("rb") as archive:
        digest = hashlib.file_digest(archive, "sha256").hexdigest()
    if group_readable:
        destination.chmod(0o640)
    # The digest sidecar is the final completion marker. Pullers compare against
    # this creation-time checksum, not a checksum recomputed after potential bitrot.
    sidecar = destination.with_name(destination.name + ".sha256")
    with tempfile.NamedTemporaryFile(mode="w", dir=directory, delete=False) as output:
        temporary = Path(output.name)
        try:
            os.fchmod(output.fileno(), 0o640 if group_readable else 0o600)
            output.write(f"{digest}  {destination.name}\n")
            output.flush()
            os.fsync(output.fileno())
            os.link(temporary, sidecar)
            fsync_directory(directory)
        finally:
            temporary.unlink(missing_ok=True)
    print(f"Verified archive: {destination.name} SHA-256 {digest}")
    return destination


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--database", required=True)
    parser.add_argument("--directory", type=Path, required=True)
    parser.add_argument("--minimum-free-bytes", type=int, default=1024**3)
    parser.add_argument(
        "--group-readable",
        action="store_true",
        help="only for an explicit private backup reader group",
    )
    args = parser.parse_args()
    try:
        backup(
            args.database,
            args.directory,
            args.minimum_free_bytes,
            group_readable=args.group_readable,
        )
    except (OSError, ValueError, subprocess.CalledProcessError) as exc:
        parser.exit(1, f"Native backup failed: {exc}\n")


if __name__ == "__main__":
    main()
