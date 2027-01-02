# Production web access

The production app has four web modes. Local, owner proxy, and demo modes use an IPv4 loopback listener. Cloud mode listens on the hosting platform’s network interface. A Plug checks requests before passing them to
Phoenix, including WebSocket and longpoll requests. Phoenix's own HTTP
listener is disabled.

## Local release

The default `COFFEE_LAB_WEB_MODE=local` accepts only direct HTTP requests from
loopback with a loopback Host, on the configured port. It refuses proxy
forwarding and Tailscale identity headers. Do not use it behind a reverse proxy or forward its port. The release needs its normal
`DATABASE_URL`, `SECRET_KEY_BASE`, `PHX_SERVER=true`, and optional `PORT`
(default 4000). `PHX_HOST` can only be localhost or 127.0.0.1.

## Owner-only Tailscale Serve

Before enabling this mode, authenticate Tailscale and restrict the tailnet
policy to the owner.
Use Serve (private tailnet HTTPS), **never Funnel or public forwarding**.
The application expects these production settings in addition to its normal
database and release secrets:

- `PHX_SERVER=true`
- `PORT=4000` (or another unused loopback port)
- `COFFEE_LAB_WEB_MODE=owner_proxy`
- `COFFEE_LAB_WEB_ORIGIN`: the exact canonical Serve URL, e.g.
  `https://device.example-test.ts.net` (synthetic example, default HTTPS port,
  no path, trailing slash, query, or fragment)
- `COFFEE_LAB_WEB_OWNER_LOGIN`: the exact owner login that Tailscale Serve
  supplies in the `Tailscale-User-Login` request header. Do not commit this value.

This mode trusts the host OS and Tailscale Serve. Serve must generate the
identity header from the authenticated user and remove any client-supplied
copy. Do not allow untrusted local processes or users to reach the private
listener. Do not forward the port or route other proxies to it.

The app rejects missing, duplicate or incorrect identity and forwarded
HTTPS headers. It checks the exact Host and Origin. Document and asset GETs
may omit Origin. WebSocket upgrades must include it. The checks run before
Phoenix treats the connection as HTTPS. Secure and HttpOnly cookies,
Phoenix Origin checks and CSRF protection remain enabled.

An eight-hour signed session marker identifies the owner and origin.
LiveView checks it on mount, reconnect, navigation and user events.
Refreshing the page through Serve renews it.

Changes to owner or origin require restarting with the updated configuration.
The MCP listener is a separate loopback listener with its own OAuth authorization and is not exposed by the web proxy.

## Hosted server-backed app

Cloud mode is for Render with an external PostgreSQL database. The web
service serves a public HTTPS hostname, but requires owner authentication
for application pages, assets, APIs and WebSockets.

Set the following runtime variables:

| Variable | Value |
| --- | --- |
| `COFFEE_LAB_WEB_MODE` | `cloud` |
| `PHX_SERVER` | `true` |
| `DATABASE_URL` | PostgreSQL connection URL |
| `SECRET_KEY_BASE` | Random secret, at least 64 bytes |
| `RELEASE_COOKIE` | Random release cookie |
| `COFFEE_LAB_WEB_PASSWORD_SHA256` | Lowercase SHA-256 of a random owner password |
| `POOL_SIZE` | `2` for a small instance |

Render supplies `PORT` and `RENDER_EXTERNAL_HOSTNAME`. Use the repository's
`deploy/build/Dockerfile`, root build context, `bin/start-cloud` as the Docker
command and `/_health` as the health check. The startup script applies
pending database migrations before starting the listener.

Generate an owner password with `openssl rand -hex 32` and keep it in a
password manager. The username is `owner`. The service stores only the
password hash in its runtime configuration. The owner session uses a signed,
secure, HttpOnly cookie valid for eight hours. The database connection
requires verified TLS and SCRAM channel binding.

### OpenID Connect sign-in (optional)

To sign in with a passkey on mobile, configure a confidential regular web
application in Auth0. Keep it separate from the MCP application and API.
The web client needs only the authorization code grant and RS256 ID tokens.

1. Add a database connection for this web client and disable public signups.
   Create the owner account and copy its exact User ID (the `sub` claim).
2. Enable passkeys for that connection in Auth0 Universal Login. Identifier
   First is a tenant-wide setting. Use a separate tenant if changing it
   would disrupt other applications.
3. Register the server's canonical HTTPS origin plus `/auth/callback` as the
   allowed callback URL. Do not use wildcard URLs. Keep staging and production
   clients separate.
4. Add the following variables to the server's private runtime configuration.

| Variable | Value |
| --- | --- |
| `COFFEE_LAB_WEB_AUTH` | `oidc` |
| `COFFEE_LAB_WEB_OIDC_ISSUER` | Auth0 HTTPS issuer with trailing slash |
| `COFFEE_LAB_WEB_OIDC_CLIENT_ID` | Web application client ID |
| `COFFEE_LAB_WEB_OIDC_CLIENT_SECRET` | Web application client secret |
| `COFFEE_LAB_WEB_OIDC_OWNER_SUB` | Exact owner User ID |

