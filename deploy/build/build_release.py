#!/usr/bin/env python3
"""Build and verify an ARM64 release from an explicit source allowlist."""

import argparse
import hashlib
import shutil
import subprocess
import tarfile
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
FILES = (
    "mix.exs",
    "mix.lock",
    "config/config.exs",
    "config/prod.exs",
    "config/runtime.exs",
    "assets/package.json",
    "assets/package-lock.json",
    "assets/tsconfig.json",
    "assets/build.mjs",
    "priv/recipes/ud71_v1.json",
    "priv/recipes/water-model-v2.json",
    "priv/brews/observation-v1.json",
    "priv/static/favicon.ico",
    "priv/static/robots.txt",
    "priv/static/images/logo.svg",
    "priv/static/fonts/geist-sans-v1.9.2.woff2",
    "priv/static/fonts/geist-OFL.txt",
    "priv/static/fonts/barlow-condensed-400-latin-ext.woff2",
    "priv/static/fonts/barlow-condensed-400-latin.woff2",
    "priv/static/fonts/barlow-condensed-400-vietnamese.woff2",
    "priv/static/fonts/barlow-condensed-500-latin-ext.woff2",
    "priv/static/fonts/barlow-condensed-500-latin.woff2",
    "priv/static/fonts/barlow-condensed-500-vietnamese.woff2",
    "priv/static/fonts/barlow-condensed-600-latin-ext.woff2",
    "priv/static/fonts/barlow-condensed-600-latin.woff2",
    "priv/static/fonts/barlow-condensed-600-vietnamese.woff2",
    "priv/static/fonts/barlowcondensed-OFL.txt",
    "deploy/build/Dockerfile",
    "deploy/build/start-cloud.sh",
    ".dockerignore",
)
TREES = {
    "lib": {".ex", ".heex"},
    "priv/repo/migrations": {".exs"},
    "priv/gettext": {".po", ".pot"},
    "assets/css": {".css"},
    "assets/src": {".ts", ".svelte", ".mjs"},
    "assets/vendor": {".js"},
}


def stage(context: Path) -> None:
    """Copy only release inputs, excluding local state and credentials."""
    files = {Path(name) for name in FILES}

    for directory, suffixes in TREES.items():
        for source in (ROOT / directory).rglob("*"):
            relative = source.relative_to(ROOT)
            if (
                source.is_file()
                and source.suffix in suffixes
                and not source.name.endswith((".test.ts", ".test.mjs"))
                and not any(part.startswith(".") for part in relative.parts)
            ):
                files.add(relative)

    for relative in sorted(files):
        source = ROOT / relative
        # Reject symlink traversal even if a file appears to have an allowed suffix.
        if not source.is_file() or any(
            (ROOT / parent).is_symlink() for parent in (relative, *relative.parents)
        ):
            raise ValueError(f"Missing regular source or symbolic link: {relative}")

        destination = context / relative
        destination.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(source, destination)


def verify(export: Path) -> None:
    """Reject invalid or incomplete archives before publishing the artifact."""
    bundle = export / "coffee-lab-linux-arm64.tar.gz"
    checksum = export / (bundle.name + ".sha256")
    expected, name = checksum.read_text(encoding="ascii").split()

    with bundle.open("rb") as stream:
        actual = hashlib.file_digest(stream, "sha256").hexdigest()

    if name != bundle.name or actual != expected:
        raise ValueError("Release bundle checksum mismatch")

    with tarfile.open(bundle, "r:gz") as archive:
        names = {Path(member.name) for member in archive.getmembers()}
    if Path("bin/coffee_lab") not in names or Path("releases/COOKIE") in names:
        raise ValueError("Release entrypoint missing, or generated COOKIE leaked")
    if any(any(part.startswith(".env") for part in name.parts) for name in names):
        raise ValueError("Environment files are not allowed in the release")

    print(f"{bundle.name}: checksum and release layout verified")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", nargs="?", type=Path, help="new output directory")
    parser.add_argument(
        "--list-context", action="store_true", help="list staged paths without Docker or output"
    )
    args = parser.parse_args()

    if not args.list_context and args.output is None:
        parser.error("provide a new output directory")

    with tempfile.TemporaryDirectory(prefix="coffee-lab-build-") as workspace:
        context = Path(workspace) / "context"
        context.mkdir()
        stage(context)

        if args.list_context:
            for path in sorted(context.rglob("*")):
                if path.is_file():
                    print(path.relative_to(context))
            return
        output = args.output.resolve()
        if output.exists():
            parser.error("output directory must not already exist")
        output.parent.mkdir(parents=True, exist_ok=True)

        with tempfile.TemporaryDirectory(prefix=".coffee-lab-artifact-", dir=output.parent) as tmp:
            export = Path(tmp) / "export"
            subprocess.run(
                [
                    "docker",
                    "buildx",
                    "build",
                    "--platform",
                    "linux/arm64",
                    "--target",
                    "artifact",
                    "--progress",
                    "plain",
                    "--file",
                    str(context / "deploy/build/Dockerfile"),
                    "--output",
                    f"type=local,dest={export}",
                    str(context),
                ],
                check=True,
            )
            verify(export)

            # Publish only complete, verified results into a new directory.
            output.mkdir(exist_ok=False)
            for path in export.iterdir():
                shutil.move(str(path), output / path.name)

        print(f"Verified release bundle: {output}")


if __name__ == "__main__":
    main()
