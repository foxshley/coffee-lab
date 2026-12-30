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
