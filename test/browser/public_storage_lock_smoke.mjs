/** Exercise origin-wide write locking and safe service worker upgrades in Chromium. */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const require = createRequire(new URL('../../assets/package.json', import.meta.url));
const { build } = require('esbuild');
const sveltePlugin = require('esbuild-svelte');
const { outputFiles } = await build({
  stdin: {
    contents: `
      import { createRecipeRepository, STORAGE_KEY } from './recipe-repository';
      import { withLibraryStorage, legacyStorageWarning } from './library-storage';
      import { starterRecipe } from './starter';
      import { createBrewJournal, JOURNAL_KEY } from './brew-journal';
      import { watchOffline } from './offline-installation';
      import { mount } from 'svelte';
      import OfflineUpdateNotice from './OfflineUpdateNotice.svelte';

      let journalRecipe;
      const log = (id, notes = 'Synthetic') => withLibraryStorage(storage => createBrewJournal(storage).save(journalRecipe, {
        request_id: id,
        started_at: '2026-01-01T00:00:00.000Z',
        elapsed_seconds: 60,
        tasting_notes: notes
      }));
      const write = (storage, slug, expected = 0) => createRecipeRepository(storage).save({
        request_id: crypto.randomUUID(),
        expected_revision: expected,
        recipe: { ...starterRecipe, recipe_slug: slug }
      });

      let release = false;
      let heldWrite;
      let offline;
      let stopWatch;
      window.harness = {
        save: async (slug, expected = 0) => {
          try {
            const recipe = await withLibraryStorage(storage => write(storage, slug, expected));
            return { ok: true, revision: recipe.revision };
          } catch (error) {
            return { ok: false, message: error.message };
          }
        },

        prepareLog: () => withLibraryStorage(storage => { journalRecipe = write(storage, 'journal-recipe'); }),
        captureLog: () => withLibraryStorage(storage => { journalRecipe = createRecipeRepository(storage).revisions('journal-recipe')[0]; }),
        trash: (slug) => withLibraryStorage(storage => createRecipeRepository(storage).moveToTrash(slug)),
        restore: (slug) => withLibraryStorage(storage => createRecipeRepository(storage).restore(slug)),
        log,
        logs: () => withLibraryStorage(storage => createBrewJournal(storage).list()),
        latest: () => withLibraryStorage(storage => createRecipeRepository(storage).latest().map(({recipe_slug, revision}) => [recipe_slug, revision])),
        seedLegacy: () => {
          const recipe = write(localStorage, 'legacy');
          createBrewJournal(localStorage).save(recipe, {
            request_id: 'legacy-brew',
            started_at: '2026-01-01T00:00:00.000Z',
            elapsed_seconds: 60
          });
          localStorage.setItem(STORAGE_KEY, JSON.stringify({version: 1, recipes: [recipe]}));
          return [localStorage.getItem(STORAGE_KEY), localStorage.getItem(JOURNAL_KEY)];
        },
        legacy: () => [localStorage.getItem(STORAGE_KEY), localStorage.getItem(JOURNAL_KEY)],
        warning: () => legacyStorageWarning(),
        overwriteLegacy: (raw) => localStorage.setItem(STORAGE_KEY, raw),
        recovery: () => [localStorage.getItem(STORAGE_KEY + '.migration-backup'), localStorage.getItem(JOURNAL_KEY + '.migration-backup')],
        invalidLegacy: () => localStorage.setItem(STORAGE_KEY, '{"version":99}'),
        clearLegacy: () => localStorage.removeItem(STORAGE_KEY),
        abortWrite: () => withLibraryStorage(storage => {
          write(storage, 'aborted-write');
          throw new Error('Deliberate transaction failure');
        }),
        clearCanonical: () => new Promise((resolve, reject) => {
          const opening = indexedDB.open('coffee-lab.public.lock.v1', 1);
          opening.onerror = () => reject(opening.error);
          opening.onsuccess = () => {
            const db = opening.result;
            const transaction = db.transaction('writes', 'readwrite');
            transaction.objectStore('writes').delete('library');
            transaction.oncomplete = () => { db.close(); resolve(); };
            transaction.onabort = () => { db.close(); reject(transaction.error); };
          };
        }),
        backup: () => withLibraryStorage(storage => [createRecipeRepository(storage).exportBackup(), createBrewJournal(storage).exportBackup()]),
        watchOffline: () => {
          stopWatch?.();
          stopWatch = watchOffline(navigator.serviceWorker, (next) => { offline = next; });
        },
        offline: () => offline,
        mountNotice: () => {
          const target = document.createElement('div');
          document.body.append(target);
          mount(OfflineUpdateNotice, {target, props: {onStatus: () => {}}});
        },
        update: async () => {
          const registration = await navigator.serviceWorker.getRegistration();
          await registration.update();
        },

        // Hold the exact lock store using raw IndexedDB requests until the
        // other tab has attempted its write. This avoids timing-only tests.
        hold: () => new Promise((entered, reject) => {
          const opening = indexedDB.open('coffee-lab.public.lock.v1', 1);
          opening.onerror = () => reject(opening.error);
          opening.onsuccess = () => {
            const db = opening.result;
            const tx = db.transaction('writes', 'readwrite');
            const store = tx.objectStore('writes');
            release = false;

            tx.oncomplete = () => db.close();
            tx.onabort = () => { db.close(); reject(tx.error); };

            const wait = () => {
              const request = store.get('library');
              request.onsuccess = () => {
                entered();
                if (!release) wait();
                else {
                  const state = request.result;
                  heldWrite = write({
                    getItem: key => state[key],
                    setItem: (key, value) => { state[key] = value; }
                  }, 'first-tab');
                  store.put(state, 'library');
                }
              };
            };

            wait();
          };
        }),

        release: () => { release = true; },
        heldWrite: () => heldWrite?.recipe_slug,
        noWebLocks: () => { Object.defineProperty(navigator, 'locks', { value: undefined }); },
        noIndexedDb: () => { Object.defineProperty(window, 'indexedDB', { value: undefined }); }
      };
    `,
    resolveDir: resolve('assets/src/public'),
    loader: 'ts'
  },
  bundle: true,
  mainFields: ['svelte', 'browser', 'module', 'main'],
  conditions: ['svelte', 'browser'],
  plugins: [sveltePlugin({ compilerOptions: { dev: false, css: 'injected' } })],
  write: false,
  target: 'es2022'
});

