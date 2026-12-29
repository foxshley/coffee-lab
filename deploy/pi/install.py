#!/usr/bin/env python3
"""Install verified immutable artifacts and reviewed units; never activate services."""

from __future__ import annotations

import argparse
import fcntl
import grp
import hashlib
import json
import os
import pwd
import re
import shutil
import stat
import subprocess
import tarfile
import tempfile
import zipfile
from pathlib import Path, PurePosixPath

MAX_UNPACKED = 512 * 1024**2
MAX_MEMBERS = 30_000
HERE = Path(__file__).resolve().parent
PROJECT = HERE.parents[1]


def verify_sha256(archive: Path, expected: str) -> str:
    if not re.fullmatch(r"[0-9a-fA-F]{64}", expected):
        raise ValueError("expected SHA-256 must be 64 hex characters")
    if not archive.is_file() or archive.is_symlink():
        raise ValueError("archive must be a regular local file")

    with archive.open("rb") as file:
        actual = hashlib.file_digest(file, "sha256").hexdigest()

    if actual != expected.lower():
        raise ValueError("archive checksum mismatch")
    return actual


def normalized_path(name: str) -> PurePosixPath:
    """Reject paths that could escape the staging directory."""
    path = PurePosixPath(name)
    if path.is_absolute() or ".." in path.parts or "\\" in name or "\x00" in name:
        raise ValueError("unsafe archive member")
    return path


def check_members(entries: list[tuple[str, int, bool]]) -> None:
    """Bound archive extraction and reject duplicate or unsupported entries."""
    if len(entries) > MAX_MEMBERS or sum(size for _, size, _ in entries) > MAX_UNPACKED:
        raise ValueError("archive exceeds bounded extraction limits")

    seen = set()
    for name, size, allowed in entries:
        path = normalized_path(name)
        if not allowed or size < 0 or path in seen:
            raise ValueError("invalid or duplicate archive member")
        seen.add(path)


def verify_aarch64_binary(path: Path) -> None:
    with path.open("rb") as executable:
        header = executable.read(20)

    # Check the ELF magic, 64-bit little-endian encoding and AArch64 machine ID.
    if (
        len(header) != 20
        or header[:4] != b"\x7fELF"
        or header[4:6] != b"\x02\x01"
        or int.from_bytes(header[18:20], "little") != 183
    ):
        raise ValueError("binary is not native little-endian Linux AArch64 ELF")


def unpack_release(archive: Path, target: Path) -> None:
    with tarfile.open(archive, "r:gz") as tar:
        members = tar.getmembers()
        check_members(
            [(member.name, member.size, member.isfile() or member.isdir()) for member in members]
        )

        for member in members:
            path = normalized_path(member.name)
            if any(part.startswith(".env") for part in path.parts) or path == PurePosixPath(
                "releases/COOKIE"
            ):
                raise ValueError("release contains a runtime environment or generated cookie")

        tar.extractall(target, members=members, filter="data")

    launcher = target / "bin/coffee_lab"
    beam = list(target.glob("erts-*/bin/beam.smp"))
    if not launcher.is_file() or not os.access(launcher, os.X_OK) or len(beam) != 1:
        raise ValueError("release launcher or ERTS binary missing")
    verify_aarch64_binary(beam[0])


def unpack_tunnel(archive: Path, target: Path) -> None:
    with zipfile.ZipFile(archive) as bundle:
        members = bundle.infolist()
        check_members(
            [
                (
                    m.filename,
                    m.file_size,
                    stat.S_IFMT(m.external_attr >> 16) in (0, stat.S_IFREG, stat.S_IFDIR),
                )
                for m in members
            ]
        )
        bundle.extractall(target)

    for binary in ("tunnel-client", "cloudflared"):
        path = target / binary
        if not path.is_file():
            raise ValueError("official tunnel bundle is incomplete")
        verify_aarch64_binary(path)
        path.chmod(0o755)


def tree_manifest(directory: Path) -> dict[str, tuple[str, bool]]:
    """Compare deployed immutable bytes, including executable intent, on reuse."""
    records = {}

    for path in directory.rglob("*"):
        relative = path.relative_to(directory).as_posix()
        if relative == ".archive-sha256":
            continue
        if path.is_symlink():
            raise ValueError("unexpected symlink in installed release")
        if path.is_dir():
            records[relative] = ("directory", True)
        elif path.is_file():
            with path.open("rb") as file:
                digest = hashlib.file_digest(file, "sha256").hexdigest()
            records[relative] = (digest, bool(path.stat().st_mode & stat.S_IXUSR))
        else:
            raise ValueError("unexpected special file in installed release")

    return records


