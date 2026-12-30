import assert from 'node:assert/strict';
import test from 'node:test';
import { cameraPose, frameCamera } from './camera.ts';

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
