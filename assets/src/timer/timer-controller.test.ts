import assert from 'node:assert/strict';
import { test } from 'node:test';

import { attemptKey } from './log-attempt';
import { createTimerController, elapsedMs } from './timer-controller';
import type { BrewLogPayload, TimerEnvironment, TimerRecipe } from './timer-types';

const recipe: TimerRecipe = {
  recipe_slug: 'test-recipe',
  revision: 3,
  coffee_g: 6,
  pours: [
    { start_s: 0.5, grams: 18 },
    { start_s: 30, grams: 36 }
  ]
};

const key = attemptKey(recipe);

function fixture(canSave = true) {
  const values = new Map<string, string>();
  const requests: {
    payload: BrewLogPayload;
    resolve: (reply: unknown) => void;
    reject: () => void;
  }[] = [];

  const callbacks = new Map<number, { due: number; run: () => void }>();

  let now = 0;
  let wallClock = '2026-12-30T04:00:00.000Z';
  let identities = 0;
  let timerId = 0;
  let writeFails = false;
  let removeFails = false;

  const environment: TimerEnvironment = {
    monotonicNow: () => now,
    wallClockNow: () => wallClock,
    requestId: () => `test-request-${++identities}`,
    storage: {
      getItem: (name) => values.get(name) ?? null,
      setItem(name, value) {
        if (writeFails) throw new Error('Storage blocked');
        values.set(name, value);
      },
      removeItem(name) {
        if (removeFails) throw new Error('Storage blocked');
        values.delete(name);
      }
    },
    after(run, delay) {
      const id = ++timerId;
      callbacks.set(id, { due: now + delay, run });

      return () => callbacks.delete(id);
    }
  };

  function create() {
    return createTimerController({
      recipe,
      canSave,
      environment,
      send: (payload) =>
        new Promise((resolve, reject) => {
          // The complete payload must be durable before any network call.
          const stored = JSON.parse(values.get(key)!);
          assert.deepEqual(stored.payload, payload);

          requests.push({ payload, resolve, reject: () => reject(new Error('Disconnected')) });
        })
    });
  }

  function advance(milliseconds: number) {
    now += milliseconds;

    for (const [id, callback] of callbacks) {
      if (callback.due <= now) {
        callbacks.delete(id);
        callback.run();
      }
    }
  }

  return {
    values,
    requests,
    create,
    advance,
    setWallClock(value: string) {
      wallClock = value;
    },
    failWrites(value: boolean) {
      writeFails = value;
    },
    failRemoval(value: boolean) {
      removeFails = value;
    }
  };
}

test('real time derives from monotonic timestamps, not wall-clock jumps', () => {
  assert.equal(elapsedMs(0, 1000, 5000), 4000);
  assert.equal(elapsedMs(4000, null, 15000), 4000);
  assert.equal(elapsedMs(4000, 15000, 17400), 6400);
  assert.equal(elapsedMs(250, 1000, 800), 250);

  const f = fixture();
  const controller = f.create();
  const updates: number[] = [];
  const stop = controller.subscribe((view) => updates.push(view.activeStep));

  assert.equal(controller.snapshot().cue, 'Ready to start');

  controller.toggle();
  assert.equal(controller.snapshot().cue, 'First pour at 0:00');

  f.advance(500);
  controller.tick();
  assert.equal(controller.snapshot().activeStep, 0);
  assert.equal(updates.at(-1), 0);

  f.advance(1500);
  controller.toggle();
  assert.equal(controller.snapshot().elapsed, '0:02');
  assert.equal(controller.snapshot().toggleLabel, 'Resume');

  f.setWallClock('2030-01-01T00:00:00.000Z');
  f.advance(60_000);
  assert.equal(controller.snapshot().elapsed, '0:02');

  controller.toggle();
  f.advance(30_000);
  controller.finish();

  assert.equal(controller.snapshot().elapsed, '0:32');
  assert.equal(controller.snapshot().cue, 'Brew finished');
  assert.equal(controller.snapshot().logVisible, true);
  assert.equal(controller.snapshot().canToggle, false);

  stop();
  controller.dispose();
});

