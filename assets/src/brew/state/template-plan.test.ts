import assert from 'node:assert/strict';
import test from 'node:test';
import { starterRecipe } from '../../public/starter';
import { simulationSnapshot } from '../domain/water-model';
import { editableRecipe, validateDraft } from './editor';
import { modelFields, modelOverrides } from './model-settings';
import { completeTemplateChoices, planTemplate } from './template-plan';

test('a complete template restores its model snapshot without changing saved identity', () => {
  const saved = { ...starterRecipe, recipe_slug: 'saved-daily', revision: 4 };
  const reference = {
    ...starterRecipe,
    simulation_snapshot: simulationSnapshot({ assumed_pour_rate_g_s: 4.25 })
  };
  const draft = editableRecipe(saved);
  const fields = { drain_conductance_g_s_per_cm: 2 };
  const plan = planTemplate('reference-recipe', draft, fields, reference);

  assert.equal(plan.kind, 'complete');
  assert.deepEqual(modelOverrides(plan.fields), { assumed_pour_rate_g_s: 4.25 });
  assert.deepEqual(fields, { drain_conductance_g_s_per_cm: 2 });
  assert.equal(validateDraft(plan.draft, saved).recipe_slug, 'saved-daily');
  assert.equal(validateDraft(plan.draft, saved).revision, 4);

  const complete = planTemplate('v60-daily', plan.draft, plan.fields, reference);
  assert.deepEqual(modelOverrides(complete.fields), modelFields());
  assert.equal(complete.draft.water, 250);
});

test('pour templates replace schedule but preserve dose, equipment and model settings', () => {
  const draft = editableRecipe(starterRecipe);
  const fields = { assumed_pour_rate_g_s: 7.25 };
  const previousPours = draft.pours;
  const plan = planTemplate('single-pour', draft, fields, starterRecipe);

  assert.equal(plan.kind, 'pattern');
  assert.equal(plan.fields, fields);
  assert.equal(plan.draft.coffee, draft.coffee);
  assert.equal(plan.draft.water, draft.water);
  assert.equal(plan.draft.grinder, draft.grinder);
  assert.equal(plan.draft.dripper, draft.dripper);
  assert.equal(plan.draft.targetMin, null);
  assert.equal(plan.draft.pours.length, 1);
  assert.equal(draft.pours, previousPours);
});

test('an invalid pattern leaves the original draft and overrides untouched', () => {
  const draft = { ...editableRecipe(starterRecipe), water: null };
  const fields = { retention_g_per_g: 4 };
  const original = JSON.stringify({ draft, fields });
  assert.throws(() => planTemplate('single-pour', draft, fields, starterRecipe));
  assert.equal(JSON.stringify({ draft, fields }), original);
});

test('the same public reference appears only once in complete recipe choices', () => {
  const choices = completeTemplateChoices(starterRecipe);
  assert.equal(choices.filter(({ recipe }) => recipe.title === 'V60 Daily').length, 1);
  assert.ok(choices.some(({ key }) => key === 'v60-daily'));
  assert.ok(!choices.some(({ key }) => key === 'reference-recipe'));

  const custom = {
    ...starterRecipe,
    simulation_snapshot: simulationSnapshot({ assumed_pour_rate_g_s: 4 })
  };
  assert.equal(completeTemplateChoices(custom)[0].key, 'reference-recipe');
});
