/** Verify the built standalone edition in isolated Chrome, without Phoenix. */
import assert from 'node:assert/strict';
import { assertLegalDocuments, assertSourceOffer } from './legal-navigation.mjs';
import { launchChrome } from './chrome-process.mjs';
import { createServer } from 'node:http';
import { readFile, writeFile } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const directory = resolve('assets/public-dist');
const mime = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2'
};

const server = createServer(async (request, response) => {
  const path = new URL(request.url, 'http://localhost').pathname;
  const file = path === '/' ? 'index.html' : path.slice(1);

  try {
    const data = await readFile(join(directory, file));
    response.writeHead(200, { 'Content-Type': mime[extname(file)] ?? 'application/octet-stream' });
    response.end(data);
  } catch {
    response.writeHead(404).end();
  }
});

await new Promise((done) => server.listen(0, '127.0.0.1', done));
const origin = `http://127.0.0.1:${server.address().port}`;
const chrome = await launchChrome({ softwareGL: true });

async function until(predicate, label) {
  const start = performance.now();

  while (performance.now() - start < 20_000) {
    if (await predicate()) return;
    await sleep(80);
  }

  throw new Error(`Timed out: ${label}`);
}

let socket;

try {
  const port = await chrome.waitForPort(20_000);

  const tabs = await fetch(`http://127.0.0.1:${port}/json/list`).then((result) => result.json());
  socket = new WebSocket(tabs.find((tab) => tab.type === 'page').webSocketDebuggerUrl);
  await new Promise((done, reject) => {
    socket.addEventListener('open', done, { once: true });
    socket.addEventListener('error', reject, { once: true });
  });

  const pending = new Map();
  const errors = [];
  const externalRequests = [];
  const motionNames = [];
  let callId = 0;

  socket.addEventListener('message', ({ data }) => {
    const message = JSON.parse(data);
    const entry = pending.get(message.id);

    if (entry) {
      pending.delete(message.id);
      clearTimeout(entry.timeout);
      if (message.error) entry.reject(new Error(message.error.message));
      else entry.done(message.result);
    }

    if (message.method === 'Runtime.exceptionThrown') {
      errors.push(
        message.params.exceptionDetails.exception?.description ??
          message.params.exceptionDetails.text
      );
    }

    if (message.method === 'Animation.animationStarted') {
      motionNames.push(message.params.animation.name);
    }

    if (message.method === 'Network.requestWillBeSent') {
      const request = message.params.request.url;
      if (/^https?:/.test(request) && !request.startsWith(origin + '/'))
        externalRequests.push(request);
    }
  });

  function call(method, params = {}) {
    return new Promise((done, reject) => {
      const id = ++callId;
      const timeout = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`Browser command timed out: ${method}`));
      }, 20_000);

      pending.set(id, { done, reject, timeout });
      socket.send(JSON.stringify({ id, method, params }));
    });
  }

  async function evaluate(expression, awaitPromise = false) {
    const result = await call('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise
    });

    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description);
    return result.result.value;
  }

  const click = (selector) =>
    evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
  const fill = (selector, value) =>
    evaluate(`(() => {
      const input = document.querySelector(${JSON.stringify(selector)});
      input.value = ${JSON.stringify(value)};
      input.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
  async function customBean(name) {
    const picker = '[data-equipment-picker="bean"]';
    await evaluate("document.querySelector('#brew-draft-details').open = true");
    await click(picker + ' [data-selected-model]');
    await click(picker + ' [data-picker-custom]');
    await until(() => loaded(picker + ' [data-custom-model]'), 'custom bean input');
    await fill(picker + ' [data-custom-model]', name);
    await click(picker + ' [data-apply-custom]');
    assert.equal(
      await evaluate(
        `document.querySelector('${picker} [data-selected-model]').dataset.selectedModel`
      ),
      name
    );
    await click('#brew-draft-details .inspector-close');
  }
  const readStored = (key) =>
    evaluate(
      `new Promise((resolve, reject) => {
    const opening = indexedDB.open('coffee-lab.public.lock.v1', 1);
    opening.onerror = () => reject(opening.error);
    opening.onsuccess = () => {
      const db = opening.result;
      const tx = db.transaction('writes', 'readonly');
      const request = tx.objectStore('writes').get('library');
      request.onsuccess = () => resolve(request.result?.[${JSON.stringify(key)}]);
      request.onerror = () => reject(request.error);
      tx.oncomplete = () => db.close();
    };
  })`,
      true
    );

  const ready = () => evaluate("!!document.querySelector('#brew-start:not([disabled])')");
  const loaded = (selector) => evaluate(`!!document.querySelector(${JSON.stringify(selector)})`);
  const screenshot = async (name) => {
    const folder = process.env.BREW_SCREENSHOT_DIR;
    if (!folder) return;
    const result = await call('Page.captureScreenshot', { format: 'png' });
    await writeFile(join(folder, name + '.png'), Buffer.from(result.data, 'base64'));
  };

  await call('Page.enable');
  await call('Runtime.enable');
  await call('Network.enable');
  await call('Animation.enable');
  await call('Emulation.setDeviceMetricsOverride', {
    width: 1280,
    height: 850,
    mobile: false,
    deviceScaleFactor: 1
  });
  await call('Page.navigate', { url: origin + '/#brew' });
  await until(ready, 'studio ready');
  await assertSourceOffer(evaluate, 'offline Studio');
  await until(() => evaluate('!!navigator.serviceWorker.controller'), 'offline worker active');

  assert.equal(
    await evaluate("document.querySelector('#brew-phase').textContent.trim()"),
    'V60 Daily'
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
  await click('a[href="#recipes"]');
  await until(
    () => evaluate('!!document.querySelector(".library-heading h1")'),
    'library while replay paused'
  );
  await click('.app-nav-tab[href="#brew"]');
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
  await click('a[href="#recipes"]');
  await until(
    () => evaluate('!!document.querySelector(".library-heading h1")'),
    'library before starting new recipe'
  );
  await click('.notebook-empty a[href="#brew?new=1"]');
  await until(ready, 'empty notebook creates a recipe without resuming replay');
  assert.equal(await evaluate("!!document.querySelector('#brew-playback')"), false);
  // Continue the existing smoke tests from the usual Studio route.
  await click('#brew-start');
  await until(() => loaded('#brew-play'), 'replay before header New recipe');
  await click('a[href="#recipes"]');
  await until(() => loaded('.notebook-empty'), 'empty library with suspended replay');
  await click('a[href="#brew?new=1"]:not(.notebook-empty a)');
  await until(ready, 'header New recipe starts with empty replay');
  assert.equal(await evaluate("!!document.querySelector('#brew-playback')"), false);
  await click('a[href="#recipes"]');
  await until(
    () => evaluate('!!document.querySelector(".library-heading h1")'),
    'library after new recipe'
  );
  await click('.app-nav-tab[href="#brew"]');
  await until(ready, 'normal studio after navigation checks');

  await click('#brew-real-timer');
  await until(() => loaded('#reference-brew-notice'), 'reference practice guidance');
  await assertSourceOffer(evaluate, 'offline Timer');
  assert.match(
    await evaluate("document.querySelector('#reference-brew-notice').textContent"),
    /Practice timer/
  );
  assert.equal(
    await evaluate("document.querySelector('#reference-brew-notice a').getAttribute('href')"),
    '#brew'
  );
  await click('#reference-brew-notice a');
  await until(ready, 'return to Studio for saving');
  await screenshot('public-desktop');
  await evaluate("document.querySelector('#brew-draft-details').open=true");
  await until(
    () => evaluate("document.querySelector('#brew-draft-details').open"),
    'equipment inspector'
  );
  await sleep(700);
  await screenshot('public-desktop-equipment');
  await click('#brew-draft-details .inspector-close');
  await until(
    () => evaluate("!document.querySelector('#brew-draft-details').open"),
    'inspector closed'
  );

  // Keep the scene visible on small screens. Covered editor controls must
  // not remain keyboard reachable while a compact inspector is open.
  async function keypress(key, code, virtualKey, modifiers = 0) {
    const params = { key, code, windowsVirtualKeyCode: virtualKey, modifiers };
    await call('Input.dispatchKeyEvent', { type: 'keyDown', ...params });
    await call('Input.dispatchKeyEvent', { type: 'keyUp', ...params });
  }

  for (const [width, height] of [
    [320, 568],
    [390, 844],
    [640, 400],
    [844, 390],
    [1280, 850]
  ]) {
    await call('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor: 1,
      mobile: width < 1000
    });
    const compact = width < 760 || height <= 500;
    const label = width + '×' + height;
    await assertSourceOffer(evaluate, label + ' Studio');
    const summary = '#brew-draft-details > summary';
    const panel = '#brew-draft-details .brew-inspector';
    await evaluate(`document.querySelector('${summary}').focus()`);
    await click(summary);
    await until(
      () => evaluate("document.querySelector('#brew-draft-details').open"),
      label + ' inspector'
    );

    assert.equal(
      await evaluate(`document.querySelector('${panel}').getAttribute('aria-modal')`),
      compact ? 'true' : null,
      label + ' modal mode'
    );
    if (compact) {
      assert.equal(
        await evaluate(`document.activeElement === document.querySelector('${panel}')`),
        true,
        label + ' initial focus'
      );
      assert.equal(
        await evaluate("!!document.querySelector('#brew-start').closest('[inert]')"),
        true
      );
      assert.equal(
        await evaluate("!!document.querySelector('.app-navigation').closest('[inert]')"),
        true
      );
      assert.ok(
        (await evaluate(`document.querySelector('${panel}').clientHeight`)) >=
          Math.min(height - 32, 240)
      );

      await keypress('Tab', 'Tab', 9);
      assert.equal(
        await evaluate("document.activeElement.classList.contains('inspector-close')"),
        true
      );
      await keypress('Tab', 'Tab', 9, 8);
      assert.equal(
        await evaluate(`document.querySelector('${panel}').contains(document.activeElement)`),
        true
      );
      await keypress('Tab', 'Tab', 9);
      assert.equal(
        await evaluate("document.activeElement.classList.contains('inspector-close')"),
        true
      );
    } else {
      assert.equal(
        await evaluate("!!document.querySelector('#brew-start').closest('[inert]')"),
        false
      );
      await evaluate(`document.querySelector('${panel} .inspector-close').focus()`);
    }

    await keypress('Escape', 'Escape', 27);
    await until(
      () => evaluate("!document.querySelector('#brew-draft-details').open"),
      label + ' Escape'
    );
    assert.equal(
      await evaluate(`document.activeElement === document.querySelector('${summary}')`),
      true
    );
    assert.equal(
      await evaluate("!!document.querySelector('#brew-start').closest('[inert]')"),
      false
    );
    const actionFits = await evaluate(`(() => {
      const button = document.querySelector('#brew-start');
      const range = document.createRange();
      range.selectNodeContents(button);
      const content = range.getBoundingClientRect();
      const bounds = button.getBoundingClientRect();
      return content.left >= bounds.left && content.right <= bounds.right
        && button.scrollWidth <= button.clientWidth + 1;
    })()`);
    assert.ok(actionFits, label + ' full action label visible');
    await screenshot(label + '-setup');

    await click('#brew-start');
    await until(() => loaded('#brew-playback'), label + ' replay');
    const visibleScene = await evaluate(`(() => {
      const dock = document.querySelector('.brew-dock').getBoundingClientRect();
      const nav = document.querySelector('.app-navigation').getBoundingClientRect();
      const controls = document.querySelector('.brew-view-controls').getBoundingClientRect();
      return dock.top - Math.max(nav.bottom, controls.bottom);
    })()`);
    assert.ok(visibleScene >= 130, label + ' visible scene: ' + visibleScene);
    if (compact) {
      const isVisible = (selector) =>
        evaluate(`document.querySelector('${selector}').getClientRects().length > 0`);
      assert.equal(await isVisible('#brew-model'), false);
      for (const selector of [
        '#brew-play',
        '#brew-reset',
        '#brew-expand-replay',
        '#brew-timeline'
      ]) {
        assert.ok(
          (await evaluate(
            `document.querySelector('${selector}').getBoundingClientRect().height`
          )) >= 44
        );
      }
      await click('#brew-expand-replay');
      assert.equal(await isVisible('#brew-model'), true);
      await click('#brew-expand-replay');
      assert.equal(await isVisible('#brew-model'), false);
    }
    assert.match(
      await evaluate("document.querySelector('#brew-target-drawdown').textContent"),
      /expected brew time/i
    );
    await screenshot(label + '-replay');
    await click('#brew-reset');
    await until(() => evaluate("!document.querySelector('#brew-playback')"), label + ' reset');
  }

  // Composite translucent card layers over the opaque inspector before
  // comparing text contrast, so notes on pour cards are checked too.
  function copyContrast(selector) {
    const panel = document.querySelector(selector);
    const rgb = (color) =>
      color
        .slice(color.indexOf('(') + 1, -1)
        .split(',')
        .map(Number);
    const luminance = (color) =>
      color
        .slice(0, 3)
        .map((channel) => {
          const s = channel / 255;
          return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
        })
        .reduce((sum, channel, index) => sum + channel * [0.2126, 0.7152, 0.0722][index], 0);

    return Array.from(
      panel.querySelectorAll(
        '.inspector-note, p:not(.inspector-meta), .brew-help:not(.inspector-meta), .inspector-copy'
      )
    ).every((item) => {
      const layers = [];
      for (let ancestor = item; ancestor; ancestor = ancestor.parentElement) {
        layers.unshift(rgb(getComputedStyle(ancestor).backgroundColor));
        if (ancestor === panel) break;
      }
      const background = layers.reduce(
        (color, layer) => {
          const alpha = layer[3] ?? 1;
          return color.map((channel, index) => channel * (1 - alpha) + layer[index] * alpha);
        },
        [0, 0, 0]
      );
      const foreground = rgb(getComputedStyle(item).color);
      const [low, high] = [luminance(background), luminance(foreground)].sort((a, b) => a - b);
      return (high + 0.05) / (low + 0.05) >= 4.5;
    });
  }

  // Capture each inspector in the two most constrained common layouts
  // and verify the shared focus/scroll boundary stays intact.
  for (const [width, height] of [
    [390, 844],
    [844, 390],
    [1280, 850]
  ]) {
    await call('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      mobile: width < 1000,
      deviceScaleFactor: 1
    });
    for (const [name, id] of [
      ['equipment', 'brew-draft-details'],
      ['templates', 'brew-templates'],
      ['pours', 'brew-pour-details'],
      ['model', 'brew-model-settings'],
      ['save', 'brew-save-details']
    ]) {
      const panel = '#' + id + ' .brew-inspector';
      await click('#' + id + ' > summary');
      await until(() => evaluate(`document.querySelector('#${id}').open`), name + ' inspector');
      assert.ok(
        await evaluate(
          `(() => { const e = document.querySelector('${panel}'); return e.scrollWidth <= e.clientWidth + 1; })()`
        ),
        name + ' inspector fits horizontally'
      );
      const roles = await evaluate(`(() => {
        const panel = document.querySelector('${panel}');
        const styleElement = item => {
          if (!item) return null;
          const computed = getComputedStyle(item);
          return { family: computed.fontFamily, size: parseFloat(computed.fontSize),
            weight: Number(computed.fontWeight), height: item.getBoundingClientRect().height,
            color: computed.color, lineHeight: parseFloat(computed.lineHeight),
            tracking: parseFloat(computed.letterSpacing) };
        };
        const style = selector => styleElement(panel.querySelector(selector));
        return {
          title: style('.inspector-heading h2'),
          label: style('.brew-field-label'),
          reading: style('input[type=number], .inspector-reading'),
          name: style('.inspector-value'),
          button: style('.inspector-close'),
          copy: style('.inspector-heading p, .brew-help:not(.inspector-meta, .inspector-note), .inspector-copy'),
          notes: Array.from(panel.querySelectorAll('.inspector-note'), styleElement),
          critical: Array.from(panel.querySelectorAll(
            'p:not(.inspector-meta, .inspector-note), .brew-help:not(.inspector-meta, .inspector-note), .inspector-copy:not(.inspector-note)'
          ), styleElement),
          unit: style('.inspector-unit'),
          meta: style('.inspector-meta'),
          caption: style('.inspector-label'),
          sections: Array.from(panel.querySelectorAll('h3:not(.inspector-value), .inspector-section-title'),
            item => {
              const computed = getComputedStyle(item);
              return { family: computed.fontFamily, size: parseFloat(computed.fontSize),
                weight: Number(computed.fontWeight) };
            })
        };
      })()`);
      assert.match(roles.title.family, /Geist/);
      assert.equal(roles.title.weight, 600);
      assert.ok(roles.title.size >= 21 && roles.title.size <= 22);
      for (const section of roles.sections) {
        assert.match(section.family, /Barlow Condensed/);
        assert.ok(section.size >= 16 && section.size <= 17);
        assert.equal(section.weight, 600);
      }
      assert.match(roles.button.family, /Geist/);
      assert.ok(roles.button.height >= 44);
      if (roles.label) {
        assert.match(roles.label.family, /Barlow Condensed/);
        assert.equal(roles.label.weight, 600);
        assert.ok(roles.label.size >= 16 && roles.label.size <= 17);
        assert.equal(roles.label.color, 'rgb(229, 229, 229)');
        assert.ok(Math.abs(roles.label.tracking / roles.label.size - 0.015) < 0.001);
      }
      if (roles.copy) {
        assert.match(roles.copy.family, /Geist/);
        assert.equal(roles.copy.weight, 400);
        assert.ok(roles.copy.size >= 13 && roles.copy.size <= 14);
        assert.equal(roles.copy.color, 'rgb(189, 189, 189)');
        assert.ok(Math.abs(roles.copy.lineHeight / roles.copy.size - 1.55) < 0.01);
      }
      for (const note of roles.notes) {
        assert.match(note.family, /Geist/);
        assert.equal(note.weight, 400);
        assert.ok(Math.abs(note.size - 12.8) < 0.05);
        assert.equal(note.color, 'rgb(189, 189, 189)');
        assert.ok(note.lineHeight / note.size >= 1.5 && note.lineHeight / note.size <= 1.56);
      }
      for (const instruction of roles.critical) {
        assert.match(instruction.family, /Geist/);
        assert.equal(instruction.weight, 400);
        assert.ok(instruction.size >= 13.4 - 0.05 && instruction.size <= 14);
        assert.equal(instruction.color, 'rgb(189, 189, 189)');
      }
      assert.ok(
        await evaluate(`(${copyContrast.toString()})('${panel}')`),
        name + ' note and instruction contrast meets WCAG AA'
      );
      if (roles.unit) {
        assert.match(roles.unit.family, /Geist/);
        assert.ok(roles.unit.size >= 12 && roles.unit.size <= 13);
        assert.equal(roles.unit.color, 'rgb(189, 189, 189)');
      }
      if (roles.meta) {
        assert.match(roles.meta.family, /Geist/);
        assert.equal(roles.meta.weight, 400);
        assert.ok(roles.meta.size >= 12 && roles.meta.size <= 13);
        assert.equal(roles.meta.color, 'rgb(165, 165, 165)');
      }
      if (roles.caption) {
        assert.match(roles.caption.family, /Barlow Condensed/);
        assert.equal(roles.caption.weight, 500);
      }
      if (roles.reading) {
        assert.match(roles.reading.family, /Barlow Condensed/);
        assert.ok(roles.reading.size >= 18 && roles.reading.size <= 20);
        assert.equal(roles.reading.weight, 500);
        assert.equal(roles.reading.color, 'rgb(243, 243, 243)');
      }
      if (roles.name) {
        assert.match(roles.name.family, /Geist/);
        assert.ok(roles.name.size >= 15 && roles.name.size <= 16);
      }

      assert.ok(
        await evaluate(`Array.from(document.querySelectorAll('${panel} button, ${panel} summary, ${panel} .brew-input'))
          .filter(item => item.getBoundingClientRect().height > 0).every(item => item.getBoundingClientRect().height >= 44)`),
        name + ' inspector controls keep 44px hit targets'
      );

      await screenshot(width + 'x' + height + '-' + name);
      if (name === 'templates') {
        assert.equal(
          await evaluate(
            "Array.from(document.querySelectorAll('[data-template] strong')).filter(e=>e.textContent.trim()==='V60 Daily').length"
          ),
          1
        );
      }
      if (name === 'pours') {
        const section = "document.querySelector('#brew_target_min').closest('.inspector-section')";
        assert.equal(
          await evaluate(`${section}.querySelector('h3').textContent`),
          'Expected brew time'
        );
        assert.match(
          await evaluate(`${section}.querySelector('.brew-help').textContent`),
          /From brew start until draining finishes/
        );
        assert.match(
          await evaluate(`${section}.querySelector('.brew-help').textContent`),
          /not a simulation input/
        );
        assert.match(
          await evaluate(`${section}.querySelector('.brew-help').textContent`),
          /Enter\s+both bounds.*leave both blank/
        );
      }
      if (name === 'model') {
        const flow = '[data-model-group="flow"]';
        assert.equal(await evaluate(`document.querySelector('${flow}').open`), false);
        await click(flow + ' > summary');
        assert.equal(await evaluate(`document.querySelector('${flow}').open`), true);
        assert.ok(
          await evaluate(
            `(() => { const e = document.querySelector('${panel}'); return e.scrollWidth <= e.clientWidth + 1; })()`
          ),
          'expanded model fits horizontally'
        );
        await screenshot(width + 'x' + height + '-model-expanded');
        await click(flow + ' > summary');

        const geometry = '[data-model-group="geometry"]';
        const area = '[data-model-param="effective_area_cm2"]';
        const source = '#brew-model-source-effective_area_cm2';
        const sourceText = () =>
          evaluate(`document.querySelector('${source}').textContent.trim().replace(/\\s+/g, ' ')`);
        await click(geometry + ' > summary');
        await evaluate(
          `document.querySelector('${geometry} > summary').scrollIntoView({block: 'start'})`
        );
        assert.equal(await evaluate(`document.querySelector('${area}').placeholder`), '36');
        assert.equal(await evaluate(`document.querySelector('${area}').value`), '');
        assert.equal(await sourceText(), 'Equipment assumption');
        assert.equal(
          await evaluate(
            `getComputedStyle(document.querySelector('${area}'), '::placeholder').color`
          ),
          'rgb(243, 243, 243)'
        );
        assert.ok(
          await evaluate(
            `(() => { const e = document.querySelector('${panel}'); return e.scrollWidth <= e.clientWidth + 1; })()`
          ),
          'expanded geometry fits horizontally'
        );
        assert.equal(
          await evaluate(
            `getComputedStyle(document.querySelector('${geometry} .inspector-note')).fontSize`
          ),
          '12.8px'
        );
        await screenshot(width + 'x' + height + '-model-geometry');

        await fill(area, '40');
        assert.equal(await sourceText(), 'Override');
        assert.equal(await evaluate(`document.querySelector('${area}').value`), '40');
        await fill(area, '0');
        assert.equal(await sourceText(), 'Override · Unavailable');
        await evaluate(
          `document.querySelector('${area}').closest('.model-field').querySelector('button').click()`
        );
        assert.equal(await sourceText(), 'Equipment assumption');
        assert.equal(await evaluate(`document.querySelector('${area}').placeholder`), '36');
        await click(geometry + ' > summary');
      }
      if (name === 'equipment') {
        const picker = '[data-equipment-picker="dripper"]';
        await click(picker + ' [data-selected-model]');
        await evaluate(
          `document.querySelector('${picker} [data-selected-model]').scrollIntoView({block: 'start'})`
        );
        assert.ok(
          await evaluate(
            `(() => { const e = document.querySelector('${panel}'); return e.scrollWidth <= e.clientWidth + 1; })()`
          ),
          'expanded gear picker fits horizontally'
        );
        await screenshot(width + 'x' + height + '-equipment-options');
        await click(picker + ' [data-selected-model]');
        if (width === 1280) {
          const filter = '[data-equipment-picker="filter"]';
          await click(filter + ' [data-selected-model]');
          await click(filter + ' [data-other-filters]');
          await click(filter + ' [data-model="Wave 155 paper"]');
          await until(() => loaded('.equipment-warning'), 'incompatible filter warning');
          assert.equal(
            await evaluate(
              "getComputedStyle(document.querySelector('.equipment-warning')).fontSize"
            ),
            '13.4px'
          );
          assert.ok(await evaluate(`(${copyContrast.toString()})('${panel}')`));
          await click(filter + ' [data-selected-model]');
          await click(filter + ' [data-picker-none]');
        }
      }
      if (name === 'pours') {
        const firstStep = '#brew-pour-list .pour-step:first-child .step-toggle';
        await click(firstStep);
        assert.ok(
          await evaluate(
            `(() => { const e = document.querySelector('${panel}'); return e.scrollWidth <= e.clientWidth + 1; })()`
          ),
          'expanded pour controls fit horizontally'
        );
        await screenshot(width + 'x' + height + '-pours-expanded');
        await click(firstStep);
      }
      if (name === 'save') {
        await click('#brew-save-advanced > summary');
        assert.ok(
          await evaluate(
            `(() => { const e = document.querySelector('${panel}'); return e.scrollWidth <= e.clientWidth + 1; })()`
          ),
          'advanced save controls fit horizontally'
        );
        await screenshot(width + 'x' + height + '-save-advanced');
        await click('#brew-save-advanced > summary');
      }
      await click('#' + id + ' .inspector-close');
      await until(() => evaluate(`!document.querySelector('#${id}').open`), name + ' closed');
    }
  }

  // Verify the repair is explicit, prioritizes active errors and fits in the
  // dock without disguising a different blocker as a water mismatch.
  for (const [width, height] of [
    [320, 568],
    [390, 844],
    [844, 390],
    [1280, 850]
  ]) {
    await call('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      mobile: width < 1000,
      deviceScaleFactor: 1
    });
    const label = width + 'x' + height;
    const firstPour = '#brew-pour-list .pour-step:first-child [data-pour="grams"]';
    const title = () =>
      evaluate(
        "document.querySelector('.brew-validation-title').textContent.trim().replace(/\\s+/g, ' ')"
      );
    const detail = () =>
      evaluate(
        "document.querySelector('.brew-validation-detail').textContent.trim().replace(/\\s+/g, ' ')"
      );
    const actionsHidden = () => evaluate("document.querySelector('#brew-water-actions').hidden");
    const alertHidden = () => evaluate("document.querySelector('#brew-validation').hidden");
    const amounts = () =>
      evaluate(
        "Array.from(document.querySelectorAll('[data-pour=grams]'), input => input.valueAsNumber)"
      );
    await screenshot(label + '-before-warning');

    const original = await amounts();
    await click('#brew-pour-details > summary');
    await fill(firstPour, String(original[0] - 25));
    await click('#brew-pour-details .inspector-close');

    assert.equal(await title(), '25 g short');
    assert.equal(await detail(), '225 g scheduled · 250 g target');
    assert.equal(await actionsHidden(), false);
    assert.equal(
      await evaluate("document.querySelector('#brew_water_g').getAttribute('aria-invalid')"),
      'true'
    );
    assert.equal(
      await evaluate("document.querySelector('#brew-error').getAttribute('role')"),
      'alert'
    );
    assert.match(
      await evaluate("document.querySelector('#brew-rescale-pours').textContent"),
      /Scale to 250\s+g/
    );
    await click('#brew-start');
    await until(() => evaluate("document.activeElement.id === 'brew-error'"), 'focus mismatch');

    const metrics = await evaluate(`(() => {
      const alert = document.querySelector('#brew-validation');
      const dock = document.querySelector('.brew-dock');
      const repair = document.querySelector('#brew-rescale-pours');
      const edit = document.querySelector('#brew-edit-pours');
      const bounds = alert.getBoundingClientRect();
      const dockBounds = dock.getBoundingClientRect();
      const fit = item => {
        const b = item.getBoundingClientRect();
        return b.height >= 44 && b.left >= bounds.left - 1 && b.right <= bounds.right + 1
          && b.bottom <= bounds.bottom + 1 && item.scrollWidth <= item.clientWidth + 1;
      };
      const channels = color => color.slice(color.indexOf('(') + 1, -1).split(',').map(Number);
      const lum = color => channels(color).slice(0,3).map(n => {
        const x = n / 255;
        return x <= .04045 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4;
      }).reduce((sum,n,i) => sum + n * [.2126,.7152,.0722][i], 0);
      const contrast = (a,b) => {
        const values = [lum(a),lum(b)].sort((x,y) => x-y);
        return (values[1]+.05)/(values[0]+.05);
      };
      const alertStyle = getComputedStyle(alert);
      const primary = getComputedStyle(repair);
      const secondary = getComputedStyle(edit);
      return {
        fits: bounds.left >= dockBounds.left && bounds.right <= dockBounds.right && fit(repair) && fit(edit),
        primaryContrast: contrast(primary.color, primary.backgroundColor),
        secondaryContrast: contrast(secondary.color, alertStyle.backgroundColor),
        headingContrast: contrast(getComputedStyle(document.querySelector('.brew-validation-title')).color, alertStyle.backgroundColor),
        textContrast: contrast(getComputedStyle(document.querySelector('.brew-validation-detail')).color, alertStyle.backgroundColor),
        primaryFill: primary.backgroundColor,
        secondaryFill: secondary.backgroundColor,
        primaryWeight: primary.fontWeight,
        labelHeight: repair.querySelector('.brew-validation-scale-label').getBoundingClientRect().height,
        amountWhitespace: getComputedStyle(repair.querySelector('.brew-validation-amount')).whiteSpace,
        secondaryWeight: secondary.fontWeight,
        rule: parseFloat(alertStyle.borderInlineStartWidth),
        enclosing: parseFloat(alertStyle.borderTopWidth) + parseFloat(alertStyle.borderRightWidth)
      };
    })()`);
    assert.ok(metrics.fits, label + ' alert and actions fit');
    for (const contrast of [
      metrics.primaryContrast,
      metrics.secondaryContrast,
      metrics.headingContrast,
      metrics.textContrast
    ]) {
      assert.ok(contrast >= 4.5, label + ' warning text contrast');
    }
    assert.notEqual(metrics.primaryFill, metrics.secondaryFill);
    assert.equal(metrics.primaryWeight, '600');
    if (width === 320) assert.ok(metrics.labelHeight <= 20, '320px scale label fits one line');
    assert.equal(metrics.amountWhitespace, 'nowrap');
    assert.equal(metrics.secondaryWeight, '500');
    assert.ok(metrics.rule > 0);
    assert.equal(metrics.enclosing, 0);
    await screenshot(label + '-warning-short');

    await click('#brew-edit-pours');
    await until(
      () =>
        evaluate(
          "document.querySelector('#brew-pour-details').open && document.activeElement.matches('[data-pour=grams]')"
        ),
      'edit pours focus'
    );
    await click('#brew-pour-details .inspector-close');
    assert.equal(await title(), '25 g short');
    assert.equal(await actionsHidden(), false);

    if (width === 1280) {
      await fill('#brew_coffee_g', '0');
      assert.equal(await title(), 'Check recipe');
      assert.equal(await actionsHidden(), true);
      await click('#brew-start');
      assert.match(await detail(), /Dose/);
      assert.equal(await actionsHidden(), true);
      await screenshot(label + '-warning-invalid');
      await fill('#brew_coffee_g', '15');
      assert.equal(await title(), '25 g short');

      await click('#brew-pour-details > summary');
      await fill('#brew-pour-list .pour-step:nth-child(2) [data-pour=start]', '0');
      await click('#brew-pour-details .inspector-close');
      assert.equal(await title(), 'Check recipe');
      assert.match(await detail(), /Pour 2 must start after pour 1/);
      assert.equal(await actionsHidden(), true);
      await click('#brew-pour-details > summary');
      await fill('#brew-pour-list .pour-step:nth-child(2) [data-pour=start]', '40');
      await click('#brew-pour-details .inspector-close');
      assert.equal(await title(), '25 g short');
    }

    await click('#brew-rescale-pours');
    assert.equal(
      (await amounts()).reduce((sum, n) => sum + Math.round(n * 1e6), 0),
      250e6
    );
    assert.equal(await alertHidden(), true);
    await fill('#brew_water_g', '225');
    assert.equal(await title(), '25 g over target');
    assert.equal(await detail(), '250 g scheduled · 225 g target');
    await screenshot(label + '-warning-over');

    await click('#brew-rescale-pours');
    assert.equal(
      (await amounts()).reduce((sum, n) => sum + Math.round(n * 1e6), 0),
      225e6
    );
    assert.equal(await alertHidden(), true);

    // Restore the actual reference recipe independently of scaling round-off.
    await fill('#brew_water_g', '250');
    await click('#brew-pour-details > summary');
    for (const [index, value] of original.entries()) {
      await fill(
        `#brew-pour-list .pour-step:nth-child(${index + 1}) [data-pour=grams]`,
        String(value)
      );
    }
    await click('#brew-pour-details .inspector-close');
    assert.equal(await alertHidden(), true);
    if (width === 1280) {
      await fill('#brew_water_g', '250.000001');
      assert.equal(await title(), '0.000001 g short');
      await fill('#brew_water_g', '249.999999');
      assert.equal(await title(), '0.000001 g over target');
      await fill('#brew_water_g', '0.5');
      assert.equal(await title(), '249.5 g over target');
      assert.equal(await actionsHidden(), false);
      assert.equal(await loaded('#brew-rescale-pours'), false);
      assert.equal(
        await evaluate(
          "document.querySelector('#brew-edit-pours').classList.contains('brew-validation-primary')"
        ),
        true
      );
      assert.match(
        await evaluate("document.querySelector('#brew-error').textContent"),
        /Automatic scaling is unavailable/
      );
      await click('#brew-edit-pours');
      await until(
        () => evaluate("document.querySelector('#brew-pour-details').open"),
        'manual edit when scaling unavailable'
      );
      await click('#brew-pour-details .inspector-close');
      await fill('#brew_water_g', '250');
      assert.equal(await alertHidden(), true);
    }
  }

  await fill('#brew_title', 'Unsaved title');
  await click('a[href="#recipes"]');
  await until(() => loaded('#brew-leave-dialog[open]'), 'leave decision');
  assert.equal(await evaluate('location.hash'), '#brew');
  await click('#brew-leave-stay');
  assert.equal(await evaluate("document.querySelector('#brew_title').value"), 'Unsaved title');
  await click('a[href="#recipes"]');
  await until(() => loaded('#brew-leave-dialog[open]'), 'leave decision again');
  await click('#brew-leave-discard');
  await until(() => motionNames.includes('route-fade-in'), 'crossfade animation');
  await until(() => loaded('.library-heading h1'), 'recipe route entered');
  await assertSourceOffer(evaluate, 'offline Recipes');

  // A rapid sequence should commit the latest route, not a queued snapshot.
  await evaluate("location.hash = '#timer'; location.hash = '#brew'");
  await until(ready, 'latest route committed');

  await call('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-reduced-motion', value: 'reduce' }]
  });
  await until(
    () => evaluate("matchMedia('(prefers-reduced-motion: reduce)').matches"),
    'reduced motion preference'
  );
  await click('a[href="#recipes"]');
  await until(() => loaded('.library-heading h1'), 'reduced motion navigation');
  assert.equal(
    await evaluate("document.documentElement.matches(':active-view-transition')"),
    false
  );
  await click('a[href="#brew"]');
  await until(ready, 'reduced motion return to studio');
  await assertSourceOffer(evaluate, 'offline Studio without transition');
  await call('Emulation.setEmulatedMedia', { features: [] });

  // Back/Forward must respect editor state, and Stay restores the address bar.
  await fill('#brew_title', 'History draft');
  await evaluate('history.back()');
  await until(() => loaded('#brew-leave-dialog[open]'), 'history decision');
  await until(() => evaluate("location.hash === '#brew'"), 'history position restored');
  await click('#brew-leave-stay');
  assert.equal(await evaluate("document.querySelector('#brew_title').value"), 'History draft');
  await evaluate('history.back()');
  await until(() => loaded('#brew-leave-dialog[open]'), 'second history decision');
  await until(() => evaluate("location.hash === '#brew'"), 'history restored again');
  await click('#brew-leave-discard');
  await until(() => loaded('.library-heading h1'), 'back navigation committed');
  assert.equal(await evaluate('location.hash'), '#recipes');
  await evaluate('history.forward()');
  await until(ready, 'forward navigation committed');
  assert.equal(await evaluate("document.querySelector('#brew_title').value"), 'V60 Daily');

  // Reload uses the browser decision, preserving the draft when cancelled.
  await fill('#brew_title', 'Reload draft');
  let nativePrompt = '';
  let allowReload = false;
  const unloadDecision = ({ data }) => {
    const message = JSON.parse(data);
    if (message.method !== 'Page.javascriptDialogOpening') return;
    nativePrompt = message.params.type;
    void call('Page.handleJavaScriptDialog', { accept: allowReload });
  };
  socket.addEventListener('message', unloadDecision);
  try {
    // Grant the isolated document real user activation (required for beforeunload).
    await call('Runtime.evaluate', { expression: 'document.body.click()', userGesture: true });
    await call('Page.reload');
    await until(() => nativePrompt === 'beforeunload', 'native reload confirmation');
    assert.equal(await evaluate("document.querySelector('#brew_title').value"), 'Reload draft');
    nativePrompt = '';
    allowReload = true;
    await call('Page.reload');
    await until(() => nativePrompt === 'beforeunload', 'accepted reload confirmation');
    await until(
      () => evaluate("document.querySelector('#brew_title')?.value === 'V60 Daily'"),
      'confirmed reload discarded draft'
    );
  } finally {
    socket.removeEventListener('message', unloadDecision);
  }

  // New recipe save-and-leave uses the ID explicitly entered in the save panel.
  await customBean('Guard browser test');
  await evaluate("document.querySelector('#brew-save-details').open=true");
  await evaluate("document.querySelector('#brew-save-advanced').open = true");
  await fill('#brew-new-slug', 'offline-test');
  await click('#brew-real-timer');
  await until(() => loaded('#brew-leave-dialog[open]'), 'save before timer');
  assert.equal(await evaluate("document.querySelector('#brew-leave-slug').value"), 'offline-test');
  await click('#brew-leave-save');
  await until(
    () =>
      evaluate(
        "location.hash === '#timer/offline-test/1' && !!document.querySelector('#timer-toggle')"
      ),
    'guard saved and opened exact revision timer'
  );
  assert.match(
    await evaluate("document.querySelector('.library-heading').textContent"),
    /saved revision 1/
  );
  await click('a[href="#recipes"]');
  await until(
    () =>
      evaluate(
        "document.querySelector('.library-heading h1')?.textContent === 'Recipes' && !!document.querySelector('.recipe-card h2')"
      ),
    'saved recipe in library'
  );
  // A duplicate ID must fail without losing the draft or leaving.
  await click('a[href="#brew"]');
  await until(ready, 'open reference draft');
  await fill('#brew_title', 'Conflicting draft');
  await click('#brew-real-timer');
  await until(() => loaded('#brew-leave-dialog[open]'), 'duplicate save decision');
  await fill('#brew-leave-slug', 'offline-test');
  await click('#brew-leave-save');
  await until(() => loaded('#brew-leave-error'), 'save failure remains in modal');
  assert.equal(await evaluate("document.querySelector('#brew_title').value"), 'Conflicting draft');
  assert.equal(await evaluate('location.hash'), '#brew');
  await click('#brew-leave-stay');
  assert.equal(await evaluate("document.querySelector('#brew_title').value"), 'Conflicting draft');
  await click('a[href="#recipes"]');
  await until(() => loaded('#brew-leave-dialog[open]'), 'return to existing recipe');
  await click('#brew-leave-discard');
  await until(() => loaded('.library-card h2'), 'library reopened');
  await click('a[href="#brew/offline-test/1"]');
  await until(ready, 'saved revision loaded');
  assert.equal(await evaluate('location.hash'), '#brew/offline-test/1');

  // Direct Studio-to-Studio hash navigation replaces the keyed editor.
  // A new replay position must win over any previous suspended replay.
  for (const seconds of [47, 19]) {
    await click('#brew-start');
    await until(() => loaded('#brew-play'), 'saved revision replay');
    await click('#brew-play');
    const playbackFields =
      "['#brew-time', '#brew-poured', '#brew-drained'].map(id => document.querySelector(id).textContent)";

    // Establish the expected sample from a different displayed second.
    await fill('#brew-timeline', '0');
    await until(
      () => evaluate("document.querySelector('#brew-time')?.textContent.startsWith('0:00 /')"),
      'seek saved revision to start'
    );
    await fill('#brew-timeline', seconds);
    await until(
      () =>
        evaluate(`document.querySelector('#brew-time')?.textContent.startsWith('0:${seconds} /')`),
      'seek saved revision before direct navigation'
    );
    const playback = await evaluate(playbackFields);

    if (seconds === 19) {
      await until(
        () =>
          evaluate(
            "!document.querySelector('#brew-scene').hidden || !document.querySelector('#brew-overhead-scene').hidden"
          ),
        'asynchronous renderer active for exact seek'
      );
      // A fractional seek can change drained water without changing the
      // whole-second time label. Returning to the exact second must update
      // the displayed sample before a replacement editor can take it over.
      await fill('#brew-timeline', 19.9);
      await until(async () => {
        const fractional = await evaluate(playbackFields);
        return fractional[0] === playback[0] && fractional[2] !== playback[2];
      }, 'fractional seek within the same displayed second');

      const exact = await evaluate(
        `(async () => {
        const timeline = document.querySelector('#brew-timeline');
        timeline.value = '19';
        timeline.dispatchEvent(new Event('input', { bubbles: true }));
        // Flush the UI state without waiting for the next animation frame.
        await Promise.resolve();
        return ${playbackFields};
      })()`,
        true
      );
      assert.deepEqual(exact, playback, 'seek immediately publishes its exact modeled sample');
    }
    await evaluate(`document.querySelector('#brew-studio').dataset.departing = 'true';
      location.hash = '#brew';`);
    await until(
      () =>
        evaluate(
          "location.hash === '#brew' && !document.querySelector('#brew-studio[data-departing]') && !!document.querySelector('#brew-play')"
        ),
      'replacement Studio restored saved replay'
    );
    await until(
      () =>
        evaluate(
          "document.querySelector('#brew-play')?.getAttribute('aria-label') === 'Resume replay'"
        ),
      'direct navigation pauses replay'
    );
    assert.deepEqual(
      await evaluate(
        "['#brew-time', '#brew-poured', '#brew-drained'].map(id => document.querySelector(id).textContent)"
      ),
      playback
    );
    assert.match(
      await evaluate("document.querySelector('#brew-real-timer').href"),
      /#timer\/offline-test\/1$/
    );

    await evaluate(`document.querySelector('#brew-studio').dataset.departing = 'true';
      location.hash = '#brew/offline-test/1';`);
    await until(
      () =>
        evaluate(
          "location.hash === '#brew/offline-test/1' && !document.querySelector('#brew-studio[data-departing]') && !!document.querySelector('#brew-start:not([disabled])')"
        ),
      'explicit recipe replaces Studio with fresh setup'
    );
    assert.equal(await evaluate("!!document.querySelector('#brew-playback')"), false);
  }

  // Disable the actual HTTP server and network before a full page reload.
  server.close();
  server.closeAllConnections();
  await call('Network.emulateNetworkConditions', {
    offline: true,
    latency: 0,
    downloadThroughput: 0,
    uploadThroughput: 0
  });
  await call('Page.reload');
  await until(ready, 'cached studio reload with server offline');
  await assertLegalDocuments((path) =>
    evaluate(
      `fetch(${JSON.stringify(path)}).then(response => {
      if (!response.ok) throw new Error('Legal document unavailable offline');
      return response.text();
    })`,
      true
    )
  );

  // Each edition uses the same semantic font roles. The precision profile
  // changes secondary labels and readouts without changing primary titles.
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
    'precision font loaded offline'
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
  assert.match(
    await evaluate("getComputedStyle(document.querySelector('.brew-measure-value')).fontFamily"),
    /Barlow Condensed/
  );
  await evaluate('delete document.documentElement.dataset.coffeeTheme');

  await customBean('Offline revision update');
  await click('#brew-real-timer');
  await until(() => loaded('#brew-leave-dialog[open]'), 'offline update decision');
  await click('#brew-leave-save');
  await until(
    () =>
      evaluate(
        "location.hash === '#timer/offline-test/2' && !!document.querySelector('#timer-toggle')"
      ),
    'offline revision saved and timer updated'
  );
  assert.match(
    await evaluate("document.querySelector('.library-heading').textContent"),
    /saved revision 2/
  );
  await click('a[href="#recipes"]');
  await until(
    () =>
      evaluate(
        "document.querySelector('.library-heading h1')?.textContent === 'Recipes' && !!document.querySelector('.recipe-card h2')"
      ),
    'offline library'
  );
  assert.equal(
    await evaluate("document.querySelector('.library-card h2').textContent"),
    'V60 Daily'
  );
  assert.equal(JSON.parse(await readStored('coffee-lab.public.recipes.v1')).recipes.length, 2);

  await call('Emulation.setDeviceMetricsOverride', {
    width: 390,
    height: 844,
    mobile: true,
    deviceScaleFactor: 1
  });
  await screenshot('public-library-mobile');
  await click('a[href="#brew/offline-test/2"]');
  await until(ready, 'open saved offline recipe');
  await sleep(500);
  await screenshot('public-mobile-studio');
  await evaluate("document.querySelector('#brew-draft-details').open=true");
  await sleep(700);
  await screenshot('public-mobile-equipment');
  await click('#brew-draft-details .inspector-close');
  await until(
    () => evaluate("!document.querySelector('#brew-draft-details').open"),
    'mobile inspector closed'
  );
  await click('[data-brew-view="2d"]');
  await click('#brew-start');
  await until(() => loaded('#brew-playback'), 'offline simulation');
  await screenshot('public-simulation-mobile');
  await click('a[href="#timer/offline-test/2"]');
  await until(() => loaded('#timer-toggle'), 'offline real timer');
  await screenshot('public-timer-mobile');
  await click('#timer-toggle');
  await sleep(1200);
  await click('#timer-finish');
  await until(
    () => evaluate("document.querySelector('#timer-cue').textContent === 'Brew finished'"),
    'timer finished'
  );
  assert.equal(await evaluate("document.querySelector('#advanced-measurements').open"), false);
  await screenshot('public-quick-log-mobile');
  await evaluate(
    "[...document.querySelectorAll('.timer-markers button')].find(button => button.textContent.trim() === 'Mark surface clear').click()"
  );
  assert.ok(Number(await evaluate("document.querySelector('#log_surface_clear_s').value")) > 0);
  await click('#advanced-measurements > summary');
  await fill('#log_surface_clear_s', '95');
  await fill('#log_beverage_at_s', '100');
  await fill('#log_actual_dose_g', '-1');
  await click('#advanced-measurements > summary');
  await click('#timer-save');
  assert.equal(await evaluate("document.querySelector('#advanced-measurements').open"), true);
  await fill('#log_actual_dose_g', '10');
  await fill('#log_actual_water_g', '50');
  await fill('#log_beverage_g', '36');
  await fill('#log_tasting_notes', 'Synthetic offline brew');
  await evaluate("document.querySelector('#measured-brew-details').open = true");
  await evaluate(`(() => {
    const input = document.querySelector('#measured-brew-details input[type=file]');
    const transfer = new DataTransfer();
    transfer.items.add(new File([${JSON.stringify('time_s,grams\n0,-0.1\n1,20')}], 'test-scale.csv', {type:'text/csv'}));
    input.files = transfer.files;
    input.dispatchEvent(new Event('change', {bubbles:true}));
  })()`);
  await until(
    () =>
      evaluate(
        "document.querySelector('#measured-brew-details').textContent.includes('2 samples')"
      ),
    'scale import'
  );
  await evaluate(
    "[...document.querySelectorAll('#measured-brew-details button')].find(button => button.textContent.trim() === 'Add measured pour').click()"
  );
  await until(() => loaded('[data-measured-pour]'), 'new measured pour');
  await evaluate("document.querySelector('#measured-brew-details').open = false");
  assert.equal(await evaluate("document.querySelector('#timer-save').disabled"), true);
  assert.match(
    await evaluate("document.querySelector('#timer-log-status').textContent"),
    /Complete every measured pour/
  );
  await evaluate("document.querySelector('#measured-brew-details').open = true");
  await fill('[data-measured-pour] label:nth-of-type(1) input', '0');
  // Each input belongs to a separate label; use their positions rather than generated IDs.
  await fill('[data-measured-pour] label:nth-of-type(2) input', '1');
  await fill('[data-measured-pour] label:nth-of-type(3) input', '50');
  await click('#timer-save');
  await until(
    () =>
      evaluate(
        "document.querySelector('#timer-log-status').textContent.includes('Saved actual brew')"
      ),
    'offline observation saved'
  );
  const journalRaw = await readStored('coffee-lab.public.brews.v1');
  const journal = JSON.parse(journalRaw);
  assert.equal(journal.brews.length, 1);
  assert.equal(journal.brews[0].recipe.revision, 2);
  assert.equal(journal.brews[0].observation.measured_pours[0].grams, 50);
  assert.equal(journal.brews[0].observation.scale_trace.samples.length, 2);
  assert.equal(journal.brews[0].observation.tds_percent, null);
  await call('Page.reload');
  await until(() => loaded('#timer-toggle'), 'offline timer reload');
  assert.equal(await readStored('coffee-lab.public.brews.v1'), journalRaw);

  await click('a[href="#recipes"]');
  await until(
    () =>
      evaluate(
        "[...document.querySelectorAll('button')].some(button=>button.textContent.trim()==='Delete recipe')"
      ),
    'offline recipe listing'
  );

  await until(
    () =>
      evaluate(
        "document.querySelector('#local-brew-journal').textContent.includes('Synthetic offline brew')"
      ),
    'offline journal entry'
  );
  await evaluate(
    "[...document.querySelectorAll('#local-brew-journal summary')].find(summary => summary.textContent.trim() === 'Compare with simulation').click()"
  );
  await until(
    () => evaluate("!!document.querySelector('[data-brew-comparison-result]')"),
    'offline recorded brew comparison'
  );
  assert.match(
    await evaluate("document.querySelector('[data-brew-comparison-result]').textContent"),
    /Observed beverage: 36.0 g/
  );
  assert.match(
    await evaluate("document.querySelector('[data-brew-comparison-result]').textContent"),
    /Modeled drained water/
  );
  assert.match(
    await evaluate("document.querySelector('.last-actual-brew').textContent"),
    /Revision 2.*Synthetic offline brew/s
  );
  await click('.last-actual-brew a[href="#timer/offline-test/2"]');
  await until(() => loaded('#timer-toggle'), 'repeat the original brewed revision');
  assert.equal(await readStored('coffee-lab.public.brews.v1'), journalRaw);

  await click('a[href="#recipes"]');
  await until(() => loaded('.last-actual-brew'), 'return to last actual brew');
  await click('a[href="#brew/offline-test/2/experiment"]');
  await until(() => loaded('#brew-experiment'), 'open the one-change draft');

  // The inline experiment dock can share inspector typography, but must not
  // be treated as an open side panel. Verify real drawn 2D pixels rather than
  // the canvas element's dimensions (which remain full width even if clipped).
  const overheadCentered = (expectedWidth) =>
    evaluate(`(() => {
      const canvas = document.querySelector('#brew-overhead-scene');
      if (!canvas || canvas.hidden || canvas.width !== ${expectedWidth}) return false;
      const context = canvas.getContext('2d');
      const {width, height} = canvas;
      const {data} = context.getImageData(0, 0, width, height);
      let left = width, right = 0;
      for (let y = 0; y < height; y += 4) {
        for (let x = 0; x < width; x += 4) {
          if (data[(y * width + x) * 4 + 3] < 180) continue;
          left = Math.min(left, x);
          right = Math.max(right, x);
        }
      }
      const center = (left + right) / 2;
      return right - left > 80 && Math.abs(center - width / 2) < width * 0.09;
    })()`);

  await click('[data-brew-view="2d"]');
  for (const [width, height] of [
    [1280, 850],
    [1024, 768]
  ]) {
    await call('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      mobile: false,
      deviceScaleFactor: 1
    });
    await until(
      () => overheadCentered(width),
      `experiment overhead centered at ${width} × ${height}`
    );
    await screenshot(`public-experiment-2d-${width}`);
  }
  await click('[data-brew-view="3d"]');
  await until(
    () => evaluate("!document.querySelector('#brew-scene').hidden"),
    'experiment 3D shares the desktop scene'
  );
  await screenshot('public-experiment-3d-1024');
  await call('Emulation.setDeviceMetricsOverride', {
    width: 1280,
    height: 850,
    mobile: false,
    deviceScaleFactor: 1
  });
  await until(
    () => evaluate("document.querySelector('#brew-scene').getBoundingClientRect().width === 1280"),
    'desktop experiment resized in 3D'
  );
  await screenshot('public-experiment-3d-1280');

  await click('[data-brew-view="2d"]');
  await call('Emulation.setDeviceMetricsOverride', {
    width: 390,
    height: 844,
    mobile: true,
    deviceScaleFactor: 1
  });
  await until(() => overheadCentered(390), 'experiment returns to centered mobile overhead');
  const previousTemp = await evaluate(
    'Number(document.querySelector(\'[aria-label="Temperature (°C)"]\').value)'
  );
  await fill('[aria-label="Temperature (°C)"]', String(previousTemp - 1));
  await until(
    () =>
      evaluate(
        "document.querySelector('#brew-experiment').textContent.includes('Ready to save one change')"
      ),
    'show the one brewing parameter diff'
  );
  assert.match(
    await evaluate("document.querySelector('.experiment-changes').textContent"),
    new RegExp(`Water temperature.*${previousTemp} °C → ${previousTemp - 1} °C`, 's')
  );
  assert.equal(JSON.parse(await readStored('coffee-lab.public.recipes.v1')).recipes.length, 2);
  await click('a[href="#recipes"]');
  await until(() => loaded('#brew-leave-dialog[open]'), 'protect the experimental draft');
  await click('#brew-leave-discard');
  await until(() => loaded('#local-brew-journal'), 'return without saving the experiment');
  assert.equal(await readStored('coffee-lab.public.brews.v1'), journalRaw);
  await evaluate(`(() => {
    const input = document.querySelector('#journal-import');
    const transfer = new DataTransfer();
    transfer.items.add(new File([${JSON.stringify(journalRaw)}], 'test-journal.json', {type:'application/json'}));
    input.files = transfer.files;
    input.dispatchEvent(new Event('change', {bubbles:true}));
  })()`);
  await until(
    () =>
      evaluate(
        "document.querySelector('#local-brew-journal').textContent.includes('Imported 0 brew observation(s).')"
      ),
    'journal duplicate import'
  );
  const recipeKey = 'coffee-lab.public.recipes.v1';
  const activeLibrary = await readStored(recipeKey);
  const activeRecipes = JSON.parse(activeLibrary).recipes;
  const legacyBackup = JSON.stringify({ version: 1, recipes: activeRecipes });
  await evaluate(
    "[...document.querySelectorAll('button')].find(button=>button.textContent.trim()==='Delete recipe').click()"
  );
  await until(
    () =>
      evaluate(
        "[...document.querySelectorAll('button')].some(button=>button.textContent.trim()==='Move to Trash')"
      ),
    'delete confirmation'
  );
  await evaluate(
    "[...document.querySelectorAll('button')].find(button=>button.textContent.trim()==='Move to Trash').click()"
  );
  await until(() => evaluate("!document.querySelector('.recipe-card')"), 'offline deletion');
  assert.equal(await readStored('coffee-lab.public.brews.v1'), journalRaw);
  assert.match(
    await evaluate("document.querySelector('#local-brew-journal').textContent"),
    /Synthetic offline brew/
  );
  await evaluate(
    "[...document.querySelectorAll('#local-brew-journal button')].find(button => button.textContent.trim() === 'Remove brew').click()"
  );
  await evaluate(
    "[...document.querySelectorAll('#local-brew-journal button')].find(button => button.textContent.trim() === 'Confirm remove brew').click()"
  );
  await until(
    async () => JSON.parse(await readStored('coffee-lab.public.brews.v1')).brews.length === 0,
    'explicit journal removal'
  );
  await evaluate(`(() => {
    const input = document.querySelector('#journal-import');
    const transfer = new DataTransfer();
    transfer.items.add(new File([${JSON.stringify(journalRaw)}], 'test-journal.json', {type:'application/json'}));
    input.files = transfer.files;
    input.dispatchEvent(new Event('change', {bubbles:true}));
  })()`);
  await until(
    () =>
      evaluate(
        "document.querySelector('#local-brew-journal').textContent.includes('Imported 1 brew observation(s).')"
      ),
    'restore independent journal snapshot'
  );
  assert.equal(await readStored('coffee-lab.public.brews.v1'), journalRaw);
  assert.deepEqual(JSON.parse(await readStored(recipeKey)).recipes, activeRecipes);
  assert.deepEqual(JSON.parse(await readStored(recipeKey)).trashed_slugs, ['offline-test']);

  // Reimport a legacy active backup while offline. The existing deleted
  // recipe remains in Trash and cannot be opened directly in the timer.
  await evaluate(`(() => {
    const input = document.querySelector('.public-import input');
    const transfer = new DataTransfer();
    transfer.items.add(new File([${JSON.stringify(legacyBackup)}], 'legacy.json', {type:'application/json'}));
    input.files = transfer.files;
    input.dispatchEvent(new Event('change', {bubbles:true}));
  })()`);
  await until(
    () => evaluate("document.body.textContent.includes('Imported 0 recipe revision(s).')"),
    'legacy backup imported'
  );
  assert.equal(await evaluate("!!document.querySelector('.recipe-card')"), false);
  await evaluate("location.hash = '#timer/offline-test/2'");
  await until(
    () => evaluate("document.querySelector('.library-heading h1')?.textContent === 'Recipes'"),
    'trashed timer unavailable'
  );
  await click('a[href="#trash"]');
  await until(
    () => evaluate("document.querySelector('.library-heading h1')?.textContent === 'Trash'"),
    'offline Trash'
  );
  assert.equal(
    await evaluate("document.querySelector('.recipe-card h2')?.textContent"),
    'V60 Daily'
  );
  assert.equal(
    await evaluate('!!document.querySelector(\'a[href="#brew/offline-test/2"]\')'),
    false
  );
  await evaluate(
    "[...document.querySelectorAll('button')].find(button=>button.textContent.trim()==='Restore').click()"
  );
  await until(
    () => evaluate("document.body.textContent.includes('Recipe restored.')"),
    'offline restoration'
  );
  await click('a[href="#recipes"]');
  await until(() => loaded('a[href="#brew/offline-test/2"]'), 'restored recipe library');
  assert.equal(
    await evaluate('document.querySelector(\'a[href="#brew/offline-test/1"]\') !== null'),
    true
  );
  assert.equal(await readStored('coffee-lab.public.brews.v1'), journalRaw);
  // Test the new human-readable Save flow with no manually entered ID.
  await click('a[href="#brew"]');
  await until(ready, 'reference after deletion');
  await evaluate("document.querySelector('#brew-save-details').open = true");
  await fill('#brew_title', 'Café Test');
  assert.equal(await evaluate("document.querySelector('#brew-new-slug').value"), '');
  // Programmatic click does not focus the control like keyboard activation.
  // Exercise the drawer's focus-restoration contract from a focused Save button.
  assert.equal(
    await evaluate(`(() => {
      const save = document.querySelector('#brew-save-new');
      save.focus();
      const focused = document.activeElement === save;
      save.click();
      return focused;
    })()`),
    true,
    'save initiated from a focused drawer control'
  );
  await until(
    () =>
      evaluate("document.querySelector('#brew-save-toast')?.textContent.includes('Revision 1')"),
    'automatic recipe identity saved offline'
  );
  const stored = JSON.parse(await readStored(recipeKey)).recipes.find(
    (recipe) => recipe.title === 'Café Test'
  );
  assert.equal(stored.title, 'Café Test');
  assert.match(stored.recipe_slug, /^cafe-test-[a-z0-9]+$/);
  assert.ok(stored.recipe_slug.length <= 80);

  // Confirmed save closes the drawer, restores focus, and shows the toast.
  assert.equal(await evaluate("document.querySelector('#brew-save-details').open"), false);
  assert.equal(await evaluate('document.activeElement.id'), 'brew-save-summary');
  assert.equal(
    await evaluate("document.querySelector('#brew-save-toast a').getAttribute('href')"),
    '#recipes'
  );
  // Incomplete drawdown text must count as an unsaved change.
  await click('#brew-pour-details > summary');
  await fill('#brew_target_min', '2');
  await click('#brew-pour-details .inspector-close');
  await click('a[href="#recipes"]');
  await until(() => loaded('#brew-leave-dialog[open]'), 'incomplete timing draft protection');
  await click('#brew-leave-discard');
  await until(() => loaded('.library-heading h1'), 'discard invalid drawdown');
  // A real save appends only the intended planned change. The previous
  // revision, measured journal, and Repeat target all remain untouched.
  const beforeExperiment = JSON.parse(await readStored(recipeKey)).recipes;
  const originalExperiment = beforeExperiment.find(
    (recipe) => recipe.recipe_slug === 'offline-test' && recipe.revision === 2
  );
  await click('a[href="#brew/offline-test/2/experiment"]');
  await until(() => loaded('#brew-experiment'), 'open current revision experiment');
  await evaluate("document.querySelector('#brew-save-details').open = true");
  await click('#brew-save-revision');
  await until(
    () =>
      evaluate(
        "document.querySelector('#brew-save-status').textContent.includes('Change one brewing parameter')"
      ),
    'reject unchanged experiment'
  );
  assert.equal(await evaluate("document.querySelector('#brew-save-details').open"), true);
  assert.equal(await evaluate("!!document.querySelector('#brew-save-toast')"), false);
  assert.deepEqual(JSON.parse(await readStored(recipeKey)).recipes, beforeExperiment);
  await click('#brew-save-details .inspector-close');
  await fill('[aria-label="Temperature (°C)"]', String(originalExperiment.temp_c - 1));
  await evaluate("document.querySelector('#brew-save-details').open = true");
  await click('#brew-save-revision');
  await until(() => evaluate("location.hash === '#brew/offline-test/3'"), 'save exact experiment');
  const afterExperiment = JSON.parse(await readStored(recipeKey)).recipes;
  assert.deepEqual(afterExperiment, [
    ...beforeExperiment,
    { ...originalExperiment, revision: 3, temp_c: originalExperiment.temp_c - 1 }
  ]);
  assert.equal(await readStored('coffee-lab.public.brews.v1'), journalRaw);

  await click('a[href="#recipes"]');
  await until(
    () => loaded('.last-actual-brew a[href="#timer/offline-test/2"]'),
    'still repeat revision 2'
  );
  await click('a[href="#brew/offline-test/2/experiment"]');
  await until(() => loaded('#brew-experiment'), 'historical experiment');
  assert.match(
    await evaluate("document.querySelector('#brew-experiment').textContent"),
    /A newer revision exists/
  );
  await fill('[aria-label="Temperature (°C)"]', String(originalExperiment.temp_c + 1));
  await evaluate("document.querySelector('#brew-save-details').open = true");
  assert.equal(await evaluate("document.querySelector('#brew-save-revision').hidden"), true);
  await click('#brew-save-new');
  await until(
    () =>
      evaluate("document.querySelector('#brew-save-toast')?.textContent.includes('Revision 1')"),
    'save historical experiment as a copy'
  );
  const withCopy = JSON.parse(await readStored(recipeKey)).recipes;
  const copied = withCopy.at(-1);
  assert.notEqual(copied.recipe_slug, originalExperiment.recipe_slug);
  assert.deepEqual(withCopy, [
    ...afterExperiment,
    {
      ...originalExperiment,
      revision: 1,
      recipe_slug: copied.recipe_slug,
      temp_c: originalExperiment.temp_c + 1
    }
  ]);
  assert.equal(await readStored('coffee-lab.public.brews.v1'), journalRaw);

  // A quick log should never manufacture missing observations.
  await click('a[href="#recipes"]');
  await until(() => loaded('a[href="#timer/offline-test/2"]'), 'repeat recipe available');
  await click('a[href="#timer/offline-test/2"]');
  await until(() => loaded('#timer-toggle'), 'quick timer');
  await click('#timer-reset');
  await until(() => evaluate("!document.querySelector('#timer-toggle').disabled"), 'new brew');
  await click('#timer-toggle');
  await sleep(1100);
  await click('#timer-finish');
  assert.equal(await evaluate("document.querySelector('#advanced-measurements').open"), false);
  await fill('#log_tasting_notes', 'Synthetic quick log');
  await evaluate(`(() => {
    const rating = document.querySelector('#log_rating');
    rating.value = '4';
    rating.dispatchEvent(new Event('input', {bubbles:true}));
  })()`);
  await click('#timer-save');
  await until(
    () =>
      evaluate(
        "document.querySelector('#timer-log-status').textContent.includes('Saved actual brew')"
      ),
    'quick log saved'
  );
  const quickJournal = JSON.parse(await readStored('coffee-lab.public.brews.v1'));
  const quick = quickJournal.brews.find(
    (brew) => brew.observation.tasting_notes === 'Synthetic quick log'
  );
  assert.equal(quick.observation.rating, '4');
  for (const field of [
    'actual_dose_g',
    'actual_water_g',
    'actual_temp_c',
    'surface_clear_s',
    'beverage_g',
    'beverage_at_s',
    'tds_percent',
    'measured_pours',
    'scale_trace'
  ])
    assert.equal(quick.observation[field], null);

  assert.deepEqual(externalRequests, []);
  assert.deepEqual(errors, []);

  console.log(
    'Public PWA: online first visit, offline reload, local revisions, simulation, timer, experiments, Trash, backup import and restoration verified.'
  );
} finally {
  socket?.close();
  server.close();
  server.closeAllConnections();
  await chrome.close();
}
