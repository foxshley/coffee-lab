export type OfflineStatus =
  'Preparing offline access…' | 'Ready offline' | 'Offline installation unavailable';

export interface OfflineState {
  status: OfflineStatus;
  update: 'none' | 'waiting' | 'active';
}

export const initialOfflineState: OfflineState = {
  status: 'Preparing offline access…',
  update: 'none'
};

/**
 * Track installation and update lifecycle independently from application
 * navigation. An installed replacement waits for all existing tabs to close.
 * Never force activation or reload a working editor.
 */
export function watchOffline(
  serviceWorker: ServiceWorkerContainer | undefined,
  notify: (state: OfflineState) => void
): () => void {
  let state = { ...initialOfflineState };
  let disposed = false;
  let registration: ServiceWorkerRegistration | undefined;
  let installing: ServiceWorker | null = null;
  let controller = serviceWorker?.controller ?? null;

  function publish(patch: Partial<OfflineState>) {
    if (disposed) return;
    state = { ...state, ...patch };
    notify(state);
  }

  if (!serviceWorker) {
    publish({ status: 'Offline installation unavailable' });
    return () => {};
  }

  if (controller) publish({ status: 'Ready offline' });

  function inspectUpdate() {
    if (controller && registration?.waiting) {
      publish({ update: 'waiting' });
    } else if (controller && installing?.state === 'installed' && installing !== controller) {
      // The statechange event can precede registration.waiting being populated.
      publish({ update: 'waiting' });
    }
  }

  function observeInstalling() {
    installing?.removeEventListener('statechange', inspectUpdate);
    installing = registration?.installing ?? null;
    installing?.addEventListener('statechange', inspectUpdate);
    inspectUpdate();
  }

  function controllerChanged() {
    const next = serviceWorker!.controller;

    if (next && controller && next !== controller) {
      // A new active release can be installed by another client. This document
      // still runs the previous bundle until the user chooses to reload.
      publish({ status: 'Ready offline', update: 'active' });
    } else if (next) {
      publish({ status: 'Ready offline' });
    }

    controller = next;
  }

  serviceWorker.addEventListener('controllerchange', controllerChanged);

  void serviceWorker
    .register('/sw.js')
    .then((value) => {
      if (disposed) return;
      registration = value;
      registration.addEventListener('updatefound', observeInstalling);
      observeInstalling();

      void serviceWorker.ready.then(() => publish({ status: 'Ready offline' }));
    })
    .catch(() => {
      if (!controller) publish({ status: 'Offline installation unavailable' });
    });

  return () => {
    disposed = true;
    serviceWorker.removeEventListener('controllerchange', controllerChanged);
    registration?.removeEventListener('updatefound', observeInstalling);
    installing?.removeEventListener('statechange', inspectUpdate);
  };
}
