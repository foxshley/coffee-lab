import type { SimulationRecipe, WaterParameters } from '../domain/recipe';
import { equipmentAssumptions } from '../domain/equipment';

const REFERENCE_TEMP_C = 87;
const REFERENCE_PARTICLE_UM = 600;
const REFERENCE_DOSE_G = 6;
const REFERENCE_AREA_CM2 = 30;

// Nominal split of inverse conductance (s·cm/g) at the reference geometry.
// These are illustrative allocations, not independently identifiable values.
const REFERENCE_RESISTANCE = Object.freeze({
  bed: 0.4,
  filter: 1 / 6,
  dripper: 0.1
});

// Empirical viscosity approximation, see Eq. A12 reference in docs/physics.md.
// The dimensional coefficient cancels since only the viscosity ratio is used.
const viscosityShape = (tempC: number) => 10 ** (247.8 / (tempC + 133.15));

export function hydraulicInputs(
  recipe: SimulationRecipe,
  parameters: WaterParameters,
  manualConductance?: number | null
) {
  const tempC = recipe.temp_c ?? REFERENCE_TEMP_C;
  if (!Number.isFinite(tempC) || tempC < 0 || tempC > 100) {
    throw new RangeError('Model water temperature must be in the range 0 to 100 °C');
  }

  const profile = equipmentAssumptions(recipe.equipment);
  const depthRatio =
    (recipe.coffee_g / REFERENCE_DOSE_G) * (REFERENCE_AREA_CM2 / parameters.effective_area_cm2);
  const sizeRatio = REFERENCE_PARTICLE_UM / parameters.particle_diameter_um;
  const viscosityRatio = viscosityShape(tempC) / viscosityShape(REFERENCE_TEMP_C);
  const resistance = Object.freeze({
    bed: REFERENCE_RESISTANCE.bed * depthRatio * sizeRatio ** 2 * parameters.bed_resistance_scale,
    filter: REFERENCE_RESISTANCE.filter * profile.filterFactor * parameters.filter_resistance_scale,
    dripper:
      REFERENCE_RESISTANCE.dripper * profile.outletFactor * parameters.dripper_resistance_scale
  });

  function conductance(isAgitated = false) {
    if (manualConductance != null) return manualConductance;
    const multiplier = isAgitated ? 1 + parameters.agitation_resistance_delta : 1;

    return (
      1 / (viscosityRatio * (resistance.bed * multiplier + resistance.filter + resistance.dripper))
    );
  }

  return Object.freeze({
    profile: Object.freeze(profile),
    tempC,
    depthRatio,
    viscosityRatio,
    resistance,
    manualConductance: manualConductance != null,
    conductance
  });
}