const workerTemplate = await readFile('assets/public/sw-template.js', 'utf8');
const tokens = await readFile('assets/css/theme.css', 'utf8');
let releaseVersion = 1;
const server = createServer((request, response) => {
  if (request.url === '/sw.js') {
    const worker = workerTemplate
      .replace('__CACHE_VERSION__', 'coffee-lab-public-test-' + releaseVersion)
      .replace('__PRECACHE_FILES__', JSON.stringify(['/', '/test.js']));
    response.writeHead(200, { 'Content-Type': 'text/javascript', 'Cache-Control': 'no-store' });
    response.end(worker);
  } else if (request.url === '/test.js') {
    response.writeHead(200, { 'Content-Type': 'text/javascript' });
    response.end(outputFiles[0].text);
  } else {
    response.writeHead(200, { 'Content-Type': 'text/html' });
    response.end(
      `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>${tokens}*{box-sizing:border-box}body{margin:0;background:var(--brew-page)}</style><script src="/test.js" defer></script>`
    );
  }
});

await new Promise((done) => server.listen(4134, '127.0.0.1', done));
const origin = 'http://127.0.0.1:4134';
const profile = await mkdtemp(join(tmpdir(), 'coffee-storage-lock-'));
const chrome = spawn(
  process.env.CHROME_BIN ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  [
    '--headless=new',
    '--remote-debugging-port=0',
    '--remote-debugging-address=127.0.0.1',
    `--user-data-dir=${profile}`,
    '--no-first-run',
    '--disable-extensions',
    '--disable-background-networking',
    'about:blank'
  ],
  { stdio: 'ignore' }
);

