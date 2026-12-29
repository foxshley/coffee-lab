#!/bin/bash
set -euo pipefail

# Readiness requires the unauthenticated endpoint to reject the request.
for ((i = 0; i < 25; i++)); do
  status=$(curl -sS --max-time 2 --output /dev/null --write-out '%{http_code}' http://127.0.0.1:4318/mcp 2>/dev/null || true)

  if [[ "$status" == "401" ]]; then
    exit 0
  fi

  sleep 2
done

echo "Protected MCP endpoint did not become ready" >&2
exit 1
