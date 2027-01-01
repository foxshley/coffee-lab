/** Preserve native disclosure semantics and dismiss on Escape or an outside press. */
export function installUtilityMenus() {
  const opened = () => document.querySelectorAll<HTMLDetailsElement>('.app-utility-menu[open]');

  document.addEventListener('pointerdown', (event) => {
    if (!(event.target instanceof Node)) return;
    for (const menu of opened()) {
      if (!menu.contains(event.target)) menu.open = false;
    }
  });

  document.addEventListener('click', (event) => {
    if (!(event.target instanceof Element)) return;

    const link = event.target.closest('.app-utility-panel a');
    const menu = link?.closest<HTMLDetailsElement>('.app-utility-menu');
    if (menu) menu.open = false;
  });

  document.addEventListener(
    'keydown',
    (event) => {
      if (event.key !== 'Escape') return;

      const menu = [...opened()].find((item) => item.contains(document.activeElement));
      if (!menu) return;

      event.preventDefault();
      event.stopPropagation();
      menu.open = false;
      menu.querySelector('summary')?.focus();
    },
    true
  );
}
