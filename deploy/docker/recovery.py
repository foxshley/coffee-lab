"""Explicit recovery of a missing Docker database, never an existing volume."""

from __future__ import annotations

import hashlib
import json
import os
import re
import shutil
import stat
import tempfile
from contextlib import contextmanager
from pathlib import Path

from deploy.docker import provision as docker


@contextmanager
def stage_backup(source: Path | None):
    """Stage a trusted custom-format archive outside the Docker build context."""

    if source is None:
        yield None, None
        return

    source = source.expanduser().absolute()
    if source.is_symlink() or not source.is_file():
        raise ValueError("Choose a regular PostgreSQL custom-format backup file")

    with tempfile.TemporaryDirectory(prefix="coffee-lab-recovery-") as directory:
        archive = Path(directory) / "coffee-lab.dump"
        with source.open("rb") as incoming, archive.open("xb") as output:
            if incoming.read(5) != b"PGDMP":
                raise ValueError("Choose a PostgreSQL custom-format .dump backup")
            incoming.seek(0)
            shutil.copyfileobj(incoming, output)
        archive.chmod(0o600)

        with archive.open("rb") as stream:
            digest = hashlib.file_digest(stream, "sha256").hexdigest()
        yield archive, digest


def read_journal(settings: docker.ContainerSettings) -> dict | None:
    path = settings.recovery_file
    if not path.exists() and not path.is_symlink():
        return None

    info = path.lstat()
    if not stat.S_ISREG(info.st_mode) or info.st_uid != os.geteuid() or info.st_mode & 0o077:
        raise ValueError("Recovery state must be a private regular file")

    data = json.loads(path.read_text())
    if (
        not isinstance(data, dict)
        or set(data) != {"mode", "archive_sha256", "phase"}
        or data["mode"] not in ("empty", "restore")
        or data["phase"] not in ("prepared", "restored", "migrated")
        or (
            data["mode"] == "restore"
            and (
                not isinstance(data["archive_sha256"], str)
                or not re.fullmatch(r"[0-9a-f]{64}", data["archive_sha256"])
            )
        )
        or (data["mode"] == "empty" and data["archive_sha256"] is not None)
    ):
        raise ValueError("Invalid recovery state. Existing data was not changed.")
    return data


def sync_state_directory(settings: docker.ContainerSettings) -> None:
    descriptor = os.open(settings.state, os.O_RDONLY | os.O_DIRECTORY)
    try:
        os.fsync(descriptor)
    finally:
        os.close(descriptor)


def write_journal(settings: docker.ContainerSettings, journal: dict) -> None:
    """Publish the current phase before moving on to another operation."""

    with tempfile.NamedTemporaryFile(mode="w", dir=settings.state, delete=False) as stream:
        temporary = Path(stream.name)
        try:
            json.dump(journal, stream)
            stream.write("\n")
            stream.flush()
            os.fsync(stream.fileno())
            os.replace(temporary, settings.recovery_file)
            sync_state_directory(settings)
        finally:
            temporary.unlink(missing_ok=True)


def project_services(settings: docker.ContainerSettings) -> set[str]:
    return set(
        docker.run_docker(
            settings,
            "ps",
            "-a",
            "--filter",
            f"label=com.docker.compose.project={settings.project}",
            "--format",
            '{{.Label "com.docker.compose.service"}}',
            capture=True,
        ).splitlines()
    )


def require_owned_volume(settings: docker.ContainerSettings) -> None:
    project = docker.run_docker(
        settings,
        "volume",
        "inspect",
        settings.database_volume,
        "--format",
        '{{index .Labels "com.docker.compose.project"}}',
        capture=True,
    ).strip()
    if project != settings.project:
        raise ValueError("Database volume is not owned by this deployment. Recovery refused.")


