import assert from 'node:assert/strict';
import { test } from 'node:test';

import recipe from '../../../priv/recipes/ud71_v1.json';
import { compareRecordedBrew } from './recorded-brew';
import { compareWaterObservation } from '../brew/simulation/calibration';
import { parseRecipe } from '../brew/domain/recipe-codec';

const observation = {
  started_at: '2026-12-31T00:00:00Z',
  elapsed_seconds: 122,
  actual_dose_g: '6.1',
  actual_water_g: '91',
  actual_temp_c: '88',
  measured_pours: [{ start_s: 0, duration_s: 30, grams: 91 }],
  surface_clear_s: '100',
  beverage_g: '72',
  beverage_at_s: '123'
};

test('uses actual dose and measured schedule, immutable saved recipe and explicit model settings', () => {
  const saved = parseRecipe({
    ...recipe,
    revision: 2,
    simulation_snapshot: { version: 'water-balance-v2', overrides: { bed_resistance_scale: 1.3 } }
  });
  const original = structuredClone(saved);
  const originalObservation = structuredClone(observation);
  const result = compareRecordedBrew(saved, observation);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.revision, 2);
  assert.equal(result.snapshotRecorded, true);
  assert.equal(result.temperatureAssumed, false);
  assert.deepEqual(
    result.report,
    compareWaterObservation(
      { ...saved, coffee_g: 6.1, temp_c: 88 },
      {
        pours: observation.measured_pours,
        surface_clear_s: 100,
        beverage_g: 72,
        beverage_at_s: 123
      },
      { bed_resistance_scale: 1.3 }
    )
  );
  assert.deepEqual(saved, original);
  assert.deepEqual(observation, originalObservation);
});

test('historical absent settings and temperature are explicitly assumed; partial beverage does not block clear time', () => {
  const result = compareRecordedBrew(recipe, {
    ...observation,
    actual_temp_c: null,
    beverage_at_s: null
  });
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.snapshotRecorded, false);
  assert.equal(result.temperatureAssumed, true);
  assert.equal(result.temperature_c, recipe.temp_c);
  assert.equal(result.beverageTimeMissing, true);
  assert.equal(result.report.beverage_g, null);
  assert.ok(result.report.surface_clear_s);
});

test('missing observations and inconsistent values never fall back to planned facts', () => {
  for (const changes of [
    { actual_dose_g: null },
    { measured_pours: null },
    { surface_clear_s: null, beverage_at_s: null },
    { actual_water_g: '90' },
    { beverage_at_s: '5000' },
    { measured_pours: [{ start_s: 0, duration_s: 7300, grams: 91 }] }
  ]) {
    assert.equal(compareRecordedBrew(recipe, { ...observation, ...changes }).ok, false);
  }
  assert.equal(
    compareRecordedBrew(
      { ...recipe, simulation_snapshot: { version: 'unknown-model', overrides: {} } },
      observation
    ).ok,
    false
  );
});
