# Public demonstration

The read-only demo runs the production application with a synthetic recipe.
Its network namespace has only loopback. A dedicated Unix socket connects it
to a relay bound to the host's loopback address. Neither container mounts
private data, configuration or the Docker socket.

Use a verified production image and Docker Engine 28 or later. Create an
environment file outside the repository, readable only by its owner. Set:

- `COFFEE_LAB_DEMO_IMAGE`: verified local release image
- `COFFEE_LAB_DEMO_ORIGIN`: canonical public HTTPS origin from Tailscale
- `COFFEE_LAB_DEMO_PORT`: free loopback port
- `COFFEE_LAB_DEMO_SECRET`: independently generated session secret
- `COFFEE_LAB_DEMO_COOKIE`: independently generated release cookie

Run from the repository root:

```sh
docker compose --project-name coffee-lab-demo --env-file /private/demo.env -f deploy/demo/compose.yaml up -d
```

Verify the isolation and read-only behavior described in [web access](../../docs/web-access.md).
Only then forward the demo relay using Tailscale Funnel. Do not forward the
private app. The public demo depends on its host and Tailscale remaining online.
Test through the public relay, not MagicDNS. Requests with private Serve identity
headers are intentionally rejected.

Disable the dedicated Funnel route before stopping the demo stack. For an
HTTPS route on port 443:

```sh
tailscale funnel --https=443 off
docker compose --project-name coffee-lab-demo --env-file /private/demo.env -f deploy/demo/compose.yaml down
```
