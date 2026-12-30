# Public edition

Coffee Lab can run as a standalone web app with no backend, account or database.
The studio, templates, recipe validation, water model and real brew timer are
shared with the Phoenix edition. Recipes and their revisions are stored in the
browser. Brew logs remain a feature of the server edition.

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

Use a separate origin from the authenticated Phoenix edition. The public build
does not require server credentials and contains only generic starting templates.

## Storage

Recipes are kept per browser and origin. Export a JSON backup before clearing
browser data or switching devices. Import merges revisions without overwriting
conflicting records. A recipe deletion removes all its versions from that device.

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
