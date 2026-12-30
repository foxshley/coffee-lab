import assert from 'node:assert/strict';
import test from 'node:test';
import { templateSchedule, FULL_RECIPE_TEMPLATES, recipeTemplate } from './templates.ts';
import { createWaterSimulation } from '../simulation/physics.ts';

test('template schedules preserve arbitrary target mass and unknown measurements', () => {
  for (const water of [1, 90, 120.38473, 1500]) {
    for (const template of ['single-pour', 'bloom-two-pours']) {
      const pours = templateSchedule(template, water);

      assert.equal(pours[0].start_s, 0);
      assert.ok(pours.every((pour) => pour.duration_s == null && pour.rate_g_s == null));

      const simulation = createWaterSimulation({ coffee_g: 6, water_g: water, pours });

      assert.equal(simulation.overlapping_pours, false);
      assert.ok(Math.abs(simulation.sample(simulation.duration_s).poured_g - water) < 1e-8);
    }
  }

  assert.deepEqual(
    templateSchedule('bloom-two-pours', 90).map((pour) => pour.start_s),
    [0, 30, 60]
  );
  assert.throws(() => templateSchedule('single-pour', NaN), /water amount/);
  assert.throws(() => templateSchedule('not-a-template', 90), /Unknown/);
});

test('split templates send decimal values whose exact sum matches the recipe water', () => {
  assert.deepEqual(
    templateSchedule('bloom-two-pours', 90.4).map((pour) => pour.grams),
    [18.08, 36.16, 36.16]
  );

  const grams = templateSchedule('bloom-two-pours', 90.400001).map((pour) => pour.grams);

  assert.deepEqual(grams, [18.08, 36.16, 36.160001]);
  assert.throws(() => templateSchedule('bloom-two-pours', 90.4000001), /six decimal places/);
});

test('complete recipe starters independently set dose, water and valid equipment schedules', () => {
  const expected = [
    [8, 120],
    [10, 160],
    [15, 250],
    [15, 240],
    [20, 320],
    [25, 400]
  ];
  const keys = FULL_RECIPE_TEMPLATES.map(([key]) => key);

  assert.deepEqual(
    keys.map((key) => {
      const recipe = recipeTemplate(key);
      return [recipe.coffee_g, recipe.water_g];
    }),
    expected
  );

  for (const key of keys) {
    const recipe = recipeTemplate(key);

    assert.equal(
      recipe.pours.reduce((sum, pour) => sum + pour.grams, 0),
      recipe.water_g
    );
    assert.equal(recipe.equipment.grinder.setting, null);
    assert.equal(recipe.target_drawdown_s, null);

    const simulation = createWaterSimulation(recipe);

    assert.equal(simulation.overlapping_pours, false);
    assert.ok(Math.abs(simulation.sample(simulation.duration_s).poured_g - recipe.water_g) < 1e-8);

    recipe.pours[0].grams = 1;

    assert.notEqual(recipeTemplate(key).pours[0].grams, 1);
  }

  assert.equal(recipeTemplate('not-a-template'), null);
});
