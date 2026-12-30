import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { parseRecipe } from '../domain/recipe-codec';
import {
  applyPourPattern,
  changeTiming,
  editableRecipe,
  readPour,
  scaleDraftPours,
  validateDraft,
  waterMismatch
} from './editor';
import { modelFields, modelOverrides } from './model-settings';

const baseline = parseRecipe(
  JSON.parse(
    readFileSync(new URL('../../../../priv/recipes/ud71_v1.json', import.meta.url), 'utf8')
  )
);

test('editor state round trips the selected recipe without mutating the saved revision', () => {
  const before = structuredClone(baseline);
  const draft = editableRecipe(baseline);
  const result = validateDraft(draft, baseline);
  assert.deepEqual(result.pours, baseline.pours);
  assert.deepEqual(baseline, before);
  draft.title = 'Edited';
  assert.equal(validateDraft(draft, baseline).title, 'Edited');
  assert.equal(baseline.title, before.title);
});

test('an explicitly recorded rounded rate is kept only if duration and mass match', () => {
  const draft = editableRecipe(baseline);
  const [first] = draft.pours;
  first.timing = 'duration';
  first.value = 6;
  first.recorded = { duration: 6, rate: 3, grams: 18 };

  assert.equal(readPour(first).rate_g_s, 3);
  first.grams = 20;
  assert.equal(readPour(first).rate_g_s, null);
  changeTiming(first, 'rate');
  assert.equal(first.value, null);
  assert.equal(first.recorded, undefined);
});

test('water mismatch is visible before simulation and scaling preserves timing', () => {
  const draft = editableRecipe(baseline);
  draft.water = 120;
  assert.match(waterMismatch(draft), /90 g.*120 g/);
  assert.throws(() => validateDraft(draft, baseline), /Pours total/);
  const starts = draft.pours.map((pour) => pour.start);

  scaleDraftPours(draft);

  assert.equal(waterMismatch(draft), '');
  assert.deepEqual(
    draft.pours.map((pour) => pour.grams),
    [24, 48, 48]
  );
  assert.deepEqual(
    draft.pours.map((pour) => pour.start),
    starts
  );
});

test('patterns change only pours and target, leaving batch size and equipment intact', () => {
  const draft = editableRecipe(baseline);
  applyPourPattern(draft, 'single-pour');
  assert.equal(draft.pours.length, 1);
  assert.equal(draft.pours[0].grams, baseline.water_g);
  assert.equal(draft.targetMin, null);
  assert.equal(draft.dripper, baseline.equipment.dripper.model);
  assert.equal(draft.coffee, baseline.coffee_g);
});

test('empty automatic conductance is distinct from an explicit zero', () => {
  const fields = modelFields();
  assert.equal(modelOverrides(fields).drain_conductance_g_s_per_cm, undefined);
  fields.drain_conductance_g_s_per_cm = 0;
  assert.equal(modelOverrides(fields).drain_conductance_g_s_per_cm, 0);
  fields.drain_conductance_g_s_per_cm = null;
  assert.equal(modelOverrides(fields).drain_conductance_g_s_per_cm, undefined);
});
