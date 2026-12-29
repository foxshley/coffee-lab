# Local packaged release

This procedure tests a production build on your machine. The server listens
only on loopback, and MCP remains disabled.

Build from the project root with existing dependencies:

```sh
mix deps.get
npm --prefix assets ci
MIX_ENV=prod mix assets.deploy
MIX_ENV=prod mix release
```

For the test, prepare a **disposable** Compose database using
`mix ecto.setup` first. Then start the release in a local shell. The URL reads the local password file. Do not point this test at
a live database.

```sh
export DATABASE_URL="ecto://coffee_lab:$(cat .env.db-password)@127.0.0.1:55432/coffee_lab_dev"
export SECRET_KEY_BASE="$(mix phx.gen.secret)"
export PHX_HOST=127.0.0.1
export PORT=4100
export PHX_SERVER=true
export COFFEE_LAB_LOCAL_MCP=0
export RELEASE_DISTRIBUTION=none
unset COFFEE_LAB_LAN_IP
_build/prod/rel/coffee_lab/bin/coffee_lab start
```

Keep the secret local. Do not save it in a repository or print it. Open
http://127.0.0.1:4100/recipes and http://127.0.0.1:4100/brew. Stop the foreground
release with Ctrl+C. Do not leave the test server running. To run migrations from a release:

```sh
_build/prod/rel/coffee_lab/bin/coffee_lab eval 'CoffeeLab.Release.migrate()'
```

Run migrations only against the intended database, using its explicit URL and
local secret environment variables. Running a migration is not a backup. See
[backup and recovery](backup-and-recovery.md).

For hosting and production access, follow the [deployment runbook](deployment-runbook.md).
