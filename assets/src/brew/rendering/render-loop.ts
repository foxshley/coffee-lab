import { createOverheadScene } from './overhead/scene';
import { createScene } from './three/scene';
import { createViewController } from './view-controller';
import { shouldContinueRendering, shouldDrawFrame } from './frame-pacing';
import type { Renderer, RenderState, SceneViewport, ViewMode, ViewState } from './types';

export type { CameraMode, RenderEquipment, RenderState, ViewMode, ViewState } from './types';

interface Frame {
  state: RenderState;
  running: boolean;
  idleOrbit: boolean;
}

interface Options {
  canvas: HTMLCanvasElement;
  overhead: HTMLCanvasElement;
  viewport: () => SceneViewport;
  getFrame: (now: number) => Frame;
  onFrame?: (displayCapped: boolean) => void;
  onViewChange?: (view: ViewState) => void;
  onHidden?: (now: number) => void;
}

interface RendererFactories {
  create3D: (canvas: HTMLCanvasElement, viewport: Options['viewport']) => Renderer;
  create2D: (canvas: HTMLCanvasElement, viewport: Options['viewport']) => Renderer;
}

const PREFERENCE_KEY = 'coffee-lab.studio-view';
const CAMERA_SETTLE_MS = 1100;

function readPreference(): string {
  try {
    return (
      new URLSearchParams(window.location.search).get('view') ||
      localStorage.getItem(PREFERENCE_KEY) ||
      '3d'
    );
  } catch {
    return '3d';
  }
}

/**
 * The renderer owns browser listeners, GPU resources and frame scheduling.
 * The studio owns the playback clock and provides the current state on demand.
 */
export function mountRenderLoop(
  options: Options,
  factories: RendererFactories = { create3D: createScene, create2D: createOverheadScene }
) {
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  const abort = new AbortController();
  const listenerOptions = { signal: abort.signal };
  const views = createViewController({
    initialView: readPreference(),
    create3D: () => factories.create3D(options.canvas, options.viewport),
    create2D: () => factories.create2D(options.overhead, options.viewport)
  });

  let renderer: Renderer | null = null;
  let raf = 0;
  let lastDraw = -Infinity;
  let settleUntil = 0;
  let running = false;
  let idleOrbit = false;

  function configure() {
    renderer = views.configure(reduced.matches);

    options.onViewChange?.({
      mode: views.mode,
      reducedMotion: reduced.matches,
      unavailable: {
        '3d': views.unavailable('3d'),
        '2d': views.unavailable('2d')
      }
    });
  }

  function draw(now: number) {
    const frame = options.getFrame(now);
    running = frame.running;
    idleOrbit = frame.idleOrbit;
    let displayCapped = false;

    if (renderer) {
      try {
        displayCapped = Boolean(renderer.draw(frame.state));
      } catch {
        if (views.mode !== null) views.fail(views.mode);
        configure();
        // The fallback may need a frame after Svelte reveals its canvas.
        if (renderer) wake();
      }
    }

    options.onFrame?.(displayCapped);
  }

  function renderLoop(now: number) {
    raf = 0;
    if (document.hidden || abort.signal.aborted) return;

    if (shouldDrawFrame(Boolean(renderer), now - lastDraw)) {
      lastDraw = now;
      draw(now);
    }

    if (
      !raf &&
      shouldContinueRendering({
        running,
        webglVisible: views.mode === '3d',
        idleOrbit,
        settling: now < settleUntil
      })
    ) {
      raf = requestAnimationFrame(renderLoop);
    }
  }

  // Coalesce interactions into one animation frame. A stationary scene can
  // sleep indefinitely, and a static guide needs only its slower replay ticks.
  function wake(now = performance.now()) {
    if (abort.signal.aborted) return;
    settleUntil = now + CAMERA_SETTLE_MS;

    if (!renderer) {
      draw(now);
      lastDraw = now;
    }

    if (!raf && !document.hidden && (running || renderer)) {
      renderer?.resetClock();
      raf = requestAnimationFrame(renderLoop);
    }
  }

  function select(mode: ViewMode) {
    if (abort.signal.aborted || views.unavailable(mode)) return;
    views.select(mode);

    try {
      localStorage.setItem(PREFERENCE_KEY, mode);
    } catch {
      // A blocked preference store does not stop the current session.
    }

    configure();
    wake();
  }

  reduced.addEventListener(
    'change',
    () => {
      configure();
      wake();
    },
    listenerOptions
  );

  options.canvas.addEventListener(
    'webglcontextlost',
    (event) => {
      event.preventDefault();
      views.fail('3d');
      configure();
      wake();
    },
    listenerOptions
  );

  options.canvas.addEventListener(
    'webglcontextrestored',
    () => {
      views.restore('3d');
      configure();
      wake();
    },
    listenerOptions
  );

  window.addEventListener('resize', () => wake(), listenerOptions);
  document.addEventListener(
    'visibilitychange',
    () => {
      if (document.hidden) {
        options.onHidden?.(performance.now());
      } else {
        renderer?.resetClock();
        wake();
      }
    },
    listenerOptions
  );

  function dispose() {
    if (abort.signal.aborted) return;
    abort.abort();
    cancelAnimationFrame(raf);
    raf = 0;
    views.dispose();
    renderer = null;
  }

  configure();
  wake();

  return { wake, select, dispose };
}
