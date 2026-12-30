import { equipmentAssumptions } from './equipment.mjs';
import { hydraulicInputs } from './hydraulics.mjs';

import model from '../../../priv/recipes/water-model-v2.json' with { type: 'json' };

/** Water only. These parameters are illustrative, not measurements or extraction coefficients. */
export const WATER_MODEL_VERSION = model.version;
const MAX_POURS = 30;
const MAX_SCHEDULE_S = 7200;
const RATE_MASS_TOLERANCE_G = 0.1;
const MAX_TAIL_S = model.parameters.max_tail_s.max;

export const DEFAULT_WATER_PARAMETERS = Object.freeze(
  Object.fromEntries(Object.entries(model.parameters).map(([name, spec]) => [name, spec.default]))
);

export const WATER_PARAMETER_BOUNDS = Object.freeze(
  Object.fromEntries(
    Object.entries(model.parameters).map(([name, spec]) => [
      name,
      Object.freeze([spec.min, spec.max])
    ])
  )
);

export function simulationSnapshot(overrides) {
  if (!overrides || typeof overrides !== 'object' || Array.isArray(overrides)) {
    throw new RangeError('Simulation overrides must be an object.');
  }

  for (const [name, value] of Object.entries(overrides)) {
    if (!Object.hasOwn(WATER_PARAMETER_BOUNDS, name))
      throw new RangeError(`Unrecognized water-model parameter: ${name}`);
    const [min, max] = WATER_PARAMETER_BOUNDS[name];
    if (!Number.isFinite(value) || value < min || value > max)
      throw new RangeError(`${name} must be in the range ${min} to ${max}`);
  }

  return { version: WATER_MODEL_VERSION, overrides: { ...overrides } };
}

export function restoreSimulationSnapshot(snapshot) {
  if (snapshot == null) return null;
  if (snapshot.version !== WATER_MODEL_VERSION || Object.keys(snapshot).length !== 2) {
    throw new RangeError(
      'Unsupported saved simulation model; the original replay cannot be restored.'
    );
  }
  return simulationSnapshot(snapshot.overrides).overrides;
}

function quantity(value, name, { zero = false } = {}) {
  if (!Number.isFinite(value) || (zero ? value < 0 : value <= 0)) {
    throw new RangeError(`${name} must be a finite ${zero ? 'nonnegative' : 'positive'} number`);
  }
  return value;
}

function resolveParameters(recipe, overrides) {
  const parameters = {
    ...DEFAULT_WATER_PARAMETERS,
    effective_area_cm2: equipmentAssumptions(recipe.equipment).areaCm2
  };

  for (const [name, value] of Object.entries(overrides)) {
    if (!Object.hasOwn(DEFAULT_WATER_PARAMETERS, name)) {
      throw new RangeError(`Unrecognized water-model parameter: ${name}`);
    }

    parameters[name] = value;
  }

  for (const [name, [min, max]] of Object.entries(WATER_PARAMETER_BOUNDS)) {
    const value = parameters[name];
    if (!Number.isFinite(value) || value < min || value > max) {
      throw new RangeError(`${name} must be in the range ${min} to ${max}`);
    }
  }

  return parameters;
}

function preparePour(pour, index, assumedRate) {
  const name = `pours[${index}]`;
  const start = quantity(pour.start_s, `${name}.start_s`, { zero: true });
  const grams = quantity(pour.grams, `${name}.grams`);
  const duration = pour.duration_s == null ? null : quantity(pour.duration_s, `${name}.duration_s`);
  const rate = pour.rate_g_s == null ? null : quantity(pour.rate_g_s, `${name}.rate_g_s`);
  if (
    duration !== null &&
    rate !== null &&
    Math.abs(duration * rate - grams) > RATE_MASS_TOLERANCE_G + 1e-8
  ) {
    throw new RangeError(`${name} rate and duration do not match its grams`);
  }
  // Recorded duration takes precedence over a concurrently recorded rounded rate.
  const resolvedDuration = duration ?? grams / (rate ?? assumedRate);
  quantity(resolvedDuration, `${name} resolved duration`);

  const end_s = start + resolvedDuration;
  if (!Number.isFinite(end_s) || end_s <= start) {
    throw new RangeError(`${name} cannot be represented on the model's time axis`);
  }
  if (end_s > MAX_SCHEDULE_S) {
    throw new RangeError(`${name} ends after the ${MAX_SCHEDULE_S}-second schedule limit`);
  }
  // Use the actual representable interval width, keeping its integral equal to grams.
  const duration_s = end_s - start;
  const rate_g_s = quantity(grams / duration_s, `${name} resolved rate`);

  return Object.freeze({
    start_s: start,
    end_s,
    grams,
    duration_s,
    rate_g_s,
    assumed_rate: duration === null && rate === null,
    agitation: pour.agitation ?? null
  });
}

