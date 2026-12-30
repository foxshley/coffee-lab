import type { Recipe, WaterOverrides, WaterParameter, WaterParameters } from '../domain/recipe';
import { equipmentAssumptions } from '../domain/equipment';
import { hydraulicInputs } from '../simulation/hydraulics';
import type { EditorDraft } from './editor';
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
export function modelFields(snapshot: Recipe['simulation_snapshot'] = null): ModelFields {
  const stored = restoreSimulationSnapshot(snapshot);
  if (stored !== null) return { ...stored };

  // An absent override follows the model. Existing snapshots retain explicit defaults.
  return {};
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

export interface EffectiveSetting {
  value: number | null;
  source: 'Override' | 'Equipment assumption' | 'Hydraulic estimate' | 'Model default';
}

/** Show assumptions without running the replay or requiring a complete pour schedule. */
export function effectiveModelSettings(
  draft: EditorDraft,
  fields: ModelFields
): Record<WaterParameter, EffectiveSetting> {
  const equipment = {
    dripper: { model: draft.dripper },
    filter: draft.filter ? { model: draft.filter } : null
  };
  const parameters: WaterParameters = {
    ...DEFAULT_WATER_PARAMETERS,
    effective_area_cm2: equipmentAssumptions(equipment).areaCm2
  };
  const sources = {} as Record<WaterParameter, EffectiveSetting>;
  let valid = true;

  for (const key of modelKeys) {
    const override = fields[key];
    if (override == null) {
      sources[key] = {
        value: parameters[key],
        source: key === 'effective_area_cm2' ? 'Equipment assumption' : 'Model default'
      };
      continue;
    }

    const [min, max] = WATER_PARAMETER_BOUNDS[key];
    const inRange = Number.isFinite(override) && override >= min && override <= max;
    sources[key] = { value: inRange ? override : null, source: 'Override' };
    if (inRange) parameters[key] = override;
    else valid = false;
  }

  if (fields.drain_conductance_g_s_per_cm == null) {
    const dose = draft.coffee;
    const temperature = draft.temperature;
    const value =
      valid &&
      dose != null &&
      Number.isFinite(dose) &&
      dose > 0 &&
      temperature != null &&
      temperature >= 0 &&
      temperature <= 100
        ? hydraulicInputs(
            { coffee_g: dose, water_g: 0, temp_c: temperature, equipment, pours: [] },
            parameters
          ).conductance()
        : null;
    sources.drain_conductance_g_s_per_cm = { value, source: 'Hydraulic estimate' };
  }

  return sources;
}
