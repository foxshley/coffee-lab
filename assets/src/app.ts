import 'phoenix_html';
import { Socket } from 'phoenix';
import { LiveSocket } from 'phoenix_live_view';
import { hooks as colocatedHooks } from 'phoenix-colocated/coffee_lab';
import topbar from '../vendor/topbar';

import { BrewStudioHook } from './brew/transport/liveview-hook';
import { RecordedBrewComparison } from './comparison/liveview-hook';
import { BrewTimer } from './timer/liveview-hook';
import { installLiveViewMotion } from './navigation/liveview-motion';
import { installUtilityMenus } from './navigation/utility-menus';

const csrfToken = document.querySelector<HTMLMetaElement>('meta[name="csrf-token"]')?.content;
if (!csrfToken) throw new Error('Missing Phoenix CSRF token.');

const liveSocket = new LiveSocket('/live', Socket, {
  longPollFallbackMs: 2500,
  params: { _csrf_token: csrfToken },
  hooks: { ...colocatedHooks, BrewStudio: BrewStudioHook, BrewTimer, RecordedBrewComparison }
});

topbar.config({ barColors: { 0: '#29d' } });
window.addEventListener('phx:page-loading-start', () => topbar.show(300));
window.addEventListener('phx:page-loading-stop', () => topbar.hide());

installLiveViewMotion();
installUtilityMenus();
liveSocket.connect();

// Keep the development console available without exporting application state.
Object.assign(window, { liveSocket });

interface LiveReloader {
  enableServerLogs(): void;
  enableEditorShortcuts(keys: { caller: string; definition: string }): void;
}

if (process.env.NODE_ENV === 'development') {
  window.addEventListener('phx:live_reload:attached', (event) => {
    const reloader = (event as CustomEvent<LiveReloader>).detail;
    reloader.enableServerLogs();
    reloader.enableEditorShortcuts({ caller: 'c', definition: 'd' });
    Object.assign(window, { liveReloader: reloader });
  });
}
