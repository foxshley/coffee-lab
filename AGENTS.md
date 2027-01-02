# Working on Coffee Lab

Use [CONTRIBUTING.md](CONTRIBUTING.md) for coding conventions and consult the
[development guide](docs/development.md) when setting up or running tests.
Keep changes focused and preserve unrelated work.

## Architecture

- Keep Phoenix a modular monolith. `CoffeeLab.Recipes`, `CoffeeLab.Brews`
  and `CoffeeLab.Catalog` own their respective database writes.
  HTTP, LiveView and MCP use the owning context.
- Align `lib/coffee_lab/recipes/contract.ex` and TypeScript validation in
  `assets/src/brew/domain/` with the [recipe contract](docs/recipe-contract.md).
  Avoid per-interface duplication.
- Use existing Svelte and HEEx components, typed editable state, verified routes
  and theme tokens in `assets/css/theme.css`. Give LiveView hooks unique IDs.
  Limit hooks to transport and lifecycle management.
- Separate the deterministic solver, playback and 2D/3D renderers.
  Renderers cannot alter modeled mass or time. Preserve non-WebGL fallback,
  release resources and test mass conservation, parameter bounds and seeking.

## Data integrity

- Preserve immutable revisions, expected revision checks, request IDs and
  retry receipts. Observations retain their original recipe identity.
  Keep Trash recoverable, unknown values null and quantities in their declared
  units and precision. Never round values to force validation.
- Offline recipe and journal writes use `withLibraryStorage` in
  `assets/src/public/library-storage.ts`. IndexedDB is authoritative.
  Preserve transactions, migration and backup compatibility.
  Never write library records directly to localStorage.
- Preserve draft navigation decisions and the same paused replay when navigating
  between Studio, Recipes and Timer. Honor explicit new drafts, discards, resets
  and revision changes.
- Keep measured results separate from simulation assumptions. The current
  [water model](docs/physics.md) is not calibrated to predict extraction or TDS.

## Code and operational safety

- Follow existing conventions and formatters. Keep responsibilities cohesive.
  Use descriptive names, blank lines separating validation, computation and side
  effects, and comments explaining reasons and invariants. Fix root causes
  rather than layering workarounds.
- Default to loopback. Owner web access and scoped MCP bearer authorization
  are separate boundaries. Preserve their checks, including owner-session revocation.
- Use synthetic fixtures and versioned deployment tools. Never expose private
  data or credentials in commits, demo builds, screenshots, logs or artifacts.
  Preserve hardware protections, dependency pins, license notices and
  corresponding-source links. Do not patch running processes. Production changes
  and release tags require maintainer approval.

## Verification

- For code changes, run `scripts/check.sh --style` and `scripts/check.sh --fixtures`
  as applicable. Fixtures exclude database-tagged tests. Bare `mix test` can
  create or migrate its test database on development PostgreSQL port 55432.
  Server persistence, authentication and concurrency changes require
  `scripts/check.sh --full` with explicit disposable database port and password,
  never a real library.
- For offline concurrency, install the locked frontend dependencies, run
  `npm --prefix assets run build:public`, then run
  `node test/browser/public_storage_lock_smoke.mjs`. Test affected entry points
  in both builds when changing shared behavior and relevant auth/MCP boundaries.
  Verify deployment changes on target hosts. Report results and exclusions.
  Stop only temporary services started for the task.
- Target `staging` with regular pull requests and require CI before promotion.
  Release tags are a separate maintainer action.

Update relevant tests, contracts and guides. Keep prose plain and technical,
examples generic and free from development-conversation references.
Curated images belong in `docs/images/`, temporary evidence in
the ignored `docs/_archive/`.
