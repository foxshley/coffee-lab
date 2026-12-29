# Deployment, upgrades, and recovery runbook

Installation, migration and recovery for a dedicated ARM64 server.

## Before installation

- Use a trusted dedicated host running Debian Trixie ARM64. Check for
  undervoltage after boot and under typical load. Do not use degraded-power mode
  unattended.
- Obtain the release and official tunnel archive with their SHA-256 checksums.
- Configure the owner account on the private tailnet and the approved OAuth
  issuer, resource and client for MCP.
- Choose an independent backup destination. A backup on the same SD card
  cannot protect against card failure.

## Initial setup

Build the release using `deploy/build/build_release.py` and obtain the
verified tunnel archive. For a migration, stop the source app and connector
before exporting the database. Keep the source intact.

```sh
python3 scripts/migration_bundle.py export --database OLD_DB --destination /private/new-bundle --writers-stopped
```

The export refuses other client sessions, hashes every application table
before and after the dump, reads the full archive and writes the private
manifest last.

Fill in [setup.toml.example](../deploy/pi/config/setup.toml.example) as
`/etc/coffee-lab/setup.toml` (root, mode 0600). Provide private application
settings based on [app.env.example](../deploy/pi/config/app.env.example),
the tunnel key, public JWKS and optional migration bundle. Do not fill in
database or release secrets. Setup generates them.

```sh
sudo python3 setup.py
```

Setup installs verified artifacts and systemd units, generates private
configuration, creates a new PostgreSQL role and database, verifies restored
records if supplied, and applies migrations. Existing roles, databases,
installations and configurations are never replaced. If interrupted, inspect
the installed files and database before continuing. Setup refuses unhealthy
power and leaves services inactive by default.

Use `sudo python3 setup.py --check` to check prerequisites, or
`sudo python3 setup.py --start` to enable services after setup. For a prepared
installation, start the watchdog before the app:

```sh
sudo systemctl enable --now coffee-lab-watchdog.timer
sudo systemctl enable --now coffee-lab.service coffee-lab-tunnel.service
sudo systemctl enable --now coffee-lab-backup.timer
```

Test [private Tailscale Serve](web-access.md), owner and non-owner access,
WebSocket reconnection, authorized disposable MCP save and retry, backup
recovery and cold reboot. Do not point Funnel at the private app.

## Backup and off-device recovery

The backup service keeps a disk-space reserve, validates the full PostgreSQL
archive and writes the SHA-256 checksum file last. This file marks the backup
as complete. Do not recompute a checksum to make a damaged archive appear valid.

The owner can pull the latest verified archive into a mode-0700 directory on
another computer using an existing strict verified SSH identity:

```sh
python3 scripts/pull_native_backup.py --ssh-target OWNER@PRIVATE_HOST --directory /private/off-device-backups
```

Only a deliberately authorized backup reader group can read the archive.
The puller requires the original sidecar, compares the transferred bytes with
the creation-time checksum, uses a bounded SSH timeout and never overwrites
an existing archived file. Schedule copies to another device or encrypted remote storage. Test a
restore into a disposable database.
The Pi's local timer alone does not cover physical SD failure. No automated
archive deletion until there is a reviewed retention policy and a verified
off-device replica.

## Upgrade and rollback

- Build a new immutable artifact and stage without switching `current`.
- Freeze writes and export a new verified migration bundle. Rehearse the
  migration against a restored copy and test the application and MCP before switching versions.
- Switch the root-owned `current` symlink atomically (never replace a managed
  directory) after confirming app/tunnel are stopped. Activate one connector.
- Preserve prior release and migration bundle. Before rollback determine if
  there have been new writes or a non-reversible DB migration. Never point a
  running app at a stale snapshot. Reconcile/export the newer authoritative
  data, and test downgrade or recovery separately. Do not automatically
  restart a latched or failed production service.
- Use standard systemd status/journal metadata and private health endpoints.
  Do not enable protocol debug logging, print credentials or expose the
  database/MCP ports. Clear a safety latch only after inspecting and fixing
  the underlying fault, verifying backup integrity, and a controlled restart.
