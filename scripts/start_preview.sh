#!/usr/bin/env bash
# Local-only read-only preview; never starts PostgreSQL or MCP.
set -euo pipefail
cd "$(dirname "$0")/.."
export COFFEE_LAB_NO_DB=1 COFFEE_LAB_LOCAL_MCP=0
export PORT="${PORT:-4100}"
case "${1:-loopback}" in
  loopback) unset COFFEE_LAB_LAN_IP ;;
  lan)
    if [[ $# -ne 2 ]]; then
      echo "Usage: $0 lan PRIVATE_IPV4" >&2
      exit 2
    fi
    export COFFEE_LAB_LAN_IP="$2"
    ;;
  *)
    echo "Usage: $0 [loopback | lan PRIVATE_IPV4]" >&2
    exit 2
    ;;
esac
# Phoenix compiles route/debug flags; switching modes requires a recompile.
mix compile --force --warnings-as-errors
mix assets.build
exec mix phx.server