test('timeout, disconnect and reload preserve the exact observation and identity', async () => {
  const f = fixture();
  let controller = f.create();

  controller.toggle();
  f.advance(2300);
  controller.finish();
  controller.setMeasurement('rating', '4');
  controller.setMeasurement('beverage_g', '50.125');

  const initial = controller.submit();
  const sent = f.requests[0].payload;

  assert.equal(sent.actual_dose_g, null);
  assert.equal(sent.beverage_g, '50.125');
  assert.equal(sent.elapsed_seconds, 2);
  assert.equal(controller.snapshot().canSubmit, false);
  assert.equal(controller.snapshot().measurementsLocked, true);

  f.advance(10_000);

  assert.equal(controller.snapshot().canSubmit, true);
  assert.equal(controller.snapshot().canReset, false);

  const retry = controller.submit();
  assert.deepEqual(f.requests[1].payload, sent);

  // An earlier reply must not unlock or overwrite the current attempt.
  f.requests[0].resolve({ ok: false, rejected: true });
  await initial;
  assert.equal(controller.snapshot().canSubmit, false);

  controller.disconnected();
  assert.equal(controller.snapshot().canSubmit, true);
  controller.dispose();

  f.requests[1].reject();
  await retry;

  controller = f.create();
  assert.equal(controller.snapshot().elapsed, '0:02');
  assert.equal(controller.snapshot().measurements.rating, '4');
  assert.equal(controller.snapshot().measurements.beverage_g, '50.125');

  const reloaded = controller.submit();
  assert.deepEqual(f.requests[2].payload, sent);

  f.requests[2].resolve({ ok: true, extraction_yield: null });
  await reloaded;

  assert.equal(controller.snapshot().canSubmit, false);
  assert.equal(controller.snapshot().canReset, true);
  assert.equal(JSON.parse(f.values.get(key)!).confirmed.ok, true);

  controller.dispose();
  controller = f.create();

  assert.equal(controller.snapshot().canSubmit, false);
  assert.match(controller.snapshot().status, /Saved actual brew.*Extraction yield unavailable/);

  await controller.reset();

  assert.equal(f.values.has(key), false);
  assert.equal(controller.snapshot().cue, 'Ready to start');
  assert.equal(controller.snapshot().measurements.rating, '');
  controller.dispose();
});

test('a late confirmation can settle the original attempt before any retry', async () => {
  const f = fixture();
  const controller = f.create();

  controller.toggle();
  f.advance(1000);
  controller.finish();

  const request = controller.submit();
  f.advance(10_000);
  assert.equal(controller.snapshot().saveLabel, 'Retry same log');

  f.requests[0].resolve({ ok: true, extraction_yield: '12.50' });
  await request;

  assert.match(controller.snapshot().status, /Extraction yield: 12.50%/);
  assert.equal(controller.snapshot().canSubmit, false);
  controller.dispose();
});

test('explicit rejection unlocks corrections only after the attempt is cleared', async () => {
  const f = fixture();
  const controller = f.create();

  controller.toggle();
  f.advance(1000);
  controller.finish();
  controller.setMeasurement('actual_dose_g', '0.1');

  const first = controller.submit();
  const rejected = f.requests[0].payload;
  f.failRemoval(true);
  f.requests[0].resolve({ ok: false, rejected: true, message: 'Check the log values' });
  await first;

  assert.equal(controller.snapshot().measurementsLocked, true);
  assert.match(controller.snapshot().status, /Could not clear the recovery record/);
  controller.setMeasurement('actual_dose_g', '6');

  assert.equal(controller.snapshot().measurements.actual_dose_g, '0.1');

  f.failRemoval(false);
  const retry = controller.submit();
  assert.deepEqual(f.requests[1].payload, rejected);
  f.requests[1].resolve({ ok: false, rejected: true, message: 'Check the log values' });
  await retry;

  assert.equal(controller.snapshot().measurementsLocked, false);
  assert.equal(f.values.has(key), false);
  controller.setMeasurement('actual_dose_g', '6');

  const corrected = controller.submit();

  assert.notEqual(f.requests[2].payload.request_id, rejected.request_id);
  assert.equal(f.requests[2].payload.actual_dose_g, '6');

  f.requests[2].resolve({ ok: true, extraction_yield: '12.5' });
  await corrected;
  controller.dispose();
});

