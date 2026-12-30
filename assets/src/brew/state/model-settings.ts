import type { Recipe, WaterOverrides, WaterParameter } from '../domain/recipe';
import {
  DEFAULT_WATER_PARAMETERS,
  WATER_PARAMETER_BOUNDS,
  restoreSimulationSnapshot
} from '../simulation/physics';

export const modelLabels = {
  assumed_pour_rate_g_s: 'Assumed pour rate (g/s)',
  effective_area_cm2: 'Effective area (cm²)',
  retention_g_per_g: 'Retention (g/g)',
  drain_conductance_g_s_per_cm: 'Conductance override (g/s/cm)',
  particle_diameter_um: 'Assumed particle size (µm)',
  bed_resistance_scale: 'Bed resistance scale',
  filter_resistance_scale: 'Filter resistance scale',
  dripper_resistance_scale: 'Dripper resistance scale',
  water_density_g_cm3: 'Water density (g/cm³)',
  surface_clear_g: 'Surface-clear threshold (g)',
  max_tail_s: 'Maximum replay tail (s)',
  agitation_resistance_delta: 'Agitated bed resistance change (fraction)'
} satisfies Record<WaterParameter, string>;

export const modelKeys = Object.keys(modelLabels) as WaterParameter[];
// Svelte number inputs emit null when cleared. Undefined means an absent override key.
export type ModelFields = Partial<Record<WaterParameter, number | null>>;
export const autoParameters = new Set<WaterParameter>([
  'effective_area_cm2',
  'drain_conductance_g_s_per_cm'
]);

export function modelFields(snapshot: Recipe['simulation_snapshot'] = null): ModelFields {
  const stored = restoreSimulationSnapshot(snapshot);
  if (stored !== null) return { ...stored };

  return Object.fromEntries(
    modelKeys.map((key) => [key, autoParameters.has(key) ? null : DEFAULT_WATER_PARAMETERS[key]])
  );
}

export function modelOverrides(fields: ModelFields): WaterOverrides {
  const overrides: WaterOverrides = {};

  for (const key of modelKeys) {
    const value = fields[key];
    if (value == null) continue;
    const [min, max] = WATER_PARAMETER_BOUNDS[key];
    if (!Number.isFinite(value) || value < min || value > max)
      throw new RangeError(`${modelLabels[key]} must be between ${min} and ${max}.`);
    overrides[key] = value;
  }

  return overrides;
}
