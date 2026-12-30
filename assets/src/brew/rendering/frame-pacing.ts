const STEP_GUIDE_INTERVAL_MS = 100;

export function shouldDrawFrame(visualVisible: boolean, elapsedMs: number) {
  return visualVisible || elapsedMs >= STEP_GUIDE_INTERVAL_MS;
}

export function shouldContinueRendering({
  running,
  webglVisible,
  idleOrbit,
  settling
}: {
  running: boolean;
  webglVisible: boolean;
  idleOrbit: boolean;
  settling: boolean;
}) {
  return running || (webglVisible && (idleOrbit || settling));
}
