<p align="center">
  <img src="assets/public/icon-192.png" alt="Coffee Lab logo" width="108" height="108">
</p>

<h1 align="center">Coffee Lab</h1>

<p align="center">
  Design, simulate and refine pour-over coffee recipes.
</p>

<p align="center">
  <a href="https://github.com/foxshley/coffee-lab/actions/workflows/ci.yml"><img src="https://github.com/foxshley/coffee-lab/actions/workflows/ci.yml/badge.svg?branch=main&amp;event=push" alt="CI status"></a>
  <a href="https://github.com/foxshley/coffee-lab/releases/latest"><img src="https://img.shields.io/github/v/release/foxshley/coffee-lab?display_name=tag" alt="Latest release"></a>
  <a href="docs/offline-web-app.md"><img src="https://img.shields.io/badge/PWA-offline--first-444444" alt="Offline-first PWA"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0-blue" alt="AGPL-3.0 license"></a>
</p>

<p align="center">
  <a href="https://coffee-lab-public.onrender.com/">Try the web app</a> ·
  <a href="#getting-started">Getting started</a> ·
  <a href="#documentation">Documentation</a> ·
  <a href="https://github.com/foxshley/coffee-lab/releases">Releases</a>
</p>

Coffee Lab is a recipe library, interactive brew studio and journal for
pour-over coffee. Plan a recipe, rehearse the pour sequence, record the actual
brew and compare the result before trying another recipe.

Use it as an offline web app or run a server-backed installation with
PostgreSQL and optional MCP recipe access.

## Features

- **Brew studio:** equipment presets, grind settings, water temperature and
  timed pours. Interactive 3D view with physically based materials or a
  lightweight 2D overhead view.
- **Recipe library:** reusable templates, immutable revisions, draft recovery,
  revision comparison and recoverable deletion.
- **Brew journal:** guided timer, tasting notes, ratings, optional measurements
  and scale trace imports.
- **Experiments:** repeat an exact brewed revision or change one variable and
  compare the planned and measured results.
- **Offline and server-backed:** local browser storage and JSON backups, or a
  Phoenix server with PostgreSQL and MCP tools for reading and saving recipes.

The water model accounts for flow, retention, resistance and agitation using
approximate equipment profiles. It does not predict extraction yield or TDS.
See [model assumptions](docs/physics.md).

## Getting started

Choose an installation that suits your workflow.

| Offline web app | Server-backed web app |
| --- | --- |
| No server or account required | PostgreSQL-backed recipe library |
| Recipes stored in the browser | Persistent data with optional MCP access |
| [Try the hosted app](https://coffee-lab-public.onrender.com/) | [Deployment guide](deploy/README.md) |

### Offline web app

Requires Node.js and npm.

```sh
npm ci --prefix assets
npm run build:public --prefix assets
```

Publish `assets/public-dist` on an HTTPS static host. The app works offline
after its first successful load. See the [offline web app guide](docs/offline-web-app.md).

### Server-backed web app

Run the deployment wizard:

```sh
python3 setup.py
```

Supports Raspberry Pi, local Docker and remote Linux over SSH. See the
[deployment guide](deploy/README.md) for requirements and configuration.

## Development

Requires Elixir 1.18 or later, Erlang/OTP, Hex and Node.js.

```sh
mix deps.get
npm --prefix assets ci
mix assets.setup
```

**Preview with sample data** (no database):

```sh
./scripts/start_preview.sh loopback
```

Studio: `/brew`. Library: `/recipes`. Edit and replay a sample recipe without saving.

**LAN preview** (read-only):

```sh
./scripts/start_preview.sh lan <your-private-ipv4>
```

Binds to the specified private IPv4 address for LAN access. Database writes,
MCP, the development dashboard, live reload and debug errors are disabled.

**Development with PostgreSQL (Docker):**

```sh
python3 scripts/init_local_credentials.py
unset COFFEE_LAB_LAN_IP COFFEE_LAB_NO_DB
export COFFEE_LAB_LOCAL_MCP=0
docker compose up -d --wait db
mix compile --force --warnings-as-errors
mix ecto.setup
PORT=4100 mix phx.server
```

Credentials are generated in `.env.db-password` outside version control.
`docker compose stop db` preserves the database volume. Back up existing
databases before running `mix ecto.migrate`. Build production assets with
`mix assets.deploy`.

## Architecture

Built with Phoenix and LiveView, PostgreSQL, Svelte, TypeScript and Three.js.
The server-backed and offline apps share the recipe editor and simulation.

| Directory | Responsibility |
| --- | --- |
| `lib/coffee_lab/` | Domain logic, validation and persistence |
| `lib/coffee_lab_web/live/` | LiveView interfaces |
| `assets/src/brew/` | Recipe editor, simulation and rendering |
| `assets/src/timer/` | Brew timer and log recovery |
| `assets/src/public/` | Offline web app and browser storage |
| `lib/coffee_lab/mcp/` | Opt-in MCP tools and authorization |
| `priv/recipes/` | Reference recipes and water-model parameters |
| `deploy/` | Deployment targets and configuration |

## Testing

CI runs source tests and browser smoke tests against the packaged Linux amd64
server and offline build. All three jobs must pass to merge into `main`.

Style checks require uv, the locked frontend dependencies and shfmt 3.14.1.
Add `assets/node_modules/.bin` to PATH for the CSS and browser-script formatter.

```sh
scripts/check.sh --style
scripts/check.sh --fixtures
```

Full tests require a disposable PostgreSQL instance and
`COFFEE_LAB_TEST_DB_PASSWORD`:

```sh
COFFEE_LAB_TEST_DB_PORT=YOUR_ISOLATED_PORT scripts/check.sh --full
```

MCP smoke tests:

```sh
python3 scripts/mcp_smoke.py
# Only with a disposable, seeded developer database:
python3 scripts/mcp_smoke.py --persisted
```

## Documentation

| Area | Guides |
| --- | --- |
| Brewing | [Recipe schema](docs/recipe-contract.md), [water model](docs/physics.md), [brew log recovery](docs/brew-log-recovery.md) |
| Design | [Visual design](docs/visual-direction.md) |
| MCP | [Local MCP](docs/mcp-local.md), [authorization](docs/mcp-auth.md) |
| Deployment | [Setup guide](deploy/README.md), [ARM64 build](deploy/build/README.md), [Raspberry Pi](deploy/pi/README.md), [local release](docs/local-release.md) |
| Operations | [Backup and restore](docs/backup-and-recovery.md), [upgrades and recovery](docs/deployment-runbook.md), [web access](docs/web-access.md) |

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for coding conventions, tests and the
release workflow. Report bugs and suggest improvements in
[GitHub Issues](https://github.com/foxshley/coffee-lab/issues).

## License

Coffee Lab is licensed under the [GNU Affero General Public License v3.0](LICENSE)
(`AGPL-3.0-only`). See [third-party notices](THIRD_PARTY_NOTICES.md) for
components under other licenses.

Copyright (c) 2026 Coffee Lab contributors.
