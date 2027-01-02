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

The web app works without an account and stores recipes in the browser.
A server-backed installation adds a PostgreSQL library and optional MCP access.

![Brew Studio with a 3D V60 dripper and controls for dose, water, temperature and timed pours](docs/images/studio.webp)

## Features

- **Plan:** choose equipment, grind settings, water temperature and timed pours
  or start from a reusable recipe template.
- **Simulate:** replay the brew in an interactive 3D studio or a lightweight 2D
  overhead view.
- **Brew:** follow the guided timer, then log tasting notes and measurements
  such as beverage mass or a scale trace.
- **Compare:** keep recipe revisions and brew history, repeat a recipe or
  change one variable to compare results.

![Recipe library with three sample recipes, dose, water, temperature and quick access to the studio and timer](docs/images/library.webp)

Coffee Lab is in early development. The water model accounts for flow,
retention, resistance and agitation using approximate equipment profiles.
It does not predict extraction yield or TDS. See
[model assumptions](docs/physics.md).

## Getting started

| Use the web app | Self-host | Develop |
| --- | --- | --- |
| [Open Coffee Lab](https://coffee-lab-public.onrender.com/) | [Deployment guide](deploy/README.md) | [Development guide](docs/development.md) |
| No account or installation required | Offline web app or PostgreSQL-backed server | Run and test from source |

Clone the repository to build or self-host Coffee Lab:

```sh
git clone https://github.com/foxshley/coffee-lab.git
cd coffee-lab
```

### Offline web app

Requires Node.js and npm. To build the app:

```sh
npm ci --prefix assets
npm run build:public --prefix assets
```

Serve the generated app locally or on an HTTPS static host. The app works
offline after its first successful load. See the
[offline web app guide](docs/offline-web-app.md) for local preview, deployment
and backup instructions.

### Server-backed web app

Run the deployment wizard with Python 3.11 or later:

```sh
python3 setup.py
```

Supports Raspberry Pi, local Docker and remote Linux over SSH. The
[deployment guide](deploy/README.md) lists host requirements and configuration.

## Development

The [development guide](docs/development.md) covers tested toolchain versions,
a preview without a database and development with PostgreSQL.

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
server and offline build. The CI gate requires all three jobs to pass.

See [local testing](docs/development.md#testing) for the source checks,
disposable database tests and MCP smoke tests.

## Documentation

| Area | Guides |
| --- | --- |
| Brewing | [Recipe schema](docs/recipe-contract.md), [water model](docs/physics.md), [brew log recovery](docs/brew-log-recovery.md) |
| Design | [Visual design](docs/visual-direction.md) |
| MCP | [Local MCP](docs/mcp-local.md), [authorization](docs/mcp-auth.md) |
| Deployment | [Setup guide](deploy/README.md), [ARM64 build](deploy/build/README.md), [Raspberry Pi](deploy/pi/README.md), [local release](docs/local-release.md) |
| Operations | [Backup and restore](docs/backup-and-recovery.md), [upgrades and recovery](docs/deployment-runbook.md), [web access](docs/web-access.md) |

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for the contribution workflow, coding
conventions and tests. Report bugs and suggest improvements in
[GitHub Issues](https://github.com/foxshley/coffee-lab/issues). Report security
vulnerabilities privately using the [security policy](SECURITY.md).

## License

Coffee Lab is licensed under the [GNU Affero General Public License v3.0](LICENSE)
(`AGPL-3.0-only`). See [third-party notices](THIRD_PARTY_NOTICES.md) for
components under other licenses.

Copyright (c) 2026 Coffee Lab contributors.
