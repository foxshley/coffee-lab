import assert from 'node:assert/strict';
import { test } from 'node:test';
import { starterRecipe } from '../../public/starter';
import { editableRecipe, scaleDraftPours, validateDraft } from './editor';
import { experimentChanges, experimentRecipe, experimentSaveIssue } from './brew-experiment';
import { modelFields } from './model-settings';

test('one change starts from the exact saved revision and keeps its model and unedited facts', () => {
  const original = { ...starterRecipe, revision: 3, simulation_snapshot: null };
  const before = editableRecipe(original);
  const after = editableRecipe(original);
  after.temperature = original.temp_c - 2;

  const changes = experimentChanges(before, after, modelFields(original.simulation_snapshot), {});
  assert.deepEqual(changes, [
    {
      group: 'temperature',
      label: 'Water temperature',
      before: `${original.temp_c} °C`,
      after: `${after.temperature} °C`
    }
  ]);
  assert.equal(experimentSaveIssue(changes), null);
  assert.deepEqual(experimentRecipe(original, validateDraft(after, original), changes), {
    ...original,
    schema_version: 1,
    temp_c: after.temperature
  });
});

test('a water target and its corresponding amounts count as one change, but timing does not', () => {
  const original = starterRecipe;
  const before = editableRecipe(original);
  const after = editableRecipe(original);
  after.water = original.water_g + 10;
  scaleDraftPours(after);

  let changes = experimentChanges(before, after, {}, {});
  assert.deepEqual(
    changes.map((change) => change.group),
    ['water', 'water']
  );
  assert.equal(experimentSaveIssue(changes), null);

  after.pours[0].agitation = after.pours[0].agitation === 'none' ? 'stir' : 'none';
  changes = experimentChanges(before, after, {}, {});
  assert.deepEqual(
    changes.map((change) => change.group),
    ['water', 'water', 'schedule']
  );
  assert.match(experimentSaveIssue(changes) ?? '', /Keep one brewing change/);
});

test('name edits, cosmetic number formatting and simulation-only changes are not experiments', () => {
  const before = editableRecipe(starterRecipe);
  before.grindSetting = '6';
  const after = { ...before, grindSetting: '6.0', title: 'Copy', bean: ` ${before.bean} ` };

  assert.deepEqual(experimentChanges(before, after, {}, {}), []);
  assert.match(experimentSaveIssue([]) ?? '', /Change one brewing parameter/);
  const modeled = experimentChanges(before, after, {}, { effective_area_cm2: 5 });
  assert.match(experimentSaveIssue(modeled) ?? '', /Keep model settings/);
});
