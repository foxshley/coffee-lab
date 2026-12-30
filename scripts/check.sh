#!/bin/bash
# Non-mutating source checks. Full testing requires the caller's disposable PostgreSQL server.
set -euo pipefail
cd "$(dirname "$0")/.."
export MIX_ENV=test
unset COFFEE_LAB_LAN_IP COFFEE_LAB_LOCAL_MCP COFFEE_LAB_MCP_TOKEN DATABASE_URL SECRET_KEY_BASE PHX_SERVER
export PYTHONDONTWRITEBYTECODE=1
case "${1:-}" in
  --style)
    mix format --check-formatted
    uvx --from ruff==0.11.13 ruff check setup.py deploy scripts
    uvx --from ruff==0.11.13 ruff format --check setup.py deploy scripts
    npm --prefix assets run format:check
    prettier --check assets/css/brew.css 'assets/css/brew/*.css' 'test/browser/*.mjs'
    shfmt -i 2 -ci -d scripts/check.sh scripts/start_preview.sh deploy/pi/mcp-ready.sh deploy/docker/init-db.sh
    exit 0
    ;;
  --fixtures)
    export COFFEE_LAB_NO_DB=1
    echo "Fixture-only mode: database-tagged ExUnit tests are excluded."
    ;;
  --full)
    unset COFFEE_LAB_NO_DB
    : "${COFFEE_LAB_TEST_DB_PORT:?Set the port of a dedicated disposable PostgreSQL server}"
    : "${COFFEE_LAB_TEST_DB_PASSWORD:?Set the disposable PostgreSQL password}"
    [[ "$COFFEE_LAB_TEST_DB_PORT" =~ ^[0-9]+$ ]] || exit 2
    # Never silently use the existing developer database's host port.
    [[ "$COFFEE_LAB_TEST_DB_PORT" != 55432 ]] || {
      echo "Use a different port for the dedicated test server." >&2
      exit 2
    }
    ;;
  *)
    echo "Usage: scripts/check.sh --style | --fixtures | --full" >&2
    exit 2
    ;;
esac
mix format --check-formatted
mix compile --warnings-as-errors
mix test
npm --prefix assets run check
npm --prefix assets test
python3 -m unittest discover -s scripts -p 'test_*.py' -v
python3 -m unittest discover -s deploy/build -p 'test_*.py' -v
python3 -m unittest discover -s deploy/pi -p 'test_*.py' -v
python3 -m unittest discover -s deploy -p 'test_*.py' -v
bash -n deploy/pi/mcp-ready.sh
sh -n deploy/docker/init-db.sh
echo "Selected source checks passed. Browser, packaged release and real-device gates are separate."
