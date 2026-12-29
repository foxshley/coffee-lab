#!/bin/bash
set -euo pipefail
for ((i = 0; i < 25; i++)); do
  status=$(curl -sS --max-time 2 --output /dev/null --write-out '%{http_code}' http://127.0.0.1:4318/mcp 2>/dev/null || true)
  [[ "$status" == "401" ]] && exit 0
  sleep 2
done
echo "Protected MCP endpoint did not become ready" >&2
exit 1
