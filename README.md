# Coffee Lab

Coffee Lab is a personal notebook for coffee experiments. I wanted a place
to save recipes that turn out well and keep enough detail to make them again.

Recipes include the beans, equipment, grind setting, water temperature and
pour schedule. You can replay a brew in 3D, change the recipe and keep tasting
notes from the next attempt. An AI assistant can also read and save recipes directly through MCP
(Model Context Protocol) once the connection is set up.

## What you can do

- Keep a recipe library with revision history.
- Try different pour schedules and equipment in the 3D brew studio.
- Time a real brew and record its taste, beverage weight and measured total dissolved solids (TDS).
- Save beans, grinders, drippers and filters as reusable presets.

The simulation models how water fills and drains through the dripper. It is
an approximation, not a prediction of taste or TDS. Extraction yield is
calculated from measurements taken during a real brew.

Coffee Lab is built with Phoenix, LiveView, PostgreSQL and Three.js.

## Run Coffee Lab

From the repository root, run:

```sh
python3 setup.py
```

Choose where you want to install Coffee Lab in the terminal menu:

- **Raspberry Pi:** Run the app directly on the Pi and monitor its power and storage health.
- **Local Docker:** Run the app and its database on your own computer.
- **Remote Linux:** Install the Docker version on an existing server via SSH.

For Local Docker, choose **Install and start**, then open
[http://127.0.0.1:4104/brew](http://127.0.0.1:4104/brew).
The installer creates its own database and preserves recipes when you stop
or restart the app.

The Docker targets require Python 3.11+ and Docker Engine 28+ with Compose.
The ARM64 container has been tested. Native x86_64 testing and MCP tunnel
setup for Docker are still pending. The [deployment guide](deploy/README.md)
explains each target, its requirements and how to manage an installation.

Coffee Lab is intended for private use. Keep the recipe app on a trusted
computer or use an authenticated connection to a remote host.

## Development

Install Elixir/OTP, Hex and Node.js, then fetch the project dependencies:

```sh
mix deps.get
npm --prefix assets ci
mix assets.setup
```

### Try the studio without a database

```sh
./scripts/start_preview.sh loopback
```

Open [http://127.0.0.1:4100/brew](http://127.0.0.1:4100/brew).
This version comes with a reference recipe. You can explore the 3D scene
and adjust the brew parameters, but changes are not saved.

To try it on a phone connected to the same trusted Wi-Fi network, replace
the address below with your computer's private IP address:

```sh
./scripts/start_preview.sh lan 192.168.1.10
```

On your phone, open `http://192.168.1.10:4100/brew`, using the same
address you entered above. The LAN preview is read-only
and does not expose MCP. Stop the preview with Ctrl+C. Do not forward this
port to the internet.

### Develop with a database

With Docker running, start PostgreSQL and the Phoenix server. The following
commands use Bash or Zsh.

```sh
python3 scripts/init_local_credentials.py
unset COFFEE_LAB_LAN_IP COFFEE_LAB_NO_DB
export COFFEE_LAB_LOCAL_MCP=0
docker compose up -d --wait db
mix compile --force --warnings-as-errors
mix ecto.setup
PORT=4100 mix phx.server
```

This creates the development database and loads the reference recipe.
Open [http://127.0.0.1:4100/recipes](http://127.0.0.1:4100/recipes) to
browse and save recipes. PostgreSQL uses a separate Docker volume, so
`docker compose stop db` stops it without deleting your data.

If you already have a development database, back it up and use
`mix ecto.migrate` instead of setting it up again.

## Tests

Run the style checks and tests without a database:

```sh
scripts/check.sh --style
scripts/check.sh --fixtures
```

The style check requires uv, Prettier 3.10.2 and shfmt 3.14.1.
For the full test suite, use a disposable PostgreSQL server and set
`COFFEE_LAB_TEST_DB_PASSWORD` to its password. Replace the port with the
port of that test server:

```sh
COFFEE_LAB_TEST_DB_PORT=YOUR_ISOLATED_PORT scripts/check.sh --full
```

See the [contribution guide](CONTRIBUTING.md) for coding conventions and
how to review a change. The [local MCP guide](docs/mcp-local.md) covers
testing the MCP connection.

## Further reading

- [Recipe format](docs/recipe-contract.md)
- [Brewing physics](docs/physics.md)
- [Visual design](docs/visual-direction.md)
- [MCP authorization](docs/mcp-auth.md)
- [Brew log recovery](docs/brew-log-recovery.md)
- [Backup and recovery](docs/backup-and-recovery.md)
- [Local production builds](docs/local-release.md)
- [ARM64 release builds](deploy/build/README.md)
- [Raspberry Pi installation](deploy/pi/README.md)
- [Deployment and maintenance](docs/deployment-runbook.md)
- [Private web access](docs/web-access.md)