The original owner password hash remains configured to preserve the local
pending-brew recovery namespace. Basic credentials do not authenticate
requests in OIDC mode. OIDC does not request or store provider refresh
tokens. Login verifies a signed ID token and creates a revocable browser
session in PostgreSQL, valid for seven days. Sign out revokes only the
current browser session and leaves unrelated provider sessions alone.
Use the provider's password recovery flow if access to a passkey is lost.

#### Optional Account actions

The owner Account page supports fresh provider sign-in and signing out every
Coffee Lab browser. These actions use the existing owner session and
same-origin, CSRF-protected POST requests. Signing out all browsers revokes
only the sessions for this Coffee Lab web configuration, not Auth0 sessions
or the separately authenticated MCP integration. Sign-in flows already in
progress before all-browser sign-out or accepted password recovery are
invalidated. A new sign-in can begin immediately afterward.

To enable the password recovery button, configure both of these private
runtime settings. Leave both unset to keep this optional feature disabled.

| Variable | Value |
| --- | --- |
| `COFFEE_LAB_WEB_OIDC_RESET_EMAIL` | Exact email address of the configured Auth0 database owner |
| `COFFEE_LAB_WEB_OIDC_RESET_CONNECTION` | Name of that owner's Auth0 database connection |

Use the exact database owner identified by the configured `sub`. When
recovery is enabled, sign-in requests the email claim and fresh authentication
timestamp. Account displays the pinned recovery address and the verification
status reported by a matching signed ID token. Missing or mismatched claims
leave the status unavailable. Coffee Lab stores only the verification flag.
Coffee Lab authorizes one reset request only when a signed ID
token matches the pinned email and exact owner subject, with an authentication
timestamp less than five minutes old. It never accepts an email address from
a browser form. Account password verification requests a provider authentication
no more than four minutes old. It reuses an eligible provider session or asks
for sign-in. The reset authorization expires five minutes after the original
authentication, regardless of token issue time.

Apply the owner security-actions, session-generation, verification-state
and account-summary migrations before enabling the feature. Changing either optional recovery setting changes the
web authentication scope and requires a fresh sign-in. The
database allows at most one attempted reset every fifteen minutes per owner,
including unsuccessful provider requests, and preserves this cooldown across
restarts. Auth0 sends the recovery email using its Authentication API, without
a Management API grant or token. Once accepted, Coffee Lab revokes existing
web sessions. An email link is not evidence that the password was changed:
the owner must complete the provider's recovery workflow. Coffee Lab never
receives the new password.

Validate the Auth0 database connection, email delivery configuration and the
fresh ID-token claims in staging before enabling recovery on a production
deployment. If the provider does not return the required claims, use Forgot
password in the provider sign-in flow.

### Browser sessions

Account lists up to 20 active Coffee Lab browser sessions, with the current
browser first. Browser and operating system labels come from the sign-in
request and are not a verified device identity. Existing sessions may have
unknown details. Coffee Lab records activity at most every five minutes and
never extends expiry based on activity. Raw user agents, IP addresses and
location are not stored as session metadata.

Sign out another browser to revoke its Coffee Lab session without ending the
current one. Sign out all browsers revokes every session in the owner scope.
These actions do not sign the owner out of Auth0 or remove saved recipes.

### Passkey status (optional)

Passkeys remain managed by Auth0 Universal Login. The provider may offer
enrollment after password authentication. A registered passkey can be used
at regular sign-in. The Account page does not promise enrollment during
reauthentication.

