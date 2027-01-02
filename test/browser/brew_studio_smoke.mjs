/**
 * Real-browser smoke test, no npm test-runner dependency.
 * Start Phoenix on loopback, then:
 * node test/browser/brew_studio_smoke.mjs http://127.0.0.1:4000
 * CHROME_BIN and optional BREW_SCREENSHOT_DIR can override local paths.
 * Set BREW_HARDWARE_GL=1 to test the host GPU instead of SwiftShader.
 * With BREW_TEST_SAVE=1 and BREW_TEST_PHASE5=1, BREW_TEST_RECOVERY=1
 * exercises tab-close recovery against a disposable database.
 */
import assert from 'node:assert/strict';
import { assertLegalDocuments, assertSourceOffer } from './legal-navigation.mjs';
import { assertOwnerNavigation } from './owner-navigation.mjs';
import { launchChrome } from './chrome-process.mjs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const origin = process.argv[2] ?? 'http://127.0.0.1:4000';
const screenshots = process.env.BREW_SCREENSHOT_DIR;
const devToolsTimeout = Number(process.env.BREW_CDP_TIMEOUT_MS ?? 6000);
const waitTimeout = Number(process.env.BREW_WAIT_TIMEOUT_MS ?? 12_000);
const endpoint = new URL('/brew', origin);
assert.ok(
  ['localhost', '127.0.0.1', '[::1]'].includes(endpoint.hostname),
  'Use only a loopback test server'
);
assert.ok(typeof WebSocket === 'function', 'Node.js with WebSocket support is required');

async function until(predicate, label, timeout = waitTimeout) {
  const started = performance.now();

  while (performance.now() - started < timeout) {
    if (await predicate()) return;
    await sleep(80);
  }

  throw new Error(`Timed out: ${label}`);
}

const chrome = await launchChrome({ softwareGL: process.env.BREW_HARDWARE_GL !== '1' });

let socket;

