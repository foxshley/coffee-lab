# Coffee Lab

A coffee recipe manager built with Phoenix, LiveView, PostgreSQL and Three.js.
Run it with a backend or as an offline web app.

- Recipe library with revision comparison and equipment presets
- Interactive 3D and lightweight 2D pour-over simulation
- Brew timer, measured pour schedules, scale trace imports and tasting notes
- MCP tools for reading and saving recipes

## Server-backed web app

Interactive deployment:

```sh
python3 setup.py
```

Targets: Raspberry Pi, local Docker and remote Linux over SSH.
See the [deployment guide](deploy/README.md) for requirements and configuration.

## Offline web app

The offline web app stores recipe revisions in the browser. It uses the shared
brewing studio without a server, account or database.

```sh
npm ci --prefix assets
npm run build:public --prefix assets
```

Publish `assets/public-dist` on an HTTPS static host.
See the [offline web app guide](docs/offline-web-app.md).

## Development

See [Contributing](CONTRIBUTING.md) for coding conventions.

Requires Elixir/OTP, Hex and Node.js.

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

Binds to the specified private IPv4 address for LAN access. Database writes, MCP, the development dashboard, live reload and debug errors are disabled.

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

PostgreSQL configuration is in `compose.yaml`. Credentials are generated in
`.env.db-password` outside version control. `docker compose stop db` preserves
the database volume.

Back up existing databases before running `mix ecto.migrate`. Build production
assets with `mix assets.deploy`.

## Brew studio

- Selectable drippers and servers, with approximate models for custom equipment.
- Reusable pour templates and editable recipe drafts.
- Adjustable water temperature, flow, retention, resistance and agitation.
- 3D view with physically based materials, or a lightweight 2D overhead view.
- Measured-brew comparison against the water model.

See the [water model](docs/physics.md) for model assumptions and limitations.
The simulation does not predict TDS.

## Repeat a brew or try one change

Save an actual brew in the timer. Its tasting note and measured results appear
under **Last actual brew** in the offline library or the server recipe's
**Details & history** page.

- **Repeat unchanged** opens the exact brewed revision in the timer.
- **Try one change** opens a draft from that same revision. Review the
  before-and-after settings, then save explicitly. A water target and its pour
  amounts count as one change. If a newer revision exists, save a separate
  recipe to avoid replacing newer work.

Actual measurements remain with the original brew log. They are not defaults
for a new brew.

## Project structure

- `lib/coffee_lab/`: domain logic, validation and persistence.
- `priv/recipes/`: reference data and water-model parameters.
- `lib/coffee_lab_web/live/`: LiveView interfaces.
- `assets/src/brew/`: recipe editor, playback, water model and rendering.
- `assets/src/timer/`: actual brew timer and log recovery.
- `assets/src/public/`: offline web app and browser storage.
- `lib/coffee_lab/mcp/`: MCP tools and authorization, disabled by default.

## Tests

CI runs style and source tests, the Linux amd64 server release browser test,
and the offline browser test. The CI gate requires all three jobs to pass.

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

See [local MCP](docs/mcp-local.md).

## Documentation

- [Recipe schema](docs/recipe-contract.md)
- [Water model](docs/physics.md)
- [Visual design](docs/visual-direction.md)
- [MCP authorization](docs/mcp-auth.md)
- [Brew log recovery](docs/brew-log-recovery.md)
- [Local backup and restore](docs/backup-and-recovery.md)
- [Test a local production build](docs/local-release.md)
- [Build for ARM64](deploy/build/README.md)
- [Install on a Raspberry Pi](deploy/pi/README.md)
- [Deployment, upgrades and recovery](docs/deployment-runbook.md)
- [Web access and demo isolation](docs/web-access.md)
