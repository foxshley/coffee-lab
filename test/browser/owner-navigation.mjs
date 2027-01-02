import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';

const viewports = [
  [320, 740, true],
  [360, 800, true],
  [390, 844, true],
  [412, 915, true],
  [640, 400, true],
  [844, 390, true],
  [1280, 850, false]
];

async function press(call, { x, y }, mobile) {
  if (mobile) {
    await call('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    await call('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  } else {
    for (const type of ['mousePressed', 'mouseReleased']) {
      await call('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
    }
  }
}

/**
 * Exercise the actual server Studio component's owner header in local CI
 * without reaching an external identity provider. The OIDC integration test
 * separately verifies that an authenticated response supplies this flag.
 */
export async function assertOwnerNavigation({ call, evaluate, until, size, url, nativeLogout }) {
  const { identifier } = await call('Page.addScriptToEvaluateOnNewDocument', {
    source: `
      // Phoenix may patch the initial HTML before mounting the Studio hook.
      // Supply the same dataset flag when the real hook reads its bootstrap.
      const dataset = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'dataset');
      Object.defineProperty(HTMLElement.prototype, 'dataset', {
        ...dataset,
        get() {
          const values = dataset.get.call(this);
          if (this.id === 'brew-studio') values.ownerSignOut = 'true';
          return values;
        }
      });

      // The packaged local-mode fixture has no OIDC controls in its root
      // layout. Add the same stable native form that the OIDC root renders.
      const observer = new MutationObserver(addOwnerForm);
      observer.observe(document, { childList: true, subtree: true });
      function addOwnerForm() {
        if (!document.body) return;
        observer.disconnect();
        const form = document.createElement('form');
        form.id = 'owner-sign-out-form';
        form.method = 'post';
        form.action = '/auth/logout';
        form.hidden = true;
        document.body.prepend(form);
      }
    `
  });

  try {
    await call('Page.navigate', { url });
    await until(
      () => evaluate("!!document.querySelector('.app-nav-utilities button[type=submit]')"),
      'owner header mounted'
    );
    await until(() => evaluate("document.fonts.status === 'loaded'"), 'owner header fonts');
    assert.ok(
      await evaluate(`(() => {
        const form = document.querySelector('#owner-sign-out-form');
        const button = document.querySelector('.app-account-panel button');
        return form.parentElement === document.body && button.form === form && !form.closest('#brew-studio');
      })()`),
      'logout form survives Studio hook destruction'
    );

    for (const [width, height, mobile] of viewports) {
      await size(width, height, mobile);
      await call('Emulation.setTouchEmulationEnabled', { enabled: mobile });
      await until(
        () => evaluate(`innerWidth === ${width} && innerHeight === ${height}`),
        `owner viewport ${width}×${height}`
      );
      await sleep(80);

      const layout = await evaluate(`(() => {
        const query = selector => document.querySelector(selector);
        const bounds = selector => query(selector).getBoundingClientRect();
        const groups = ['.app-nav-brand', '.app-nav-tabs', '.app-nav-utilities', '.brew-view-controls'].map(bounds);
        const overlaps = (a, b) =>
          Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 &&
          Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1;

        const offscreen = [...document.querySelectorAll(
          '.app-navigation :is(a, button, select, summary)'
        )].filter(element => element.getClientRects().length).filter(element => {
          const r = element.getBoundingClientRect();
          const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
          return r.left < -1 || r.right > innerWidth + 1 || r.top < -1 ||
            r.bottom > innerHeight + 1 || !element.contains(hit);
        }).map(element => element.textContent.trim());

        const trigger = bounds('.app-utility-menu summary');
        return {
          overlap: groups.some((a, i) => groups.slice(i + 1).some(b => overlaps(a, b))),
          offscreen,
          sceneHeight: bounds('.brew-dock').top - bounds('.app-navigation').bottom,
          menu: { x: trigger.left + trigger.width / 2, y: trigger.top + trigger.height / 2 },
          triggerSize: [trigger.width, trigger.height],
          logoOnly: !query('.app-nav-brand').querySelector('a, details, form, button'),
          menuClosed: !query('.app-utility-menu').open
        };
      })()`);

      const label = `${width}×${height} owner header`;
      assert.equal(layout.overlap, false, label + ' groups do not overlap');
      assert.deepEqual(layout.offscreen, [], label + ' visible controls receive pointer input');
      assert.ok(layout.sceneHeight > 0, label + ' header leaves room for the scene');
      assert.ok(layout.logoOnly, label + ' wordmark is isolated');
      assert.ok(layout.menuClosed, label + ' app menu is closed by default');
      assert.ok(
        layout.triggerSize.every((dimension) => dimension >= 44),
        label + ' touch target'
      );
      await press(call, layout.menu, mobile);
      await until(
        () => evaluate("document.querySelector('.app-utility-menu').open"),
        label + ' app menu opens'
      );
      const items = await evaluate(`(() => {
        return [...document.querySelector('.app-utility-panel').children].map(element => {
          if (element.tagName === 'HR') return 'divider';
          return element.textContent.trim();
        });
      })()`);
      assert.deepEqual(
        items,
        ['Account', 'divider', 'About', 'divider', 'Sign out'],
        label + ' app menu order'
      );
      assert.ok(
        await evaluate(`(() => {
        const panel = document.querySelector('.app-utility-panel');
        const items = [...panel.querySelectorAll('a,button')];
        return items.every(element => {
          const r = element.getBoundingClientRect();
          return r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight &&
            element.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
        });
      })()`),
        label + ' menu actions receive pointer input'
      );
      assert.equal(
        await evaluate("document.querySelector('.app-utility-panel a').getAttribute('href')"),
        '/account',
        label + ' Account destination'
      );

      const signOut = await evaluate(`(() => {
        const button = document.querySelector('.app-account-panel button');
        const r = button.getBoundingClientRect();
        const x = r.left + r.width / 2;
        const y = r.top + r.height / 2;

        return { x, y, hit: button.contains(document.elementFromPoint(x, y)) };
      })()`);
      assert.ok(signOut.hit, label + ' menu is above camera and navigation controls');

      // Capture a real native form submission, without sending a logout to
      // the local fixture server. The browser hit-test exercises stacking.
      await evaluate(`(() => {
        window.__ownerSignOut = null;
        document.addEventListener('submit', event => {
          event.preventDefault();
          window.__ownerSignOut = [new URL(event.target.action).pathname, event.target.method];
        }, { capture: true, once: true });
      })()`);

      await press(call, signOut, mobile);

      await until(() => evaluate('window.__ownerSignOut !== null'), label + ' sign-out activation');
      assert.deepEqual(await evaluate('window.__ownerSignOut'), ['/auth/logout', 'post'], label);
      await evaluate("document.querySelector('.app-utility-menu summary').focus()");
      await call('Input.dispatchKeyEvent', {
        type: 'keyDown',
        key: 'Escape',
        code: 'Escape',
        windowsVirtualKeyCode: 27
      });
      await call('Input.dispatchKeyEvent', {
        type: 'keyUp',
        key: 'Escape',
        code: 'Escape',
        windowsVirtualKeyCode: 27
      });
      assert.equal(
        await evaluate("document.querySelector('.app-utility-menu').open"),
        false,
        label + ' Escape closes menu'
      );
    }

    async function pressSelector(selector) {
      const point = await evaluate(`(() => {
        const { left, top, width, height } = document.querySelector('${selector}').getBoundingClientRect();
        return { x: left + width / 2, y: top + height / 2 };
      })()`);
      await press(call, point, false);
    }

    async function openSignOut() {
      if (!(await evaluate("document.querySelector('.app-utility-menu').open"))) {
        await pressSelector('.app-utility-menu summary');
      }
      await until(
        () => evaluate("document.querySelector('.app-utility-menu').open"),
        'sign-out menu open'
      );
    }

    // Do not cancel submit here. A real POST must survive LiveView's unload,
    // including destruction of the Studio's Svelte subtree.
    await openSignOut();
    const expectedPost = [{ method: 'POST', origin: new URL(url).origin }];
    assert.deepEqual(
      await nativeLogout(() => pressSelector('.app-account-panel button')),
      expectedPost,
      'clean Studio completes one native POST'
    );

    await call('Page.navigate', { url });
    await until(
      () =>
        evaluate("!!document.querySelector('#brew_coffee_g') && window.liveSocket.isConnected()"),
      'editable Studio loaded'
    );
    await evaluate(`(() => {
      const field = document.querySelector('#brew_coffee_g');
      field.value = String(Number(field.value) + 1);
      field.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);

    await openSignOut();
    await pressSelector('.app-account-panel button');
    await until(
      () => evaluate("document.querySelector('#brew-leave-dialog')?.open"),
      'unsaved draft guard opens'
    );
    await pressSelector('#brew-leave-stay');
    await until(
      () =>
        evaluate(
          "!document.querySelector('#brew-leave-dialog') && window.liveSocket.isConnected()"
        ),
      'Stay retains connected Studio without submitting'
    );

    await openSignOut();
    await pressSelector('.app-account-panel button');
    await until(
      () => evaluate("document.querySelector('#brew-leave-dialog')?.open"),
      'unsaved draft guard reopens'
    );
    assert.deepEqual(
      await nativeLogout(() => pressSelector('#brew-leave-discard')),
      expectedPost,
      'Discard completes one native POST'
    );
  } finally {
    await call('Page.removeScriptToEvaluateOnNewDocument', { identifier });
    await call('Emulation.setTouchEmulationEnabled', { enabled: false });
    await size(1280, 850);
  }
}
