const compactViewport = '(max-width: 759px), (max-height: 500px)';
const focusableSelector =
  'a[href], button, input:not([type=hidden]), select, textarea, summary, [tabindex]';

// A closed native disclosure can report layout rectangles for descendants
// even though only its summary is a keyboard tab stop.
function inClosedDisclosure(element: HTMLElement): boolean {
  for (
    let details = element.closest<HTMLDetailsElement>('details:not([open])');
    details;
    details = details.parentElement?.closest<HTMLDetailsElement>('details:not([open])') ?? null
  ) {
    if (!details.querySelector(':scope > summary')?.contains(element)) return true;
  }

  return false;
}

function focusableElements(panel: HTMLElement): HTMLElement[] {
  return Array.from(panel.querySelectorAll<HTMLElement>(focusableSelector)).filter(
    (element) =>
      element.tabIndex >= 0 &&
      !element.matches(':disabled, [inert]') &&
      !element.closest('[inert], [hidden]') &&
      !inClosedDisclosure(element) &&
      element.getClientRects().length > 0
  );
}

/**
 * On compact screens an inspector covers the editor. Keep focus inside it
 * until it closes. On wider screens the dock and side inspector coexist.
 */
export function mountInspectorNavigation(form: HTMLFormElement): () => void {
  const studio = form.closest<HTMLElement>('#brew-studio');
  if (!studio) return () => {};
  const stage = studio;

  const media = window.matchMedia(compactViewport);
  const viewport = window.visualViewport;
  const panels = Array.from(form.querySelectorAll<HTMLDetailsElement>('.brew-tool-rail > details'));
  const isolated = new Set<HTMLElement>();

  let active: HTMLDetailsElement | undefined;
  let dialog: HTMLElement | undefined;
  let keyboardInset = 0;
  let updating = false;

  function releaseDialog() {
    for (const element of isolated) element.inert = false;
    isolated.clear();
    dialog?.removeAttribute('role');
    dialog?.removeAttribute('aria-modal');
    dialog?.removeAttribute('tabindex');
    dialog = undefined;
  }

  function isolatePanel(panel: HTMLElement) {
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-modal', 'true');
    panel.tabIndex = -1;
    dialog = panel;

    // Only siblings on the path to the studio can be covered by the panel.
    // Keep the enclosing form operable and preserve any pre-existing inert state.
    for (let element = panel; element !== stage && element.parentElement;) {
      for (const sibling of element.parentElement.children) {
        if (sibling === element || !(sibling instanceof HTMLElement) || sibling.inert) continue;
        sibling.inert = true;
        isolated.add(sibling);
      }

      element = element.parentElement;
    }

    if (!panel.contains(document.activeElement)) panel.focus({ preventScroll: true });
  }

  function sync() {
    if (updating) return;

    const open = form.hidden ? undefined : panels.find((details) => details.open);
    const next = open?.querySelector<HTMLElement>('.brew-inspector');
    const compact = media.matches || (keyboardInset > 0 && stage.clientHeight <= 500);
    if (open === active && dialog === (compact ? next : undefined)) return;

    const previous = active;
    const wasDialog = Boolean(dialog);
    const focusedInsidePrevious = previous?.contains(document.activeElement);
    updating = true;
    try {
      releaseDialog();
      active = open;

      if (next && compact) {
        isolatePanel(next);
      } else if (previous && !open && !form.hidden && (wasDialog || focusedInsidePrevious)) {
        previous.querySelector<HTMLElement>('summary')?.focus({ preventScroll: true });
      }
    } finally {
      updating = false;
    }
  }

  function updateViewport() {
    const focused = document.activeElement;
    const editing =
      form.contains(focused) &&
      focused instanceof HTMLElement &&
      focused.matches('input, textarea');
    // Pinch zoom is not a keyboard. Let the browser handle zoom and panning.
    keyboardInset =
      viewport && viewport.scale === 1 && editing
        ? Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop)
        : 0;

    stage.style.setProperty('--brew-keyboard-inset', `${keyboardInset}px`);
    stage.style.setProperty('--brew-visible-height', `${window.innerHeight - keyboardInset}px`);
    stage.classList.toggle('brew-keyboard-open', keyboardInset > 0);
    sync();
  }

  function onKeydown(event: KeyboardEvent) {
    if (!active || !active.contains(document.activeElement)) return;

    if (event.key === 'Escape') {
      event.preventDefault();
      const summary = active.querySelector<HTMLElement>('summary');
      active.open = false;
      sync();
      summary?.focus({ preventScroll: true });
    } else if (event.key === 'Tab' && dialog) {
      const targets = focusableElements(dialog);
      const first = targets[0];
      const last = targets.at(-1);
      const focused = document.activeElement;

      if (!first) {
        event.preventDefault();
        dialog.focus();
      } else if (event.shiftKey && (focused === first || focused === dialog)) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && focused === last) {
        event.preventDefault();
        first.focus();
      }
    }
  }

  const observer = new MutationObserver(sync);
  for (const details of panels) {
    observer.observe(details, { attributes: true, attributeFilter: ['open'] });
  }

  observer.observe(form, { attributes: true, attributeFilter: ['hidden'] });

  media.addEventListener('change', sync);
  viewport?.addEventListener('resize', updateViewport);
  viewport?.addEventListener('scroll', updateViewport);
  window.addEventListener('resize', updateViewport);
  form.addEventListener('focusin', updateViewport);
  form.addEventListener('focusout', updateViewport);
  form.addEventListener('keydown', onKeydown);
  updateViewport();

  return () => {
    observer.disconnect();
    media.removeEventListener('change', sync);
    viewport?.removeEventListener('resize', updateViewport);
    viewport?.removeEventListener('scroll', updateViewport);
    window.removeEventListener('resize', updateViewport);
    form.removeEventListener('focusin', updateViewport);
    form.removeEventListener('focusout', updateViewport);
    form.removeEventListener('keydown', onKeydown);
    releaseDialog();
    stage.style.removeProperty('--brew-keyboard-inset');
    stage.style.removeProperty('--brew-visible-height');
    stage.classList.remove('brew-keyboard-open');
  };
}