test('failed recovery storage blocks a new submission', async () => {
  const f = fixture();
  const controller = f.create();

  controller.toggle();
  f.advance(1000);
  controller.finish();
  f.failWrites(true);

  await controller.submit();

  assert.equal(f.requests.length, 0);
  assert.match(controller.snapshot().status, /No log was sent/);
  assert.equal(controller.snapshot().measurementsLocked, false);
  assert.equal(controller.snapshot().canSubmit, true);
  controller.dispose();
});

test('read-only timer runs and finishes without exposing or saving a log', async () => {
  const f = fixture(false);
  const controller = f.create();

  controller.toggle();
  f.advance(1000);
  controller.finish();
  await controller.submit();

  assert.equal(controller.snapshot().cue, 'Brew finished');
  assert.equal(controller.snapshot().logVisible, false);
  assert.equal(controller.snapshot().canSubmit, false);
  assert.equal(f.requests.length, 0);
  controller.dispose();
});

test('old recovery payload is replayed without new fields', async () => {
  const f = fixture();
  const payload = {
    request_id: 'legacy',
    started_at: '2026-01-01T00:00:00.000Z',
    elapsed_seconds: 60,
    actual_dose_g: '10',
    beverage_g: '120',
    tds_percent: null,
    rating: null,
    tasting_notes: null
  };
  f.values.set(key, JSON.stringify({ payload }));
  const controller = f.create();
  const pending = controller.submit();
  assert.deepEqual(f.requests[0].payload, payload);
  f.requests[0].resolve({ ok: true, extraction_yield: null });
  await pending;
  controller.dispose();
});

test('extended measurements remain exact through timeout and retry', async () => {
  const f = fixture();
  const controller = f.create();
  controller.toggle();
  f.advance(3000);
  controller.finish();
  controller.setMeasurement('actual_water_g', '50');
  controller.setDetails({ measured_pours: [{ start_s: 0, duration_s: 2, grams: 50 }] });
  controller.setDetails({
    scale_trace: { kind: 'scale_load', samples: [{ time_s: 0, grams: 0 }] }
  });
  const first = controller.submit();
  const payload = f.requests[0].payload;
  assert.equal(payload.measured_pours?.[0].grams, 50);
  assert.equal(payload.scale_trace?.kind, 'scale_load');
  f.advance(10000);
  const second = controller.submit();
  assert.deepEqual(f.requests[1].payload, payload);
  f.requests[0].reject();
  await first;
  f.requests[1].resolve({ ok: true, extraction_yield: null });
  await second;
  controller.dispose();
});

test('physical markers include pauses and continue after finish, while elapsed time stays active', async () => {
  const f = fixture();
  const controller = f.create();
  controller.markMeasurement('surface_clear_s');
  assert.equal(controller.snapshot().measurements.surface_clear_s, '');
  controller.toggle();
  f.advance(3000);
  controller.toggle();
  f.advance(9300);
  f.setWallClock('2027-01-01T00:00:00Z');
  controller.markMeasurement('surface_clear_s');
  assert.equal(controller.snapshot().measurements.surface_clear_s, '12.3');
  controller.finish();
  f.advance(2700);
  controller.markMeasurement('beverage_at_s');
  assert.equal(controller.snapshot().measurements.beverage_at_s, '15.0');
  assert.equal(controller.snapshot().elapsed, '0:03');
  await controller.reset();
  assert.equal(controller.snapshot().canMarkMeasurement, false);
  assert.equal(controller.snapshot().measurements.surface_clear_s, '');
});

test('markers cannot alter a submitted or recovered attempt', async () => {
  const f = fixture();
  const controller = f.create();
  controller.toggle();
  f.advance(10000);
  controller.markMeasurement('surface_clear_s');
  controller.finish();
  void controller.submit();
  assert.equal(f.requests.length, 1);
  f.advance(1000);
  controller.markMeasurement('surface_clear_s');
  assert.equal(controller.snapshot().measurements.surface_clear_s, '10.0');
  const restored = f.create();
  assert.equal(restored.snapshot().canMarkMeasurement, false);
  restored.markMeasurement('surface_clear_s');
  assert.equal(Number(restored.snapshot().measurements.surface_clear_s), 10);
});
