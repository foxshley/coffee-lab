#!/usr/bin/env python3
"""Build and verify an ARM64 release from an explicit source allowlist."""

import argparse
import hashlib
import os
import shutil
import subprocess
import tarfile
import tempfile
from pathlib import Path
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[2]
FILES = (
    "LICENSE",
    "THIRD_PARTY_NOTICES.md",
    "licenses/Apache-2.0.txt",
    "licenses/GPL-3.0.txt",
    "licenses/is-reference-3.0.3.txt",
    "licenses/locate-character-3.0.0.txt",
    "licenses/topbar-3.0.0.txt",
    "licenses/runtime/elixir-1.20.5/LICENSE",
    "licenses/runtime/elixir-1.20.5/LICENSES/Apache-2.0.txt",
    "licenses/runtime/elixir-1.20.5/LICENSES/LicenseRef-elixir-trademark-policy.txt",
    "licenses/runtime/elixir-1.20.5/LICENSES/LicenseRef-scancode-unicode.txt",
    "licenses/runtime/otp-29.2.1/LICENSE.txt",
    "licenses/runtime/otp-29.2.1/LICENSES/BSD-2-Clause.txt",
    "licenses/runtime/otp-29.2.1/LICENSES/BSD-3-Clause.txt",
    "licenses/runtime/otp-29.2.1/LICENSES/LicenseRef-IETF-MIB.txt",
    "licenses/runtime/otp-29.2.1/LICENSES/LicenseRef-RSA-PKCS3.txt",
    "licenses/runtime/otp-29.2.1/LICENSES/LicenseRef-RSA-PKCS5v2-0.txt",
    "licenses/runtime/otp-29.2.1/LICENSES/LicenseRef-scancode-ietf-trust-AND-BSD-2-Clause.txt",
    "licenses/runtime/otp-29.2.1/LICENSES/LicenseRef-scancode-ietf-trust.txt",
    "licenses/runtime/otp-29.2.1/LICENSES/LicenseRef-scancode-ietf.txt",
    "licenses/runtime/otp-29.2.1/LICENSES/LicenseRef-scancode-w3c-docs-19990405.txt",
    "licenses/runtime/otp-29.2.1/LICENSES/LicenseRef-scancode-wxwindows-free-doc-3.txt",
    "licenses/runtime/otp-29.2.1/LICENSES/MIT.txt",
    "licenses/runtime/otp-29.2.1/LICENSES/SGI-B-2.0.txt",
    "licenses/runtime/otp-29.2.1/LICENSES/Unicode-3.0.txt",
    "licenses/runtime/otp-29.2.1/LICENSES/W3C-19980720.txt",
    "licenses/runtime/otp-29.2.1/erts/emulator/asmjit/LICENSE.md",
    "licenses/runtime/otp-29.2.1/erts/emulator/ryu/LICENSE-Apache2",
    "licenses/runtime/otp-29.2.1/erts/emulator/ryu/LICENSE-Boost",
    "licenses/runtime/otp-29.2.1/erts/emulator/zstd/COPYING",
    "licenses/runtime/otp-29.2.1/erts/emulator/zstd/LICENSE",
    "licenses/runtime/otp-29.2.1/lib/eldap/LICENSE",
    "licenses/runtime/otp-29.2.1/lib/stdlib/uc_spec/EastAsianWidth.txt.license",
    "licenses/runtime/otp-29.2.1/lib/stdlib/uc_spec/UnicodeData.txt.license",
    "mix.exs",
    "mix.lock",
    "config/config.exs",
    "config/prod.exs",
    "config/runtime.exs",
    "assets/package.json",
    "assets/package-lock.json",
    "assets/tsconfig.json",
    "assets/build.mjs",
    "assets/legal.mjs",
    "assets/source-offer.mjs",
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


def public_source_settings() -> dict[str, str]:
    """Validate the nonsecret metadata shared by local and remote builders."""
    settings = {}
    if source := os.environ.get("COFFEE_LAB_SOURCE_URL"):
        try:
            url = urlsplit(source)
            valid = (
                url.scheme == "https"
                and url.hostname
                and not url.username
                and not url.password
                and not url.query
                and not url.fragment
            )
        except ValueError:
            valid = False
        if not valid:
            raise ValueError("COFFEE_LAB_SOURCE_URL must be a public HTTPS URL without credentials")
        settings["COFFEE_LAB_SOURCE_URL"] = source

    if os.environ.get("COFFEE_LAB_REQUIRE_SOURCE") == "1":
        settings["COFFEE_LAB_REQUIRE_SOURCE"] = "1"
    return settings


def source_build_args() -> list[str]:
    """Forward only public source metadata into Docker."""
    args = []
    for name, value in public_source_settings().items():
        args.extend(("--build-arg", f"{name}={value}"))
    return args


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
    legal_files = {
        name.name
        for name in names
        if len(name.parts) == 6
        and name.parts[0] == "lib"
        and name.parts[1].startswith("coffee_lab-")
        and name.parts[2:5] == ("priv", "static", "legal")
    }
    if (
        Path("LICENSE") not in names
        or not {"index.html", "LICENSE.txt", "THIRD_PARTY_NOTICES.txt"} <= legal_files
    ):
        raise ValueError("Release is missing its legal notices")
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
                    *source_build_args(),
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
