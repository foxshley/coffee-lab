#!/usr/bin/env python3
"""Verified PostgreSQL migration bundles. Never overwrite or drop a database."""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import shutil
import subprocess
import tempfile
from pathlib import Path

from backup_archive import fsync_directory, write_archive

NAME = re.compile(r"[a-z][a-z0-9_]{0,62}")
ARCHIVE = "coffee-lab.dump"
MANIFEST = "manifest.json"
MAX_MANIFEST_BYTES = 256 * 1024


def identifier(value: str) -> str:
    if not NAME.fullmatch(value):
        raise ValueError("expected simple PostgreSQL identifier")
    return value


def psql(database: str, query: str) -> bytes:
    return subprocess.check_output(
        [
            "psql",
            "-X",
            "-q",
            "-A",
            "-t",
            "-v",
            "ON_ERROR_STOP=1",
            "--dbname",
            identifier(database),
            "-c",
            query,
        ]
    )


def table_names(database: str) -> list[str]:
    output = psql(
        database, "SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY tablename;"
    )
    tables = [identifier(line) for line in output.decode("ascii").splitlines()]
    if not tables or len(set(tables)) != len(tables):
        raise ValueError("database has no unambiguous application tables")
    return tables


def parse_fingerprints(lines, tables: list[str]) -> dict:
    """Hash canonical COPY-escaped rows by table without storing or logging row contents."""
    sums = {table: hashlib.sha256() for table in tables}
    counts = dict.fromkeys(tables, 0)
    for line in lines:
        table_b, sep, row = line.partition(b"\t")
        table = table_b.decode("ascii")
        if sep != b"\t" or table not in sums or not row.endswith(b"\n"):
            raise ValueError("unexpected fingerprint stream format")
        sums[table].update(row)
        counts[table] += 1
    return {table: {"rows": counts[table], "sha256": sums[table].hexdigest()} for table in tables}


def fingerprint(database: str) -> dict:
    tables = table_names(database)
    # Identifiers validated against NAME; all rows ordered by locale-independent
    # canonical JSON text, and hashed in a single repeatable-read snapshot.
    union = " UNION ALL ".join(
        f"SELECT '{table}'::text AS table_name, to_jsonb(t)::text AS row_json FROM public.\"{table}\" t"
        for table in tables
    )
    query = (
        "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY; "
        "SET LOCAL timezone = 'UTC'; SET LOCAL DateStyle = 'ISO, YMD'; "
        "SET LOCAL extra_float_digits = 3; "
        f"COPY (SELECT table_name, row_json FROM ({union}) rows "
        'ORDER BY table_name COLLATE "C", row_json COLLATE "C") TO STDOUT; COMMIT;'
    )
    with subprocess.Popen(
        [
            "psql",
            "-X",
            "-q",
            "-A",
            "-t",
            "-v",
            "ON_ERROR_STOP=1",
            "--dbname",
            identifier(database),
            "-c",
            query,
        ],
        stdout=subprocess.PIPE,
    ) as process:
        assert process.stdout is not None
        result = parse_fingerprints(process.stdout, tables)
        if process.wait():
            raise subprocess.CalledProcessError(process.returncode, "psql fingerprint")
    if table_names(database) != tables:
        raise ValueError("database tables changed during fingerprint")
    return result


def sha256(path: Path) -> str:
    with path.open("rb") as file:
        return hashlib.file_digest(file, "sha256").hexdigest()


def assert_no_other_clients(database: str) -> None:
    other = psql(
        database,
        "SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid() AND backend_type='client backend';",
    )
    if other.strip() != b"0":
        raise RuntimeError(
            "Other database clients are connected; freeze application writers first."
        )


def version_major(database: str) -> int:
    return int(psql(database, "SHOW server_version_num;").strip()) // 10000


def export_bundle(database: str, destination: Path) -> None:
    destination = destination.absolute()
    if destination.exists() or destination.is_symlink() or not destination.parent.is_dir():
        raise FileExistsError("choose a new migration directory under an existing private parent")
    assert_no_other_clients(database)
    before = fingerprint(database)
    major = version_major(database)
    with tempfile.TemporaryDirectory(
        prefix=".coffee-lab-migration-", dir=destination.parent
    ) as temp:
        stage = Path(temp) / "bundle"
        stage.mkdir(mode=0o700)
        archive = stage / ARCHIVE
        write_archive(
            archive,
            ["pg_dump", "--dbname", database, "--format=custom", "--no-owner", "--no-acl"],
            ["pg_restore", "--file=/dev/null"],
        )
        assert_no_other_clients(database)
        after = fingerprint(database)
        if after != before:
            raise RuntimeError(
                "source changed while exporting; discard this snapshot and freeze writes"
            )
        manifest = {
            "format_version": 1,
            "postgres_major": major,
            "archive_sha256": sha256(archive),
            "tables": before,
        }
        with (stage / MANIFEST).open("x", encoding="utf8") as file:
            os.fchmod(file.fileno(), 0o600)
            json.dump(manifest, file, sort_keys=True, indent=2)
            file.write("\n")
            file.flush()
            os.fsync(file.fileno())
        # Reserve the destination exclusively; publish the manifest last. A crash
        # before completion leaves an invalid, never overwritten bundle.
        destination.mkdir(mode=0o700, exist_ok=False)
        os.link(archive, destination / ARCHIVE)
        os.link(stage / MANIFEST, destination / MANIFEST)
        fsync_directory(destination)
        fsync_directory(destination.parent)
    print(f"Verified migration bundle: {destination.name}; {len(before)} tables.")


