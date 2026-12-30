import assert from 'node:assert/strict';
import test from 'node:test';

import { replayState } from '../simulation/replay.ts';
import { mountRenderLoop } from './render-loop.ts';

function fixture(t, { initialView = '3d', reducedMotion = false, running = false } = {}) {
  const reduced = new EventTarget();
  reduced.matches = reducedMotion;
  const fakeWindow = new EventTarget();
  fakeWindow.matchMedia = () => reduced;
  fakeWindow.location = { search: '?view=' + initialView };
  const fakeDocument = new EventTarget();
  fakeDocument.hidden = false;

  const pending = new Map();
  let nextFrame = 1;
  const globals = {
    window: fakeWindow,
    document: fakeDocument,
    localStorage: { getItem: () => null, setItem() {} },
    requestAnimationFrame: (callback) => {
      const id = nextFrame++;
      pending.set(id, callback);
      return id;
    },
    cancelAnimationFrame: (id) => pending.delete(id)
  };

  const restoreGlobals = [];
  for (const [name, value] of Object.entries(globals)) {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    restoreGlobals.push(() => {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
    });
  }

  const canvas = new EventTarget();
  const overhead = new EventTarget();
  const calls = [];
  const times = [];
  const views = [];
  let failNextDraw = false;
  let idleOrbit = false;
  const factory = (mode) => () => {
    calls.push('create:' + mode);
    return {
      draw(frame) {
        calls.push('draw:' + mode);
        assert.equal(frame.cameraMode, 'auto');

        if (failNextDraw) {
          failNextDraw = false;
          throw new Error('Renderer unavailable');
        }
        return false;
      },
      resetClock: () => calls.push('clock:' + mode),
      dispose: () => calls.push('dispose:' + mode)
    };
  };

  const lifecycle = mountRenderLoop(
    {
      canvas,
      overhead,
      viewport: () => ({ top: 0, bottom: 500 }),
      getFrame(now) {
        times.push(now);
        return {
          state: { ...replayState(null, 0), cameraMode: 'auto' },
          running,
          idleOrbit
        };
      },
      onViewChange: (view) => views.push(view),
      onHidden() {
        calls.push('hidden');
        running = false;
      }
    },
    { create3D: factory('3d'), create2D: factory('2d') }
  );

  t.after(() => {
    lifecycle.dispose();
    restoreGlobals.forEach((restore) => restore());
  });

  function step(now) {
    const scheduled = [...pending.values()];
    pending.clear();
    scheduled.forEach((callback) => callback(now));
  }

  return {
    lifecycle,
    canvas,
    reduced,
    document: fakeDocument,
    window: fakeWindow,
    calls,
    times,
    views,
    pending,
    step,
    setRunning(value) {
      running = value;
    },
    setOrbit(value) {
      idleOrbit = value;
    },
    failDraw() {
      failNextDraw = true;
    }
  };
}

test('manual camera settles and sleeps, while wakes coalesce into one frame', (t) => {
  const f = fixture(t);
  f.lifecycle.wake(0);
  f.lifecycle.wake(0);
  assert.equal(f.pending.size, 1);

  f.step(10);
  f.step(1050);
  f.step(1120);
  assert.deepEqual(f.times, [10, 1050, 1120]);
  assert.equal(f.pending.size, 0);

  f.lifecycle.wake(1200);
  f.lifecycle.wake(1210);
  assert.equal(f.pending.size, 1);

  f.setOrbit(true);
  f.step(3000);
  assert.equal(f.pending.size, 1);

  f.lifecycle.dispose();
  f.window.dispatchEvent(new Event('resize'));
  assert.equal(f.pending.size, 0);
  assert.equal(f.calls.filter((call) => call === 'dispose:3d').length, 1);
});

test('context loss restores the original preference without restarting playback', (t) => {
  const f = fixture(t, { running: true });
  f.step(100);
  assert.equal(f.views.at(-1).mode, '3d');

  const lost = new Event('webglcontextlost', { cancelable: true });
  f.canvas.dispatchEvent(lost);
  assert.ok(lost.defaultPrevented);
  assert.equal(f.views.at(-1).mode, '2d');
  assert.equal(f.views.at(-1).unavailable['3d'], true);

  f.step(150);
  assert.equal(f.pending.size, 1);
  f.canvas.dispatchEvent(new Event('webglcontextrestored'));
  assert.equal(f.views.at(-1).mode, '3d');
  f.step(200);

  assert.deepEqual(f.times, [100, 150, 200]);
  assert.deepEqual(
    f.calls.filter((call) => /^(create|dispose):/.test(call)),
    ['create:3d', 'dispose:3d', 'create:2d', 'dispose:2d', 'create:3d']
  );
});

test('a failed render wakes the fallback even when the replay is paused', (t) => {
  const f = fixture(t);
  f.failDraw();
  f.step(100);

  assert.equal(f.views.at(-1).mode, '2d');
  assert.equal(f.pending.size, 1);
  f.step(120);
  assert.equal(f.calls.at(-1), 'draw:2d');
  assert.equal(f.pending.size, 0);
});

test('reduced motion keeps lower-frequency guide ticks and pauses on visibility loss', (t) => {
  const f = fixture(t, { reducedMotion: true, running: true });
  assert.equal(f.views.at(-1).mode, null);
  assert.deepEqual(f.calls, []);

  const initial = f.times[0];
  f.step(initial + 50);
  assert.equal(f.times.length, 1);
  f.step(initial + 150);
  assert.equal(f.times.length, 2);

  f.document.hidden = true;
  f.document.dispatchEvent(new Event('visibilitychange'));
  f.step(initial + 200);
  assert.deepEqual(f.calls, ['hidden']);
  assert.equal(f.pending.size, 0);

  f.document.hidden = false;
  f.document.dispatchEvent(new Event('visibilitychange'));
  assert.equal(f.times.length, 3);
  assert.equal(f.pending.size, 0);
});
