import type {
  Agitation,
  Pour,
  SimulationRecipe,
  WaterOverrides,
  WaterParameter,
  WaterParameters
} from '../domain/recipe';

import { equipmentAssumptions } from '../domain/equipment';
import { hydraulicInputs } from './hydraulics';
import {
  DEFAULT_WATER_PARAMETERS,
  WATER_PARAMETER_BOUNDS,
  WATER_MODEL_VERSION
} from '../domain/water-model';

export {
  DEFAULT_WATER_PARAMETERS,
  WATER_PARAMETER_BOUNDS,
  WATER_MODEL_VERSION,
  simulationSnapshot,
  restoreSimulationSnapshot
} from '../domain/water-model';

export type { WaterOverrides, WaterParameter, WaterParameters } from '../domain/recipe';

export interface ResolvedPour {
  readonly start_s: number;
  readonly end_s: number;
  readonly grams: number;
  readonly duration_s: number;
  readonly rate_g_s: number;
  readonly assumed_rate: boolean;
  readonly agitation: Agitation | null;
}

export interface WaterSample {
  time_s: number;
  poured_g: number;
  retained_g: number;
  pooled_g: number;
  drained_g: number;
  head_cm: number;
  drain_rate_g_s: number;
  pour_rate_g_s: number;
  active_pour_indexes: number[];
}

export interface WaterSimulation {
  readonly version: string;
  readonly parameters: Readonly<WaterParameters>;
  readonly model_overrides: Readonly<WaterOverrides>;
  readonly hydraulics: ReturnType<typeof hydraulicInputs>;
  readonly retained_capacity_g: number;
  readonly pours: readonly ResolvedPour[];
  readonly duration_s: number;
  readonly end_reason: 'surface_clear' | 'tail_cap';
  readonly overlapping_pours: boolean;
  sample(seconds: number): WaterSample;
  sampleObservation(seconds: number): WaterSample;
}

interface WaterState {
  poured: number;
  retained: number;
  pooled: number;
}

interface Drainage {
  drainCoefficient: number;
  conductance: number;
}

interface Segment extends Drainage {
  start: number;
  end: number;
  state: WaterState;
  active: number[];
  inflow: number;
}

const MAX_POURS = 30;
const MAX_SCHEDULE_S = 7200;
const RATE_MASS_TOLERANCE_G = 0.1;
const MAX_TAIL_S = WATER_PARAMETER_BOUNDS.max_tail_s[1];

function quantity(value: number, name: string, { zero = false } = {}): number {
  if (!Number.isFinite(value) || (zero ? value < 0 : value <= 0)) {
    throw new RangeError(`${name} must be a finite ${zero ? 'nonnegative' : 'positive'} number`);
  }
  return value;
}

function resolveParameters(recipe: SimulationRecipe, overrides: WaterOverrides): WaterParameters {
  const parameters = {
    ...DEFAULT_WATER_PARAMETERS,
    effective_area_cm2: equipmentAssumptions(recipe.equipment).areaCm2
  };

  for (const [name, value] of Object.entries(overrides)) {
    if (!Object.hasOwn(DEFAULT_WATER_PARAMETERS, name)) {
      throw new RangeError(`Unrecognized water-model parameter: ${name}`);
    }

    parameters[name as WaterParameter] = value;
  }

  for (const [name, [min, max]] of Object.entries(WATER_PARAMETER_BOUNDS)) {
    const value = parameters[name as WaterParameter];
    if (!Number.isFinite(value) || value < min || value > max) {
      throw new RangeError(`${name} must be in the range ${min} to ${max}`);
    }
  }

  return parameters;
}

function preparePour(pour: Pour, index: number, assumedRate: number): ResolvedPour {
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

function solvePoolMass(pooled: number, inflow: number, drainCoefficient: number, duration: number) {
  if (drainCoefficient === 0) return pooled + inflow * duration;

  const exponent = -drainCoefficient * duration;

  // Exact solution of d(pool)/dt = inflow - drainCoefficient * pool.
  // The first-order drain coefficient has units of s⁻¹.
  const inputWeight = exponent === 0 ? duration : -Math.expm1(exponent) / drainCoefficient;

  return pooled * Math.exp(exponent) + inflow * inputWeight;
}

// Retention consumes the new inflow before the remaining water reaches the
// pool. Previously pooled water can still drain during that wetting interval.
function advance(
  state: WaterState,
  inflow: number,
  duration: number,
  retainedCapacity: number,
  drainCoefficient: number
): WaterState {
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

function makeSegments(
  pours: readonly ResolvedPour[],
  retainedCapacity: number,
  drainage: (agitated: boolean) => Drainage
) {
  const boundaries = [...new Set([0, ...pours.flatMap((pour) => [pour.start_s, pour.end_s])])].sort(
    (a, b) => a - b
  );
  const segments: Segment[] = [];
  let state = { poured: 0, retained: 0, pooled: 0 };

  // Between pour boundaries the set of active pours and conductance are constant.
  const inputAt = (t: number) => {
    const active: number[] = [];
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
    const agitated = active.some(
      (index) => pours[index].agitation === 'swirl' || pours[index].agitation === 'stir'
    );
    const { drainCoefficient, conductance } = drainage(agitated);

    segments.push({ start, end, state, active, inflow, drainCoefficient, conductance });
    state = advance(state, inflow, end - start, retainedCapacity, drainCoefficient);
  }

  return { segments, last: boundaries[boundaries.length - 1], state };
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
export function createWaterSimulation(
  recipe: SimulationRecipe,
  overrides: WaterOverrides = {}
): WaterSimulation {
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

  function drainage(isAgitated: boolean): Drainage {
    const conductance = quantity(hydraulics.conductance(isAgitated), 'conductance', { zero: true });
    const drainCoefficient = quantity(conductance / gramsPerCm, 'drain coefficient', {
      zero: true
    });

    if (conductance > 0 && drainCoefficient === 0) {
      throw new RangeError('Drain coefficient underflows to zero');
    }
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
  // With no further inflow, solve the exponential decay for the first time
  // pooled mass reaches the visible surface-clear threshold.
  function timeToClear() {
    if (state.pooled <= parameters.surface_clear_g) return 0;
    if (drainCoefficient === 0) return Infinity;

    return (Math.log(state.pooled) - Math.log(parameters.surface_clear_g)) / drainCoefficient;
  }

  const tailToClear = timeToClear();
  const duration_s = last + Math.min(tailToClear, parameters.max_tail_s);
  const end_reason = tailToClear <= parameters.max_tail_s ? 'surface_clear' : 'tail_cap';

  function evaluate(t: number): WaterSample {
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

  function sample(seconds: number) {
    if (!Number.isFinite(seconds)) throw new RangeError('Sample time must be finite');
    return evaluate(Math.min(duration_s, Math.max(0, seconds)));
  }

  // Explicit observation-time evaluation beyond the visual end, within the hard tail limit.
  function sampleObservation(seconds: number) {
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