def verify_bundle(bundle: Path) -> dict:
    manifest_path = bundle / MANIFEST
    archive = bundle / ARCHIVE
    if any(path.is_symlink() or not path.is_file() for path in (manifest_path, archive)):
        raise ValueError("migration bundle must contain regular files")
    if manifest_path.stat().st_size > MAX_MANIFEST_BYTES:
        raise ValueError("manifest too large")
    manifest = json.loads(manifest_path.read_text())
    if (
        set(manifest) != {"format_version", "postgres_major", "archive_sha256", "tables"}
        or manifest["format_version"] != 1
    ):
        raise ValueError("unknown migration manifest format")
    if (
        type(manifest["postgres_major"]) is not int
        or not isinstance(manifest["tables"], dict)
        or not manifest["tables"]
    ):
        raise ValueError("invalid migration manifest")
    if sha256(archive) != manifest["archive_sha256"]:
        raise ValueError("migration archive integrity mismatch")
    for table, data in manifest["tables"].items():
        identifier(table)
        if (
            set(data) != {"rows", "sha256"}
            or type(data["rows"]) is not int
            or data["rows"] < 0
            or not re.fullmatch(r"[0-9a-f]{64}", data["sha256"])
        ):
            raise ValueError("invalid table manifest")
    subprocess.run(
        ["pg_restore", "--file=/dev/null", str(archive)], stdout=subprocess.DEVNULL, check=True
    )
    return manifest


def restore_bundle(bundle: Path, database: str, owner: str) -> None:
    identifier(database)
    identifier(owner)
    # Use only a private staged copy after verification. Avoid reopening mutable
    # operator-supplied source paths between verification and restore.
    with tempfile.TemporaryDirectory(prefix="coffee-lab-restore-") as directory:
        private = Path(directory)
        for name in (ARCHIVE, MANIFEST):
            source = bundle / name
            if source.is_symlink() or not source.is_file():
                raise ValueError("bundle inputs must be regular files")
            shutil.copyfile(source, private / name)
            (private / name).chmod(0o600)
        manifest = verify_bundle(private)
        restore_verified(private, manifest, database, owner)


def restore_verified(bundle: Path, manifest: dict, database: str, owner: str) -> None:
    if version_major("postgres") != manifest["postgres_major"]:
        raise RuntimeError("PostgreSQL major differs; perform a separately reviewed upgrade")
    if psql("postgres", f"SELECT count(*) FROM pg_roles WHERE rolname='{owner}';").strip() != b"1":
        raise RuntimeError("restore owner role does not exist")
    # createdb fails if database exists, even when empty. Never run --clean or dropdb.
    subprocess.run(
        ["createdb", "--maintenance-db", "postgres", "--owner", owner, database], check=True
    )
    subprocess.run(
        [
            "pg_restore",
            "--dbname",
            database,
            "--role",
            owner,
            "--single-transaction",
            "--exit-on-error",
            "--no-owner",
            "--no-acl",
            str(bundle / ARCHIVE),
        ],
        check=True,
    )
    if fingerprint(database) != manifest["tables"]:
        raise RuntimeError("Restored records differ from manifest; do not activate this DB")
    print(
        f"Verified restore into new database; {len(manifest['tables'])} table fingerprints match."
    )


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="action", required=True)
    export = sub.add_parser("export", help="requires deliberately frozen application writers")
    export.add_argument("--database", required=True, type=identifier)
    export.add_argument("--destination", required=True, type=Path)
    export.add_argument(
        "--writers-stopped",
        required=True,
        action="store_true",
        help="assert that the operator stopped all application writers",
    )
    verify = sub.add_parser("verify", help="verify the archive without restoring it")
    verify.add_argument("--bundle", required=True, type=Path)
    restore = sub.add_parser("restore", help="restore into a fresh database, never overwrite")
    restore.add_argument("--bundle", required=True, type=Path)
    restore.add_argument("--database", required=True, type=identifier)
    restore.add_argument("--owner", required=True, type=identifier)
    args = parser.parse_args()
    try:
        if args.action == "export":
            export_bundle(args.database, args.destination)
        elif args.action == "verify":
            verify_bundle(args.bundle)
            print("Migration bundle verified.")
        else:
            restore_bundle(args.bundle, args.database, args.owner)
    except (
        OSError,
        ValueError,
        RuntimeError,
        subprocess.CalledProcessError,
        TypeError,
        KeyError,
    ) as exc:
        parser.exit(1, f"Migration bundle failed: {exc}\n")


if __name__ == "__main__":
    main()
