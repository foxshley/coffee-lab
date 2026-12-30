import assert from 'node:assert/strict';
import test from 'node:test';
import { createWaterSimulation } from './physics.mjs';
import { compareWaterObservation } from './calibration.mjs';

const near = (a, b, epsilon = 1e-8) => assert.ok(Math.abs(a - b) < epsilon, `${a} != ${b}`);
// Synthetic test inputs only — no user measurements have been recorded.
const recipe = {
  coffee_g: 6,
  water_g: 90,
  target_drawdown_s: { min: 120, max: 150 },
  pours: [
    { start_s: 0, grams: 18, duration_s: null },
    { start_s: 30, grams: 36, duration_s: null },
    { start_s: 60, grams: 36, duration_s: null }
  ]
};
const pours = [
  { start_s: 1, duration_s: 5, grams: 17 },
  { start_s: 31, duration_s: 10, grams: 36 },
  { start_s: 62, duration_s: 12, grams: 36 }
];

test('synthetic observation recovers zero residual without fitting parameters or editing recipe', () => {
  const originalRecipe = structuredClone(recipe);
  const model = createWaterSimulation({ ...recipe, water_g: 89, pours });
  const sampleTime = model.duration_s + 10;
  const measurement = {
    pours,
    surface_clear_s: model.duration_s,
    beverage_g: model.sampleObservation(sampleTime).drained_g,
    beverage_at_s: sampleTime
  };
  const originalObs = structuredClone(measurement);
  const result = compareWaterObservation(recipe, measurement);
  near(result.surface_clear_s.residual, 0);
  near(result.beverage_g.residual, 0);

  assert.equal(result.beverage_g.beyond_replay_end, true);
  assert.equal(result.measured_water_g, 89);
  assert.equal(result.target_water_g, 90);
  assert.deepEqual(recipe, originalRecipe);
  assert.deepEqual(measurement, originalObs);
  assert.deepEqual(result, compareWaterObservation(recipe, measurement));
});

test('residual is modeled minus observed and a tail cap is not an observed clear time', () => {
  const model = createWaterSimulation({ ...recipe, pours, water_g: 89 });
  const measurement = {
    pours,
    surface_clear_s: model.duration_s + 3,
    beverage_g: model.sampleObservation(200).drained_g - 2,
    beverage_at_s: 200
  };
  const result = compareWaterObservation(recipe, measurement);
  near(result.surface_clear_s.residual, -3);
  near(result.beverage_g.residual, 2);

  const capped = compareWaterObservation(recipe, measurement, { max_tail_s: 1 });

  assert.equal(capped.model_end_reason, 'tail_cap');
  assert.equal(capped.surface_clear_s.modeled, null);
  assert.equal(capped.surface_clear_s.residual, null);
  // Beverage at the measurement time remains independent of the visual tail stop.
  near(capped.beverage_g.residual, 2);
});

test('unavailable observations are null; rejects incomplete or inconsistent inputs', () => {
  const report = compareWaterObservation(recipe, { pours });

  assert.equal(report.surface_clear_s, null);
  assert.equal(report.beverage_g, null);
  assert.throws(() => compareWaterObservation(recipe, {}), /complete measured/);
  assert.throws(() => compareWaterObservation(recipe, { pours: recipe.pours }), /duration/);
  assert.throws(() => compareWaterObservation(recipe, { pours: [...pours].reverse() }), /ordered/);
  assert.throws(
    () => compareWaterObservation(recipe, { pours, beverage_g: 70 }),
    /measurement time/
  );
  assert.throws(() => compareWaterObservation(recipe, { pours, surface_clear_s: 50 }), /precedes/);
  assert.throws(
    () => compareWaterObservation(recipe, { pours, beverage_g: 70, beverage_at_s: 50 }),
    /precedes/
  );
  assert.throws(
    () => compareWaterObservation(recipe, { pours, beverage_g: 70, beverage_at_s: 5000 }),
    /horizon/
  );
});

test('comparison records reusable explicit overrides rather than flattening auto conductance', () => {
  const measuredPours = [{ start_s: 0, duration_s: 30, grams: 90, agitation: 'stir' }];
  const observations = { pours: measuredPours, beverage_g: 32, beverage_at_s: 30 };
  const overrides = { agitation_resistance_delta: 0.5 };
  const report = compareWaterObservation(recipe, observations, overrides);

  assert.deepEqual(report.model_overrides, overrides);
  assert.deepEqual(compareWaterObservation(recipe, observations, report.model_overrides), report);

  const overridden = compareWaterObservation(recipe, observations, {
    ...overrides,
    drain_conductance_g_s_per_cm: report.parameters.drain_conductance_g_s_per_cm
  });

  assert.notEqual(overridden.beverage_g.modeled, report.beverage_g.modeled);
});

test('decimal-adjacent measured pours are not mistaken for overlapping pours', () => {
  const adjacent = [
    { start_s: 0.1, duration_s: 0.2, grams: 1 },
    { start_s: 0.3, duration_s: 0.2, grams: 1 }
  ];

  assert.equal(compareWaterObservation(recipe, { pours: adjacent }).measured_water_g, 2);

  const overlapping = [adjacent[0], { ...adjacent[1], start_s: 0.299 }];

  assert.throws(() => compareWaterObservation(recipe, { pours: overlapping }), /non-overlapping/);
});
