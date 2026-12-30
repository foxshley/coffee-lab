import type { Agitation, SimulationRecipe, WaterOverrides } from '../domain/recipe';

import { createWaterSimulation } from './physics';

export interface MeasuredPour {
  start_s: number;
  duration_s: number;
  grams: number;
  agitation?: Agitation | null;
}

export interface WaterObservations {
  pours: readonly MeasuredPour[];
  surface_clear_s?: number | null;
  beverage_g?: number | null;
  beverage_at_s?: number | null;
}

interface Residual {
  observed: number;
  modeled: number;
  residual: number;
}

type SurfaceComparison =
  | Residual
  | {
      observed: number;
      modeled: null;
      residual: null;
      reason: 'model_tail_cap';
    };

interface BeverageComparison extends Residual {
  at_s: number;
  beyond_replay_end: boolean;
  modeled_quantity: string;
}

function measuredNumber(value: number | null | undefined, name: string, zero = false): number {
  if (value == null || !Number.isFinite(value) || (zero ? value < 0 : value <= 0)) {
    throw new RangeError(`${name} must be explicitly measured and finite`);
  }
  return value;
}

function residual(observed: number, modeled: number): Residual {
  return { observed, modeled, residual: modeled - observed };
}

/**
 * Compare one measured brew against a specified model. Never fit or modify recipe data.
 *
 * observations.pours: measured [{ start_s, duration_s, grams }] from brew start.
 * observations.surface_clear_s: optional observed end of visible standing water.
 * observations.beverage_g and beverage_at_s: optional measured mass/time pair.
 *
 * The beverage residual compares water-only drained mass with actual beverage
 * mass (which includes dissolved solids); it is not a pure water measurement.
 */
export function compareWaterObservation(
  recipe: SimulationRecipe,
  observations: WaterObservations,
  overrides: WaterOverrides = {}
) {
  if (!Array.isArray(observations?.pours) || observations.pours.length === 0) {
    throw new RangeError('A complete measured pour schedule is required');
  }

  const pours = observations.pours.map((pour, index) => ({
    start_s: measuredNumber(pour.start_s, `pours[${index}].start_s`, true),
    duration_s: measuredNumber(pour.duration_s, `pours[${index}].duration_s`),
    grams: measuredNumber(pour.grams, `pours[${index}].grams`),
    agitation: pour.agitation ?? null
  }));

  for (let i = 1; i < pours.length; i++) {
    // Decimal input can produce a tiny rounding difference at an adjacent boundary.
    const previousEnd = pours[i - 1].start_s + pours[i - 1].duration_s;
    if (previousEnd > pours[i].start_s + 1e-8) {
      throw new RangeError('Measured pours must be ordered and non-overlapping');
    }
  }

  const measuredWater = pours.reduce((sum, pour) => sum + pour.grams, 0);
  const sim = createWaterSimulation(
    {
      ...recipe,
      water_g: measuredWater,
      pours
    },
    overrides
  );
  const finalPourEnd = sim.pours[sim.pours.length - 1].end_s;

  let surface_clear_s: SurfaceComparison | null = null;

  if (observations.surface_clear_s != null) {
    const observed = measuredNumber(observations.surface_clear_s, 'surface_clear_s', true);
    if (observed < finalPourEnd)
      throw new RangeError('Final surface-clear observation precedes final pour end');
    surface_clear_s =
      sim.end_reason === 'surface_clear'
        ? residual(observed, sim.duration_s)
        : { observed, modeled: null, residual: null, reason: 'model_tail_cap' };
  }

  let beverage_g: BeverageComparison | null = null;
  const hasMass = observations.beverage_g != null;
  const hasTime = observations.beverage_at_s != null;

  if (hasMass !== hasTime) throw new RangeError('Beverage mass requires its measurement time');
  if (hasMass) {
    const observed = measuredNumber(observations.beverage_g, 'beverage_g', true);
    const time = measuredNumber(observations.beverage_at_s, 'beverage_at_s', true);
    if (time < finalPourEnd)
      throw new RangeError('Final beverage measurement precedes final pour end');
    const predicted = sim.sampleObservation(time);
    beverage_g = {
      ...residual(observed, predicted.drained_g),
      at_s: time,
      beyond_replay_end: time > sim.duration_s,
      modeled_quantity: 'drained water, excluding dissolved coffee solids'
    };
  }

  return {
    version: sim.version,
    parameters: sim.parameters,
    model_overrides: sim.model_overrides,
    measured_water_g: measuredWater,
    target_water_g: recipe.water_g,
    model_end_reason: sim.end_reason,
    surface_clear_s,
    beverage_g
  };
}
