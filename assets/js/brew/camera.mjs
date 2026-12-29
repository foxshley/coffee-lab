// Pose: azimuth, elevation, distance, look target Y, vertical FOV.
const POSES = {
  establish: [0.28, 0.43, 7.55, 1.67, 36],
  overhead: [0.36, 1.43, 5.25, 2.48, 40],
  macro: [0.67, 0.67, 3.85, 2.39, 39],
  settling: [0.98, 0.32, 4.85, 0.93, 36]
};

export function cameraPose({ idle, idleSeconds = 0, cameraMode, cameraCue }) {
  if (cameraMode !== 'auto') return POSES[cameraMode];
  if (!idle) return POSES[cameraCue] ?? POSES.establish;
  const fraction = 0.5 + 0.5 * Math.sin(idleSeconds * 0.36);
  // Keep the complete brewer and server above the setup dock in idle.
  // Replay cues retain their closer, previously accepted choreography.
  const wide = [0.3, 0.61, 8.45, 1.68, 36];
  const other = [0.46, 0.66, 8.25, 1.68, 36];
  return wide.map((value, i) => value + (other[i] - value) * fraction);
}

export function frameCamera(pose, aspect) {
  const [azimuth, elevation, distance, targetY, fov] = pose;
  // Back up on portrait screens to preserve width in the narrower frame.
  const d = distance * Math.max(1, (distance > 6.5 ? 0.67 : 0.79) / aspect);
  return {
    x: Math.sin(azimuth) * Math.cos(elevation) * d,
    y: targetY + Math.sin(elevation) * d,
    z: Math.cos(azimuth) * Math.cos(elevation) * d,
    targetY,
    fov
  };
}
