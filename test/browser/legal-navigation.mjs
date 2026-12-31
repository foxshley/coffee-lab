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
      clickable: hit === link || link.contains(hit)
    };
  })()`);

  assert.deepEqual(
    offer,
    {
      href: '/legal/index.html',
      target: '_blank',
      rel: true,
      accessibleName: 'Source code and license (opens in a new tab)',
      text: 'Source & license',
      fits: true,
      clickable: true
    },
    label + ' source offer'
  );
}
