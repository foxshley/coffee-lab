import type { Recipe } from '../domain/recipe';
import type { WaterSimulation } from '../simulation/physics';
import type { ExperimentMode } from './brew-experiment';

export interface StudioPlayback {
  recipe: Recipe;
  replayRecipe: Recipe;
  simulation: WaterSimulation;
  position: number;
  editableRevision: boolean;
  experiment?: ExperimentMode;
}

/**
 * Keep one replay in memory for the current document. The renderer is disposed
 * on navigation, but its deterministic model can be resumed at the same time.
 * Opening an explicit recipe or starting a new one consumes the old replay.
 */
let suspended: StudioPlayback | null = null;

export function suspendStudioPlayback(playback: StudioPlayback | null): void {
  suspended = playback;
}

export function takeStudioPlayback(resume: boolean): StudioPlayback | null {
  const previous = suspended;
  suspended = null;
  return resume ? previous : null;
}
