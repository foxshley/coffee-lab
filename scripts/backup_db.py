#!/usr/bin/env python3
"""Write a private, non-overwriting PostgreSQL archive from the local Compose DB."""

import argparse
import subprocess
from pathlib import Path

from backup_archive import write_archive

PROJECT = Path(__file__).resolve().parents[1]
COMPOSE_DB = ["docker", "compose", "exec", "-T", "db"]


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("destination", type=Path, help="new private backup path; no overwrite")
    args = parser.parse_args()
    try:
        write_archive(
            args.destination,
            [
                *COMPOSE_DB,
                "pg_dump",
                "-U",
                "coffee_lab",
                "--format=custom",
                "--no-owner",
                "--no-acl",
                "coffee_lab_dev",
            ],
            [*COMPOSE_DB, "pg_restore", "--file=/dev/null"],
            cwd=PROJECT,
        )
    except (OSError, ValueError, subprocess.CalledProcessError) as error:
        parser.exit(1, f"Backup failed: {error}\n")
    print(f"Verified private archive: {args.destination.expanduser().absolute()}")


if __name__ == "__main__":
    main()