function solvePoolMass(pooled, inflow, drainCoefficient, duration) {
  if (drainCoefficient === 0) return pooled + inflow * duration;
  const exponent = -drainCoefficient * duration;
  // Exact solution of d(pool)/dt = inflow - drainCoefficient * pool.
  // The first-order drain coefficient has units of s⁻¹.
  const inputWeight = exponent === 0 ? duration : -Math.expm1(exponent) / drainCoefficient;

  return pooled * Math.exp(exponent) + inflow * inputWeight;
}

// Retention consumes the new inflow before the remaining water reaches the
// pool. Previously pooled water can still drain during that wetting interval.
function advance(state, inflow, duration, retainedCapacity, drainCoefficient) {
  const incomingMass = inflow * duration;
  const remainingRetention = Math.max(0, retainedCapacity - state.retained);
  const absorbed = Math.min(incomingMass, remainingRetention);
  const flowDuration = inflow === 0 ? duration : Math.max(0, duration - absorbed / inflow);
  const pooled = solvePoolMass(
    state.pooled * Math.exp(-drainCoefficient * (duration - flowDuration)),
    inflow,
    drainCoefficient,
    flowDuration
  );
  const poured = state.poured + incomingMass;
  const retained = state.retained + absorbed;

  return {
    poured,
    retained,
    pooled: Math.min(Math.max(0, poured - retained), pooled)
  };
}

function makeSegments(pours, retainedCapacity, drainage) {
  const boundaries = [...new Set([0, ...pours.flatMap((pour) => [pour.start_s, pour.end_s])])].sort(
    (a, b) => a - b
  );
  const segments = [];
  let state = { poured: 0, retained: 0, pooled: 0 };
  const inputAt = (t) => {
    const active = [];
    let inflow = 0;
    pours.forEach((pour, index) => {
      if (t >= pour.start_s && t < pour.end_s) {
        active.push(index);
        inflow += pour.rate_g_s;
      }
    });
    quantity(inflow, 'combined interval inflow', { zero: true });

    return { active, inflow };
  };

  for (let i = 0; i < boundaries.length - 1; i++) {
    const start = boundaries[i];
    const end = boundaries[i + 1];
    const { active, inflow } = inputAt(start);
    const agitated = active.some((index) => ['swirl', 'stir'].includes(pours[index].agitation));
    const { drainCoefficient, conductance } = drainage(agitated);
    segments.push({ start, end, state, active, inflow, drainCoefficient, conductance });
    state = advance(state, inflow, end - start, retainedCapacity, drainCoefficient);
  }

  return { segments, last: boundaries.at(-1), state };
}

/**
 * Create a seekable, deterministic replay. Recipe values remain unchanged.
 *
 * Pool head is pooled mass / (water density * effective area). Outflow is
 * conductance * head. Water first fills a finite retained capacity. Then,
 * until the next pour edge, pool mass follows a linear reservoir equation.
 * The additive hydraulic resistances and agitation sensitivity are uncalibrated.
 * Grinder dial values are metadata; only an explicit particle-size assumption
 * changes model permeability.
 */
