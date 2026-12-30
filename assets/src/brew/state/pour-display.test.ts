import assert from 'node:assert/strict';
import test from 'node:test';
import { editablePour, editableRecipe, readPour, changeTiming } from './editor';
import { companionTiming, formatDrawdown, parseDrawdown, waterBudget } from './pour-display';
import { parseRecipe } from '../domain/recipe-codec';
import { readFileSync } from 'node:fs';

const baseline = parseRecipe(
  JSON.parse(
    readFileSync(new URL('../../../../priv/recipes/ud71_v1.json', import.meta.url), 'utf8')
  )
);

test('calculated duration and rate are display values only', () => {
  const pour = editablePour({ start_s: 0, grams: 18, duration_s: 4 });

  assert.deepEqual(companionTiming(pour), { label: 'Rate (g/s)', value: 4.5, recorded: false });
  assert.equal(readPour(pour).rate_g_s, null);

  changeTiming(pour, 'rate');
  assert.equal(companionTiming(pour).value, null);
  pour.value = 3;
  assert.deepEqual(companionTiming(pour), { label: 'Duration (s)', value: 6, recorded: false });
  assert.equal(readPour(pour).duration_s, null);

  changeTiming(pour, 'unknown');
  assert.deepEqual(companionTiming(pour), { label: 'Timing', value: null, recorded: false });
  assert.equal(readPour(pour).rate_g_s, null);
  assert.equal(readPour(pour).duration_s, null);
});

test('a recorded rate is identified as such only while original mass and duration match', () => {
  const pour = editablePour({ start_s: 0, grams: 18, duration_s: 7, rate_g_s: 2.57 });
  assert.deepEqual(companionTiming(pour), { label: 'Rate (g/s)', value: 2.57, recorded: true });
  pour.grams = 21;
  assert.deepEqual(companionTiming(pour), { label: 'Rate (g/s)', value: 3, recorded: false });
  assert.equal(readPour(pour).rate_g_s, null);
});

test('water budget uses exact decimals and distinguishes missing from zero', () => {
  const draft = editableRecipe(baseline);
  draft.water = 0.3;
  draft.pours = [editablePour({ grams: 0.1 }), editablePour({ grams: 0.2 })];
  assert.deepEqual(waterBudget(draft), { target: 0.3, scheduled: 0.3, remaining: 0 });
  draft.water = 0.4;
  assert.equal(waterBudget(draft).remaining, 0.1);
  draft.water = 0.2;
  assert.equal(waterBudget(draft).remaining, -0.1);
  draft.pours[1].grams = null;
  assert.deepEqual(waterBudget(draft), { target: 0.2, scheduled: null, remaining: null });
});

test('drawdown uses clock text while preserving whole seconds and unknown', () => {
  for (const seconds of [0, 1, 59, 60, 139, 180, 3599, 3600]) {
    assert.equal(parseDrawdown(formatDrawdown(seconds)), seconds);
  }
  assert.equal(parseDrawdown(''), null);
  assert.equal(formatDrawdown(null), '');
  assert.equal(parseDrawdown('02:30'), 150);
  for (const invalid of ['2', '2:6', '1:60', '60:01', '61:00', 'abc']) {
    assert.ok(Number.isNaN(parseDrawdown(invalid)));
  }
});
