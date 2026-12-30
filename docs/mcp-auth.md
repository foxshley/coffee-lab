# MCP authorization

The MCP server is disabled by default. Local mode uses a loopback listener. Cloud mode requires explicit OAuth configuration. OAuth values and credentials are private runtime configuration, not source.

## How authentication works

The app validates access tokens issued by an external OAuth server. It does
not issue tokens, register clients, exchange authorization codes, store
passwords or refresh tokens.

`CoffeeLab.MCP.Auth` loads a trusted local JSON Web Key Set (JWKS).
`CoffeeLab.MCP.JWTValidator` verifies the signature using JOSE 1.11 and
checks these requirements:

- RS256 only, a known unique key ID, and a public RSA key of 2048–4096 bits and
  exponent 65537. Extra protected headers, remote key references, ID tokens
  and unsigned or symmetric tokens are rejected.
- Access-token type `at+jwt` or `application/at+jwt`.
- Exact HTTPS issuer, single HTTPS resource audience (including path),
  owner subject and approved client ID. Multiple audiences are rejected.
- Nonempty token ID (`jti`) and at least one supported scope.
- Required `iat` and `exp`, with at most 900 seconds of token lifetime.
  The token must not be expired, issued in the future or used before
  `nbf`. No clock-skew allowance.

Startup fails if the JWKS is missing or invalid. To rotate keys, replace the
trusted public-key file and restart. There is no automatic discovery.

The local HTTP listener accepts only loopback requests with the expected Host and no browser Origin. The hosted transport checks the canonical HTTPS host and rejects browser Origins. Unauthenticated clients can read resource metadata
at the root, the local MCP discovery path and the RFC 9728 resource path.
The 401 challenge points to the local discovery URL for the tunnel. The token
audience and metadata resource are always the canonical HTTPS resource.

Each MCP request needs one valid bearer token. A known tool call that lacks
the required scope returns 403 before being forwarded. Anubis also verifies
the token and attaches its claims to the request. Tool discovery is filtered
by scope. Tool handlers check scope again before calling the shared recipe
context. A session ID alone grants no access.

The supported scopes are `recipes:read` and `recipes:write`. The app is
single-owner, not multi-tenant. Tokens are not forwarded to other services.
Do not log request bodies or headers. Inspect transport and crash reporting
for token leakage before accepting live credentials.

A stolen bearer token can be reused against its intended resource until it
expires. The app rejects cross-resource use but does not implement
proof-of-possession or token-ID revocation. Request IDs prevent duplicate
recipe saves, not token theft. Issuance, revocation and key rotation depend
on the external provider.

## Runtime configuration (examples only)

- `COFFEE_LAB_LOCAL_MCP=1` is explicit opt-in. Absent/off starts no MCP listener.
- `COFFEE_LAB_MCP_AUTH_MODE=oauth`
- `COFFEE_LAB_MCP_ISSUER=https://...` exact configured issuer (from reviewed authorization-server metadata).
- `COFFEE_LAB_MCP_RESOURCE=https://.../mcp` canonical externally registered resource (not the local transport URL).
- `COFFEE_LAB_MCP_OWNER_SUB=...` one verified owner identifier, stable for this resource and issuer.
- `COFFEE_LAB_MCP_CLIENT_ID=...` exact approved OAuth client ID. Access tokens for other clients are rejected.
- `COFFEE_LAB_MCP_JWKS_FILE=/.../issuer-public-jwks.json` local trusted public key snapshot, never a private signing key.
- `COFFEE_LAB_MCP_PORT` optional local port, default 4317.

Development-only bearer mode remains available for local fixtures, explicitly mode `dev` (or default when opted in). Requires a random 64-character lowercase hex dev token, gated by runtime dev/test environment. Production never permits static dev bearer mode. No global or persistent credentials needed for local tests.

### Hosted transport

With `COFFEE_LAB_WEB_MODE=cloud`, set `COFFEE_LAB_CLOUD_MCP=1` instead of
`COFFEE_LAB_LOCAL_MCP`. Register the exact hosted HTTPS URL ending in `/mcp`
as the OAuth resource. Use the same issuer, owner subject, approved client,
scopes and trusted JWKS requirements described above. The hosted 401 challenge
points to its own HTTPS discovery document. A web login cookie does not grant
MCP access, and an MCP bearer token does not authorize the web UI.

## Verification

- Run `python3 scripts/mcp_oauth_smoke.py` for synthetic signed token and Streamable HTTP checks.
- Run `COFFEE_LAB_NO_DB=1 mix test test/coffee_lab/mcp_auth_test.exs` for direct scope authorization.
- Run `python3 scripts/mcp_smoke.py` for local development-token regression.
- Use disposable records when verifying real owner-authorized read, write, retry and denied insufficient-scope writes end-to-end.

## OAuth provider requirements

The authorization server must support authorization code with PKCE (S256),
HTTPS discovery and token endpoints, resource indicators (RFC 8707) and
RS256 typed access tokens (RFC 9068). Configure the exact resource audience
and restrict the owner's scopes to the supported recipe operations. Token
lifetimes must not exceed 15 minutes. Opaque access tokens and client
credentials grants are not supported.

Register the client with the correct redirect URI and resource identifier.
Verify discovery, consent and scope escalation. Obtain JWKS from the trusted
issuer and maintain a key rotation and token revocation procedure.

## Connection tests

Confirm that the tunnel preserves authorization headers and resource discovery,
and forwards only to the loopback MCP listener. Test an authorized read and
save with disposable data, then verify that insufficient scopes and missing
tokens deny access even when a session already exists.

References: [MCP 2026-07-28 authorization](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization), [tested protocol 2025-11-25](https://modelcontextprotocol.io/specification/2025-11-25/basic/authorization), [RFC 9728 resource metadata](https://www.rfc-editor.org/rfc/rfc9728.html), [RFC 9068 JWT access tokens](https://www.rfc-editor.org/rfc/rfc9068.html), [OpenAI authentication](https://developers.openai.com/plugins/build/auth).
