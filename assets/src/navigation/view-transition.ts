/** A short crossfade between pages, without delaying the underlying navigation. */
export function routeMotionEnabled(): boolean {
  return !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function startRouteTransition(update: () => void | Promise<void>): ViewTransition | null {
  if (!routeMotionEnabled() || typeof document.startViewTransition !== 'function') {
    void update();
    return null;
  }

  const transition = document.startViewTransition(update);

  // A navigation can be superseded or the browser can skip the snapshot.
  // Neither should turn into an unhandled rejection or block the route.
  void transition.ready.catch(() => {});
  void transition.finished.catch(() => {});

  return transition;
}

export function animateRouteEntry(): void {
  if (!routeMotionEnabled()) return;

  const page = document.querySelector<HTMLElement>('main');
  page?.animate?.([{ opacity: 0.76 }, { opacity: 1 }], {
    duration: 180,
    easing: 'ease-out'
  });
}

/** A client-side route change should reach the new page's main heading. */
export function focusRouteHeading(): void {
  const heading = document.querySelector<HTMLElement>('main h1');
  const focusAtNavigation = document.activeElement;
  if (!heading) return;

  requestAnimationFrame(() => {
    // A delayed frame must not steal focus from a control the user has since
    // opened, or from a newer route that has replaced this heading.
    if (
      document.activeElement !== focusAtNavigation ||
      document.querySelector('main h1') !== heading ||
      heading.closest('[hidden], [inert]')
    )
      return;

    if (!heading.hasAttribute('tabindex')) heading.setAttribute('tabindex', '-1');
    heading.focus({ preventScroll: true });
  });
}
