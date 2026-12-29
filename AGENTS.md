# Coffee Lab contributor guide

## Code

- Keep the Phoenix app a modular monolith. Put recipe validation and database
  writes in `CoffeeLab.Recipes`. HTTP, LiveView and MCP call that context. They
  must not duplicate its rules or write directly to its tables.
- Never overwrite a saved recipe revision. Append a revision using the expected
  revision number. Use grams, degrees Celsius and seconds. Store unknown facts
  as null. Keep simulation assumptions separate from measurements.
- Keep the water model, 3D renderer and LiveView transport separate. Browser
  playback must be deterministic. Test mass conservation, parameter bounds,
  seeking and non-WebGL fallback. Do not predict TDS.
- Use Phoenix verified routes and function components. Reuse existing layout,
  form components and assets. Give each client-managed LiveView hook a unique ID
  and release its resources when destroyed.
- Use the project PostgreSQL service in `compose.yaml`. Tests without a database
  do not replace persistence tests.
- Keep local services on loopback by default. Production access requires authenticated, explicitly configured routes.
  Never log or commit credentials.

## Deployment and testing

- Use the versioned builder, installer, systemd units and deployment runbook.
  Do not patch running processes or disable hardware protections.
- Run `scripts/check.sh --fixtures` and, with a disposable database, the full
  suite. Record exclusions. Test actual devices and the target host before
  declaring production readiness.

## Documentation

- Use plain technical English and concrete terms. Avoid semicolons, vague
  jargon, redundant checklists and project-history narration.
- Document architecture, interfaces, configuration, and operating procedures.
  Keep milestone reports, screenshots and test results in `docs/_archive/`,
  outside version control.