def ensure_empty_database(settings: docker.ContainerSettings) -> None:
    """Do not restore over any existing application schema, including interrupted restores."""

    result = docker.compose(
        settings,
        "exec",
        "-T",
        "-u",
        "postgres",
        "db",
        "psql",
        "-X",
        "-At",
        "-v",
        "ON_ERROR_STOP=1",
        "-U",
        "postgres",
        "-d",
        "coffee_lab",
        "-c",
        "SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace "
        "WHERE n.nspname NOT IN ('pg_catalog','information_schema') "
        "AND n.nspname NOT LIKE 'pg_toast%' AND n.nspname NOT LIKE 'pg_temp_%' "
        "AND c.relkind IN ('r','p','v','m','S','f');"
        "SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() "
        "AND pid<>pg_backend_pid() AND backend_type='client backend';",
        capture=True,
    )
    if result.splitlines() != ["0", "0"]:
        raise ValueError(
            "Recovery found an existing schema or an active database session. The volume is preserved. "
            "Inspect the interrupted recovery before starting the app."
        )


def validate_archive(settings: docker.ContainerSettings, archive: Path) -> None:
    """Check the whole archive before creating the replacement database volume."""

    images = docker.compose(settings, "config", "--images", capture=True).splitlines()
    candidates = {
        image for image in images if image.startswith("postgres:") and "@sha256:" in image
    }
    if len(candidates) != 1:
        raise ValueError("Cannot identify the pinned PostgreSQL image")

    with archive.open("rb") as stream:
        docker.run_docker(
            settings,
            "run",
            "--rm",
            "-i",
            "--network",
            "none",
            "--read-only",
            "--tmpfs",
            "/var/lib/postgresql/data",
            "--entrypoint",
            "pg_restore",
            candidates.pop(),
            "--file=/dev/null",
            input_file=stream,
        )


def restore_archive(settings: docker.ContainerSettings, archive: Path) -> None:
    """Restore only into the empty generated database as its restricted owner."""

    with archive.open("rb") as stream:
        docker.compose(
            settings,
            "exec",
            "-T",
            "-u",
            "postgres",
            "db",
            "pg_restore",
            "-U",
            "postgres",
            "--dbname=coffee_lab",
            "--role=coffee_lab",
            "--exit-on-error",
            "--single-transaction",
            "--no-owner",
            "--no-acl",
            input_file=stream,
        )


def recover(settings: docker.ContainerSettings, source: Path | None) -> None:
    """Rebuild a missing volume with explicit approval and keep failures recoverable."""

    docker.check_engine(settings)
    if docker.read_state(settings) is None:
        raise ValueError("No established deployment. Choose Install and start instead.")

    with docker.installation_lock(settings), stage_backup(source) as (archive, digest):
        manifest = docker.read_state(settings)
        if manifest is None or not manifest["ready"]:
            raise ValueError("No completed deployment. Choose Install and start instead.")

        mode = "restore" if archive is not None else "empty"
        journal = read_journal(settings)
        exists = docker.database_volume_exists(settings)

        if journal is None:
            if exists or project_services(settings):
                raise ValueError("Existing Docker data or containers found. Recovery refused.")

            docker.check_port(settings)
            if archive is not None:
                validate_archive(settings, archive)
            docker.build_image(settings)
            if docker.database_volume_exists(settings) or project_services(settings):
                raise ValueError("Docker resources appeared during recovery. Recovery refused.")

            # Record the user's choice before Docker can create a replacement volume.
            journal = {"mode": mode, "archive_sha256": digest, "phase": "prepared"}
            write_journal(settings, journal)

        elif journal["mode"] != mode or journal["archive_sha256"] != digest:
            raise ValueError("Resume recovery with the same operation and backup file.")

        if journal["phase"] != "prepared" and not exists:
            raise ValueError("The recovered database volume is missing again. Recovery refused.")

        if exists:
            require_owned_volume(settings)

        if journal["phase"] in ("prepared", "restored"):
            if project_services(settings) - {"db"}:
                raise ValueError("Unexpected app containers found. Recovery refused.")

        if journal["phase"] == "prepared":
            docker.compose(settings, "up", "--detach", "--wait", "db")
            require_owned_volume(settings)
            ensure_empty_database(settings)
            if archive is not None:
                restore_archive(settings, archive)

            journal["phase"] = "restored"
            write_journal(settings, journal)

        if journal["phase"] == "restored":
            docker.prepare_database(settings, manifest)
            journal["phase"] = "migrated"
            write_journal(settings, journal)

        docker.compose(settings, "up", "--detach", "--wait")
        docker.verify_web(settings)
        settings.recovery_file.unlink()
        sync_state_directory(settings)
        print(f"Coffee Lab is ready at {settings.url}/brew")
