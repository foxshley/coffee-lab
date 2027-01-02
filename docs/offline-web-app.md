# Offline web app

Coffee Lab can run offline as a web app without a backend or account.
The studio, templates, recipe validation, water model and real brew timer are
shared with the server-backed app. Recipes and their revisions are stored in the
browser. The local brew journal stores measured logs separately from recipes,
with each observation retaining its exact recipe revision.

## Build

From the repository root:

```sh
npm ci --prefix assets
npm run build:public --prefix assets
```

Serve `assets/public-dist` from a static host at the root of an HTTPS origin.
A service worker caches the generated app, stylesheet, font and install icons
after the first successful visit. Local testing on loopback also supports
service workers.

Use a separate origin from the authenticated server-backed app. The offline build
does not require server credentials and contains only generic starting templates.

## Local preview

Build the app, then serve it with Python from the repository root:

```sh
python3 -m http.server --bind 127.0.0.1 --directory assets/public-dist
```

Open the loopback address and port printed in the terminal. This local preview
supports service workers and does not need PostgreSQL or an account. Stop the
server with Ctrl+C.

## Storage

Recipes and brew observations are kept in IndexedDB per browser and origin.
The database commits recipes, observations and Trash changes in a single
transaction, so multiple open tabs cannot overwrite each other's work.
Previous localStorage data migrates once. The original values are copied to
keys ending in `.migration-backup` when space allows and the old keys are
marked as migrated. The new database remains authoritative even if an old key
changes. The recipe and brew journal backup formats remain separate. Export both JSON backups before clearing browser data or switching devices.
Import merges revisions without overwriting conflicting records. Delete moves
a recipe to Trash and preserves its versions and brew observations. Restore
makes the recipe available again. Recipe backups include Trash. Imports preserve
the current trash state of existing recipes and use the backup's state for new
recipes. Version 1 backups import as active recipes.

Brew observations keep their original recipe snapshots. Remove an observation
explicitly if space is needed. Journal imports never overwrite existing logs.

## Updates

Each build produces fingerprinted assets and a release-specific offline cache.
The new worker waits for existing tabs to close before replacing that cache.
Close and reopen Coffee Lab after an update instead of clearing browser data.
Version 2 recipe backups include trash metadata and cannot be edited by older
builds. If an old tab remains open outside the normal update process, it may
write to legacy storage. Close all old tabs and reopen the app. If the app warns
that legacy storage could not be protected, export both backups. Do not clear
browser data or use an older build to recover the current library.

## Browser smoke test

After building, run:

```sh
node test/browser/public_pwa_smoke.mjs
```

The test launches isolated Chromium and shuts down its static server before
checking offline persistence and playback. Set `CHROME_BIN` if needed.