def stage_artifact(archive: Path, expected: str, releases: Path, extract) -> Path:
    """Publish an immutable release under its content hash, or verify an existing one."""
    if not re.fullmatch(r"[0-9a-fA-F]{64}", expected):
        raise ValueError("expected SHA-256 must be 64 hex characters")

    digest = expected.lower()
    releases.mkdir(mode=0o750, parents=True, exist_ok=True)
    destination = releases / digest[:16]

    # Parent is root-controlled and main holds an exclusive installation lock.
    with tempfile.TemporaryDirectory(prefix=".stage-", dir=releases) as temporary:
        private_archive = Path(temporary) / "archive"
        shutil.copyfile(archive, private_archive)
        verify_sha256(private_archive, digest)

        staged = Path(temporary) / "artifact"
        staged.mkdir(mode=0o750)
        extract(private_archive, staged)

        if destination.exists() or destination.is_symlink():
            receipt = destination / ".archive-sha256"
            if (
                destination.is_symlink()
                or not receipt.is_file()
                or receipt.is_symlink()
                or receipt.read_text().strip() != digest
                or tree_manifest(staged) != tree_manifest(destination)
            ):
                raise FileExistsError("Existing release content differs. No replacement made.")
            return destination

        # Publish only after the staged content has passed verification.
        (staged / ".archive-sha256").write_text(digest + "\n")
        staged.rename(destination)

    return destination


def assert_root_controlled(path: Path, *, recursive: bool = False) -> None:
    """Reject user-writable or symlinked managed locations before root installation."""
    for node in [*reversed(path.parents), path]:
        if not node.exists() and not node.is_symlink():
            continue
        info = node.lstat()
        if stat.S_ISLNK(info.st_mode) or info.st_uid != 0 or info.st_mode & 0o022:
            raise ValueError(f"unsafe root-managed path: {node}")
        if node != path and not stat.S_ISDIR(info.st_mode):
            raise ValueError(f"non-directory ancestor: {node}")

    if recursive and path.is_dir():
        for node in path.rglob("*"):
            info = node.lstat()
            if (
                stat.S_ISLNK(info.st_mode)
                or info.st_uid != 0
                or info.st_mode & 0o022
                or not (stat.S_ISDIR(info.st_mode) or stat.S_ISREG(info.st_mode))
            ):
                raise ValueError(f"unsafe managed release or tooling path: {node}")


def validate_current(base: Path) -> None:
    """Accept only a symlink to a root-owned, versioned release."""
    current = base / "current"
    if current.exists() or current.is_symlink():
        if not current.is_symlink() or current.lstat().st_uid != 0:
            raise ValueError(f"{current} is an unmanaged prototype; migrate explicitly")
        target = PurePosixPath(os.readlink(current))
        if (
            len(target.parts) != 2
            or target.parts[0] != "releases"
            or not re.fullmatch(r"[0-9a-f]{16}", target.parts[1])
        ):
            raise ValueError("current release pointer is not a managed immutable release")
        assert_root_controlled(base / target, recursive=True)
        if not (base / target).is_dir():
            raise ValueError("current release target is missing")


def ensure_service_user(name: str) -> int:
    """Ensure the service has a non-interactive account and return its group ID."""
    try:
        account = pwd.getpwnam(name)
    except KeyError:
        subprocess.run(
            [
                "useradd",
                "--system",
                "--user-group",
                "--no-create-home",
                "--home-dir",
                f"/var/lib/{name}",
                "--shell",
                "/usr/sbin/nologin",
                name,
            ],
            check=True,
        )
        account = pwd.getpwnam(name)

    if account.pw_shell not in ("/usr/sbin/nologin", "/sbin/nologin", "/bin/false"):
        raise ValueError(f"existing service user {name} has interactive shell; inspect manually")
    return account.pw_gid


def secure_tree(root: Path, gid: int) -> None:
    """Make release files root-owned and readable only by the service group."""
    for directory, names, files in os.walk(root):
        for name in [*names, *files]:
            path = Path(directory) / name
            if path.is_symlink():
                raise ValueError("artifact unexpectedly contains a symbolic link")
            mode = path.stat().st_mode
            os.chown(path, 0, gid)
            path.chmod(0o750 if path.is_dir() or mode & stat.S_IXUSR else 0o640)

    os.chown(root, 0, gid)
    root.chmod(0o750)


def copy_immutable(source: Path, target: Path, mode: int = 0o644) -> None:
    """Install a file once. Reuse it only when content and permissions match."""
    if not source.is_file() or source.is_symlink():
        raise ValueError("installation source must be a regular file")
    assert_root_controlled(target)

    if target.exists() or target.is_symlink():
        if (
            not target.is_file()
            or target.is_symlink()
            or source.read_bytes() != target.read_bytes()
            or stat.S_IMODE(target.stat().st_mode) != mode
        ):
            raise FileExistsError(f"{target} differs; explicit upgrade/review is required")
        return

    target.parent.mkdir(mode=0o755, parents=True, exist_ok=True)
    # Exclusive creation; never overwrite an established system configuration.
    with target.open("xb") as output:
        output.write(source.read_bytes())
        os.fchmod(output.fileno(), mode)


def initialize_link(base: Path, release: Path) -> None:
    link = base / "current"
    if link.is_symlink():
        # Upgrades deliberately do not change the running release.
        if link.resolve() != release.resolve():
            print(f"Staged candidate {release.name}; existing current release unchanged.")
        return
    if link.exists():
        raise ValueError(f"{link} is not a managed release symlink; migrate prototype explicitly")
    link.symlink_to(release.relative_to(base), target_is_directory=True)


