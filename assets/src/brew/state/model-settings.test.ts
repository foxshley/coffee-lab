import assert from 'node:assert/strict';
import test from 'node:test';
import { starterRecipe } from '../../public/starter';
import { createWaterSimulation, simulationSnapshot } from '../simulation/physics';
import { editableRecipe } from './editor';
import { effectiveModelSettings, modelFields, modelOverrides } from './model-settings';

test('Auto saves no explicit overrides but existing snapshots preserve exact values', () => {
  assert.deepEqual(modelOverrides(modelFields()), {});
  assert.deepEqual(
    modelOverrides(
      modelFields(simulationSnapshot({ assumed_pour_rate_g_s: 3, drain_conductance_g_s_per_cm: 0 }))
    ),
    { assumed_pour_rate_g_s: 3, drain_conductance_g_s_per_cm: 0 }
  );
});

test('effective estimates agree with the actual hydraulic solver and do not use grinder dial', () => {
  const draft = editableRecipe(starterRecipe);
  const fields = { bed_resistance_scale: 1.5 };
  const effective = effectiveModelSettings(draft, fields);
  const simulation = createWaterSimulation(starterRecipe, fields);

  assert.equal(effective.effective_area_cm2.value, simulation.parameters.effective_area_cm2);
  assert.equal(effective.drain_conductance_g_s_per_cm.value, simulation.hydraulics.conductance());
  assert.equal(effective.assumed_pour_rate_g_s.source, 'Model default');
  assert.equal(effective.bed_resistance_scale.source, 'Override');

  draft.grindSetting = '2';
  assert.deepEqual(effectiveModelSettings(draft, fields), effective);
  draft.dripper = 'CAFEC Deep 27';
  assert.notEqual(
    effectiveModelSettings(draft, fields).effective_area_cm2.value,
    effective.effective_area_cm2.value
  );
});

test('manual zero conductance and invalid hydraulic inputs are clearly distinct', () => {
  const draft = editableRecipe(starterRecipe);
  assert.deepEqual(
    effectiveModelSettings(draft, { drain_conductance_g_s_per_cm: 0 }).drain_conductance_g_s_per_cm,
    { value: 0, source: 'Override' }
  );

  draft.coffee = null;
  assert.equal(effectiveModelSettings(draft, {}).drain_conductance_g_s_per_cm.value, null);
  assert.equal(
    effectiveModelSettings(draft, { effective_area_cm2: -1 }).effective_area_cm2.value,
    null
  );
});
