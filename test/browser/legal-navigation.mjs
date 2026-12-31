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
