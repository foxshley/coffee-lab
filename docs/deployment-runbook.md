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

## Prepare, install, restore and activate

1. Build a new archive using `deploy/build/build_release.py`. Verify its checksum
   through the installer. It installs a versioned release and inactive systemd units.
   It does not install credentials or migrate data.
   Use `--backup-reader <authorized-owner-user>` only when read-only SSH
   replication is desired. The installer refuses unmanaged installation paths and conflicting unit files.
2. Generate private app configuration and create a new PostgreSQL role.
   Use new role and database names, and an unused configuration path:
   ```sh
   sudo python3 deploy/pi/generate_config.py generate --output /etc/coffee-lab/app.next.env --db-role APP_ROLE --database NEW_DB
   sudo python3 deploy/pi/generate_config.py create-role --config /etc/coffee-lab/app.next.env
   ```
   The generator creates a random database password, Phoenix secret key base
   and release cookie. It writes a mode-0600 file outside the repository and
   refuses to replace existing files. Use lowercase PostgreSQL identifiers.
   An optional `--template /etc/coffee-lab/app.env` preserves existing
   provider settings while generating fresh secrets into the new file.
   Role creation refuses an existing role and does not create a database.
3. Stop the existing app and its connector to prevent writes. Do not
   stop or remove the source database. With a PostgreSQL 17 client pointed at
   that frozen database and with credentials provided privately through
   peer auth or a protected PGPASSFILE, export:
   ```sh
   python3 scripts/migration_bundle.py export --database OLD_DB --destination /private/new-bundle --writers-stopped
   ```
   The export refuses other client sessions, hashes every application table
   before and after the dump, reads the full archive and writes the private
   manifest last. Restore only to a new unique DB
   owned by an explicitly created least-privileged application role:
   ```sh
   python3 scripts/migration_bundle.py restore --bundle /private/new-bundle --database NEW_DB --owner APP_ROLE
   ```
   The restore command copies the files to a private temporary directory,
   verifies the checksum and archive, then compares restored table hashes.
   It never drops or replaces an existing database.
4. Review the generated app configuration and fill any remaining provider settings.
   When ready to activate, install it as `/etc/coffee-lab/app.env` (root-owned mode 0600),
   preserving any previous configuration privately. Provide `backup.env` using the template. Place pinned public signing keys at the chosen app-readable
   root-controlled path. The tunnel profile must target only the loopback MCP address and list the
   exact trusted OAuth issuer. It references the stored runtime key. Store the actual restricted runtime key root-only
   at `/etc/coffee-lab/tunnel.key`. Systemd LoadCredential exposes it only
   to the tunnel service. Ensure profile is readable by the tunnel service but
   owner DB credentials are not. Never commit populated configuration, credentials, private host identifiers
   or archives.
5. Run migrations on the **restored** database before starting the new version. Use the release's explicit `bin/coffee_lab eval
   'CoffeeLab.Release.migrate()'` with the reviewed app environment and the
   unprivileged application service identity. Verify old records/revisions,
   nullable legacy metadata, request receipts and schema migration status.
   The app does not run migrations automatically on startup.
6. Verify there is no safety latch, no old connector instance for the tunnel,
   and no competing writer. Start the dedicated owner app and its tunnel
   together, with the built-in runtime watchdog dependency and backup timer:
   ```sh
   sudo systemctl enable --now coffee-lab.service coffee-lab-tunnel.service
   sudo systemctl enable --now coffee-lab-watchdog.timer coffee-lab-backup.timer
   ```
   The default app service refuses to start if power is unhealthy. The service wrapper uses the
   normal packaged release launcher. A deliberate degraded-power test option
   is not a production bypass and cannot bypass a latched runtime fault.
7. Test private Tailscale Serve from owner and
   non-owner accounts, including WebSocket and origin behavior. See
   [web access](web-access.md). Do not point Funnel at the real app or test
   isolated demo on the same host without a proven network boundary.
8. Verify systemd boot/start, graceful shutdown, cold reboot, authenticated
   MCP read and owner-authorized disposable save/retry, then confirm only
   the new app accepts writes. Trigger the watchdog in a test environment and verify recovery. Inspect a
   recorded fault before clearing the latch.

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
