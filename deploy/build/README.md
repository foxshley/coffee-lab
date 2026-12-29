# Build the Coffee Lab Linux ARM64 release

Build an Elixir/OTP release for 64-bit ARM Debian Trixie, such as a
Raspberry Pi running that OS. The build does not start the app, modify the Pi,
migrate a database, publish an image or read runtime credentials.

## Clean build

Prerequisites: Python 3.11+, Docker with Buildx (ARM64 native or available ARM64
emulation), working access to Docker Hub, the signed Debian snapshot, Hex,
GitHub and the npm registry. Run from your checkout:

```sh
python3 deploy/build/build_release.py --list-context
python3 deploy/build/build_release.py /tmp/coffee-lab-release-new
```

The output directory must not exist. The script copies allowed source files to a temporary build directory.
`.dockerignore` rejects everything else as a second check.
It copies explicitly named production configs, lockfiles, public assets,
reference recipe, migrations and source modules only. It does not copy `.env*`,
Git metadata, private tunnel profiles, generated assets, dependency directories,
local database dumps, screenshots, or credentials. The script rejects symbolic links. Update the allowlist when adding new
source categories or public assets. Do not run the app from the build folder.

### Version pins

- Elixir 1.20.5 / Erlang-OTP 29.2.1 / Debian Trixie 20261218, official HexPM
  ARM64 image manifest digest pinned in the Dockerfile.
- Node 22.24.0 Trixie ARM64 manifest digest pinned. Dependencies installed with `npm ci` using package-lock.json.
- Debian package inputs frozen to the signed 20261218 snapshots. Expired snapshot
  timestamps are allowed for this frozen snapshot, not signature bypass.
- Hex 2.8.0, Rebar3 3.28.0 (upstream release checksum), production Mix dependencies
  locked with `mix deps.get --only prod --check-locked`. Tailwind/Esbuild versions
  configured by the application and installed inside the build container.

Pinned versions and the restricted build directory make builds repeatable.
They do not guarantee byte-for-byte identical output or continued registry access.
Review security updates explicitly and refresh pins/lockfiles together.

## Verify

```sh
cd /tmp/coffee-lab-release-new
shasum -a 256 -c coffee-lab-linux-arm64.tar.gz.sha256  # macOS
# Linux: sha256sum -c coffee-lab-linux-arm64.tar.gz.sha256
```

The script checks the SHA-256 checksum, release launcher and absence of
COOKIE and `.env` files. The container build checks that the BEAM executable
is ARM64, the launcher exists and assets have content hashes. The tar contains
only the assembled release tree. To inspect its contents use
`tar -tzf coffee-lab-linux-arm64.tar.gz`. Preserve the checksum alongside the archive.

The runtime must separately provide `DATABASE_URL`, `SECRET_KEY_BASE`,
`RELEASE_COOKIE` (private per installation because the generated cookie is intentionally
removed), and `RELEASE_DISTRIBUTION=none`. Provide authentication/server runtime
configuration separately according to deployment documentation, never the build
context. Keep the Pi private until the deployment runbook's migration, rollback,
credential, health and access tests pass on the host. Although distribution
is disabled, the generated release launcher still reads RELEASE_COOKIE (otherwise
it attempts to read the omitted COOKIE file). Test required shared libraries, authentication and database access on the
actual Pi before deployment.
