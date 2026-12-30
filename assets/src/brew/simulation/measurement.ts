import type { SimulationRecipe, WaterOverrides } from '../domain/recipe';
import { isAgitation } from '../domain/recipe';

import { compareWaterObservation } from './calibration';

export interface MeasuredPourInputs {
  start: string;
  duration: string;
  mass: string;
  agitation: string;
}

export interface MeasuredBrewInputs {
  dose: string;
  pours: MeasuredPourInputs[];
  surfaceClear: string;
  beverage: string;
  beverageAt: string;
}

const MAX_POURS = 30;

function number(raw: string, label: string, options?: { zero?: boolean; optional?: false }): number;
function number(
  raw: string,
  label: string,
  options: { zero: boolean; optional: true }
): number | null;
function number(
  raw: string,
  label: string,
  { zero = false, optional = false } = {}
): number | null {
  if (raw.trim() === '' && optional) return null;

  const value = Number(raw);

  if (raw.trim() === '' || !Number.isFinite(value) || (zero ? value < 0 : value <= 0)) {
    throw new RangeError(
      `${label}: enter an actual measured ${zero ? 'nonnegative' : 'positive'} value.`
    );
  }
  return value;
}

/** Parse only measurements entered by the user, never values from a planned recipe. */
export function parseMeasuredBrew({
  dose,
  pours,
  surfaceClear,
  beverage,
  beverageAt
}: MeasuredBrewInputs) {
  const coffee_g = number(dose, 'Actual coffee dose');
  if (coffee_g > 1000) throw new RangeError('Actual coffee dose must not exceed 1,000 g.');
  if (!pours.length || pours.length > MAX_POURS) {
    throw new RangeError('Enter 1–30 actual pours.');
  }

  const measuredPours = pours.map((pour, index) => {
    const label = `Pour ${index + 1}`;
    const agitation = pour.agitation === '' ? null : pour.agitation;

    if (agitation !== null && !isAgitation(agitation)) {
      throw new RangeError(`${label}: invalid agitation.`);
    }
    return {
      start_s: number(pour.start, `${label} start`, { zero: true }),
      duration_s: number(pour.duration, `${label} duration`),
      grams: number(pour.mass, `${label} mass`),
      agitation
    };
  });

  const total = measuredPours.reduce((sum, pour) => sum + pour.grams, 0);

  if (total > 5000) throw new RangeError('Total actual pour mass must not exceed 5,000 g.');

  const optional = { zero: true, optional: true } as const;
  const surface_clear_s = number(surfaceClear, 'Observed surface-clear time', optional);
  const beverage_g = number(beverage, 'Observed beverage mass', optional);
  const beverage_at_s = number(beverageAt, 'Beverage measurement time', optional);
  if ((beverage_g === null) !== (beverage_at_s === null)) {
    throw new RangeError('Enter both beverage mass and its measurement time.');
  }
  if (surface_clear_s === null && beverage_g === null) {
    throw new RangeError(
      'Enter at least one observed outcome: surface-clear time or beverage mass and time.'
    );
  }
  return {
    coffee_g,
    observations: { pours: measuredPours, surface_clear_s, beverage_g, beverage_at_s }
  };
}

export function compareMeasuredBrew(
  recipe: SimulationRecipe,
  overrides: WaterOverrides,
  inputs: MeasuredBrewInputs
) {
  const { coffee_g, observations } = parseMeasuredBrew(inputs);
  return compareWaterObservation({ ...recipe, coffee_g }, observations, overrides);
}

const decimal = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });
const signed = new Intl.NumberFormat(undefined, {
  maximumFractionDigits: 2,
  signDisplay: 'exceptZero'
});

export function comparisonLines(report: ReturnType<typeof compareWaterObservation>) {
  const lines = [
    `Measured water: ${decimal.format(report.measured_water_g)} g (planned: ${decimal.format(report.target_water_g)} g).`
  ];
  const clear = report.surface_clear_s;

  if (clear) {
    lines.push(
      clear.modeled === null
        ? `Surface clear: observed ${decimal.format(clear.observed)} s. Modeled time unavailable (model tail cap reached).`
        : `Surface clear: observed ${decimal.format(clear.observed)} s · modeled ${decimal.format(clear.modeled)} s · modeled − observed ${signed.format(clear.residual)} s.`
    );
  }

  const beverage = report.beverage_g;

  if (beverage) {
    lines.push(
      `At ${decimal.format(beverage.at_s)} s: observed beverage ${decimal.format(beverage.observed)} g · modeled drained water ${decimal.format(beverage.modeled)} g · approximate modeled − observed ${signed.format(beverage.residual)} g.`
    );
  }

  return lines;
}
