import type { WaterSimulation, WaterSample } from './physics';

const REFERENCE_POUR_RATE_G_S = 10;
const GRAVITY_M_S2 = 9.81;
const ASSUMED_EXIT_SPEED_M_S = 0.65;
// A display packet is larger than a single droplet to keep 6× replay legible.
const VISUAL_DROP_PACKET_G = 2.5;
const FULL_RIPPLE_HEAD_CM = 0.32;
const BLOOM_RISE_S = 2.4;
const BLOOM_DECAY_S = 18;
const RIPPLE_RISE_S = 0.55;
const RIPPLE_DECAY_S = 1.8;
const SWIRL_RISE_S = 1.2;
const SWIRL_DECAY_S = 3.2;

const AGITATION_STRENGTH = Object.freeze({ minimal: 0.16, swirl: 0.65, stir: 0.9 });
const clampUnit = (value: number) => Math.max(0, Math.min(1, value));
const flowStrength = (rate: number) => Math.sqrt(clampUnit(rate / REFERENCE_POUR_RATE_G_S));

/** Relative jet radius at the given vertical drop from the nozzle, in metres. */
export function jetRadiusScale(fallMeters: number) {
  if (!Number.isFinite(fallMeters) || fallMeters < 0) {
    throw new RangeError('Jet fall distance must be finite and nonnegative');
  }

  // Gravity increases speed down the jet. Continuity keeps volume per second
  // constant, so the radius scales as sqrt(exit speed / local speed).
  const speedSquaredRatio = 1 + (2 * GRAVITY_M_S2 * fallMeters) / ASSUMED_EXIT_SPEED_M_S ** 2;

  return speedSquaredRatio ** -0.25;
}

function dampedResponse(age: number, duration: number, riseTime: number, decayTime: number) {
  const drivenTime = Math.min(age, duration);
  const settlingTime = Math.max(0, age - duration);

  return -Math.expm1(-drivenTime / riseTime) * Math.exp(-settlingTime / decayTime);
}

/** Derive seekable visual cues from one v2 solver sample without altering water mass. */
export function waterMotion(simulation: WaterSimulation, sample: WaterSample) {
  const time = sample.time_s;
  const retainedCapacity = simulation.retained_capacity_g;
  const retainedFraction =
    retainedCapacity > 0 ? clampUnit(sample.retained_g / retainedCapacity) : 0;
  const { surface_clear_g, effective_area_cm2, water_density_g_cm3 } = simulation.parameters;
  const clearHeadCm = surface_clear_g / (effective_area_cm2 * water_density_g_cm3);
  const surfaceCoverage = clampUnit((sample.head_cm - clearHeadCm) / FULL_RIPPLE_HEAD_CM);
  const wetContact = Math.max(retainedFraction, surfaceCoverage);

  let firstPourStart = Infinity;
  let ripples = 0;
  let rotation = 0;

  for (const pour of simulation.pours) {
    firstPourStart = Math.min(firstPourStart, pour.start_s);
    const age = time - pour.start_s;
    if (age <= 0) continue;

    const strength =
      pour.agitation !== null && Object.hasOwn(AGITATION_STRENGTH, pour.agitation)
        ? AGITATION_STRENGTH[pour.agitation as keyof typeof AGITATION_STRENGTH]
        : 0;
    const rippleResponse = dampedResponse(age, pour.duration_s, RIPPLE_RISE_S, RIPPLE_DECAY_S);
    ripples += (0.75 * flowStrength(pour.rate_g_s) + 0.42 * strength) * rippleResponse;

    // Minimal agitation excites the surface without implying a deliberate rotation.
    if (pour.agitation === 'swirl' || pour.agitation === 'stir') {
      rotation += strength * dampedResponse(age, pour.duration_s, SWIRL_RISE_S, SWIRL_DECAY_S);
    }
  }

  const wettingAge = Math.max(0, time - firstPourStart);
  // First contact releases trapped gas as the bed wets, before any pool forms.
  // This envelope is illustrative, not a prediction of gas, extraction or TDS.
  const bloom =
    retainedFraction *
    -Math.expm1(-wettingAge / BLOOM_RISE_S) *
    Math.exp(-wettingAge / BLOOM_DECAY_S);

  return {
    stream: flowStrength(sample.pour_rate_g_s),
    drain: sample.drain_rate_g_s,
    retainedFraction,
    bloom,
    swirl: clampUnit(rotation * wetContact),
    ripple: clampUnit(ripples * surfaceCoverage),
    // Use integrated outflow so a rate change cannot reset the drop cycle.
    // A packet represents a visible portion of water, not a measured drop size.
    drainDropProgress: sample.drained_g / VISUAL_DROP_PACKET_G
  };
}
