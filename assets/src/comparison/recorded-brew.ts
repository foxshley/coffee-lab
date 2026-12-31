import { parseRecipe } from '../brew/domain/recipe-codec';
import { restoreSimulationSnapshot } from '../brew/domain/water-model';
import { compareWaterObservation } from '../brew/simulation/calibration';
import { parseObservation } from '../timer/observation';

type ComparisonReport = ReturnType<typeof compareWaterObservation>;

export type RecordedComparison =
  | {
      ok: true;
      revision: number;
      temperature_c: number;
      temperatureAssumed: boolean;
      snapshotRecorded: boolean;
      beverageTimeMissing: boolean;
      report: ComparisonReport;
    }
  | { ok: false; reason: string };

/** Recompute a recorded brew against its immutable recipe, never a current draft. */
export function compareRecordedBrew(
  recipeData: unknown,
  observationData: unknown
): RecordedComparison {
  try {
    const recipe = parseRecipe(recipeData);
    const observation = parseObservation(observationData);

    if (observation.actual_dose_g === null) {
      return { ok: false, reason: 'Actual coffee dose was not recorded.' };
    }
    if (observation.measured_pours === null) {
      return { ok: false, reason: 'A complete measured pour schedule was not recorded.' };
    }

    const hasBeverage = observation.beverage_g !== null && observation.beverage_at_s !== null;
    if (observation.surface_clear_s === null && !hasBeverage) {
      return {
        ok: false,
        reason: 'Record surface-clear time or both final beverage mass and its measurement time.'
      };
    }

    const overrides = restoreSimulationSnapshot(recipe.simulation_snapshot);
    const temperatureAssumed = observation.actual_temp_c === null;
    const temperature_c = temperatureAssumed ? recipe.temp_c : Number(observation.actual_temp_c);
    const report = compareWaterObservation(
      { ...recipe, coffee_g: Number(observation.actual_dose_g), temp_c: temperature_c },
      {
        pours: observation.measured_pours,
        surface_clear_s:
          observation.surface_clear_s === null ? null : Number(observation.surface_clear_s),
        beverage_g: hasBeverage ? Number(observation.beverage_g) : null,
        beverage_at_s: hasBeverage ? Number(observation.beverage_at_s) : null
      },
      overrides ?? {}
    );

    return {
      ok: true,
      revision: recipe.revision,
      temperature_c,
      temperatureAssumed,
      snapshotRecorded: overrides !== null,
      beverageTimeMissing: observation.beverage_g !== null && observation.beverage_at_s === null,
      report
    };
  } catch (error) {
    return {
      ok: false,
      reason: error instanceof Error ? error.message : 'Recorded data is unavailable.'
    };
  }
}
