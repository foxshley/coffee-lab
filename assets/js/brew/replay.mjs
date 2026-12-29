export const REPLAY_SPEED = 6;
const clamp = (n, lo = 0, hi = 1) => Math.max(lo, Math.min(n, hi));

export function formatTime(seconds) {
  const whole = Math.max(0, Math.floor(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

export function validateResolvedSchedule(pours) {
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
export function replayState(simulation, time, idleSeconds = 0) {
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
      bloom: 0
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
  const stirs = current?.agitation === 'stir' || current?.agitation === 'swirl';
  const agitation = stirs ? clamp(elapsed / 2) * clamp((current.end_s + 4 - t) / 4) : 0;

  let phase = 'Waiting for first pour';
  let cue = 'establish';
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
    stream: Math.sqrt(clamp(sample.pour_rate_g_s / 10)),
    drain: done ? 0 : sample.drain_rate_g_s,
    headCm: sample.head_cm,
    pouredG: sample.poured_g,
    pooledG: sample.pooled_g,
    surfaceClearG: simulation.parameters.surface_clear_g,
    drainedG: sample.drained_g,
    retainedFraction: clamp(
      sample.retained_g / Math.max(0.01, simulation.sample(simulation.duration_s).retained_g)
    ),
    swirl: agitation,
    bloom: step === 0 && sample.pooled_g > 0 ? clamp(1 - t / 32) : 0
  };
}
