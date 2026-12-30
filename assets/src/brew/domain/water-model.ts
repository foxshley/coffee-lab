import type { SimulationSnapshot, WaterOverrides, WaterParameter, WaterParameters } from './recipe';

import model from '../../../../priv/recipes/water-model-v2.json' with { type: 'json' };

/** Water only. These parameters are illustrative, not measurements or extraction coefficients. */
export const WATER_MODEL_VERSION = model.version;

// Build the parameter records from the same JSON specification used by the server.
const parameterNames = Object.keys(model.parameters) as WaterParameter[];

export const DEFAULT_WATER_PARAMETERS = Object.freeze(
  Object.fromEntries(
    parameterNames.map((name) => [name, model.parameters[name].default])
  ) as WaterParameters
);

export const WATER_PARAMETER_BOUNDS = Object.freeze(
  Object.fromEntries(
    parameterNames.map((name) => [
      name,
      Object.freeze([model.parameters[name].min, model.parameters[name].max] as const)
    ])
  ) as Record<WaterParameter, readonly [number, number]>
);

export function simulationSnapshot(overrides: WaterOverrides): SimulationSnapshot {
  if (!overrides || typeof overrides !== 'object' || Array.isArray(overrides)) {
    throw new RangeError('Simulation overrides must be an object.');
  }

  for (const [name, value] of Object.entries(overrides)) {
    if (!Object.hasOwn(WATER_PARAMETER_BOUNDS, name)) {
      throw new RangeError(`Unrecognized water-model parameter: ${name}`);
    }

    const [min, max] = WATER_PARAMETER_BOUNDS[name as WaterParameter];
    if (!Number.isFinite(value) || value < min || value > max) {
      throw new RangeError(`${name} must be in the range ${min} to ${max}`);
    }
  }

  return { version: WATER_MODEL_VERSION, overrides: { ...overrides } };
}

export function restoreSimulationSnapshot(
  snapshot: SimulationSnapshot | null | undefined
): WaterOverrides | null {
  if (snapshot == null) return null;
  if (snapshot.version !== WATER_MODEL_VERSION || Object.keys(snapshot).length !== 2) {
    throw new RangeError(
      'Unsupported saved simulation model; the original replay cannot be restored.'
    );
  }
  return simulationSnapshot(snapshot.overrides).overrides;
}
