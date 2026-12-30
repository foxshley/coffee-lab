import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { parseRecipe } from '../domain/recipe-codec';
import { editablePour, editableRecipe, scaleDraftPours, validateDraft } from './editor';
import { feedbackForDraft, validationIssue } from './validation-feedback';

const baseline = parseRecipe(
  JSON.parse(
    readFileSync(new URL('../../../../priv/recipes/ud71_v1.json', import.meta.url), 'utf8')
  )
);

test('water repair reports a shortfall or surplus from exact mass totals', () => {
  const draft = editableRecipe(baseline);
  draft.water = 120;
  assert.deepEqual(feedbackForDraft(draft, {}), {
    kind: 'water-mismatch',
    canScale: true,
    target: '120',
    scheduled: '90',
    difference: '30',
    direction: 'short'
  });
  draft.water = 70;
  assert.deepEqual(feedbackForDraft(draft, {}), {
    kind: 'water-mismatch',
    canScale: true,
    target: '70',
    scheduled: '90',
    difference: '20',
    direction: 'over target'
  });
});

test('microgram differences do not drift or invent a mismatch', () => {
  const draft = editableRecipe(baseline);
  draft.pours = [
    editablePour({ start_s: 0, grams: 0.1 }),
    editablePour({ start_s: 30, grams: 0.2 })
  ];
  draft.water = 0.3;
  assert.equal(feedbackForDraft(draft, {}), null);
  draft.water = 0.300001;
  assert.deepEqual(feedbackForDraft(draft, {}), {
    kind: 'water-mismatch',
    canScale: false,
    target: '0.300001',
    scheduled: '0.3',
    difference: '0.000001',
    direction: 'short'
  });
});

test('a separate active issue wins over the water suggestion', () => {
  const draft = editableRecipe(baseline);
  draft.water = 120;
  const issue = validationIssue(new Error('Pours total 90 g; water target is 120 g.'));
  assert.equal(issue.kind, 'recipe');
  assert.deepEqual(feedbackForDraft(draft, {}, issue), issue);
});

test('invalid pour fields, schedule, dose and model suppress water repairs', () => {
  const draft = editableRecipe(baseline);
  draft.water = 120;
  draft.pours[0].grams = 0;
  assert.match(
    (feedbackForDraft(draft, {}) as { message: string }).message,
    /grams must be between/
  );
  draft.pours[0].grams = 18;
  draft.pours[1].start = draft.pours[0].start;
  assert.deepEqual(feedbackForDraft(draft, {}), {
    kind: 'recipe',
    message: 'Pour 2 must start after pour 1.'
  });
  draft.pours[1].start = 30;
  draft.coffee = 0;
  assert.equal(feedbackForDraft(draft, {})?.kind, 'recipe');
  draft.coffee = baseline.coffee_g;
  assert.equal(feedbackForDraft(draft, { effective_area_cm2: 0 })?.kind, 'recipe');
  draft.water = null;
  assert.equal(feedbackForDraft(draft, {}), null);
});

test('the typed domain mismatch remains repairable until the user scales', () => {
  const draft = editableRecipe(baseline);
  draft.water = 120;
  let issue;
  try {
    validateDraft(draft, baseline);
    assert.fail('A water mismatch must block the simulation');
  } catch (cause) {
    issue = validationIssue(cause);
  }

  assert.equal(issue.kind, 'water-mismatch');
  assert.equal(feedbackForDraft(draft, {}, issue)?.kind, 'water-mismatch');
  scaleDraftPours(draft);
  assert.equal(feedbackForDraft(draft, {}, issue), null);
});

test('scaling feasibility never mutates small amounts or an overlapping result', () => {
  const draft = editableRecipe(baseline);
  draft.water = 0.5;
  const before = structuredClone(draft);
  const tinyTarget = feedbackForDraft(draft, {});
  assert.equal(tinyTarget?.kind, 'water-mismatch');
  if (tinyTarget?.kind === 'water-mismatch') assert.equal(tinyTarget.canScale, false);
  assert.deepEqual(draft, before);

  draft.water = 1;
  draft.pours[0].grams = 0.01;
  const tinyPour = feedbackForDraft(draft, {});
  assert.ok(tinyPour?.kind === 'water-mismatch' && !tinyPour.canScale);

  draft.water = 180;
  draft.pours = [
    editablePour({ start_s: 0, grams: 18, rate_g_s: 1 }),
    editablePour({ start_s: 30, grams: 72 })
  ];
  const overlap = feedbackForDraft(draft, {});
  assert.ok(overlap?.kind === 'water-mismatch' && !overlap.canScale);
});
