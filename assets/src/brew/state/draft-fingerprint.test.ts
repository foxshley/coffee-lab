import assert from 'node:assert/strict';
import test from 'node:test';
import { starterRecipe } from '../../public/starter';
import { editableRecipe } from './editor';
import { modelFields } from './model-settings';
import { draftFingerprint } from './draft-fingerprint';

test('equal stored recipe drafts ignore generated pour IDs', () => {
  const first = editableRecipe(starterRecipe);
  const second = editableRecipe(starterRecipe);
  assert.notEqual(first.pours[0].id, second.pours[0].id);
  assert.equal(draftFingerprint(first, modelFields()), draftFingerprint(second, modelFields()));
});

test('fingerprint captures invalid edits, pours, and model fields', () => {
  const draft = editableRecipe(starterRecipe);
  const fields = modelFields();
  const original = draftFingerprint(draft, fields);
  const title = draft.title;
  draft.title = '';
  assert.notEqual(draftFingerprint(draft, fields), original);
  draft.title = title;
  assert.equal(draftFingerprint(draft, fields), original);
  const grams = draft.pours[0].grams;
  draft.pours[0].grams = null;
  assert.notEqual(draftFingerprint(draft, fields), original);
  draft.pours[0].grams = grams;
  assert.equal(draftFingerprint(draft, fields), original);
  fields.assumed_pour_rate_g_s = 4;
  assert.notEqual(draftFingerprint(draft, fields), original);
});

test('an invalid drawdown edit differs from an absent target', () => {
  const draft = editableRecipe(starterRecipe);
  draft.targetMin = null;
  draft.targetMax = null;
  const fields = modelFields();
  const original = draftFingerprint(draft, fields);

  draft.targetMin = NaN;
  assert.notEqual(draftFingerprint(draft, fields), original);

  draft.targetMin = null;
  assert.equal(draftFingerprint(draft, fields), original);
});
