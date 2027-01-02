# Contributing to Coffee Lab

Bug reports, documentation improvements and code contributions are welcome.
Please follow the [code of conduct](CODE_OF_CONDUCT.md) and use the
[security policy](SECURITY.md) for vulnerability reports.

## Getting started

1. Check [open issues](https://github.com/foxshley/coffee-lab/issues) for related work.
2. Fork the repository, clone your fork and create a topic branch from `staging`.
3. Follow the [development guide](docs/development.md) to run the app locally.
4. Make a focused change, update the relevant documentation and run the tests.
5. Open a pull request targeting `staging`. Describe what changed, how it was
   tested and any known limitations or unverified environments.

Discuss larger changes in an issue before starting. Keep names, layout and
comments clear enough to explain the code without outside context. Prefer
ordinary language and established patterns over clever shortcuts.

## Formatting

Use the repository's formatters rather than personal indentation preferences.

| Language | Convention |
| --- | --- |
| Python | Ruff, 4 spaces, 100-column target |
| Elixir and HEEx | Mix formatter |
| TypeScript | Prettier, 2 spaces, single quotes, 100-column target |
| CSS | Prettier, 2 spaces |
| Shell | shfmt, 2 spaces |

The formatter settings are in `pyproject.toml`, `.prettierrc.json` and
`.formatter.exs`. Run `scripts/check.sh --style` before committing.

Formatting tools cannot determine which operations belong together. Use blank
lines to separate validation, computation, side effects and distinct stages of
a workflow. Keep closely related statements together. Do not insert blank lines
after every statement or compress multiple operations onto one line.

For example, the following function mixes validation and calculation:

```python
def ratio(c, w):
    if c <= 0 or w <= 0: raise ValueError("Invalid input")
    return w / c
```

Give the inputs meaningful names, identify their units and separate the steps:

```python
def brew_ratio(coffee_g: float, water_g: float) -> float:
    """Return grams of water per gram of coffee."""
    if coffee_g <= 0 or water_g <= 0:
        raise ValueError("Coffee and water masses must be positive")

    return water_g / coffee_g
```

## Naming and functions

- Use names that describe the value's purpose. Prefer `expected_revision` over
  `rev` and `drain_rate_g_s` over `x`.
- Use snake_case for Python and Elixir, and camelCase for TypeScript internal
  names. Keep existing wire-format keys such as `coffee_g` when crossing
  the application boundary. In Elixir, predicates end in `?`.
- Give Boolean values names that read naturally in a condition, such as
  `database_ready`, `isAgitated` or `valid_recipe?`.
- Use descriptive constants for limits, durations and masks whose meaning is
  not obvious. State units in names or documentation.
- Write functions around a single responsibility. Split a function when
  validation, calculations or side effects can be understood independently.
  Keep related work together instead of creating a helper for every line.
- Return early for invalid input. Prefer a few clearly named conditions over
  a long expression that mixes unrelated checks.
- Annotate public Python function parameters and return values. Add Elixir
  specs and JSDoc when the accepted data or result is not apparent from the
  signature.

A command entry point should read like the sequence of operations it performs.
For example, deployment preparation, database migration and service activation
are distinct steps. The entry point does not implement the details of all three.

## Comments and documentation

Explain decisions that the code alone cannot communicate. For instance,
explain why a database update takes a row lock, why a service must start
after a health check, or which part of a physics model is an approximation.

Do not comment obvious syntax:

```python
# Increment the counter.
counter += 1
```

A comment should explain the reason for the operation:

```python
# A transient fault does not stop the service. Count consecutive failures.
consecutive_failures += 1
```

Document public interfaces, assumptions, invariants and failure conditions.
Keep comments accurate as code changes. Use plain technical English, complete
sentences and concrete terms. Avoid vague jargon and references to development
discussions.

The README explains usage. The [recipe contract](docs/recipe-contract.md),
[water model](docs/physics.md) and [deployment guide](deploy/README.md) explain
the relevant behavior in more detail. Keep temporary screenshots and test
evidence in the ignored `docs/_archive/` directory. Store curated documentation
images in `docs/images/`. Use sample data and remove personal information.

## Architecture

| Area | Responsibility |
| --- | --- |
| `lib/coffee_lab/` | Domain rules, persistence, revisions and brew measurements |
| `lib/coffee_lab_web/` | HTTP, LiveView and presentation |
| `lib/coffee_lab/mcp/` | MCP transport, tool definitions and authorization |
| `assets/src/brew/` | Studio, recipe contracts, water simulation and rendering |
| `assets/src/timer/` | Actual brew timer and log recovery |
| `assets/src/public/` | Offline web app and transactional browser storage |
| `assets/src/navigation/` | Shared navigation and transitions |
| `deploy/` | Configuration, deployment targets and host operations |

Keep Coffee Lab a modular monolith. Server HTTP, LiveView and MCP use the
owning domain contexts for validation and writes. The offline app needs
TypeScript validation independently of the server. Keep the Elixir and
TypeScript implementations aligned with the recipe contract rather than
duplicating rules in individual interfaces.

Keep pure calculations separate from filesystem, network and database
operations. A simulation should be repeatable from the same inputs. Use a
component or existing context before adding new layers. Introduce an abstraction
when it removes real duplication or makes a contract easier to test, not because
another design pattern might be useful later.

The Phoenix domain contexts own server persistence. The owner web-access
boundary and LiveView guards enforce web authorization, while MCP enforces
its own scoped authorization. The studio and timer mount shared Svelte
components in client-owned regions. Keep markup in the appropriate Svelte
or HEEx component and editable data in typed state, not DOM attributes.
Hooks translate server events and release resources on unmount.

The offline app stores recipe revisions and brew observations in IndexedDB.
Use its transactional storage adapter for library writes rather than
accessing localStorage directly. Preserve migration and backup compatibility.

The water solver is independent of the browser and both renderers. Renderer
modules own canvas resources and animation scheduling, but do not alter the
recipe or playback clock. Keep explicit units and model assumptions in the
domain and simulation modules. Check TypeScript and Svelte with
`npm --prefix assets run check`.

Make invalid states explicit. A saved revision is immutable. A stale revision
number is a conflict, not permission to overwrite it. An unmeasured TDS value
is unknown, not a prediction. A missing or unsafe deployment prerequisite is
an error, not a reason to bypass a protection.

## Security and deployment

- Validate input at the boundary before using it. Keep authorization and data
  ownership checks at interfaces and before writes.
- Generate credentials outside the repository. Never hardcode, commit or print
  secrets or bundle database contents in release artifacts. Use synthetic test data
  and only explicitly approved reference fixtures.
- Keep the private app on loopback or behind its configured authenticated
  access layer. Do not expose a private service through a public demo route.
- Use the versioned deployment tools. Preserve existing installations and
  data. Do not patch running processes or disable Raspberry Pi protections.
- Keep the terminal interface, host preparation and target-specific operations
  separate. Reuse a deployment primitive when targets genuinely share it.

## Dependency updates

GitHub reads `.github/dependabot.yml` from the default branch. Dependabot
submits weekly version updates to `staging`. Keep major releases
separate from routine updates and review each pull request after CI passes.
Security update pull requests target the default branch on GitHub.

Keep dependency constraints and lockfiles together. Use full commit SHAs for
GitHub Actions and image digests for containers. PostgreSQL image updates must
match in both Compose files and the CI service definitions. Major PostgreSQL
upgrades require a backup, migration and recovery test.

Some build inputs need coordinated updates rather than independent version
bumps:

- Elixir, OTP and Node: update CI versions and Docker build images together.
- Debian: update the builder and runtime image digests with their signed package
  snapshot dates. Verify both Linux release architectures.
- Hex, Rebar3, Tailwind, uv, Ruff, shfmt and Chrome: review the pinned versions
  in the build, application and test configuration. Refresh the verified
  checksums for downloaded tools when their versions change.

Do not remove pins to resolve a failed dependency update. Run the relevant
source checks and packaged browser tests before merging, then verify the
staging deployment. See the [release build guide](deploy/build/README.md).

## Releases (maintainers)

Promote a verified staging commit to `main`. Create a signed `vX.Y.Z` tag on
that commit, matching the application and frontend package versions.
Pushing the tag runs the full CI suite again and requests the exact commit
from both production Render services. Only the tag-restricted GitHub Actions
production environment holds the two deploy hook secrets.

Keep automatic branch deploys disabled for production. Confirm both services
are live at the tagged commit before publishing the GitHub release notes.
A successful hook request is not proof that the build completed. If a request
fails or its outcome is uncertain, inspect Render before retrying. Never move
an existing release tag or replay both hooks blindly after a partial deployment.

## Tests and review

Write tests around observable behavior. Name each test after the case it
covers. For a longer test, separate preparation, the operation and assertions
with blank lines. Include important failure cases, not only successful ones.

Use the existing project checks:

```sh
scripts/check.sh --style
scripts/check.sh --fixtures
```

Run `scripts/check.sh --full` with an isolated disposable PostgreSQL instance
for persistence and concurrency changes. See the
[development guide](docs/development.md#testing).
Fixture-only runs do not validate database behavior. Never run destructive tests
against real recipe data.

Test the actual user-facing entry point when changing an interface, deployment
flow or integration. Review the changed code as a reader would: can the names,
layout and comments explain the intended behavior on their own? Keep fixes
small enough to review and note any tests or deployment targets that remain
unverified.

## Source and license

Coffee Lab uses AGPL-3.0-only. Preserve the license and third-party notices in
every distributed build. The official Render builds link to the deployed commit.

When distributing a build or hosting a modified version, set
`COFFEE_LAB_SOURCE_URL` to a public HTTPS address for that version's corresponding
source, including the build scripts and dependencies needed to rebuild it. Set
`COFFEE_LAB_REQUIRE_SOURCE=1` to reject a build without a source offer. The
installer and native release builder accept both variables as build settings.

Private local builds may omit the URL. Do not publish database contents, recipe
data, credentials or private deployment configuration as source code.

The server includes Anubis MCP under LGPLv3. Its locked Hex source archive is
available from the legal page. To rebuild with a compatible modified copy,
unpack the library source, replace its entry in `mix.exs` with a local
`path:` dependency, and follow the standard Mix setup and release steps.
When redistributing a build with a local Anubis dependency, set
`COFFEE_LAB_DEP_SOURCE_URL_ANUBIS_MCP` to its exact public corresponding-source
URL. Private local builds may omit it. Provide the corresponding source of any
redistributed modified build.
