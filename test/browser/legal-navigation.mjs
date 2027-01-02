import assert from 'node:assert/strict';

/** A labeled disclosure exposes the same-origin source offer without leaving the workspace. */
export async function assertSourceOffer(evaluate, label) {
  const offer = await evaluate(`(() => {
    const menu = document.querySelector('.app-navigation .app-utility-menu');
    const trigger = menu?.querySelector('summary');
    const link = menu?.querySelector('.app-about-link');
    if (!trigger || !link) return null;
    const triggerBounds = trigger.getBoundingClientRect();
    const triggerHit = document.elementFromPoint(
      triggerBounds.left + triggerBounds.width / 2,
      triggerBounds.top + triggerBounds.height / 2
    );
    const triggerVisible =
      triggerBounds.height >= 44 && triggerBounds.width >= 44 &&
      triggerBounds.left >= 0 && triggerBounds.right <= innerWidth &&
      triggerBounds.top >= 0 && triggerBounds.bottom <= innerHeight;
    const closedByDefault = !menu.open && !link.getClientRects().length;
    trigger.click();
    link.focus();
    const bounds = link.getBoundingClientRect();
    const hit = document.elementFromPoint(
      bounds.left + bounds.width / 2,
      bounds.top + bounds.height / 2
    );

    const result = {
      directSourceLinks: menu.querySelectorAll('[href="/legal/index.html"]').length,
      keyboardFocusable: trigger.tabIndex >= 0 && link.tabIndex >= 0 && document.activeElement === link,
      title: link.title,
      triggerLabel: trigger.getAttribute('aria-label'),
      triggerVisible,
      closedByDefault,
      triggerUnobstructed: document.documentElement.matches(':active-view-transition')
        ? null : trigger.contains(triggerHit),
      href: link.getAttribute('href'),
      target: link.target,
      rel: link.relList.contains('noopener'),
      accessibleName: link.getAttribute('aria-label'),
      text: link.textContent.trim(),
      fits: bounds.left >= 0 && bounds.right <= innerWidth && bounds.top >= 0
        && bounds.bottom <= innerHeight && bounds.height >= 24 && bounds.width >= 24,
      interactive: getComputedStyle(link).pointerEvents === 'auto' && !link.closest('[inert]'),
      // The route transition overlay can intercept every hit test in headless Chrome.
      // Test the actual hit target whenever this overlay is absent.
      unobstructed: document.documentElement.matches(':active-view-transition')
        ? null : hit === link || link.contains(hit)
    };
    trigger.focus();
    trigger.click();
    return result;
  })()`);

  assert.ok(offer, label + ' source offer present');
  const { unobstructed, triggerUnobstructed, ...attributes } = offer;
  assert.deepEqual(
    attributes,
    {
      directSourceLinks: 0,
      keyboardFocusable: true,
      title: 'Source code and license',
      triggerLabel: 'App menu',
      triggerVisible: true,
      closedByDefault: true,
      href: '/legal/about.html',
      target: '_blank',
      rel: true,
      accessibleName: 'About (source code and license, opens in a new tab)',
      text: 'About',
      fits: true,
      interactive: true
    },
    label + ' source offer'
  );
  if (triggerUnobstructed !== null) assert.ok(triggerUnobstructed, label + ' app menu trigger');
  if (unobstructed !== null) assert.ok(unobstructed, label + ' source offer click target');
  if (label.startsWith('offline')) {
    assert.equal(
      await evaluate(
        'document.querySelector(\'.app-utility-panel [href="/account"]\') === null && ' +
          'document.querySelector(\'.app-utility-panel [form="owner-sign-out-form"]\') === null && ' +
          "document.querySelector('#owner-sign-out-form') === null"
      ),
      true,
      label + ' no owner controls'
    );
  }
}

/** Verify the deployed documents, not just the link in the navigation. */
export async function assertLegalDocuments(fetchText, includeServer = false) {
  const [page, about, license, notices, inventory] = await Promise.all(
    [
      '/legal/index.html',
      '/legal/about.html',
      '/legal/LICENSE.txt',
      '/legal/THIRD_PARTY_NOTICES.txt',
      '/legal/notices/INDEX.txt'
    ].map(fetchText)
  );

  assert.match(about, /About Coffee Lab/);
  assert.match(about, /Version [0-9]/);
  assert.match(about, /href="index.html"/);
  assert.match(page, /Source code &amp; license/);
  assert.match(page, /Coffee Lab · Version [0-9]/);
  assert.match(page, /href="LICENSE.txt"/);
  assert.match(page, /href="THIRD_PARTY_NOTICES.txt"/);
  assert.match(license, /GNU AFFERO GENERAL PUBLIC LICENSE/);
  assert.match(notices, /Third-party notices/);
  assert.match(inventory, /npm three /);
  assert.match(inventory, /SIL OFL 1.1/);

  if (includeServer) {
    assert.match(inventory, /Hex anubis_mcp 2.2.0: LGPL-3.0/);
    assert.match(inventory, /Vendored topbar 3.0.0/);
  }

  const expected =
    process.env.COFFEE_LAB_SOURCE_URL ||
    (process.env.GITHUB_REPOSITORY === 'foxshley/coffee-lab' && process.env.GITHUB_SHA
      ? 'https://github.com/foxshley/coffee-lab/tree/' + process.env.GITHUB_SHA
      : null);
  if (expected) {
    assert.ok(page.includes(expected), 'source URL identifies this build');
    assert.ok(about.includes(expected), 'About links directly to the corresponding source');
  }
  assert.match(about, /Source code &amp; license/);
}