async function until(predicate, label) {
  const start = performance.now();

  while (performance.now() - start < 15_000) {
    if (await predicate()) return;
    await sleep(50);
  }

  throw new Error(`Timed out: ${label}`);
}

const sockets = [];

async function connect(tab) {
  const socket = new WebSocket(tab.webSocketDebuggerUrl);
  sockets.push(socket);

  await new Promise((done, reject) => {
    socket.addEventListener('open', done, { once: true });
    socket.addEventListener('error', reject, { once: true });
  });

  const pending = new Map();
  let callId = 0;

  socket.addEventListener('message', ({ data }) => {
    const message = JSON.parse(data);
    const entry = pending.get(message.id);

    if (!entry) return;
    pending.delete(message.id);
    clearTimeout(entry.timeout);

    if (message.error) entry.reject(new Error(message.error.message));
    else entry.done(message.result);
  });

  function call(method, params = {}) {
    return new Promise((done, reject) => {
      const id = ++callId;
      const timeout = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`DevTools timeout: ${method}`));
      }, 20_000);

      pending.set(id, { done, reject, timeout });
      socket.send(JSON.stringify({ id, method, params }));
    });
  }

  async function evaluate(expression) {
    const result = await call('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true
    });

    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description);
    return result.result.value;
  }

  return { evaluate, call };
}

