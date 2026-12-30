import type { CameraCue } from '../../simulation/replay';
import type { CameraMode, SceneViewport } from '../types';

// Pose: azimuth, elevation, distance, look target Y, vertical FOV.
type Pose = [azimuth: number, elevation: number, distance: number, targetY: number, fov: number];

const POSES: Record<CameraCue, Pose> = {
  establish: [0.27, 0.42, 7.6, 1.68, 36],
  overhead: [0.31, 1.42, 5.22, 2.47, 40],
  macro: [0.72, 0.68, 3.95, 2.42, 37.5],
  settling: [0.83, 0.29, 4.65, 1.08, 36]
};

export function cameraPose({
  idle,
  idleSeconds = 0,
  cameraMode,
  cameraCue
}: {
  idle?: boolean;
  idleSeconds?: number;
  cameraMode?: CameraMode;
  cameraCue?: CameraCue;
}): Pose {
  if (cameraMode && cameraMode !== 'auto') return POSES[cameraMode] ?? POSES.establish;
  if (!idle) return (cameraCue ? POSES[cameraCue] : undefined) ?? POSES.establish;

  // A shallow elliptical orbit keeps both the filter rim and the server feet
  // in the hero shot. Replay cues retain their closer composition.
  const drift = idleSeconds * 0.24;

  return [
    0.39 + 0.1 * Math.sin(drift),
    0.6 + 0.035 * Math.cos(drift),
    8.21 + 0.16 * Math.cos(drift + 0.7),
    1.67,
    36
  ];
}

/** Dampen shot changes in orbit space so the camera never cuts through the subject. */
export function easeCameraPose(previous: Pose | null, next: Pose, elapsedSeconds: number): Pose {
  if (!previous) return [...next];
  const elapsed = Math.max(0, Math.min(0.1, elapsedSeconds));
  const blend = 1 - Math.exp(-elapsed * 4.8);

  return next.map((value, index) => previous[index] + (value - previous[index]) * blend) as Pose;
}

export function frameCamera(pose: Pose, aspect: number) {
  const [azimuth, elevation, distance, targetY, fov] = pose;
  // Close shots need a little more room on portrait screens. This ratio
  // changes continuously so a dissolving shot cannot pop at a distance cutoff.
  const close = Math.max(0, Math.min(1, (7.1 - distance) / 3.2));
  const portraitRatio = 0.67 + 0.12 * close;
  const d = distance * Math.max(1, portraitRatio / Math.max(0.24, aspect));

  return {
    x: Math.sin(azimuth) * Math.cos(elevation) * d,
    y: targetY + Math.sin(elevation) * d,
    z: Math.cos(azimuth) * Math.cos(elevation) * d,
    targetY,
    fov
  };
}

/** Fit the subject into the unobstructed scene, excluding the dock and inspector. */
export function sceneFraming(
  width: number,
  height: number,
  viewport: SceneViewport,
  close: boolean
) {
  const left = Math.max(0, viewport.left ?? 0);
  const right = Math.min(width, viewport.right ?? width);
  const top = Math.max(0, viewport.top);
  const bottom = Math.min(height, viewport.bottom);
  const freeWidth = Math.max(width * 0.15, right - left);
  const freeHeight = Math.max(height * 0.22, bottom - top);

  // Low landscape viewports reserve extra headroom for the dock and stream.
  // Introduce the margin gradually, leaving wider desktop shots unchanged.
  const shortLandscape = width > height ? Math.max(0, Math.min(1, (560 - height) / 160)) : 0;
  const verticalFit = (close ? 0.84 : 0.68) + shortLandscape * (close ? 0.16 : 0.1);

  return {
    offsetX: width / 2 - (left + right) / 2,
    offsetY: height / 2 - (top + bottom) / 2,
    distanceScale: Math.max(1, (verticalFit * height) / freeHeight, (0.65 * width) / freeWidth)
  };
}
