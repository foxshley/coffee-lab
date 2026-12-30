const STEP_GUIDE_INTERVAL_MS = 100;

export function shouldDrawFrame(webglVisible, elapsedMs) {
  return webglVisible || elapsedMs >= STEP_GUIDE_INTERVAL_MS;
}

export function shouldContinueRendering({ running, webglVisible, idleOrbit, settling }) {
  return running || (webglVisible && (idleOrbit || settling));
}
