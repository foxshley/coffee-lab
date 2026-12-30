import type { Renderer, ViewMode } from './types';

interface ControllerOptions {
  create3D: () => Renderer;
  create2D: () => Renderer;
  initialView?: string;
}

// A single renderer owns the scene at a time. The playback clock belongs to
// the studio, so switching views never changes the recipe or simulation.
export function createViewController({
  create3D,
  create2D,
  initialView = '3d'
}: ControllerOptions) {
  const factories = { '3d': create3D, '2d': create2D };
  const failed = new Set<ViewMode>();
  let preferred: ViewMode = initialView === '2d' ? '2d' : '3d';
  let mode: ViewMode | null = null;
  let renderer: Renderer | null = null;

  function dispose() {
    renderer?.dispose();
    renderer = null;
    mode = null;
  }

  function fail(view: ViewMode) {
    failed.add(view);
    if (mode === view) dispose();
  }

  function restore(view: ViewMode) {
    failed.delete(view);
  }

  function select(view: ViewMode) {
    if (Object.hasOwn(factories, view)) preferred = view;
  }

  function configure(reducedMotion: boolean) {
    if (reducedMotion) {
      dispose();
      return null;
    }

    const candidates: ViewMode[] = preferred === '3d' ? ['3d', '2d'] : ['2d'];

    for (const candidate of candidates) {
      if (failed.has(candidate)) continue;
      if (candidate === mode && renderer) return renderer;

      dispose();

      try {
        renderer = factories[candidate]();
        mode = candidate;

        return renderer;
      } catch {
        fail(candidate);
      }
    }

    dispose();

    return null;
  }

  return {
    configure,
    select,
    fail,
    restore,
    dispose,
    unavailable: (view: ViewMode) => failed.has(view),
    get mode() {
      return mode;
    }
  };
}
