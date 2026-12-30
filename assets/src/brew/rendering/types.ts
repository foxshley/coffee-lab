import type { Equipment } from '../domain/recipe';
import type { ReplayState } from '../simulation/replay';

export type CameraMode = 'auto' | 'overhead' | 'macro';
export type ViewMode = '3d' | '2d';

export type RenderEquipment = Omit<Partial<Equipment>, 'dripper'> & {
  dripper?: Equipment['dripper'] | null;
};

// Renderers receive the current replay sample, never the editable recipe itself.
export type RenderState = ReplayState & {
  cameraMode: CameraMode;
  equipment?: RenderEquipment | null;
  coffeeG?: number;
};

/** Visible scene area after persistent controls and contextual sheets. */
export interface SceneViewport {
  top: number;
  bottom: number;
  left?: number;
  right?: number;
}

export interface Renderer {
  draw(state: RenderState): boolean | void;
  dispose(): void;
  resetClock(): void;
}

export interface ViewState {
  mode: ViewMode | null;
  reducedMotion: boolean;
  unavailable: Record<ViewMode, boolean>;
}
