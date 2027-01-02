import {
  animateRouteEntry,
  focusRouteHeading,
  routeMotionEnabled,
  startRouteTransition
} from './view-transition';

interface NavigationDetail {
  kind?: string;
  to?: string;
}

interface PendingNavigation {
  target?: string;
  transition: ViewTransition | null;
  finish: (skip?: boolean) => void;
  timedOut: boolean;
}

const SNAPSHOT_BUDGET_MS = 350;

/** LiveView owns requests and history. Only capture full route redirects, not form or patch events. */
export function installLiveViewMotion(): void {
  let pending: PendingNavigation | undefined;

  window.addEventListener('phx:page-loading-start', (event) => {
    const { kind, to } = (event as CustomEvent<NavigationDetail>).detail;
    if (kind !== 'redirect') return;

    pending?.finish(true);
    pending = undefined;
    if (!routeMotionEnabled()) return;

    let resolveUpdate: () => void = () => {};
    const updated = new Promise<void>((resolve) => {
      resolveUpdate = resolve;
    });

    const navigation: PendingNavigation = {
      target: to,
      transition: null,
      timedOut: false,
      finish: () => {}
    };

    // A slow response must never leave the old page frozen behind a snapshot.
    const timeout = window.setTimeout(() => {
      navigation.timedOut = true;
      navigation.finish(true);
    }, SNAPSHOT_BUDGET_MS);

    navigation.finish = (skip = false) => {
      window.clearTimeout(timeout);
      if (skip) navigation.transition?.skipTransition();
      resolveUpdate();
    };

    navigation.transition = startRouteTransition(() => updated);
    pending = navigation;
  });

  window.addEventListener('phx:page-loading-stop', (event) => {
    const { kind, to } = (event as CustomEvent<NavigationDetail>).detail;
    if (kind !== 'redirect') return;

    // LiveView dispatches the stop event before applying its join patch.
    // Capture the new route's heading after that synchronous patch completes.
    queueMicrotask(focusRouteHeading);
    if (!pending || pending.target !== to) return;

    const navigation = pending;
    pending = undefined;
    navigation.finish();

    if (!navigation.transition || navigation.timedOut) animateRouteEntry();
  });
}
