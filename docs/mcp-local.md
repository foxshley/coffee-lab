# Local MCP adapter

MCP is disabled by default and listens only on loopback when enabled. Development and tests can use a temporary bearer token. Production requires OAuth. Tools call `CoffeeLab.Recipes`, the same context used by LiveView. They do not write to PostgreSQL directly.

Available tools: `list_recipes(query?, limit?)`, `get_recipe(slug, revision?)`, and `save_recipe(request_id, expected_revision, recipe)`. Pass the complete snake_case recipe returned by `get_recipe`. Leave unknown facts as null. Set `expected_revision` to 0 for a new recipe or the latest revision number for an edit. Saving requires the `recipes:write` scope. Reuse the request ID when retrying the same save.

## Test without manually creating a token

```sh
python3 scripts/mcp_smoke.py
# ONLY with the documented disposable developer PostgreSQL DB up and seeded:
python3 scripts/mcp_smoke.py --persisted
```

The test starts its own app process and generates a random 32-byte token without logging it. Sample-data mode checks that saves fail. The persisted test writes two revisions to a dummy recipe and checks retries, conflicts and stale revisions. Use `--persisted` only with a disposable database.

## Run MCP locally

`COFFEE_LAB_LOCAL_MCP=1` enables a dedicated Bandit listener at `127.0.0.1:4317/mcp`. Override its port with `COFFEE_LAB_MCP_PORT`. It never binds non-loopback. In dev mode (`COFFEE_LAB_MCP_AUTH_MODE=dev`), a 64-character lowercase hexadecimal value must be present in `COFFEE_LAB_MCP_TOKEN` (use cryptographically random 32 bytes). Startup fails if that token is missing or malformed. Every request needs the token. Both the HTTP listener and the Anubis transport validate it. Anubis passes the authorized identity to each tool. Static dev authentication is forbidden in production. Browser Origin and non-loopback/invalid Host are denied. Never print/store the token, put it in a URL, or log raw requests. Prefer the automated smoke script.

## Production

Development tokens do not verify the identity of a ChatGPT user. Production
requires the OAuth configuration in [MCP authorization](mcp-auth.md).
Do not expose the loopback MCP listener directly to the internet.
