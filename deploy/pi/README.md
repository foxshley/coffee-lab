# Raspberry Pi deployment

These instructions install a release on a clean dedicated Pi. The installer
refuses to replace unmanaged installations. For migration, see the [deployment runbook](../../docs/deployment-runbook.md).

## Requirements

- One Elixir release runs Phoenix and OAuth-protected MCP on separate
  loopback ports. PostgreSQL runs natively. The app and tunnel have separate
  unprivileged OS users.
- Use a stable power supply. Never disable Pi firmware protections.
- Serve the private app only through an authenticated owner connection.
  Never point Tailscale Funnel at it.
- Start with `bin/coffee_lab start`. Do not change logging or security by
  evaluating code in the running process.
- Keep populated environment files, trusted issuer keys, tunnel key and
  database archives outside Git.

## Installation layout

| Path | Owner/access |
|---|---|
| /opt/coffee-lab/current | symlink to root-owned immutable release, app service read/execute |
| /opt/coffee-lab-tunnel/current | symlink to root-owned verified tunnel artifact |
| /opt/coffee-lab/ops | root-owned watchdog and readiness code, read/execute for service users |
| /etc/coffee-lab/app.env | root 0600, systemd reads before starting service |
| /etc/coffee-lab/auth0-jwks.json | root-owned, app group can read public keys |
| /etc/coffee-lab/tunnel/profile.yaml | root-owned, tunnel group can read |
| /etc/coffee-lab/tunnel.key | root 0600, systemd LoadCredential only |
| /var/lib/coffee-lab | app's state directory, systemd-managed |
| /var/lib/coffee-lab-tunnel | tunnel state/health URL, systemd-managed |
| /var/lib/coffee-lab-safety/tripped | root-only persistent latch |

The installer checks archive SHA-256, rejects paths outside the release,
links and special files, and validates AArch64 ELF binaries. It creates
root-owned versioned release directories and inactive systemd units. It
refuses to overwrite conflicting configuration or change an existing
`current` symlink. Install and verify a new version before switching the
symlink. The installer does not activate services.

## Recovery and safeguards

The watchdog checks historical and active undervoltage, temperature, storage
errors, whether the filesystem is writable and PostgreSQL availability.
Eight consecutive active-undervoltage readings taken 15 seconds apart
trigger a persistent fault latch. See `policy.py` for other thresholds.
Degraded-power mode is for supervised tests only. It permits startup with
undervoltage flags but cannot override the runtime fault latch or firmware
protection.
The default systemd unit does not permit degraded-power startup. The watchdog
does not guarantee protection against sudden power loss or SD corruption.

When the watchdog trips, it stops the app, connector and backup jobs
gracefully. It stops PostgreSQL only on a dedicated database host, as configured
by the Pi unit. Inspect and fix the fault before clearing the latch or restarting.
Copy daily database backups to another device. A backup on the same SD card
cannot recover from card failure.

See [deployment runbook](../../docs/deployment-runbook.md) for migrations, activation, upgrades, backup copies and rollback. For owner access see [web access](../../docs/web-access.md).

## Setup

Install missing host packages with `sudo python3 setup.py --target pi --dependencies`.
Add `--with-tailscale` to install Tailscale. Sign in separately if needed.

Copy [setup.toml.example](config/setup.toml.example) to
`/etc/coffee-lab/setup.toml` with mode 0600. Specify the verified release,
tunnel archive, private OAuth settings and new database names. Existing
recipes can be restored from a migration bundle.

From the repository root:

```sh
sudo python3 setup.py --target pi
```

Omit the target flag to open the interactive wizard in a terminal. The native target installs the release and services, generates credentials, creates or
restores the database and runs migrations. It leaves services inactive.
Use `--check` to verify prerequisites without changes, or `--start` to enable
services after setup. Setup refuses unhealthy power and existing installations.

See the [deployment runbook](../../docs/deployment-runbook.md) for upgrading
and recovering an existing installation.

## Tests

Run `python3 -m unittest discover -s deploy/pi -p 'test_*.py'` from the
repository root.
