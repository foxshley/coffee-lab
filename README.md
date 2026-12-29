# Coffee Lab

A personal coffee recipe manager built with Phoenix, LiveView, PostgreSQL
and Three.js.

- Recipe library with revision history and equipment presets
- Interactive pour-over simulation and configurable hardware
- Brew timer, tasting notes and measured extraction yield
- MCP tools for reading and saving recipes

## Deployment

Run the interactive setup wizard from the repository root:

```sh
python3 setup.py
```

Choose Raspberry Pi, local Docker, or a remote Linux host over SSH.
The [deployment guide](deploy/README.md) covers the target requirements,
private web access, preflight checks and non-interactive commands.

## Development

See [Contributing](CONTRIBUTING.md) for the coding conventions, architecture and tests.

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

Open http://127.0.0.1:4100/brew for the studio, or http://127.0.0.1:4100/recipes for the library. This mode loads the reference recipe. You can edit parameters and replay pours, but cannot save.

**Temporary phone preview on a trusted LAN** (read-only):

```sh
./scripts/start_preview.sh lan <your-private-ipv4>
```

Open `http://<your-private-ipv4>:4100/brew` from the same LAN. The server listens on that IP only. Database writes, MCP, the development dashboard, code reloading and debug errors are disabled. The launcher recompiles when switching modes because Phoenix configures some routes at compile time. Stop with Ctrl+C. Do not forward the port to the internet. Stop any previous preview before reusing its port.

**Development with PostgreSQL** (requires a running Docker engine):

```sh
python3 scripts/init_local_credentials.py
unset COFFEE_LAB_LAN_IP COFFEE_LAB_NO_DB
export COFFEE_LAB_LOCAL_MCP=0
docker compose up -d --wait db
mix compile --force --warnings-as-errors
mix ecto.setup
PORT=4100 mix phx.server
```

The Compose service binds PostgreSQL to 127.0.0.1:55432 and keeps this project's data in its own named volume. The password is generated in the ignored `.env.db-password` file. Stop the service with `docker compose stop db`. This preserves the volume.

## Brew studio

- Choose one of the built-in dripper families (UD71, Hario V60, Origami ReWork, Timemore Crystal Eye or CAFEC Deep 27) and switch between glass carafe, glass beaker and ceramic server. Models and capacities are approximate. They are not manufacturer specifications. Custom hardware names remain valid recipe facts with generic modeling assumptions.
- Select a reusable pour template or open a saved recipe as an editable draft. Changes are not stored until an explicit save. Each revision stores its own equipment settings, including the optional server. Editing a preset does not change earlier revisions.
- Water-model settings control effective area, retention, assumed pouring rate, particle diameter, bed/filter/dripper resistance, and explicitly assumed agitation sensitivity. Water temperature affects modeled viscosity. A grinder dial alone is not a particle-size measurement. Serving vessel choice does not change modeled drainage. See [physics](docs/physics.md).
- The interface follows the [visual direction](docs/visual-direction.md): a dark background, Geist Sans font (SIL OFL), compact control bar and physically based materials.

For an existing development database, back it up and run `mix ecto.migrate` before restarting. Sample-data mode needs no migrations. Use `mix assets.deploy` to build production assets.

## Project structure

- `lib/coffee_lab/recipes*`: recipe storage and validation. Every save adds a revision. Stale writes fail. The database stores the request ID and result in the same transaction, so identical retries return the original revision.
- `priv/recipes/ud71_v1.json`: reference recipe with the known amounts and timing. It seeds the developer database and is returned directly by the read-only `GET /api/recipes/baseline`. The 120–150 s range is a **target**, not an observation. Bean, filter, pour duration and rate are unknown.
- `lib/coffee_lab_web/live/brew_live.*` and `assets/js/brew/`: LiveView controls and the browser simulation. [Physics assumptions](docs/physics.md) stay separate from saved recipe data.
- `lib/coffee_lab/mcp/`: optional loopback-only adapter, disabled by default. See [local MCP](docs/mcp-local.md) and [MCP authorization](docs/mcp-auth.md). Development bearer tokens are not allowed in production.

## Tests

For source style, use uv, Prettier 3.10.2 and shfmt 3.14.1. Run:

```sh
scripts/check.sh --style
```

```sh
scripts/check.sh --fixtures
# Full tests: supply a disposable PostgreSQL instance and set COFFEE_LAB_TEST_DB_PASSWORD.
COFFEE_LAB_TEST_DB_PORT=YOUR_ISOLATED_PORT scripts/check.sh --full
```

Run `COFFEE_LAB_NO_DB=1 mix test` to check validation and read-only endpoints without a database. This excludes tests tagged `database`. Use the persisted setup to verify schema migration, atomic writes and revision history.

To test local MCP (the script starts and stops its own listener and generates a temporary token):

```sh
python3 scripts/mcp_smoke.py
# Only with a disposable, seeded developer database:
python3 scripts/mcp_smoke.py --persisted
```

The persisted test writes dummy records. Use a disposable database, never real recipe data. See [local MCP](docs/mcp-local.md).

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
- [Private web access and demo isolation](docs/web-access.md)

Never use Tailscale Funnel to publish the private recipe app.
