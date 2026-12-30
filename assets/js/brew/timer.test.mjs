import assert from 'node:assert/strict';
import { test } from 'node:test';
import { elapsedMs } from './timer.mjs';

test('actual timer derives running time from monotonic timestamps', () => {
  assert.equal(elapsedMs(0, 1000, 5000), 4000);
  assert.equal(elapsedMs(4000, null, 15000), 4000);
  assert.equal(elapsedMs(4000, 15000, 17400), 6400);
});
test('elapsed timer never goes backwards before start', () => {
  assert.equal(elapsedMs(250, 1000, 800), 250);
});

import { BrewTimer, attemptKey } from './timer.mjs';

test('timer retries same immutable attempt after disconnect, timeout, and reload', (t) => {
  const previousStorage = globalThis.sessionStorage;
  const previousDocument = globalThis.document;
  const values = new Map();
  globalThis.sessionStorage = {
    setItem: (key, value) => values.set(key, value),
    getItem: (key) => values.get(key) ?? null,
    removeItem: (key) => values.delete(key)
  };
  globalThis.document = { querySelectorAll: () => [] };
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });

  const recipe = { recipe_slug: 'test-recipe', revision: 3, pours: [{ start_s: 0, grams: 18 }] };

  function timer() {
    const controls = new Map();
    const element = (selector) => {
      if (!controls.has(selector)) {
        const handlers = new Map();
        controls.set(selector, {
          value: '',
          textContent: '',
          disabled: false,
          hidden: false,
          addEventListener: (event, handler) => handlers.set(event, handler),
          fire: (event) => handlers.get(event)({ preventDefault() {} }),
          reset() {}
        });
      }
      return controls.get(selector);
    };
    const requests = [];
    const hook = {
      el: { querySelector: element, dataset: { recipe: JSON.stringify(recipe), canSave: 'true' } },
      pushEvent: (event, payload, reply) => requests.push({ event, payload, reply })
    };
    BrewTimer.mounted.call(hook);

    return { hook, element, requests };
  }

  let active;

  try {
    active = timer();
    active.element('#timer-toggle').fire('click');
    active.element('#timer-finish').fire('click');
    active.element('#log_rating').value = '4';
    active.element('#timer-form').fire('submit');

    assert.equal(active.requests.length, 1);

    const sent = active.requests[0].payload;
    const stored = JSON.parse(values.get(attemptKey(recipe)));

    assert.deepEqual(stored.payload, sent);
    assert.equal(sent.actual_dose_g, null);
    assert.equal(active.element('#timer-save').disabled, true);
    assert.equal(active.element('#log_rating').disabled, true);

    t.mock.timers.tick(10000);

    assert.equal(active.element('#timer-save').disabled, false);
    assert.equal(active.element('#timer-reset').disabled, true);

    active.element('#timer-form').fire('submit');

    assert.deepEqual(active.requests[1].payload, sent);

    BrewTimer.disconnected.call(active.hook);

    assert.equal(active.element('#timer-save').disabled, false);

    BrewTimer.destroyed.call(active.hook);

    active = timer();

    assert.equal(active.element('#log_rating').value, '4');

    active.element('#timer-form').fire('submit');

    assert.deepEqual(active.requests[0].payload, sent);

    active.requests[0].reply({ ok: true, extraction_yield: null });

    assert.equal(active.element('#timer-save').disabled, true);
    assert.equal(active.element('#timer-reset').disabled, false);
    assert.equal(JSON.parse(values.get(attemptKey(recipe))).confirmed.ok, true);

    BrewTimer.destroyed.call(active.hook);

    active = timer();

    assert.equal(active.element('#timer-save').disabled, true);
    assert.match(active.element('#timer-log-status').textContent, /Saved actual brew/);

    active.element('#timer-reset').fire('click');

    assert.equal(values.has(attemptKey(recipe)), false);
  } finally {
    if (active) BrewTimer.destroyed.call(active.hook);
    globalThis.sessionStorage = previousStorage;
    globalThis.document = previousDocument;
  }
});