def configure_backup_access(reader: str | None) -> None:
    """Ensure the backup group exists and grant access only to an explicit owner."""
    try:
        grp.getgrnam("coffee-backup")
    except KeyError:
        subprocess.run(["groupadd", "--system", "coffee-backup"], check=True)

    if reader:
        account = pwd.getpwnam(reader)
        if account.pw_uid == 0 or account.pw_name in (
            "coffee-lab",
            "coffee-tunnel",
            "postgres",
        ):
            raise ValueError("backup-reader must be the explicitly authorized owner account")
        subprocess.run(["usermod", "-aG", "coffee-backup", account.pw_name], check=True)


def install_operations(base: Path, units: list[Path], *, offline: bool) -> None:
    """Install immutable maintenance tools and unit files without activating services."""
    ops = base / "ops"
    ops.mkdir(mode=0o755, exist_ok=True)
    ops.chmod(0o755)

    for name in ("policy.py", "watchdog.py", "mcp-ready.sh"):
        copy_immutable(HERE / name, ops / name, 0o755 if name.endswith(".sh") else 0o644)
    for name in ("backup_archive.py", "backup_native.py", "migration_bundle.py"):
        copy_immutable(PROJECT / "scripts" / name, ops / name)

    for source in units:
        copy_immutable(source, Path("/etc/systemd/system") / source.name)

    subprocess.run(
        [
            "systemd-analyze",
            "verify",
            *[str(Path("/etc/systemd/system") / s.name) for s in units],
        ],
        check=True,
    )

    if not offline:
        subprocess.run(["systemctl", "daemon-reload"], check=True)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--release", type=Path, required=True)
    parser.add_argument("--release-sha256", required=True)
    parser.add_argument("--tunnel", type=Path, required=True)
    parser.add_argument("--tunnel-sha256", required=True)
    parser.add_argument(
        "--backup-reader", help="existing owner account to grant read-only archive group access"
    )
    parser.add_argument(
        "--offline",
        action="store_true",
        help="stage and verify files in an isolated Linux image without daemon-reload",
    )
    args = parser.parse_args()

    if os.geteuid() != 0 or os.uname().sysname != "Linux" or os.uname().machine != "aarch64":
        parser.error("installation requires root on the dedicated Linux AArch64 host")

    base = Path("/opt/coffee-lab")
    tunnel_base = Path("/opt/coffee-lab-tunnel")

    # Refuse an unsafe/prototype directory before any privileged installation.
    for managed in (base, tunnel_base, Path("/etc/systemd/system")):
        assert_root_controlled(managed)
    for managed in (base / "releases", base / "ops", tunnel_base / "releases"):
        assert_root_controlled(managed, recursive=True)
    for managed in (base, tunnel_base):
        validate_current(managed)

    for archive, digest in ((args.release, args.release_sha256), (args.tunnel, args.tunnel_sha256)):
        verify_sha256(archive, digest)

    units = sorted((HERE / "systemd").glob("coffee-lab*"))
    for source in units:
        dest = Path("/etc/systemd/system") / source.name
        assert_root_controlled(dest)
        if dest.exists() and (dest.is_symlink() or dest.read_bytes() != source.read_bytes()):
            parser.error(f"Existing {dest.name} differs. Review prototype migration first.")

    base.mkdir(mode=0o755, parents=True, exist_ok=True)
    tunnel_base.mkdir(mode=0o755, parents=True, exist_ok=True)
    base.chmod(0o755)
    tunnel_base.chmod(0o755)

    # Serialize publication so two installers cannot race to change release state.
    lock_path = base / ".install.lock"
    assert_root_controlled(lock_path)
    with os.fdopen(
        os.open(lock_path, os.O_WRONLY | os.O_CREAT | os.O_NOFOLLOW, 0o600), "a"
    ) as lock:
        os.fchmod(lock.fileno(), 0o600)
        fcntl.flock(lock, fcntl.LOCK_EX)

        configure_backup_access(args.backup_reader)

        app_gid = ensure_service_user("coffee-lab")
        tunnel_gid = ensure_service_user("coffee-tunnel")

        release = stage_artifact(
            args.release, args.release_sha256, base / "releases", unpack_release
        )
        bundle = stage_artifact(
            args.tunnel, args.tunnel_sha256, tunnel_base / "releases", unpack_tunnel
        )

        secure_tree(release, app_gid)
        secure_tree(bundle, tunnel_gid)
        for parent, gid in ((base / "releases", app_gid), (tunnel_base / "releases", tunnel_gid)):
            os.chown(parent, 0, gid)
            parent.chmod(0o750)

        initialize_link(base, release)
        initialize_link(tunnel_base, bundle)
        install_operations(base, units, offline=args.offline)

        print(
            json.dumps(
                {
                    "release_candidate": release.name,
                    "tunnel_candidate": bundle.name,
                    "installed_units": [p.name for p in units],
                    "activated": False,
                }
            )
        )

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
