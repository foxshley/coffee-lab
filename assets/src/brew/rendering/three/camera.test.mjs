import assert from 'node:assert/strict';
import test from 'node:test';
import { cameraPose, frameCamera, sceneFraming } from './camera.ts';

test('camera poses distinguish overhead and macro, preserving portrait framing', () => {
  const overhead = cameraPose({ cameraMode: 'overhead' });
  const macro = cameraPose({ cameraMode: 'macro' });

  assert.ok(overhead[1] > macro[1]);
  assert.ok(macro[2] < overhead[2]);
  assert.ok(frameCamera(macro, 0.5).y > frameCamera(macro, 1.5).y);
  assert.notDeepEqual(
    cameraPose({ cameraMode: 'auto', idle: true, idleSeconds: 0 }),
    cameraPose({ cameraMode: 'auto', idle: true, idleSeconds: 2 })
  );
});

test('framing centers the available scene and gives close shots room under the dock', () => {
  const full = sceneFraming(1280, 850, { top: 0, bottom: 850 }, false);
  assert.deepEqual(full, { offsetX: 0, offsetY: 0, distanceScale: 1 });

  const panel = sceneFraming(1280, 850, { top: 110, bottom: 690, right: 720 }, false);
  assert.ok(panel.offsetX > 0);
  assert.ok(panel.distanceScale > 1);

  const close = sceneFraming(390, 844, { top: 120, bottom: 510 }, true);
  assert.ok(close.offsetY > 0);
  assert.ok(close.distanceScale > 1);
});

test('short landscape framing reserves more height without changing desktop shots', () => {
  const phone = sceneFraming(844, 390, { top: 69, bottom: 273 }, true);
  const desktop = sceneFraming(1688, 780, { top: 138, bottom: 546 }, true);

  assert.ok(phone.distanceScale > desktop.distanceScale);
  assert.equal(desktop.distanceScale, (0.84 * 780) / 408);
  assert.equal(phone.offsetY, 24);

  const portrait = sceneFraming(320, 568, { top: 80, bottom: 314 }, true);
  assert.equal(portrait.distanceScale, (0.84 * 568) / 234);
});
