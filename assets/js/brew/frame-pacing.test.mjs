import assert from 'node:assert/strict';
import { test } from 'node:test';
import { shouldDrawFrame, shouldContinueRendering } from './frame-pacing.mjs';

test('WebGL draws every refresh during camera changes, including high-refresh displays', () => {
  for (const refreshRate of [30, 60, 90, 120, 144]) {
    assert.equal(shouldDrawFrame(true, 1000 / refreshRate), true);
  }
});

test('the non-WebGL step guide keeps its lower update rate', () => {
  assert.equal(shouldDrawFrame(false, 16.7), false);
  assert.equal(shouldDrawFrame(false, 99), false);
  assert.equal(shouldDrawFrame(false, 100), true);
});

test('the manual camera stops scheduling frames after it settles', () => {
  const manual = { running: false, webglVisible: true, idleOrbit: false };

  assert.equal(shouldContinueRendering({ ...manual, settling: true }), true);
  assert.equal(shouldContinueRendering({ ...manual, settling: false }), false);
  assert.equal(shouldContinueRendering({ ...manual, idleOrbit: true, settling: false }), true);
});

test('playback remains active even when WebGL is unavailable', () => {
  const guide = { webglVisible: false, idleOrbit: true, settling: true };

  assert.equal(shouldContinueRendering({ ...guide, running: true }), true);
  assert.equal(shouldContinueRendering({ ...guide, running: false }), false);
});
