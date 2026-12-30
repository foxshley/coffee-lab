import { formatTime } from './replay.mjs';

// Time uses one monotonic clock. A suspended tab does not add scheduling drift.
export function elapsedMs(offset, started, now) {
  return offset + (started === null ? 0 : Math.max(0, now - started));
}
const ACK_TIMEOUT_MS = 10000;
const MEASUREMENTS = ['actual_dose_g', 'beverage_g', 'tds_percent', 'rating', 'tasting_notes'];

export function attemptKey(recipe) {
  return `coffee-lab.brew-attempt.v1:${encodeURIComponent(recipe.recipe_slug)}:${recipe.revision}`;
}

export function newAttempt(payload, cryptoApi = globalThis.crypto) {
  const random = cryptoApi.getRandomValues(new Uint8Array(16));
  const id = Array.from(random, (byte) => byte.toString(16).padStart(2, '0')).join('');

  return { payload: { ...payload, request_id: id } };
}

export const BrewTimer = {
  mounted() {
    const $ = (selector) => this.el.querySelector(selector);
    const recipe = JSON.parse(this.el.dataset.recipe);
    const canSave = this.el.dataset.canSave === 'true';
    const abort = new AbortController();
    const add = (selector, event, callback) =>
      $(selector).addEventListener(event, callback, { signal: abort.signal });
    // Monotonic playback state. The wall-clock start is recorded separately.
    let offset = 0;
    let started = null;
    let startedAt = null;
    let finished = false;

    // Persistence state stays independent of the running timer.
    let saved = false;
    let pending = false;
    let attempt = null;
    let ackTimer = null;
    let generation = 0;
    let destroyed = false;
    const key = attemptKey(recipe);
    const status = (message) => {
      $('#timer-log-status').textContent = message;
    };
    // A tab-scoped recovery slot survives reload/navigation without making
    // another tab's draft overwrite this one. Never send before persisting it.
    const persist = (value) => {
      try {
        if (value === null) sessionStorage.removeItem(key);
        else sessionStorage.setItem(key, JSON.stringify(value));
        return true;
      } catch {
        return false;
      }
    };
    const lock = () => {
      for (const field of MEASUREMENTS) $(`#log_${field}`).disabled = !!attempt;
      $('#timer-reset').disabled = !!attempt && !saved;
      $('#timer-save').disabled = !canSave || saved || pending;
      $('#timer-save').textContent =
        attempt && !saved && !pending ? 'Retry same log' : 'Save brew log';
    };
    const savedMessage = (reply) =>
      'Saved actual brew.' +
      (reply.extraction_yield == null
        ? ' Extraction yield unavailable without all three measurements.'
        : ' Extraction yield: ' + reply.extraction_yield + '%.');
    const uncertain = () => {
      if (!pending) return;
      clearTimeout(ackTimer);
      pending = false;
      // An acknowledgement may have been lost after commit. Keep the same
      // identity and immutable payload, including all optional observations.
      status('No confirmation. Retry the same log; it cannot create a duplicate.');
      lock();
    };
    const current = () => elapsedMs(offset, started, performance.now());
    const pause = () => {
      offset = current();
      started = null;
    };

    function draw() {
      const seconds = current() / 1000;
      $('#timer-clock').textContent = formatTime(seconds);

      const index =
        startedAt === null ? -1 : recipe.pours.findLastIndex((p) => p.start_s <= seconds);
      [...document.querySelectorAll('#brew-timer [data-timer-step]')].forEach((node, i) => {
        if (i === index) node.setAttribute('aria-current', 'step');
        else node.removeAttribute('aria-current');
      });

      const next = recipe.pours[index + 1];
      const cue =
        startedAt === null
          ? 'Ready to start'
          : finished
            ? 'Brew finished'
            : index < 0
              ? `First pour at ${formatTime(next.start_s)}`
              : `Pour ${index + 1}: ${recipe.pours[index].grams} g${next ? ' · Next at ' + formatTime(next.start_s) : ' · Drawdown when ready'}`;
      if ($('#timer-cue').textContent !== cue) $('#timer-cue').textContent = cue;
      $('#timer-toggle').textContent = started !== null ? 'Pause' : startedAt ? 'Resume' : 'Start';
      $('#timer-toggle').disabled = finished;
      $('#timer-finish').disabled = startedAt === null || finished;
    }

    add('#timer-toggle', 'click', () => {
      if (finished) return;
      if (started === null) {
        startedAt ??= new Date().toISOString();
        started = performance.now();
      } else pause();

      draw();
    });
    add('#timer-reset', 'click', () => {
      if (pending || (attempt && !saved)) return;
      if (attempt && !persist(null)) {
        status('Could not clear the saved attempt. Reset again before starting another brew.');
        return;
      }

      attempt = null;
      offset = 0;
      started = startedAt = null;
      finished = saved = false;
      $('#timer-log').hidden = true;
      $('#timer-form').reset();
      status('');
      lock();
      draw();
    });
    add('#timer-finish', 'click', () => {
      pause();
      finished = true;
      $('#timer-log').hidden = !canSave;
      draw();
    });
    add('#timer-form', 'submit', (event) => {
      event.preventDefault();
      if (!finished || !canSave || saved || pending) return;
      if (!attempt) {
        const optional = (id) => $(id).value.trim() || null;
        const data = {
          started_at: startedAt,
          elapsed_seconds: Math.floor(current() / 1000),
          actual_dose_g: optional('#log_actual_dose_g'),
          beverage_g: optional('#log_beverage_g'),
          tds_percent: optional('#log_tds_percent'),
          rating: optional('#log_rating'),
          tasting_notes: optional('#log_tasting_notes')
        };
        const next = newAttempt(data);

        if (!persist(next)) {
          status('Cannot store a recoverable save attempt in this browser. No log was sent.');
          return;
        }

        attempt = next;
      }

      const id = ++generation;
      pending = true;
      lock();
      status('Saving…');
      ackTimer = setTimeout(uncertain, ACK_TIMEOUT_MS);

      try {
        this.pushEvent('log_brew', attempt.payload, (reply) => {
          if (destroyed || id !== generation || !attempt) return;
          pending = false;
          clearTimeout(ackTimer);

          if (reply?.ok) {
            saved = true;
            // Retain the confirmation until reset. If storage fails, the
            // previous attempt still safely replays the server receipt.
            persist({ ...attempt, confirmed: reply });
            status(savedMessage(reply));
          } else if (reply?.rejected) {
            if (persist(null)) {
              attempt = null;
              status(reply.message || 'Not saved. Check the observation.');
            } else {
              status('Not saved. Could not clear the attempt; retry before editing.');
            }
          } else {
            status(reply?.message || 'No confirmation. Retry the same log.');
          }

          lock();
        })?.catch?.(() => {
          if (id === generation) uncertain();
        });
      } catch {
        uncertain();
      }
    });

    // Reload restores the exact finished observation rather than inventing
    // a duration or asking the user to re-enter potentially saved values.
    if (canSave) {
      try {
        const stored = JSON.parse(sessionStorage.getItem(key) || 'null');

        if (stored?.payload?.request_id && Number.isFinite(stored.payload.elapsed_seconds)) {
          attempt = stored;
          offset = stored.payload.elapsed_seconds * 1000;
          startedAt = stored.payload.started_at;
          finished = true;
          saved = stored.confirmed?.ok === true;
          for (const field of MEASUREMENTS) $(`#log_${field}`).value = stored.payload[field] ?? '';
          $('#timer-log').hidden = false;
          status(
            saved
              ? savedMessage(stored.confirmed)
              : 'Recovered an unconfirmed log. Retry the same attempt.'
          );
        }
      } catch {
        status('Recovery storage is unavailable. No automatic log was submitted.');
      }
    }

    lock();
    this.uncertainBrew = uncertain;
    draw();

    const interval = setInterval(draw, 200);
    this.cleanup = () => {
      destroyed = true;
      clearTimeout(ackTimer);
      clearInterval(interval);
      abort.abort();
    };
  },
  disconnected() {
    this.uncertainBrew?.();
  },
  destroyed() {
    this.cleanup?.();
  }
};
