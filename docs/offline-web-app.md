# Offline web app

Coffee Lab can run offline as a web app with no backend, account or database.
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

## Storage

Recipes are kept per browser and origin. Export a JSON backup before clearing
browser data or switching devices. Export recipes and brew journal separately.
Import merges revisions without overwriting
conflicting records. A recipe deletion removes all its versions from that device,
but keeps related brew observations and their embedded snapshots. Remove an
observation explicitly if space is needed. Journal imports never overwrite existing logs.

## Updates

Each build produces fingerprinted assets and a release-specific offline cache.
The new worker waits for existing tabs to close before replacing that cache.

## Browser smoke test

After building, run:

```sh
node test/browser/public_pwa_smoke.mjs
```

The test launches isolated Chromium and shuts down its static server before
checking offline persistence and playback. Set `CHROME_BIN` if needed.
