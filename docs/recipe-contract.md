# Recipe DTO, version 1

LiveView, MCP and PostgreSQL use the same recipe fields. JSON keys use
snake_case. Reads return `schema_version: 1`. Older clients may omit it on
writes. The validator rejects unknown versions, fields and invalid nested
objects. The supplied `revision` is informational: `expected_revision`
controls writes (0 creates a recipe, the latest revision number appends a
new one). Earlier revisions are never overwritten.

## Recipe facts

- `recipe_slug`: lowercase letters/numerals separated by single hyphens, 1–80 chars.
- `title`: required, 120 chars max. `bean`: optional, 120 chars max.
- `coffee_g`: 0.000001–1000, `water_g`: 0.000001–5000, `temp_c`: 0–100.
- `equipment.dripper.model` is required. Grinder, filter and server are optional. Model
  names allow up to 120 chars. Grinder settings range from 0–10,000 with a unit (40 chars max).
- `target_drawdown_s`: null/omitted or an ordered pair of integer seconds 0–3600.
- `pours`: 1–30 ordered distinct starts (0–3600 s), incremental grams
  (0.000001–5000), optional duration (0.000001–3600 s), optional rate
  (0.000001–500 g/s), optional agitation none/minimal/swirl/stir. Known durations
  and rates must not overlap a later pour or imply an end beyond 7200 s. When
  both rate and duration are known, mass may differ by at most 0.1 g to allow a
  rounded rate. Duration is authoritative for replay.

Decimal fields allow up to six fractional digits. Older clients may send
decimal strings. Reads return JSON numbers. The browser checks mass totals as integer micrograms and timing with integer
cross-products. Elixir uses Decimal arithmetic. The sum of all incremental
pours must equal the water target exactly. Do not round values automatically or invent missing rates or measurements. Existing revisions need not be migrated or rewritten.

MCP derives its discovery schema from the field specification. Both adapters
report invalid input with a stable error code and field or JSON path. Retrying
the same request ID and payload returns the original revision. Use a new ID
when fields change. The saved request digest ignores `schema_version` and the
informational `revision` so older request receipts remain valid.

## Saved simulation settings

`simulation_snapshot` is separate from measured facts and is optional (null or
omitted means no snapshot). Example:

```json
{"version":"water-balance-v2","overrides":{"particle_diameter_um":450,"assumed_pour_rate_g_s":3}}
```

The validator accepts only versions and numeric settings defined in
`priv/recipes/water-model-v2.json`. JavaScript and Elixir load the same defaults
and limits. Omitted settings use the model defaults or automatic equipment
values. Do not replace an automatic setting with its calculated conductance. The browser
saves the explicit settings with the revision and restores both explicit values
and automatic settings when opening it. The optional JSONB snapshot is saved in the same transaction as the recipe
revision, not as a mutable preference. It affects the request digest only when
present. Legacy records and MCP
clients without a snapshot remain valid. When adding a new model version, keep the old implementation for existing
recipes. Reject unsupported versions instead of quietly using another model.

These settings are assumptions, not measurements or extraction predictions. A
recipe with valid facts and settings can be saved even if assumed pour durations
would overlap. The preview still reports the overlap. Actual brew observations
are stored separately.