export function createWaterSimulation(recipe, overrides = {}) {
  const coffee = quantity(recipe.coffee_g, 'coffee_g');
  const parameters = resolveParameters(recipe, overrides);
  const water = quantity(recipe.water_g, 'water_g');
  if (
    !Array.isArray(recipe.pours) ||
    recipe.pours.length === 0 ||
    recipe.pours.length > MAX_POURS
  ) {
    throw new RangeError(`pours must contain 1 through ${MAX_POURS} steps`);
  }

  const pours = Object.freeze(
    recipe.pours.map((pour, index) => preparePour(pour, index, parameters.assumed_pour_rate_g_s))
  );
  const total = pours.reduce((sum, pour) => sum + pour.grams, 0);
  if (Math.abs(total - water) > Math.max(1e-8, water * Number.EPSILON * MAX_POURS)) {
    throw new RangeError('The sum of pour grams must equal water_g');
  }

  const gramsPerCm = quantity(
    parameters.effective_area_cm2 * parameters.water_density_g_cm3,
    'effective grams per cm'
  );
  const hydraulics = hydraulicInputs(recipe, parameters, overrides.drain_conductance_g_s_per_cm);
  const maxHead = quantity(water / gramsPerCm, 'maximum possible head', { zero: true });

  function drainage(isAgitated) {
    const conductance = quantity(hydraulics.conductance(isAgitated), 'conductance', { zero: true });
    const drainCoefficient = quantity(conductance / gramsPerCm, 'drain coefficient', {
      zero: true
    });
    if (conductance > 0 && drainCoefficient === 0)
      throw new RangeError('Drain coefficient underflows to zero');
    quantity(conductance * maxHead, 'maximum possible drain rate', { zero: true });

    return { drainCoefficient, conductance };
  }

  const calm = drainage(false);
  const agitated = drainage(true);
  parameters.drain_conductance_g_s_per_cm = calm.conductance;
  Object.freeze(parameters);

  const retainedCapacity = quantity(coffee * parameters.retention_g_per_g, 'retention capacity', {
    zero: true
  });
  const { segments, last, state } = makeSegments(pours, retainedCapacity, (isAgitated) =>
    isAgitated ? agitated : calm
  );
  const { drainCoefficient } = calm;
  const overlapping_pours = segments.some((segment) => segment.active.length > 1);
  const tailToClear =
    state.pooled <= parameters.surface_clear_g
      ? 0
      : drainCoefficient === 0
        ? Infinity
        : (Math.log(state.pooled) - Math.log(parameters.surface_clear_g)) / drainCoefficient;
  const duration_s = last + Math.min(tailToClear, parameters.max_tail_s);
  const end_reason = tailToClear <= parameters.max_tail_s ? 'surface_clear' : 'tail_cap';

  function evaluate(t) {
    const segment = t < last ? segments.find((interval) => t < interval.end) : null;
    const current = segment
      ? advance(
          segment.state,
          segment.inflow,
          t - segment.start,
          retainedCapacity,
          segment.drainCoefficient
        )
      : advance(state, 0, t - last, retainedCapacity, drainCoefficient);
    const head = current.pooled / gramsPerCm;

    return {
      time_s: t,
      poured_g: current.poured,
      retained_g: current.retained,
      pooled_g: current.pooled,
      drained_g: Math.max(0, current.poured - current.retained - current.pooled),
      head_cm: head,
      drain_rate_g_s: (segment?.conductance ?? calm.conductance) * head,
      pour_rate_g_s: segment?.inflow ?? 0,
      active_pour_indexes: [...(segment?.active ?? [])]
    };
  }

  function sample(seconds) {
    if (!Number.isFinite(seconds)) throw new RangeError('Sample time must be finite');
    return evaluate(Math.min(duration_s, Math.max(0, seconds)));
  }

  // Explicit observation-time evaluation beyond the visual end, within the hard tail limit.
  function sampleObservation(seconds) {
    quantity(seconds, 'observation time', { zero: true });
    if (seconds > last + MAX_TAIL_S) {
      throw new RangeError('Observation time exceeds the supported post-pour horizon');
    }
    return evaluate(seconds);
  }

  return Object.freeze({
    version: WATER_MODEL_VERSION,
    parameters,
    model_overrides: Object.freeze({ ...overrides }),
    hydraulics,
    retained_capacity_g: retainedCapacity,
    pours,
    duration_s,
    end_reason,
    overlapping_pours,
    sample,
    sampleObservation
  });
}