try {
  const port = await chrome.waitForPort(waitTimeout);

  const tabs = await fetch(`http://127.0.0.1:${port}/json/list`).then((response) =>
    response.json()
  );
  const page = tabs.find((tab) => tab.type === 'page');

  assert.ok(page, 'Chrome page exists');

  const errors = [];
  const pending = new Map();
  let ownerLogoutRequests;
  let callId = 0;

  async function connectPage(tab) {
    const connection = new WebSocket(tab.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      connection.addEventListener('open', resolve, { once: true });
      connection.addEventListener('error', reject, { once: true });
    });

    connection.addEventListener('message', ({ data }) => {
      const message = JSON.parse(data);
      if (
        message.method === 'Page.javascriptDialogOpening' &&
        (message.params.type === 'beforeunload' ||
          (message.params.type === 'confirm' &&
            message.params.message.includes('Move this recipe to Trash?')))
      ) {
        void call('Page.handleJavaScriptDialog', { accept: true });
      }

      if (message.method === 'Fetch.requestPaused') {
        const { requestId, request } = message.params;
        if (ownerLogoutRequests) {
          ownerLogoutRequests.push({
            method: request.method,
            origin: Object.entries(request.headers).find(
              ([key]) => key.toLowerCase() === 'origin'
            )?.[1]
          });
          // The packaged local-mode fixture does not expose OIDC logout.
          // Fulfill only its intercepted network request, not its submit event.
          void call('Fetch.fulfillRequest', {
            requestId,
            responseCode: 200,
            responseHeaders: [{ name: 'content-type', value: 'text/html' }],
            body: Buffer.from(
              '<!doctype html><main id="owner-logout-fixture">Signed out</main>'
            ).toString('base64')
          });
        } else {
          void call('Fetch.continueRequest', { requestId });
        }
      }

      if (message.id && pending.has(message.id)) {
        const { resolve, reject, timeout } = pending.get(message.id);
        pending.delete(message.id);
        clearTimeout(timeout);
        if (message.error) reject(new Error(message.error.message));
        else resolve(message.result);
      } else if (message.method === 'Runtime.exceptionThrown') {
        errors.push(
          message.params.exceptionDetails.exception?.description ??
            message.params.exceptionDetails.text
        );
      } else if (message.method === 'Log.entryAdded' && message.params.entry.level === 'error') {
        // Chrome's default favicon and unsupported Performance APIs are unrelated to the brew flow.
        const entry = message.params.entry;

        if (
          entry.source !== 'network' ||
          entry.url?.endsWith('/app.js') ||
          entry.url?.includes('/api/recipes/baseline')
        ) {
          errors.push(entry.text);
        }
      }
    });

    return connection;
  }

  socket = await connectPage(page);

  const call = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = ++callId;
      const timeout = setTimeout(
        () => {
          pending.delete(id);
          reject(new Error(`DevTools hung on ${method}`));
        },
        method === 'Page.captureScreenshot' ? 45_000 : devToolsTimeout
      );
      pending.set(id, { resolve, reject, timeout });
      socket.send(JSON.stringify({ id, method, params }));
    });

  const evaluate = async (expression, userGesture = false) => {
    const result = await call('Runtime.evaluate', { expression, returnByValue: true, userGesture });
    if (result.exceptionDetails) {
      throw new Error(
        result.exceptionDetails.exception?.description ?? result.exceptionDetails.text
      );
    }
    return result.result.value;
  };

  async function openBlankTab() {
    const response = await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, {
      method: 'PUT'
    });
    assert.ok(response.ok, 'create an isolated timer tab');

    return response.json();
  }

  async function closeTab(tab) {
    const response = await fetch(`http://127.0.0.1:${port}/json/close/${tab.id}`);
    assert.ok(response.ok, 'close the timer tab');
  }

  async function initializePage() {
    await call('Page.enable');
    await call('Log.enable');
    await call('Runtime.enable');
    await call('Page.addScriptToEvaluateOnNewDocument', {
      source: `window.__brewContextRequests = [];
        const getContext = HTMLCanvasElement.prototype.getContext;
        HTMLCanvasElement.prototype.getContext = function(type, ...args) {
          if (this.id === 'brew-scene' || this.id === 'brew-overhead-scene') {
            window.__brewContextRequests.push([this.id, type]);
          }
          return getContext.call(this, type, ...args);
        };`
    });
  }

  async function openTimerTab(url) {
    await initializePage();
    await call('Page.navigate', { url });
    await until(
      () =>
        evaluate(
          "!!document.querySelector('#timer-toggle') && !!document.querySelector('.phx-connected')"
        ),
      'isolated timer ready'
    );
  }

  const click = (selector) =>
    evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`, true);
  const fill = (selector, value) =>
    evaluate(
      `(() => {
    const input = document.querySelector(${JSON.stringify(selector)});
    input.value = ${JSON.stringify(value)};
    input.dispatchEvent(new Event('input', { bubbles: true }));
    if (input instanceof HTMLSelectElement) input.dispatchEvent(new Event('change', { bubbles: true }));
  })()`,
      true
    );
  const snapshot = async (name) => {
    if (!screenshots) return;
    await mkdir(screenshots, { recursive: true });
    const result = await call('Page.captureScreenshot', { format: 'png' });
    await writeFile(join(screenshots, `${name}.png`), Buffer.from(result.data, 'base64'));
  };
  const size = (width, height, mobile = false) =>
    call('Emulation.setDeviceMetricsOverride', { width, height, mobile, deviceScaleFactor: 1 });
  const ready = () => evaluate(`!!document.querySelector('#brew-start:not([disabled])')`);
  const shot = (selector) =>
    evaluate(`document.querySelector(${JSON.stringify(selector)}).hidden === false`);

  async function nativeLogout(trigger) {
    ownerLogoutRequests = [];
    await call('Fetch.enable', {
      patterns: [{ urlPattern: new URL('/auth/logout', origin).href, requestStage: 'Request' }]
    });

    try {
      const tracksPageSwap = await evaluate(`(() => {
        if (!("PageSwapEvent" in window)) return false;
        sessionStorage.removeItem("owner-logout-snapshot");
        window.addEventListener("pageswap", event => {
          sessionStorage.setItem("owner-logout-snapshot", String(!!event.viewTransition));
        }, { once: true });
        return true;
      })()`);
      await trigger();
      await until(
        () =>
          evaluate(
            "location.pathname === '/auth/logout' && !!document.querySelector('#owner-logout-fixture')"
          ),
        'native sign-out request reached the server'
      );
      if (tracksPageSwap) {
        assert.equal(
          await evaluate(`sessionStorage.getItem("owner-logout-snapshot")`),
          'false',
          'native sign-out must not carry a private page snapshot across documents'
        );
        await evaluate(`sessionStorage.removeItem("owner-logout-snapshot")`);
      }
      return ownerLogoutRequests;
    } finally {
      ownerLogoutRequests = undefined;
      await call('Fetch.disable');
    }
  }

  await initializePage();
  await size(1280, 850);
  await assertOwnerNavigation({ call, evaluate, until, size, url: endpoint.href, nativeLogout });
  await call('Page.navigate', { url: new URL('/', origin).href });
  await until(ready, 'baseline loaded and hooks mounted');
  await assertSourceOffer(evaluate, 'server Studio');
  await assertLegalDocuments(async (path) => {
    const response = await fetch(new URL(path, origin));
    assert.equal(response.status, 200);
    return response.text();
  }, true);
  if (process.env.COFFEE_LAB_REQUIRE_SOURCE === '1' || process.env.GITHUB_ACTIONS === 'true') {
    const lock = await readFile(new URL('../../mix.lock', import.meta.url), 'utf8');
    const line = lock.split('\n').find((value) => value.trim().startsWith('"anubis_mcp":'));
    const version = line.match(/:anubis_mcp, "([^"]+)"/)[1];
    const sha = [...line.matchAll(/"([a-f0-9]{64})"/g)].at(-1)[1];
    const response = await fetch(new URL(`/legal/source/anubis_mcp-${version}.tar`, origin));
    assert.equal(response.status, 200);
    assert.equal(
      createHash('sha256')
        .update(Buffer.from(await response.arrayBuffer()))
        .digest('hex'),
      sha
    );
  }
  assert.equal(await evaluate('location.pathname'), '/brew');
  await until(
    () => evaluate("document.title === 'Brew Studio · Coffee Lab'"),
    'tab title: Brew Studio'
  );

  // The Phoenix edition consumes the same theme roles as the standalone PWA.
  // Precision Hybrid is the default with no profile attribute.
  assert.equal(await evaluate("document.documentElement.hasAttribute('data-coffee-theme')"), false);
  assert.match(
    await evaluate("getComputedStyle(document.querySelector('#brew-studio h1')).fontFamily"),
    /Geist/
  );
  assert.match(
    await evaluate("getComputedStyle(document.querySelector('.app-nav-tab')).fontFamily"),
    /Geist/
  );
  assert.match(
    await evaluate("getComputedStyle(document.querySelector('.brew-measure-value')).fontFamily"),
    /Barlow Condensed/
  );
  assert.match(
    await evaluate("getComputedStyle(document.querySelector('.brew-brand')).fontFamily"),
    /Barlow Condensed/
  );

  await evaluate("document.documentElement.dataset.coffeeTheme = 'precision'");
  await until(
    () =>
      evaluate(
        "[...document.fonts].some(face => face.family.includes('Barlow Condensed') && face.status === 'loaded')"
      ),
    'precision font ready'
  );
  assert.match(
    await evaluate("getComputedStyle(document.querySelector('#brew-studio h1')).fontFamily"),
    /Geist/
  );
  assert.match(
    await evaluate("getComputedStyle(document.querySelector('.app-nav-tab')).fontFamily"),
    /Barlow Condensed/
  );
  assert.match(
    await evaluate("getComputedStyle(document.querySelector('.brew-measure-value')).fontFamily"),
    /Barlow Condensed/
  );
  assert.match(
    await evaluate("getComputedStyle(document.querySelector('#brew_title')).fontFamily"),
    /Geist/
  );
  assert.match(
    await evaluate("getComputedStyle(document.querySelector('#brew_coffee_g')).fontFamily"),
    /Barlow Condensed/
  );
  assert.match(
    await evaluate("getComputedStyle(document.querySelector('#brew-subtitle')).fontFamily"),
    /Barlow Condensed/
  );
  await evaluate("document.documentElement.dataset.coffeeTheme = 'precision-hybrid'");
  assert.match(
    await evaluate("getComputedStyle(document.querySelector('.app-nav-tab')).fontFamily"),
    /Geist/
  );
  await evaluate('delete document.documentElement.dataset.coffeeTheme');

  assert.equal(await shot('#brew-scene'), true, 'WebGL canvas active');
  assert.deepEqual(
    await evaluate(`(() => {
    const r = document.querySelector('#brew-scene').getBoundingClientRect();
    return [r.width, r.height, document.querySelector('#brew-phase').textContent,
      document.querySelector('#brew_water_g').value, document.querySelector('#brew-pour-list').children.length];
  })()`),
    [1280, 850, 'Sweet & Silky', '90', 3]
  );
  assert.ok(
    await evaluate(`document.querySelector('.brew-dock').getBoundingClientRect().height <= 200`),
    'unexpanded desktop instrument dock remains low profile'
  );

  // Viewing the library must preserve the exact paused replay. New recipe
  // remains an explicit reset, not an alias for returning to Studio.
  await click('#brew-start');
  await until(() => evaluate("!!document.querySelector('#brew-play')"), 'navigation replay');
  await click('#brew-play');
  await evaluate(`(() => {
    const timeline = document.querySelector('#brew-timeline');
    timeline.value = '30';
    timeline.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await until(
    () => evaluate("document.querySelector('#brew-time')?.textContent.startsWith('0:30 /')"),
    'seek before navigation'
  );
  const replayBeforeNavigation = await evaluate(
    "['#brew-time', '#brew-poured', '#brew-drained'].map(id => document.querySelector(id).textContent)"
  );
  await click('a[href="/recipes"]');
  await until(
    () => evaluate('!!document.querySelector("#brew-library")'),
    'library while replay paused'
  );
  await click('.app-nav-tab[href="/brew"]');
  await until(() => evaluate("!!document.querySelector('#brew-play')"), 'restored replay');
  assert.deepEqual(
    await evaluate(
      "['#brew-time', '#brew-poured', '#brew-drained'].map(id => document.querySelector(id).textContent)"
    ),
    replayBeforeNavigation
  );
  assert.equal(
    await evaluate("document.querySelector('#brew-play').getAttribute('aria-label')"),
    'Resume replay'
  );
  await click('a[href="/recipes"]');
  await until(
    () => evaluate('!!document.querySelector("#brew-library")'),
    'library before starting new recipe'
  );
  await click('a[href="/brew?new=1"]');
  await until(ready, 'new recipe starts with empty replay');
  assert.equal(await evaluate("!!document.querySelector('#brew-playback')"), false);
  // Continue the existing smoke tests from the usual Studio route.
  await click('a[href="/recipes"]');
  await until(
    () => evaluate('!!document.querySelector("#brew-library")'),
    'library after new recipe'
  );
  await click('.app-nav-tab[href="/brew"]');
  await until(ready, 'normal studio after navigation checks');

  // Studio links must remain inside LiveView instead of reloading the document.
  await until(() => evaluate('window.liveSocket?.isConnected()'), 'LiveView connected');
  await evaluate("window.__routeDocument = 'same-document'");
  await fill('#brew_title', 'Unsaved browser title');
  await click('a[href="/recipes"]');
  await until(
    () => evaluate("!!document.querySelector('#brew-leave-dialog[open]')"),
    'private leave guard opened'
  );
  assert.equal(await evaluate('location.pathname'), '/brew');
  if (process.env.BREW_TEST_SAVE !== '1') {
    assert.equal(
      await evaluate("!!document.querySelector('#brew-leave-save')"),
      false,
      'fixture cannot save from the dialog'
    );
  }
  await click('#brew-leave-stay');
  assert.equal(
    await evaluate("document.querySelector('#brew_title').value"),
    'Unsaved browser title'
  );
  await click('a[href="/recipes"]');
  await until(
    () => evaluate("!!document.querySelector('#brew-leave-dialog[open]')"),
    'private leave decision'
  );
  await click('#brew-leave-discard');
  await until(
    () => evaluate("location.pathname === '/recipes' && !!document.querySelector('#brew-library')"),
    'recipe library route'
  );
  await until(
    () => evaluate("document.activeElement === document.querySelector('#brew-library h1')"),
    'recipe library heading receives focus after the LiveView join patch'
  );
  await assertSourceOffer(evaluate, 'server Recipes');
  await until(
    () => evaluate("document.title === 'Recipe library · Coffee Lab'"),
    'tab title: Recipe library'
  );
  assert.equal(await evaluate('window.__routeDocument'), 'same-document');

  await click('a[href="/brew"]');
  await until(ready, 'studio returned from library');
  await until(
    () => evaluate("document.activeElement.id === 'brew-phase'"),
    'Studio heading receives focus after the LiveView join patch'
  );
  await until(
    () => evaluate("document.title === 'Brew Studio · Coffee Lab'"),
    'tab title: Brew Studio'
  );
  assert.equal(await evaluate('window.__routeDocument'), 'same-document');

  // LiveView's own history cancellation must restore the current editor.
  await fill('#brew_title', 'Private history draft');
  await evaluate('history.back()');
  await until(
    () => evaluate("!!document.querySelector('#brew-leave-dialog[open]')"),
    'private back guard opened'
  );
  await until(() => evaluate("location.pathname === '/brew'"), 'private history restored');
  await click('#brew-leave-stay');
  assert.equal(
    await evaluate("document.querySelector('#brew_title').value"),
    'Private history draft'
  );
  await evaluate('history.back()');
  await until(
    () => evaluate("!!document.querySelector('#brew-leave-dialog[open]')"),
    'private second back decision'
  );
  await until(() => evaluate("location.pathname === '/brew'"), 'private history restored again');
  await click('#brew-leave-discard');
  await until(
    () => evaluate("location.pathname === '/recipes' && !!document.querySelector('#brew-library')"),
    'private back committed'
  );
  await evaluate('history.forward()');
  await until(ready, 'private forward navigation');
  assert.equal(await evaluate("document.querySelector('#brew_title').value"), 'Sweet & Silky');
  assert.equal(await evaluate('window.__routeDocument'), 'same-document');

  await click('#brew-real-timer');
  await until(
    () => evaluate("location.pathname === '/timer' && !!document.querySelector('#timer-toggle')"),
    'real timer route'
  );
  await assertSourceOffer(evaluate, 'server Timer');
  await until(
    () => evaluate("document.title === 'Real brew timer · Coffee Lab'"),
    'tab title: Real brew timer'
  );
  assert.equal(await evaluate('window.__routeDocument'), 'same-document');

  assert.match(
    await evaluate("document.querySelector('.library-heading').textContent"),
    /Using the reference recipe/
  );
  await click('a[href="/brew"]');
  await until(ready, 'studio returned from timer');
  assert.equal(await evaluate('window.__routeDocument'), 'same-document');
  await call('Page.navigate', { url: endpoint.href });
  await until(ready, 'baseline restored');

  await snapshot('brew-desktop-idle');

  // The scene must change in idle rather than replacing the user's chosen recipe.
  const choose = (selector, value) =>
    evaluate(
      `(() => {
    const select = document.querySelector(${JSON.stringify(selector)});
    select.value = ${JSON.stringify(value)};
    select.dispatchEvent(new Event('change', { bubbles: true }));
  })()`,
      true
    );
  const picker = (kind) => `[data-equipment-picker="${kind}"]`;
  const selectedModel = (kind) =>
    evaluate(
      `document.querySelector('${picker(kind)} [data-selected-model]').dataset.selectedModel`
    );
  async function openPicker(kind) {
    await evaluate("document.querySelector('#brew-draft-details').open = true");
    await click(picker(kind) + ' [data-selected-model]');
    await until(
      () => evaluate(`document.querySelector('${picker(kind)} details').open`),
      kind + ' picker'
    );
  }
  async function chooseEquipment(kind, model) {
    await openPicker(kind);
    await fill(picker(kind) + ' [data-picker-search]', model);
    await click(picker(kind) + ' button[data-model=' + JSON.stringify(model) + ']');
    assert.equal(await selectedModel(kind), model);
  }
  async function customEquipment(kind, model) {
    await openPicker(kind);
    await click(picker(kind) + ' [data-picker-custom]');
    await until(
      () => evaluate(`!!document.querySelector('${picker(kind)} [data-custom-model]')`),
      'custom equipment input'
    );
    await fill(picker(kind) + ' [data-custom-model]', model);
    await click(picker(kind) + ' [data-apply-custom]');
    assert.equal(await selectedModel(kind), model);
  }
  async function applyTemplate(key) {
    await evaluate("document.querySelector('#brew-templates').open = true");
    await click('button[data-template=' + JSON.stringify(key) + ']');
    await click('#brew-apply-template');
    if (await evaluate("!!document.querySelector('#brew-confirm-template')")) {
      await click('#brew-confirm-template');
    }
  }

  await evaluate(`document.querySelector('#brew-draft-details').open=true`);
  await until(
    () =>
      evaluate(
        `document.fonts.check('500 16px Geist') && getComputedStyle(document.querySelector('#brew-phase')).fontFamily.includes('Geist')`
      ),
    'Geist typography'
  );

  for (const [label, profile] of [
    ['Hario V60', 'v60'],
    ['Origami ReWork', 'origami'],
    ['Timemore Crystal Eye', 'crystalEye'],
    ['CAFEC Deep 27', 'deep27'],
    ['UD71', 'ud71']
  ]) {
    await chooseEquipment('dripper', label);
    await until(
      () =>
        evaluate(
          `document.querySelector('#brew-scene').dataset.dripperProfile === ${JSON.stringify(profile)}`
        ),
      `render ${label}`
    );

    assert.equal(await selectedModel('dripper'), label);
    assert.equal(await shot('#brew-scene'), true);
  }

  for (const [label, profile] of [
    ['Glass beaker', 'beaker'],
    ['Ceramic server', 'ceramic'],
    ['Glass carafe', 'carafe']
  ]) {
    await chooseEquipment('server', label);
    await until(
      () =>
        evaluate(
          `document.querySelector('#brew-scene').dataset.serverProfile === ${JSON.stringify(profile)}`
        ),
      `render ${label}`
    );

    assert.equal(await selectedModel('server'), label);
  }

  // The Origami supports both paper shapes. Selection follows the actual model,
  // not a second text field.
  await chooseEquipment('dripper', 'Origami ReWork');
  await chooseEquipment('filter', 'Hario V60 paper');
  await chooseEquipment('filter', 'Wave 155 paper');
  await openPicker('filter');
  await click(picker('filter') + ' [data-picker-none]');
  assert.equal(await selectedModel('filter'), '');
  await chooseEquipment('dripper', 'Hario V60');
  await chooseEquipment('server', 'Glass beaker');
  await snapshot('brew-equipment-picker');
  await evaluate(`document.querySelector('#brew-draft-details').open=false`);
  await sleep(600);
  await snapshot('brew-v60-beaker');
  await click('[data-brew-view="2d"]');
  await until(() => shot('#brew-overhead-scene'), '2D overhead view');

  assert.equal(await shot('#brew-scene'), false);
  assert.equal(await shot('#brew-cameras'), false);

  await until(
    () =>
      evaluate("document.querySelector('#brew-overhead-scene').dataset.dripperProfile === 'v60'"),
    '2D V60 geometry'
  );
  await snapshot('brew-desktop-2d');
  await click('[data-brew-view="3d"]');
  await until(() => shot('#brew-scene'), 'return to 3D');
  await evaluate(`document.querySelector('#brew-templates').open=true`);

  // Full starters reset previously entered overrides, but pattern-only edits
  // preserve them. A cancelled replacement retains the pending draft.
  await evaluate("document.querySelector('#brew-model-settings').open = true");
  await fill('[data-model-param="assumed_pour_rate_g_s"]', '7.25');
  await applyTemplate('single-pour');
  assert.equal(
    await evaluate("document.querySelector('[data-model-param=assumed_pour_rate_g_s]').value"),
    '7.25'
  );
  await click('button[data-template="v60-daily"]');
  await click('#brew-apply-template');
  await until(
    () => evaluate("!!document.querySelector('#brew-template-warning')"),
    'template replacement confirmation'
  );
  await click('#brew-cancel-template');
  assert.equal(
    await evaluate("document.querySelector('[data-model-param=assumed_pour_rate_g_s]').value"),
    '7.25'
  );
  await applyTemplate('v60-daily');
  assert.equal(
    await evaluate("document.querySelector('[data-model-param=assumed_pour_rate_g_s]').value"),
    ''
  );
  assert.equal(
    await evaluate("document.querySelector('#brew-model-mode').textContent.trim()"),
    'Auto'
  );
  await snapshot('brew-template-cards');

  const starters = [
    ['deep27-small', 8, 120, 'CAFEC Deep 27', 3],
    ['ud71-balanced', 10, 160, 'UD71', 3],
    ['v60-daily', 15, 250, 'Hario V60', 3],
    ['origami-four-pour', 15, 240, 'Origami ReWork', 4],
    ['crystal-eye-two-cups', 20, 320, 'Timemore Crystal Eye', 4],
    ['v60-batch', 25, 400, 'Hario V60', 5]
  ];

  for (const [key, dose, water, dripper, pourCount] of starters) {
    await applyTemplate(key);

    assert.deepEqual(
      await evaluate(
        `(() => {const $=s=>document.querySelector(s);return [$('#brew_coffee_g').valueAsNumber,$('#brew_water_g').valueAsNumber,$('[data-equipment-picker="dripper"] [data-selected-model]').dataset.selectedModel,$('#brew-pour-list').children.length];})()`
      ),
      [dose, water, dripper, pourCount]
    );
    assert.equal(await shot('#brew-error'), false);
  }

  await applyTemplate('v60-daily');
  await click('#brew-templates .inspector-close');
  await click('#brew-start');
  await until(() => shot('#brew-playback'), 'independent complete recipe starts');
  await click('#brew-reset');
  await evaluate(`document.querySelector('#brew-templates').open=true`);
  await applyTemplate('reference-recipe');
  await applyTemplate('single-pour');

  assert.deepEqual(
    await evaluate(
      `(() => { const rows = document.querySelectorAll('#brew-pour-list fieldset'); return [rows.length, rows[0].querySelector('[data-pour="grams"]').value]; })()`
    ),
    [1, '90']
  );

  await applyTemplate('bloom-two-pours');

  assert.equal(await evaluate(`document.querySelector('#brew-pour-list').children.length`), 3);

  await applyTemplate('reference-recipe');

  assert.equal(await selectedModel('dripper'), 'UD71');
  assert.equal(await selectedModel('server'), '');

  await evaluate(`document.querySelector('#brew-templates').open=false`);

  if (process.env.BREW_TEST_SAVE === '1') {
    await chooseEquipment('dripper', 'Hario V60');
    await chooseEquipment('server', 'Glass beaker');

    const slug = `browser-test-${Date.now()}`;
    await evaluate(`document.querySelector('#brew-save-details').open = true`);
    await evaluate("document.querySelector('#brew-save-advanced').open = true");
    await fill('#brew-new-slug', slug);
    await fill('[data-model-param="assumed_pour_rate_g_s"]', '7.25');
    await fill('[data-model-param="drain_conductance_g_s_per_cm"]', '0.8');
    await click('#brew-save-new');
    await until(
      () =>
        evaluate(`document.querySelector('#brew-save-toast')?.textContent.includes('Revision 1')`),
      'new recipe saved'
    );

    assert.equal(
      await evaluate(`document.querySelector('#brew-save-toast a').getAttribute('href')`),
      `/recipes/${slug}?revision=1`
    );

    assert.equal(await evaluate("document.querySelector('#brew-save-details').open"), false);
    await evaluate("document.querySelector('#brew-save-details').open = true");
    await fill('#brew-new-slug', `${slug}-copy-not-selected`);
    await fill('#brew_title', 'Edited browser test');
    await fill('[data-model-param="assumed_pour_rate_g_s"]', '9.1');
    await fill('[data-model-param="drain_conductance_g_s_per_cm"]', '');
    // With a disposable database, verify that a save-and-leave opens Timer
    // for the new revision, not the revision selected before saving.
    await click('#brew-real-timer');
    await until(
      () => evaluate("!!document.querySelector('#brew-leave-dialog[open]')"),
      'private saved revision leave decision'
    );
    assert.equal(
      await evaluate("document.querySelector('.leave-mode input').checked"),
      false,
      'advanced copy ID does not opt into separate recipe on leave'
    );
    await click('#brew-leave-save');
    await until(
      () =>
        evaluate(
          `location.pathname === '/timer/${slug}/2' && !!document.querySelector('#timer-toggle')`
        ),
      'next revision saved and timer opened'
    );
    await until(
      () => evaluate("document.title === 'Real brew timer · Coffee Lab'"),
      'tab title: Real brew timer'
    );
    assert.match(
      await evaluate("document.querySelector('.library-heading').textContent"),
      /Using revision 2/
    );

    await call('Page.navigate', { url: new URL(`/recipes/${slug}`, origin).href });
    await until(
      () =>
        evaluate(
          `!!document.querySelector('#revision-picker') && !!document.querySelector('.phx-connected')`
        ),
      'revision picker connected'
    );
    await until(
      () => evaluate("document.title === 'Edited browser test · Coffee Lab'"),
      'tab title: Edited browser test'
    );
    await choose('#revision-picker [name="revision"]', '1');
    await choose('#revision-picker [name="compare"]', '2');
    await click('#revision-picker button[type="submit"]');
    await until(
      () =>
        evaluate(
          `!!document.querySelector('#revision-1') && !!document.querySelector('#revision-2')`
        ),
      'both immutable revisions visible'
    );

    assert.deepEqual(
      await evaluate(`(() => {
        const query = new URLSearchParams(location.search);
        return [query.get('revision'), query.get('compare')];
      })()`),
      ['1', '2'],
      'revision comparison is bookmarkable'
    );
    assert.match(
      await evaluate(`document.querySelector('#revision-1').textContent`),
      /Sweet & Silky/
    );
    assert.match(
      await evaluate(`document.querySelector('#revision-2').textContent`),
      /Edited browser test/
    );

    await size(390, 844, true);
    await until(
      () =>
        evaluate(`(() => {
          const first = document.querySelector('#revision-1').getBoundingClientRect();
          const second = document.querySelector('#revision-2').getBoundingClientRect();
          return second.top >= first.bottom && document.documentElement.scrollWidth === innerWidth;
        })()`),
      'comparison stacks without horizontal overflow on a phone'
    );
    await size(1280, 850);
    await call('Page.navigate', { url: new URL(`/brew/${slug}/1`, origin).href });
    await until(ready, 'historic studio loaded');

    assert.equal(await evaluate(`document.querySelector('#brew_title').value`), 'Sweet & Silky');
    assert.equal(await selectedModel('dripper'), 'Hario V60');
    assert.equal(await selectedModel('server'), 'Glass beaker');
    assert.equal(
      await evaluate(`document.querySelector('[data-model-param="assumed_pour_rate_g_s"]').value`),
      '7.25'
    );
    assert.equal(
      await evaluate(
        `document.querySelector('[data-model-param="drain_conductance_g_s_per_cm"]').value`
      ),
      '0.8'
    );
    assert.equal(
      await evaluate(`document.querySelector('[data-model-param="effective_area_cm2"]').value`),
      ''
    );

    await until(
      () => evaluate(`document.querySelector('#brew-scene').dataset.serverProfile === 'beaker'`),
      'saved equipment rendered'
    );
    await evaluate("document.querySelector('#brew-save-details').open = true");
    await click('#brew-save-revision');
    await until(
      () =>
        evaluate(
          `document.querySelector('#brew-save-status').textContent.includes('newer revision')`
        ),
      'revision conflict displayed'
    );
    await call('Page.navigate', { url: new URL(`/brew/${slug}/2`, origin).href });
    await until(ready, 'current studio loaded');

    assert.equal(
      await evaluate(
        "document.querySelector('#brew-save-revision').classList.contains('brew-primary')"
      ),
      true
    );
    assert.equal(
      await evaluate("document.querySelector('#brew-save-new').textContent.trim()"),
      'Save as copy'
    );

    assert.equal(
      await evaluate(`document.querySelector('[data-model-param="assumed_pour_rate_g_s"]').value`),
      '9.1'
    );
    assert.equal(
      await evaluate(
        `document.querySelector('[data-model-param="drain_conductance_g_s_per_cm"]').value`
      ),
      ''
    );

    await call('Page.navigate', { url: new URL(`/recipes?q=${slug}`, origin).href });
    await until(
      () => evaluate(`!!document.querySelector('#recipe-${slug}')`),
      'search found new recipe'
    );
    await until(
      () => evaluate("document.title === 'Recipe library · Coffee Lab'"),
      'tab title: Recipe library'
    );
    await snapshot('brew-library');

    if (process.env.BREW_TEST_PHASE5 === '1') {
      const preset = `Bean ${Date.now()}`;
      const equipmentPreset = `Disposable grinder ${Date.now()}`;
      await call('Page.navigate', { url: new URL('/catalog', origin).href });
      await until(
        () =>
          evaluate(
            `!!document.querySelector('#catalog-bean-form') && !!document.querySelector('.phx-connected')`
          ),
        'catalog loaded'
      );
      await until(
        () => evaluate("document.title === 'Coffee catalog · Coffee Lab'"),
        'tab title: Coffee catalog'
      );
      await sleep(350);
      await fill('#bean_name', preset);
      await sleep(100);
      await click('#catalog-bean-form button[type=submit]');
      await until(
        () =>
          evaluate(
            `document.querySelector('#catalog-beans').textContent.includes(${JSON.stringify(preset)})`
          ),
        'bean preset saved'
      );
      await fill('#equipment_model', equipmentPreset);
      await fill('#equipment_setting_unit', 'clicks');
      await click('#catalog-equipment-form button[type=submit]');
      await until(
        () =>
          evaluate(
            `document.querySelector('#catalog-equipment').textContent.includes(${JSON.stringify(equipmentPreset)})`
          ),
        'equipment preset saved'
      );
      await call('Page.navigate', { url: new URL(`/brew/${slug}/2`, origin).href });
      await until(ready, 'studio with catalog presets');
      await chooseEquipment('bean', preset);
      await click('#brew-draft-details .inspector-close');
      assert.equal(await selectedModel('bean'), preset);

      await call('Page.navigate', { url: new URL(`/timer/${slug}/2`, origin).href });
      await until(
        () =>
          evaluate(
            `!!document.querySelector('#timer-toggle') && !!document.querySelector('.phx-connected')`
          ),
        'real timer mounted'
      );
      await sleep(350);
      await click('#timer-toggle');
      await until(
        () => evaluate(`document.querySelector('#timer-toggle').textContent === 'Pause'`),
        'timer started'
      );
      await sleep(1250);
      await click('#timer-toggle');

      const paused = await evaluate(`document.querySelector('#timer-clock').textContent`);
      await sleep(1100);

      assert.equal(await evaluate(`document.querySelector('#timer-clock').textContent`), paused);

      await click('#timer-finish');
      await until(() => shot('#timer-log'), 'timer log form available');
      await evaluate(
        "[...document.querySelectorAll('.timer-markers button')].find(button => button.textContent.trim() === 'Mark surface clear').click()"
      );
      assert.ok(Number(await evaluate("document.querySelector('#log_surface_clear_s').value")) > 0);
      await evaluate(
        "[...document.querySelectorAll('.timer-markers button')].find(button => button.textContent.trim() === 'Capture beverage time').click()"
      );
      assert.ok(Number(await evaluate("document.querySelector('#log_beverage_at_s').value")) > 0);
      assert.equal(await evaluate("document.querySelector('#advanced-measurements').open"), false);
      await click('#advanced-measurements > summary');
      await fill('#log_beverage_g', '50');
      await fill('#log_tds_percent', '1.5');
      await fill('#log_tasting_notes', 'Disposable browser test');
      await fill('#log_actual_dose_g', '0.1');
      await click('#advanced-measurements > summary');
      await click('#timer-save');
      await until(
        () =>
          evaluate(
            `!document.querySelector('#timer-save').disabled && document.querySelector('#timer-log-status').textContent.includes('more than 100% extraction')`
          ),
        'impossible yield rejected'
      );
      assert.equal(await evaluate("document.querySelector('#advanced-measurements').open"), true);
      await fill('#log_actual_dose_g', '6');
      await fill('#log_actual_water_g', '70');
      await fill('#log_actual_temp_c', '87');
      await fill('#log_surface_clear_s', '110');
      await fill('#log_beverage_at_s', '113');
      await evaluate("document.querySelector('#measured-brew-details').open = true");
      await evaluate(
        "[...document.querySelectorAll('#measured-brew-details button')].find(button => button.textContent.trim() === 'Add measured pour').click()"
      );
      await fill('[data-measured-pour] label:nth-of-type(1) input', '0');
      await fill('[data-measured-pour] label:nth-of-type(2) input', '10');
      await fill('[data-measured-pour] label:nth-of-type(3) input', '70');
      await evaluate(`(() => {
        const input = document.querySelector('#measured-brew-details input[type=file]');
        const transfer = new DataTransfer();
        transfer.items.add(new File([${JSON.stringify('time_s,grams\n0,0\n10,70')}], 'sample.csv', {type:'text/csv'}));
        input.files = transfer.files;
        input.dispatchEvent(new Event('change', {bubbles:true}));
      })()`);
      await until(
        () =>
          evaluate(
            "document.querySelector('#measured-brew-details').textContent.includes('2 samples')"
          ),
        'measured trace imported'
      );
      if (process.env.BREW_TEST_RECOVERY === '1') {
        const timerUrl = new URL(`/timer/${slug}/2`, origin).href;
        const originalConnection = socket;
        const competingTab = await openBlankTab();
        const competingConnection = await connectPage(competingTab);
        socket = competingConnection;

        await openTimerTab(timerUrl);
        await click('#timer-toggle');
        await sleep(1100);
        await click('#timer-finish');
        await fill('#log_tasting_notes', 'Competing draft');
        socket = originalConnection;

        await evaluate(`(() => {
          const connection = window.liveSocket.getSocket().conn;
          const send = connection.send.bind(connection);
          let brewRef;

          connection.send = (data) => {
            if (typeof data === 'string') {
              const [, ref, , event, payload] = JSON.parse(data);

              if (event === 'event' && payload.event === 'log_brew') brewRef = ref;
            }

            return send(data);
          };

          const receive = connection.onmessage;
          if (typeof receive !== 'function') throw new Error('Missing Phoenix socket receive handler');

          connection.onmessage = (event) => {
            if (typeof event.data === 'string') {
              const [, ref, , name, payload] = JSON.parse(event.data);

              if (brewRef !== undefined && ref === brewRef && name === 'phx_reply' && payload.response?.diff?.r?.ok === true) {
                window.__dropBrewReply = true;
                return;
              }
            }

            receive.call(connection, event);
          };
        })()`);
        await click('#timer-save');
        await until(() => evaluate('window.__dropBrewReply === true'), 'drop committed brew reply');

        socket = competingConnection;
        await click('#timer-save');
        await until(
          () =>
            evaluate(
              "document.querySelector('#timer-log-status')?.textContent.includes('Another tab')"
            ),
          'competing tab cannot overwrite a durable attempt'
        );
        assert.equal(
          await evaluate("document.querySelector('#log_tasting_notes').value"),
          'Competing draft'
        );

        const replacement = await openBlankTab();
        await closeTab(competingTab);
        competingConnection.close();
        await closeTab(page);
        originalConnection.close();
        socket = await connectPage(replacement);
        await openTimerTab(timerUrl);

        await until(
          () =>
            evaluate(
              "document.querySelector('#timer-save')?.textContent?.trim() === 'Retry same log' && !!document.querySelector('.phx-connected')"
            ),
          'recover pending log in a new tab without auto-sending'
        );
        assert.equal(await evaluate("document.querySelector('#log_actual_dose_g').value"), '6');
        assert.match(
          await evaluate("document.querySelector('#timer-log-status').textContent"),
          /Recovered/
        );
      }

      await click('#timer-save');
      await until(
        () =>
          evaluate(
            `document.querySelector('#timer-log-status').textContent.includes('Saved actual brew')`
          ),
        'actual brew saved'
      );

      assert.match(
        await evaluate(`document.querySelector('#timer-log-status').textContent`),
        /12.50|12.5/
      );

      await click('#timer-reset');
      await until(
        () => evaluate("!document.querySelector('#timer-toggle').disabled"),
        'timer reset committed'
      );
      await click('#timer-toggle');
      await sleep(1100);
      await click('#timer-finish');
      await click('#advanced-measurements > summary');
      await fill('#log_beverage_g', '50');
      await fill('#log_tds_percent', '1.5');
      await click('#timer-save');
      await until(
        () =>
          evaluate(
            `document.querySelector('#timer-log-status').textContent.includes('Extraction yield unavailable')`
          ),
        'unknown actual dose leaves extraction yield unavailable'
      );
      await call('Page.navigate', { url: new URL(`/recipes/${slug}`, origin).href });
      await until(
        () =>
          evaluate(
            `document.querySelector('#recipe-brew-logs')?.textContent.includes('Disposable browser test')`
          ),
        'actual brew visible in exact-revision history'
      );
      const history = await evaluate("document.querySelector('#recipe-brew-logs').textContent");
      assert.match(history, /Actual water: 70 g/);
      assert.match(history, /Surface clear: 110 s/);
      assert.match(history, /2 samples/);
      if (process.env.BREW_TEST_RECOVERY === '1') {
        assert.equal(
          history.split('Disposable browser test').length - 1,
          1,
          'reconciled save appears once'
        );
        assert.ok(
          !history.includes('Competing draft'),
          'competing draft did not become an observation'
        );
      }
      // Server-rendered history text can appear before LiveView mounts the
      // comparison hooks. Require both interactive controls before clicking.
      const comparisonSummaries = `[...document.querySelectorAll('#recipe-brew-logs summary')].filter(summary => summary.textContent.trim() === 'Compare with simulation')`;
      try {
        await until(
          () =>
            evaluate(
              `${comparisonSummaries}.length === 2 && !!document.querySelector('.phx-connected')`
            ),
          'both recorded brew comparison controls mounted'
        );
        assert.equal(
          await evaluate(`(() => {
            const summaries = ${comparisonSummaries};
            summaries.forEach(summary => {
              if (!summary.closest('details').open) summary.click();
            });
            return summaries.filter(summary => summary.closest('details').open).length;
          })()`),
          2,
          'both comparison panels opened'
        );
        await until(
          () =>
            evaluate(
              `document.querySelectorAll('[data-brew-comparison-result], [data-brew-comparison-unavailable]').length === 2`
            ),
          'both recorded brew comparison outcomes'
        );
        assert.equal(
          await evaluate("document.querySelectorAll('[data-brew-comparison-result]').length"),
          1,
          await evaluate(
            "[...document.querySelectorAll('[data-brew-comparison-unavailable]')].map(result => result.textContent).join(' | ')"
          )
        );
      } catch (error) {
        const diagnostic = await evaluate(`(() => ({
          summaries: ${comparisonSummaries}.map(summary => ({ open: summary.closest('details').open })),
          resultCount: document.querySelectorAll('[data-brew-comparison-result]').length,
          unavailable: [...document.querySelectorAll('[data-brew-comparison-unavailable]')].map(result => result.textContent)
        }))()`);
        throw new Error(`Recorded comparison failed: ${JSON.stringify(diagnostic)}`, {
          cause: error
        });
      }
      assert.match(
        await evaluate("document.querySelector('[data-brew-comparison-result]').textContent"),
        /Observed beverage: 50.0 g/
      );
      assert.match(
        await evaluate("document.querySelector('[data-brew-comparison-result]').textContent"),
        /Modeled drained water/
      );
      assert.match(
        await evaluate("document.querySelector('[data-brew-comparison-unavailable]').textContent"),
        /Actual coffee dose/
      );
      await snapshot('brew-log-history');
    }

    // Delete and Restore must preserve the complete recipe, including real brews.
    await call('Page.navigate', { url: new URL(`/recipes?q=${slug}`, origin).href });
    await until(
      () =>
        evaluate(
          `!!document.querySelector('#recipe-${slug} [phx-click="trash-recipe"]') && !!document.querySelector('.phx-connected')`
        ),
      'recipe deletion available'
    );
    await click(`#recipe-${slug} [phx-click="trash-recipe"]`);
    await until(
      () => evaluate(`!document.querySelector('#recipe-${slug}')`),
      'recipe moved out of active library'
    );
    await call('Page.navigate', { url: new URL(`/recipes?trash=1&q=${slug}`, origin).href });
    await until(
      () =>
        evaluate(
          `!!document.querySelector('#recipe-${slug} [phx-click="restore-recipe"]') && !!document.querySelector('.phx-connected')`
        ),
      'trashed recipe available for recovery'
    );
    await until(() => evaluate("document.title === 'Trash · Coffee Lab'"), 'tab title: Trash');
    await click(`#recipe-${slug} [phx-click="restore-recipe"]`);
    await until(
      () => evaluate(`!document.querySelector('#recipe-${slug}')`),
      'recipe restored from Trash'
    );
    await call('Page.navigate', { url: new URL(`/recipes?q=${slug}`, origin).href });
    await until(
      () => evaluate(`!!document.querySelector('#recipe-${slug} a[href="/brew/${slug}/2"]')`),
      'restored recipe retains latest revision'
    );
    await call('Page.navigate', { url: new URL(`/brew/${slug}/2`, origin).href });
    await until(ready, 'restored studio loaded');
    await evaluate("document.querySelector('#brew-save-details').open = true");
    await fill('#brew_title', 'Saved using primary edit action');
    assert.equal(
      await evaluate("document.querySelector('#brew-save-revision').textContent.trim()"),
      'Save changes'
    );
    await snapshot('recipe-save-desktop');
    await size(390, 844, true);
    await snapshot('recipe-save-mobile');
    await size(1280, 850);
    await click('#brew-save-revision');
    await until(
      () =>
        evaluate(
          `document.querySelector('#brew-save-toast a')?.getAttribute('href') === '/recipes/${slug}?revision=3'`
        ),
      'primary Save changes appends a version to the original recipe'
    );

    await call('Page.navigate', { url: endpoint.href });
    await until(ready, 'baseline reloaded');
  } else {
    assert.equal(await evaluate(`document.querySelector('#brew-save-new').disabled`), true);
    assert.match(
      await evaluate(`document.querySelector('#brew-save-hint').textContent`),
      /Changes stay in this session/
    );

    if (process.env.BREW_TEST_PHASE5 === '1') {
      await call('Page.navigate', { url: new URL('/catalog', origin).href });
      await until(
        () => evaluate(`!!document.querySelector('#coffee-catalog')`),
        'read-only catalog'
      );

      assert.equal(await evaluate(`!!document.querySelector('#catalog-bean-form')`), false);

      await call('Page.navigate', { url: new URL('/timer', origin).href });
      await until(
        () =>
          evaluate(
            `!!document.querySelector('#timer-toggle') && !!document.querySelector('.phx-connected')`
          ),
        'reference timer connected'
      );
      await click('#timer-toggle');
      await until(
        () => evaluate(`document.querySelector('#timer-toggle').textContent === 'Pause'`),
        'reference timer runs'
      );
      await click('#timer-finish');
      assert.equal(await shot('#timer-log'), false, 'reference timer has no visible log form');

      assert.equal(await evaluate(`document.querySelector('#timer-save').disabled`), true);

      await call('Page.navigate', { url: endpoint.href });
      await until(ready, 'reference studio reloaded');
      await evaluate(`document.querySelector('#brew-model-settings').open=true`);
      await fill('[data-model-param="drain_conductance_g_s_per_cm"]', '0');
      await click('#brew-start');
      await until(() => shot('#brew-playback'), 'override applied');
      await click('#brew-play');
      await fill('#brew-timeline', await evaluate(`document.querySelector('#brew-timeline').max`));
      await until(
        () => evaluate(`document.querySelector('#brew-phase').textContent === 'Model time limit'`),
        'blocked-bed endpoint visible'
      );
      await click('#brew-reset');
      await click('#brew-model-reset');

      assert.equal(
        await evaluate(
          `document.querySelector('[data-model-param="drain_conductance_g_s_per_cm"]').value`
        ),
        ''
      );
    }
  }

  await fill('#brew_water_g', '120');
  await until(() => shot('#brew-error'), 'water mismatch explained before Start');

  assert.match(await evaluate(`document.querySelector('#brew-error').textContent`), /90 g.*120 g/);
  assert.equal(
    await evaluate(`document.querySelector('#brew-pour-details').open`),
    false,
    'avoids burying the warning under a drawer'
  );

  await click('#brew-start');

  assert.equal(await shot('#brew-error'), true);
  assert.equal(
    await evaluate(
      `(() => { const r=document.querySelector('#brew-error').getBoundingClientRect();return document.querySelector('#brew-error').contains(document.elementFromPoint(r.x+10,r.y+r.height/2)); })()`
    ),
    true,
    'warning visibly reachable'
  );

  await click('#brew-rescale-pours');

  assert.deepEqual(
    await evaluate(
      `Array.from(document.querySelectorAll('[data-pour="grams"]'), e=>e.valueAsNumber)`
    ),
    [24, 48, 48]
  );
  assert.equal(await shot('#brew-error'), false);

  await fill('#brew_water_g', '90');
  await click('#brew-rescale-pours');

  assert.deepEqual(
    await evaluate(
      `Array.from(document.querySelectorAll('[data-pour="grams"]'), e=>e.valueAsNumber)`
    ),
    [18, 36, 36]
  );
  assert.equal(await shot('#brew-error'), false);

  await evaluate("document.querySelector('#brew-pour-details').open=true");
  await until(
    () => evaluate("document.querySelector('#brew-pour-details').open"),
    'pour inspector open'
  );
  await click('#brew-add-pour');

  assert.equal(await evaluate(`document.querySelector('#brew-pour-list').children.length`), 4);

  await click('#brew-pour-list fieldset:last-child [data-remove-pour]');

  assert.equal(await evaluate(`document.querySelector('#brew-pour-list').children.length`), 3);

  await click('#brew-pour-details .inspector-close');
  await evaluate("document.querySelector('#brew-draft-details').open=true");
  await customEquipment('grinder', 'My test grinder');
  await click('#brew-draft-details .inspector-close');
  await evaluate("document.querySelector('#brew-pour-details').open=true");
  await click('#brew-pour-list fieldset:first-child .step-toggle');
  await fill('#brew-pour-list fieldset:first-child [data-pour="timing"]', 'rate');
  await fill('#brew-pour-list fieldset:first-child [data-pour="value"]', '4.5');
  assert.equal(
    await evaluate(
      "document.querySelector('#brew-pour-list fieldset:first-child [data-pour-calculated]').textContent"
    ),
    '4'
  );
  await click('#brew-pour-details .inspector-close');
  await click('#brew-start');
  await until(() => shot('#brew-playback'), 'model replay shown');

  assert.ok(
    await evaluate(`document.querySelector('.brew-dock').getBoundingClientRect().height <= 270`),
    'unexpanded replay dock preserves the brewing scene'
  );

  await click('#brew-play');
  await click('#brew-steps button:nth-child(2)');
  await until(
    () =>
      evaluate(
        `document.querySelector('#brew-time').value.startsWith('0:30 /') &&
          document.querySelector('#brew-poured').textContent === '18.0 g' &&
          document.querySelector('#brew-play').getAttribute('aria-label') === 'Resume replay'`
      ),
    'seek to second pour'
  );

  assert.match(
    await evaluate(`document.querySelector('#brew-assumptions').textContent`),
    /2 pours use an assumed 3 g\/s/
  );

  const pausedState = () =>
    evaluate(`[
    document.querySelector('#brew-time').value,
    ...['poured', 'pooled', 'retained', 'drained'].map(k => document.querySelector('#brew-'+k).textContent)
  ]`);
  const beforeViewSwitch = await pausedState();
  await click('[data-brew-view="2d"]');
  await until(() => shot('#brew-overhead-scene'), 'paused 2D replay');

  assert.deepEqual(await pausedState(), beforeViewSwitch);

  await snapshot('brew-desktop-2d-paused');
  await click('[data-brew-view="3d"]');
  await until(() => shot('#brew-scene'), 'paused 3D replay');

  assert.deepEqual(await pausedState(), beforeViewSwitch);

  // Measured comparisons never substitute planned values or mutate the draft.
  await evaluate(`document.querySelector('#brew-measured').open=true`);

  const measured = (name) => `[data-measured="${name}"]`;
  const compare = () => click('#brew-measured-form button[type="submit"]');
  const comparisonStatus = () =>
    evaluate(`document.querySelector('#brew-measured-status').textContent`);
  const comparisonResult = () =>
    evaluate(`document.querySelector('#brew-measured-result').textContent`);
  const measurementsBlank = () =>
    evaluate(
      `Array.from(document.querySelectorAll('#brew-measured-form input')).every(input => input.value === '')`
    );

  assert.ok(await measurementsBlank());

  await compare();

  assert.match(await comparisonStatus(), /Actual coffee dose/);

  await fill(measured('dose'), '7');
  await compare();

  assert.match(await comparisonStatus(), /Pour 1 start/);

  await fill(measured('start'), '0');
  await fill(measured('duration'), '20');
  await fill(measured('mass'), '80');
  await fill(measured('beverage'), '0');
  await fill(measured('beverage-at'), '30');
  await compare();

  assert.match(await comparisonResult(), /Measured water: 80 g \(planned: 90 g\)/);
  assert.match(await comparisonResult(), /modeled − observed \+[\d.,]+ g/);
  assert.match(await comparisonStatus(), /No recipe or model settings were changed/);
  assert.equal(await evaluate(`document.querySelector('#brew_water_g').value`), '90');
  assert.equal(await evaluate(`document.querySelector('#brew_coffee_g').value`), '6');

  await fill(measured('beverage'), '1');

  assert.equal(await comparisonResult(), '');
  assert.match(await comparisonStatus(), /Compare again/);

  await click('#brew-measured-clear');

  assert.ok(await measurementsBlank());

  await evaluate(`document.querySelector('#brew-measured').open=false`);

  await click('[data-brew-camera="overhead"]');

  assert.equal(
    await evaluate(
      `document.querySelector('[data-brew-camera="overhead"]').getAttribute('aria-pressed')`
    ),
    'true'
  );

  await sleep(1000);
  await snapshot('brew-desktop-overhead');
  await click('#brew-reset');

  assert.equal(await selectedModel('grinder'), 'My test grinder');

  await size(390, 844, true);
  await call('Page.navigate', { url: endpoint.href });
  await until(ready, 'mobile baseline loaded');

  assert.deepEqual(
    await evaluate(`(() => {
    const canvas = document.querySelector('#brew-scene').getBoundingClientRect();
    const dock = document.querySelector('.brew-dock').getBoundingClientRect();
    return [canvas.width, canvas.height, dock.left >= 0, dock.right <= innerWidth];
  })()`),
    [390, 844, true, true]
  );
  assert.ok(
    await evaluate(`document.querySelector('.brew-dock').getBoundingClientRect().height <= 290`),
    'portrait instrument dock remains compact'
  );

  await snapshot('brew-mobile-idle');
  await click('[data-brew-view="2d"]');
  await until(() => shot('#brew-overhead-scene'), 'portrait 2D view');
  await snapshot('brew-mobile-2d');
  await call('Page.navigate', { url: endpoint.href });
  await until(ready, 'remember lightweight view on reload');

  assert.equal(await shot('#brew-overhead-scene'), true);
  assert.equal(await shot('#brew-scene'), false);
  assert.deepEqual(
    await evaluate("window.__brewContextRequests.filter(([, type]) => type.startsWith('webgl'))"),
    [],
    '2D preference avoids creating a WebGL context'
  );

  await click('[data-brew-view="3d"]');
  await until(() => shot('#brew-scene'), 'return to 3D on mobile');

  await call('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-reduced-motion', value: 'reduce' }]
  });
  await until(() => shot('#brew-fallback'), 'fallback after reduced motion enabled');

  assert.equal(await shot('#brew-scene'), false);

  await click('#brew-start');
  await until(() => shot('#brew-playback'), 'accessible playback without WebGL');
  await click('#brew-play');
  await call('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }]
  });
  await until(() => shot('#brew-scene'), 'WebGL resumed');
  await evaluate(
    `document.querySelector('#brew-scene').dispatchEvent(new Event('webglcontextlost', {cancelable: true}))`
  );
  await until(() => shot('#brew-overhead-scene'), '2D fallback after synthetic context loss');

  assert.equal(await shot('#brew-scene'), false);
  assert.equal(await shot('#brew-fallback'), false);
  assert.deepEqual(errors, [], 'no application console errors');

  console.log(
    'Passed desktop and portrait 3D/2D, draft validation, shared playback, camera, preferences, and fallbacks.'
  );
} finally {
  socket?.close();
  await chrome.close();
}
