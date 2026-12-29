#!/usr/bin/env python3
"""Create a private password file for the local development database."""

import os
import secrets
import stat
from pathlib import Path


def initialize(path: Path) -> bool:
    try:
        fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    except FileExistsError:
        info = path.lstat()
        if not stat.S_ISREG(info.st_mode) or info.st_mode & 0o077:
            raise ValueError("Password file must be a private regular file")
        if len(path.read_bytes().strip()) < 32:
            raise ValueError("Password file is too short")
        return False

    with os.fdopen(fd, "w") as output:
        output.write(secrets.token_hex(32) + "\n")
        output.flush()
        os.fsync(output.fileno())
    return True


if __name__ == "__main__":
    target = Path(__file__).resolve().parents[1] / ".env.db-password"
    print(
        "Created local database password"
        if initialize(target)
        else "Local database password already exists"
    )
