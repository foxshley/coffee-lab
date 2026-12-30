const STEP_GUIDE_INTERVAL_MS = 100;

export function shouldDrawFrame(visualVisible, elapsedMs) {
  return visualVisible || elapsedMs >= STEP_GUIDE_INTERVAL_MS;
}

export function shouldContinueRendering({ running, webglVisible, idleOrbit, settling }) {
  return running || (webglVisible && (idleOrbit || settling));
}
