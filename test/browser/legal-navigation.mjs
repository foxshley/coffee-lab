import assert from 'node:assert/strict';

/** The source offer is a visible, same-origin link that preserves the current workspace. */
export async function assertSourceOffer(evaluate, label) {
  const offer = await evaluate(`(() => {
    const link = document.querySelector('.app-navigation .app-source-link');
    if (!link) return null;
    const bounds = link.getBoundingClientRect();
    const hit = document.elementFromPoint(
      bounds.left + bounds.width / 2,
      bounds.top + bounds.height / 2
    );

    return {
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
  })()`);

  assert.ok(offer, label + ' source offer present');
  const { unobstructed, ...attributes } = offer;
  assert.deepEqual(
    attributes,
    {
      href: '/legal/index.html',
      target: '_blank',
      rel: true,
      accessibleName: 'Source & license (opens in a new tab)',
      text: 'Source & license',
      fits: true,
      interactive: true
    },
    label + ' source offer'
  );
  if (unobstructed !== null) assert.ok(unobstructed, label + ' source offer click target');
}

/** Verify the deployed documents, not just the link in the navigation. */
export async function assertLegalDocuments(fetchText, includeServer = false) {
  const [page, license, notices, inventory] = await Promise.all(
    [
      '/legal/index.html',
      '/legal/LICENSE.txt',
      '/legal/THIRD_PARTY_NOTICES.txt',
      '/legal/notices/INDEX.txt'
    ].map(fetchText)
  );

  assert.match(page, /Source code &amp; license/);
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
  if (expected) assert.ok(page.includes(expected), 'source URL identifies this build');
}