To check enrollment from Account, activate the [My Account API](https://auth0.com/docs/api/myaccount)
and grant the web application's **user-delegated** access to
`read:me:authentication_methods` only. Do not grant client or anonymous
access, write permissions, or Management API access. Confirm that your
provider plan supports this capability.

Set `COFFEE_LAB_WEB_OIDC_PASSKEY_STATUS=1` after applying the owner
passkey-status and account-summary migrations. Omitting the setting or setting
it to `0` disables the lookup. Visiting Account automatically requests the
read scope with `prompt=none`, without requesting interactive login or consent.
Regular sign-in and password recovery do not request that scope.

Coffee Lab retains the last verified count, verification time and optional
creation dates and credential types in the existing browser session. It does
not retain access tokens, raw credential identifiers, keys or browser user
agents. A failed or abandoned check shows the last verified result, if any,
as historical rather than current. A successful empty result is distinct
from an unavailable result. Each browser session makes at most one lookup
attempt every fifteen minutes, even if the response never arrives.

The verified snapshot is stored independently of the latest attempt. During
rolling deployments, the legacy count, summaries and check time still express
the latest attempt so an older worker honors the same cooldown. These redundant
legacy result fields can be removed after older workers no longer run. Turning the feature off does not invalidate otherwise valid web
sessions. Passkey enrollment and removal from Coffee Lab are not implemented.

After applying the session-table migration and starting the service, open
the private web app. Complete the first sign-in and enroll a passkey on
the target device. Verify sign-out, subsequent passkey sign-in, an existing
recipe and its brew history. Verify the independent MCP integration if
enabled. An unrelated account, browser bearer token, or old Basic cookie
must not grant access to the web app.

To roll back, set `COFFEE_LAB_WEB_AUTH=basic` and restart. The old password
will authenticate again. Keep the original password and hash unchanged
during migration. Remove unused OIDC credentials from the runtime
configuration when no longer needed. After restoring a database backup
that contains owner sessions, rotate `SECRET_KEY_BASE` so restored sessions
cannot become active again. This also resets the local recovery namespace,
so recover pending brew records before restoring when possible.

Keep automatic deploys disabled if every release should be reviewed first.
On a free plan the service can sleep, and usage beyond the included bandwidth
may incur charges. Back up PostgreSQL independently of the container.

## Anonymous public demonstration (optional)

Funnel exposes a service to the internet. Use it only for the read-only demo,
never the private app.

Run a second supervised release under a different restricted OS user, with
its own port, secret key and runtime/temp directory. Disable Erlang
distribution. Do not share the owner's environment file, database, secrets
or backups.

**Do not publish a demo on the same host until its network is isolated.** A
different UNIX user and separate TCP port are not sufficient: a compromised
anonymous demo process on the same host could connect to the owner's
loopback port and spoof Serve identity headers. Before enabling any Funnel
route, isolate the guest's network/socket namespace so it cannot reach or
forge requests to that port, or run the demo on a separate dedicated host.
The [Docker demo](../deploy/demo/README.md) uses a network-disabled application
container with a dedicated Unix socket relay. Other same-host deployments
require an equivalent verified isolation mechanism.

The demo uses:

- `COFFEE_LAB_WEB_MODE=demo`
- `COFFEE_LAB_WEB_ORIGIN=https://device.example-test.ts.net:8443` (synthetic
  example). The HTTPS port must be 443, 8443, or 10000. Omit :443.
- `PHX_SERVER=true`, a separate unused local `PORT` (for example 4001), and an
  independent `SECRET_KEY_BASE`.
- `RELEASE_DISTRIBUTION=none` and a separate writable `RELEASE_TMP` location.
- Leave `DATABASE_URL`, `COFFEE_LAB_WEB_OWNER_LOGIN`, `COFFEE_LAB_LOCAL_MCP`,
  all `COFFEE_LAB_MCP_*` variables, all cloud web authentication variables,
  `DNS_CLUSTER_QUERY` and `PHX_HOST` unset.
  The runtime rejects them in demo mode, even if the MCP flag is set to "0".

The demo refuses to start with database, MCP or Erlang distribution enabled.
Its API, library, recipe editor and timer use only the sample Public Pour-over
recipe.
All anonymous edits and simulation occur in the browser. No recipe, catalog
entry or brew result can be saved. The owner-specific template title and slug
are not compiled into public JavaScript. Do not publish the release archive itself: it also contains the reference
recipe used by the private app. Only the separately isolated demo listener can be
routed to Funnel. It also refuses Serve identity headers and uses a separate
signed session marker and cookie name because cookie names are otherwise shared
across HTTPS ports of one hostname.

Before making the demo available, demonstrate that the isolated guest cannot
connect to the owner listener even with arbitrary forged identity headers,
cannot access owner files/credentials or database, and that the owner
listener still functions through Serve. Verify that Funnel supplies the expected
canonical Host/port and HTTPS assertion but no identity header. The demo API
and initial screen show only Public Pour-over, private slugs cannot be read,
save actions are disabled and malicious save requests are refused. Verify the
private owner listener remains Serve-only and the two local ports cannot be
reached from another device directly. Close the public route when the demo is
no longer needed. Treat public traffic as untrusted and monitor resource use
on a shared host.

## Before enabling Serve

Test the owner account and tailnet before enabling Serve:

- Serve preserves the canonical Host and supplies exactly one
  `X-Forwarded-Proto: https` and `Tailscale-User-Login`.
- Owner can load recipe pages, navigate via a socket, save a disposable recipe,
  and use the timer after a reconnect. The session cookie is Secure and HttpOnly.
- A separate non-owner tailnet account receives 403 and cannot open a web socket.
- Unauthenticated paths, including Funnel (which must remain disabled), are
  unreachable or denied. The underlying app port is listening only at
  127.0.0.1 and not reachable from another device.
- Confirm the application's mode, canonical URL, and origin after restart.
- Browser reconnects after expiry require a fresh authenticated page load.

If any requirement fails, keep the listener local and remove the route rather
than weakening authentication or Origin checks.
