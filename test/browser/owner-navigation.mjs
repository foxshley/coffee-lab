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
export async function assertOwnerNavigation({ call, evaluate, until, size, url }) {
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
    `
  });

  try {
    await call('Page.navigate', { url });
    await until(
      () => evaluate("!!document.querySelector('.app-nav-utilities button[type=submit]')"),
      'owner header mounted'
    );
    await until(() => evaluate("document.fonts.status === 'loaded'"), 'owner header fonts');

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

        const account = query('.app-account-menu summary');
        const r = account.getBoundingClientRect();
        return {
          overlap: groups.some((a, i) => groups.slice(i + 1).some(b => overlaps(a, b))),
          offscreen,
          sceneHeight: bounds('.brew-dock').top - bounds('.app-navigation').bottom,
          account: { x: r.left + r.width / 2, y: r.top + r.height / 2 },
          logoOnly: !query('.app-nav-brand').querySelector('a, details, form, button'),
          menuClosed: !query('.app-account-menu').open
        };
      })()`);

      const label = `${width}×${height} owner header`;
      assert.equal(layout.overlap, false, label + ' groups do not overlap');
      assert.deepEqual(layout.offscreen, [], label + ' visible controls receive pointer input');
      assert.ok(layout.sceneHeight > 0, label + ' header leaves room for the scene');
      assert.ok(layout.logoOnly, label + ' wordmark is isolated');
      assert.ok(layout.menuClosed, label + ' account is closed by default');
      await press(call, layout.account, mobile);
      await until(
        () => evaluate("document.querySelector('.app-account-menu').open"),
        label + ' Account opens'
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
      await evaluate("document.querySelector('.app-account-menu summary').focus()");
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
        await evaluate("document.querySelector('.app-account-menu').open"),
        false,
        label + ' Escape closes menu'
      );
    }
  } finally {
    await call('Page.removeScriptToEvaluateOnNewDocument', { identifier });
    await call('Emulation.setTouchEmulationEnabled', { enabled: false });
    await size(1280, 850);
  }
}
