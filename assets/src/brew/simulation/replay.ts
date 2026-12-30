import type { WaterSimulation, WaterSample, ResolvedPour } from './physics';

import { waterMotion } from './water-motion';

export type CameraCue = 'establish' | 'overhead' | 'macro' | 'settling';

interface VisualCue {
  t: number;
  cameraCue: CameraCue;
  stream: number;
  drain: number;
  headCm: number;
  drainedG: number;
  pooledG: number;
  surfaceClearG: number;
  retainedFraction: number;
  swirl: number;
  bloom: number;
  ripple: number;
  drainDropProgress: number;
}

export interface IdleReplayState extends VisualCue {
  idle: true;
  idleSeconds: number;
}

export interface ActiveReplayState extends VisualCue {
  idle: false;
  step: number;
  phase: string;
  sample: WaterSample;
  pouredG: number;
}

export type ReplayState = IdleReplayState | ActiveReplayState;

export const REPLAY_SPEED = 6;

export function formatTime(seconds: number) {
  const whole = Math.max(0, Math.floor(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

export function validateResolvedSchedule(pours: readonly ResolvedPour[]) {
  for (let index = 1; index < pours.length; index++) {
    const previous = pours[index - 1];

    if (previous.end_s > pours[index].start_s + 1e-8) {
      const cause = previous.assumed_rate ? ' (using the assumed rate)' : '';
      throw new Error(
        `Pour ${index + 1} starts before pour ${index} finishes${cause}. Adjust its start or set a faster rate.`
      );
    }
  }
}

/**
 * Map the water solver output into a shot and visual geometry cues.
 * Object and water surface scale are illustrative. No mass comes from animation curves.
 */
export function replayState(
  simulation: WaterSimulation | null,
  time: number,
  idleSeconds = 0
): ReplayState {
  if (!simulation) {
    return {
      idle: true,
      idleSeconds,
      t: 0,
      cameraCue: 'establish',
      stream: 0,
      drain: 0,
      headCm: 0,
      drainedG: 0,
      pooledG: 0,
      surfaceClearG: 0,
      retainedFraction: 0,
      swirl: 0,
      bloom: 0,
      ripple: 0,
      drainDropProgress: 0
    };
  }

  const sample = simulation.sample(time);

  const t = sample.time_s;
  const step = simulation.pours.findLastIndex((pour) => pour.start_s <= t);
  const active = sample.active_pour_indexes.at(-1);
  const current = simulation.pours[step];

  const elapsed = current ? t - current.start_s : 0;
  const sincePour = current ? t - current.end_s : 0;
  const done = t >= simulation.duration_s;
  const settling = active === undefined && step === simulation.pours.length - 1;
  const motion = waterMotion(simulation, sample);

  let phase = 'Waiting for first pour';
  let cue: CameraCue = 'establish';

  if (done) {
    phase = simulation.end_reason === 'tail_cap' ? 'Model time limit' : 'Surface clear threshold';
  } else if (active !== undefined) {
    phase = `Pour ${active + 1}`;
    cue = elapsed < Math.min(2, current.duration_s / 2) ? 'overhead' : 'macro';
  } else if (settling) {
    phase = 'Drawdown';
    cue = sincePour < 6 ? 'macro' : 'settling';
  } else if (step >= 0) {
    phase = 'Between pours';
    cue = sincePour < 5 ? 'macro' : 'overhead';
  }

  return {
    idle: false,
    t,
    step,
    phase,
    cameraCue: cue,
    sample,
    ...motion,
    drain: done ? 0 : motion.drain,
    headCm: sample.head_cm,
    pouredG: sample.poured_g,
    pooledG: sample.pooled_g,
    surfaceClearG: simulation.parameters.surface_clear_g,
    drainedG: sample.drained_g
  };
}