try {
  let port;
  await until(async () => {
    const file = await readFile(join(profile, 'DevToolsActivePort'), 'utf8').catch(() => '');
    port = Number(file.split('\n')[0]);
    return port > 0;
  }, 'Chrome startup');

  async function openTab() {
    const tab = await fetch(`http://127.0.0.1:${port}/json/new?${encodeURIComponent(origin)}`, {
      method: 'PUT'
    }).then((response) => response.json());
    const { evaluate, call } = await connect(tab);
    await until(() => evaluate('!!window.harness'), 'test harness loaded');
    return { id: tab.id, evaluate, call };
  }

  const firstTab = await openTab();
  const secondTab = await openTab();
  const first = firstTab.evaluate;
  const second = secondTab.evaluate;
  await first('harness.invalidLegacy()');
  assert.equal((await first("harness.save('must-not-migrate')")).ok, false);
  await first('harness.clearLegacy()');
  const original = await first('harness.seedLegacy()');
  assert.deepEqual(await first('harness.latest()'), [['legacy', 1]]);
  assert.deepEqual(await first('harness.recovery()'), original);
  for (const raw of await first('harness.legacy()')) assert.equal(JSON.parse(raw).version, 0);
  const exported = await second('harness.backup()');
  assert.deepEqual(JSON.parse(exported[0]).recipes, JSON.parse(original[0]).recipes);
  assert.deepEqual(JSON.parse(exported[1]), JSON.parse(original[1]));
  assert.equal(await first('harness.warning()'), null);
  const guard = (await first('harness.legacy()'))[0];
  await first(`harness.overwriteLegacy(${JSON.stringify(original[0])})`);
  assert.match(await first('harness.warning()'), /could not be protected/);
  assert.deepEqual(await first('harness.backup()'), exported);
  await first(`harness.overwriteLegacy(${JSON.stringify(guard)})`);
  await first("harness.save('seed')");
  await second('harness.noWebLocks()');
  await first('harness.hold()');

  let settled = false;
  const waiting = second("harness.save('second-tab')").then((result) => {
    settled = true;
    return result;
  });

  await sleep(350);
  assert.equal(settled, false, 'second tab must wait for origin-wide transaction');
  await first('harness.release()');
  assert.deepEqual(await waiting, { ok: true, revision: 1 });
  assert.equal(await first('harness.heldWrite()'), 'first-tab');

  const slugs = (await first('harness.latest()')).map(([slug]) => slug).sort();
  assert.deepEqual(slugs, ['first-tab', 'legacy', 'second-tab', 'seed']);

  const competing = await Promise.all([
    first("harness.save('seed', 1)"),
    second("harness.save('seed', 1)")
  ]);
  assert.equal(competing.filter((result) => result.ok).length, 1);
  assert.match(competing.find((result) => !result.ok).message, /newer version/);

  // A stale write throws inside the transaction. Subsequent writers must
  // still acquire the mutex, while an unavailable IDB cannot mutate data.
  assert.deepEqual(await second("harness.save('after-conflict')"), { ok: true, revision: 1 });
  await first('harness.prepareLog()');
  await second('harness.captureLog()');
  await Promise.all([first("harness.log('brew-first')"), second("harness.log('brew-second')")]);
  await Promise.all([first("harness.log('brew-shared')"), second("harness.log('brew-shared')")]);
  assert.deepEqual((await second('harness.logs()')).map((brew) => brew.request_id).sort(), [
    'brew-first',
    'brew-second',
    'brew-shared',
    'legacy-brew'
  ]);
  await first("harness.trash('journal-recipe')");
  assert.equal((await second("harness.save('journal-recipe', 1)")).ok, false);
  assert.equal((await second("harness.save('journal-recipe', 0)")).ok, false);
  await assert.rejects(second("harness.log('stale-brew')"), /unavailable/);
  await second("harness.log('brew-first')");
  assert.equal((await first('harness.logs()')).length, 4);
  await second("harness.restore('journal-recipe')");
  assert.deepEqual(await first("harness.save('journal-recipe', 1)"), { ok: true, revision: 2 });
  // Repeated independent mutations in both renderer processes used to
  // lose entries despite the mutex because localStorage reads were stale.
  for (let index = 0; index < 20; index++) {
    await Promise.all([
      first(`harness.save('stress-first-${index}')`),
      second(`harness.save('stress-second-${index}')`),
      first(`harness.log('stress-brew-first-${index}')`),
      second(`harness.log('stress-brew-second-${index}')`)
    ]);
    const [firstBackup, secondBackup] = await Promise.all([
      first('harness.backup()'),
      second('harness.backup()')
    ]);
    assert.deepEqual(firstBackup, secondBackup);
    assert.equal(JSON.parse(firstBackup[1]).brews.length, 4 + 2 * (index + 1));
    assert.equal(
      JSON.parse(firstBackup[0]).recipes.filter((recipe) =>
        recipe.recipe_slug.startsWith('stress-')
      ).length,
      2 * (index + 1)
    );
  }
  const durableBackup = await second('harness.backup()');
  await assert.rejects(first('harness.abortWrite()'), /Deliberate transaction failure/);
  assert.deepEqual(await second('harness.backup()'), durableBackup);
  await first('harness.noIndexedDb()');
  const unavailable = await first("harness.save('must-not-save')");
  assert.equal(unavailable.ok, false);
  assert.match(unavailable.message, /Safe recipe storage is unavailable/);
  assert.ok(!(await second('harness.latest()')).some(([slug]) => slug === 'must-not-save'));

  console.log(
    'Two-tab transaction locking, no Web Locks, stale revisions, Trash and unavailable storage verified.'
  );

  await first('harness.watchOffline()');
  await until(
    () => first("harness.offline()?.status === 'Ready offline'"),
    'first offline release'
  );
  await until(() => first('!!navigator.serviceWorker.controller'), 'first controller');
  await second('harness.watchOffline()');
  await until(() => second('!!navigator.serviceWorker.controller'), 'second controller');

  releaseVersion = 2;
  await first('harness.update()');
  await until(() => first("harness.offline()?.update === 'waiting'"), 'waiting replacement');
  assert.ok(
    await first(
      'window.harness && navigator.serviceWorker.getRegistration().then(r => !!r.waiting)'
    )
  );
  assert.deepEqual(await first('caches.keys().then(keys => keys.sort())'), [
    'coffee-lab-public-test-1',
    'coffee-lab-public-test-2'
  ]);

  // Render the real notification on a narrow viewport with a waiting release.
  await firstTab.call('Emulation.setDeviceMetricsOverride', {
    width: 320,
    height: 700,
    deviceScaleFactor: 1,
    mobile: true
  });
  await first('harness.mountNotice()');
  await until(
    () => first("!!document.querySelector('.update-notice')"),
    'waiting notice displayed'
  );
  const geometry = await first(`(() => {
    const notice = document.querySelector('.update-notice');
    const rect = notice.getBoundingClientRect();
    const button = notice.querySelector('button').getBoundingClientRect();
    return { left: rect.left, right: rect.right, top: rect.top, width: innerWidth,
      buttonHeight: button.height, role: notice.querySelector('[role=status]').getAttribute('role') };
  })()`);
  assert.ok(geometry.left >= 0 && geometry.right <= geometry.width && geometry.width === 320);
  assert.ok(geometry.top >= 60 && geometry.buttonHeight >= 44);
  assert.equal(geometry.role, 'status');
  // A notice belongs to the shell and must not expose a control while
  // the compact inspector declares itself modal.
  await first(`(() => {
    const studio = document.createElement('main');
    studio.id = 'brew-studio';
    const inspector = document.createElement('section');
    inspector.className = 'brew-inspector';
    inspector.setAttribute('aria-modal', 'true');
    studio.append(inspector);
    document.body.append(studio);
  })()`);
  assert.equal(
    await first("getComputedStyle(document.querySelector('.update-notice')).visibility"),
    'hidden'
  );
  await first("document.querySelector('.update-notice button').focus()");
  assert.equal(
    await first("document.activeElement === document.querySelector('.update-notice button')"),
    false
  );
  await first("document.querySelector('#brew-studio').remove()");
  assert.equal(
    await first("getComputedStyle(document.querySelector('.update-notice')).visibility"),
    'visible'
  );
  await first("document.querySelector('.update-notice button').click()");
  assert.equal(await first("!!document.querySelector('.update-notice')"), false);

  // The replacement must not activate while either old document remains open.
  await until(() => second("harness.offline()?.update === 'waiting'"), 'second tab detects update');
  for (const id of [firstTab.id, secondTab.id]) {
    await fetch(`http://127.0.0.1:${port}/json/close/${id}`);
  }

  await until(async () => {
    const tabs = await fetch(`http://127.0.0.1:${port}/json/list`).then((response) =>
      response.json()
    );
    return tabs.every((tab) => ![firstTab.id, secondTab.id].includes(tab.id));
  }, 'old tabs closed');
  await sleep(1500);

  const reopened = await openTab();
  await until(
    () =>
      reopened.evaluate(
        "caches.keys().then(keys => keys.length === 1 && keys[0] === 'coffee-lab-public-test-2')"
      ),
    'new release activated after all old tabs closed'
  );
  assert.ok(await reopened.evaluate('!!navigator.serviceWorker.controller'));
  assert.deepEqual(await reopened.evaluate('harness.backup()'), durableBackup);
  assert.deepEqual(await reopened.evaluate('harness.recovery()'), original);
  // A missing canonical record with legacy migration guards cannot be
  // silently initialized as a fresh library.
  await reopened.evaluate('harness.clearCanonical()');
  assert.equal((await reopened.evaluate("harness.save('must-not-reseed')")).ok, false);
  assert.deepEqual(await reopened.evaluate('harness.recovery()'), original);
  console.log('Service worker update waits for all old tabs; new release activates on reopen.');
} finally {
  for (const socket of sockets) socket.close();
  server.close();
  server.closeAllConnections();
  const exited = new Promise((done) => chrome.once('close', done));
  chrome.kill('SIGTERM');
  await Promise.race([exited, sleep(2500)]);
  await rm(profile, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
}
