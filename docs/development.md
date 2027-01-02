# Development

The offline app needs Node.js and npm. The server-backed app also needs
Elixir, Erlang/OTP and Python. Docker with Compose is needed for local
PostgreSQL development.

## Toolchain

These are the versions used by [CI](../.github/workflows/ci.yml).

| Tool | CI version |
| --- | --- |
| Elixir | 1.20.5 |
| Erlang/OTP | 29.2.1 |
| Hex | 2.8.0 |
| Rebar3 | 3.28.0 |
| Node.js | 22.24.0 |
| Python | 3.14.2 |
| PostgreSQL | 17 (locked Alpine image) |
| uv | 0.13.12 |
| shfmt | 3.14.1 |

Install matching versions when reproducing a CI failure. The commands below
use a POSIX shell.

## Setup

From a fresh checkout:

```sh
git clone https://github.com/foxshley/coffee-lab.git
cd coffee-lab
mix local.hex 2.8.0 --if-missing
mix local.rebar --if-missing
mix deps.get --check-locked
npm ci --prefix assets
mix assets.setup
```

These commands install the tools, locked dependencies and Tailwind assets.
CI uses a checksum-verified Rebar3 download (see the workflow). Local
`mix local.rebar` uses the version selected by Mix unless already installed.

## Preview with sample data

To run the server without a database:

```sh
./scripts/start_preview.sh loopback
```

Open the local address shown in the Phoenix log. Studio is at `/brew`
and the library is at `/recipes`. Edit and replay the sample recipe without
saving. Stop the preview with Ctrl+C.

For a read-only LAN preview, replace `YOUR_PRIVATE_IPV4` with the host's private IPv4 address:

```sh
./scripts/start_preview.sh lan YOUR_PRIVATE_IPV4
```

Database writes, MCP, the development dashboard, live reload and debug errors
are disabled in LAN preview mode.

For the browser-only offline build, see
[offline web app](offline-web-app.md#local-preview).

## Development with PostgreSQL

With Docker running and the dependencies installed:

```sh
python3 scripts/init_local_credentials.py
unset COFFEE_LAB_LAN_IP COFFEE_LAB_NO_DB
export COFFEE_LAB_LOCAL_MCP=0
docker compose up -d --wait db
mix compile --force --warnings-as-errors
mix ecto.setup
PORT=4100 mix phx.server
```

The database password is generated in `.env.db-password` outside version
control. Stop the foreground server with Ctrl+C. Run
`docker compose stop db` to stop PostgreSQL while preserving its volume.
Back up existing databases before running `mix ecto.migrate`.
See [local packaged release](local-release.md) to test a production build.

## Testing

Run style and fixture-only checks from the repository root. Style checks
require uv, shfmt and the locked frontend dependencies. Add
`assets/node_modules/.bin` to PATH for the CSS and browser-script formatter.

```sh
export PATH="$PWD/assets/node_modules/.bin:$PATH"
scripts/check.sh --style
scripts/check.sh --fixtures
```

Fixture-only checks exclude database-tagged ExUnit tests.

Full tests require a dedicated disposable PostgreSQL instance with the
`coffee_lab` user, a password and a different port from the development
database (55432). Set the credentials in the environment before running:

```sh
scripts/check.sh --full
```

The required variables are `COFFEE_LAB_TEST_DB_PORT` and
`COFFEE_LAB_TEST_DB_PASSWORD`. The
[CI workflow](../.github/workflows/ci.yml) shows how its isolated database
is configured.

MCP smoke tests:

```sh
python3 scripts/mcp_smoke.py
# Only with a disposable, seeded developer database:
python3 scripts/mcp_smoke.py --persisted
```

See [offline browser tests](offline-web-app.md#browser-smoke-test) and the
CI workflow for packaged browser checks. Do not run tests that modify data
against an existing recipe library.
