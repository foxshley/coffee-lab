# Deployment

Run `python3 setup.py` to select a deployment target, edit its configuration
and review the operation in the terminal wizard. Use arrow keys or number
keys to select options, Tab to move between fields, and Esc to go back.
Execution output and the result remain in the wizard.

The wizard never purchases infrastructure or opens public network ports.
Use `--check` for a read-only host preflight, `--start` to install and start
services, and the Docker/SSH `--stop` option to stop a stack without deleting
its data. Set `NO_COLOR=1` or `COFFEE_LAB_REDUCED_MOTION=1` for a simpler display.

## Host dependencies

Choose **Install host dependencies** before deployment. Tailscale is optional
and disabled by default. The Mac target uses Homebrew for Docker Desktop and
Tailscale. Linux uses apt on Debian 13 or Ubuntu 24.04 (Docker only). Raspberry
Pi requires Debian 13 ARM64 and a healthy power supply.

```sh
sudo python3 setup.py --target pi --dependencies --with-tailscale
python3 setup.py --target docker --dependencies
python3 setup.py --target ssh --host user@server --checkout /srv/coffee-lab --dependencies
```

Linux package installation requires root or non-interactive sudo. Python,
Homebrew on macOS, the remote checkout and SSH access must already be available.
Existing Docker and Tailscale installations are preserved. The installer does
not upgrade or replace an existing container engine, join a tailnet, or change
network sharing settings. Complete Docker or Tailscale onboarding separately.
Run **Check prerequisites** before installing the application.

## Raspberry Pi

Native systemd deployment retains the Pi hardware watchdog, local PostgreSQL,
and authenticated MCP tunnel. It requires Linux ARM64, stable power and the
private configuration described in the [Pi guide](pi/README.md).

```sh
sudo python3 setup.py --target pi --check
sudo python3 setup.py --target pi --start
```

## Local Docker

Requires Python 3.11+, Docker Engine 28+ with Compose, and an ARM64 or AMD64
Linux Docker engine. The ARM64 build and deployment are verified locally.
The AMD64 build still needs verification on a native x86_64 host.
The installer builds the Phoenix production release,
generates separate administrator and app database credentials, and migrates
a new persistent PostgreSQL volume.

```sh
python3 setup.py --target docker --check
python3 setup.py --target docker --start
```

Open http://127.0.0.1:4104/brew. The application is available only on the
trusted host's loopback interface. The database has no published port.
Setup manages its configuration and credentials automatically outside Git.
PostgreSQL data lives in a named Docker volume. Docker administrators can
inspect container environment variables, so use a trusted engine. Use
`--state-dir` and `--port` only when deliberately operating a separate instance.

```sh
python3 setup.py --target docker --stop
```

This preserves the volume and credentials. If only the app image is missing,
setup rebuilds it without replacing the database.

If an established database volume is missing, setup opens the recovery menu
with **Restore database backup** and **Initialize empty database**. Restoration accepts a trusted
PostgreSQL custom-format dump. Both operations require the original volume
to be absent and preserve the existing credentials. Neither overwrites an
existing database. An interrupted recovery must finish before normal startup.

```sh
python3 setup.py --target docker --recover-restore --backup /path/to/backup.dump
python3 setup.py --target docker --recover-empty
```

An empty database does not restore previous recipes. Keep backups on a separate
device or storage service.
The container target runs the server-backed app and database.
OAuth MCP tunnel setup and public access are not configured for these targets.
For a static deployment, see the [offline web app guide](../docs/offline-web-app.md).
For a read-only server demonstration, see the [demo guide](demo/README.md).

## Remote Linux or AWS EC2

Use an existing dedicated Linux server with the same Docker requirements,
Python 3.11+, a trusted SSH host key, non-interactive SSH authentication and
a checkout of this repository. This option runs the same Docker setup on the
remote host. It does not create an EC2 instance. Use the dependency operation to install Docker on a supported host.

```sh
python3 setup.py --target ssh --host user@server --checkout /srv/coffee-lab --check
python3 setup.py --target ssh --host user@server --checkout /srv/coffee-lab --start
```

Use the printed SSH forwarding command to access the app from a different
computer. The local forwarding port must match the configured web port. Choose an unused port on both computers during setup.
The backend intentionally remains private. Do not forward its port publicly
or use this local-only mode on a shared host. Cloudflare Containers and
managed AWS deployment are distinct future targets.
