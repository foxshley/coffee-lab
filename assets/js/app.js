// Browser entry point: LiveView transport, brew hooks and navigation feedback.
import 'phoenix_html';
import { Socket } from 'phoenix';
import { LiveSocket } from 'phoenix_live_view';
import { hooks as colocatedHooks } from 'phoenix-colocated/coffee_lab';
import topbar from '../vendor/topbar';
import { BrewStudio } from './brew/hook.mjs';
import { BrewTimer } from './brew/timer.mjs';

const csrfToken = document.querySelector("meta[name='csrf-token']").getAttribute('content');
const liveSocket = new LiveSocket('/live', Socket, {
  longPollFallbackMs: 2500,
  params: { _csrf_token: csrfToken },
  hooks: { ...colocatedHooks, BrewStudio, BrewTimer }
});

// Show progress on LiveView navigation and form submission.
topbar.config({ barColors: { 0: '#29d' }, shadowColor: 'rgba(0, 0, 0, .3)' });
window.addEventListener('phx:page-loading-start', (_info) => topbar.show(300));
window.addEventListener('phx:page-loading-stop', (_info) => topbar.hide());

// Connect the hooks after configuring navigation feedback.
liveSocket.connect();

// Keep the standard LiveView console debugging interface available.
window.liveSocket = liveSocket;

// Live reload and click-to-source are available only in development.
if (process.env.NODE_ENV === 'development') {
  window.addEventListener('phx:live_reload:attached', ({ detail: reloader }) => {
    // Enable server log streaming to client.
    // Disable with reloader.disableServerLogs()
    reloader.enableServerLogs();

    // Open configured PLUG_EDITOR at file:line of the clicked element's HEEx component
    //
    //   * click with "c" key pressed to open at caller location
    //   * click with "d" key pressed to open at function component definition location
    let keyDown;
    window.addEventListener('keydown', (event) => (keyDown = event.key));
    window.addEventListener('keyup', () => (keyDown = null));
    window.addEventListener(
      'click',
      (event) => {
        if (keyDown === 'c') {
          event.preventDefault();
          event.stopImmediatePropagation();
          reloader.openEditorAtCaller(event.target);
        } else if (keyDown === 'd') {
          event.preventDefault();
          event.stopImmediatePropagation();
          reloader.openEditorAtDef(event.target);
        }
      },
      true
    );

    window.liveReloader = reloader;
  });
}
