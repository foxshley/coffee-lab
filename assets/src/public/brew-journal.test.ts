import assert from 'node:assert/strict';
import { test } from 'node:test';

import { starterRecipe } from './starter';
import { createBrewJournal, JOURNAL_KEY, JournalRejected } from './brew-journal';
import { parseObservation } from '../timer/observation';

function createStorage() {
  const values = new Map<string, string>();

  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    values
  };
}

const first = {
  ...parseObservation({
    started_at: '2026-12-31T00:00:00.000Z',
    elapsed_seconds: 115,
    actual_dose_g: '10.2',
    actual_water_g: '151.2',
    beverage_g: '129.4',
    tasting_notes: 'Sweet'
  }),
  request_id: 'test-attempt'
};

test('journal persists immutable revision with exact facts, retries and portable backup', () => {
  const storage = createStorage();
  const journal = createBrewJournal(storage);
  const recipe = { ...starterRecipe, revision: 3 };

  assert.deepEqual(journal.save(recipe, first), { ok: true, extraction_yield: null });
  journal.save(recipe, first);
  assert.throws(() => journal.save({ ...recipe, revision: 4 }, first));
  assert.throws(() => journal.save(recipe, { ...first, beverage_g: '129.5' }));
  assert.equal(createBrewJournal(storage).list().length, 1);

  const restored = createBrewJournal(createStorage());
  assert.equal(restored.merge(journal.exportBackup()), 1);
  assert.equal(restored.merge(journal.exportBackup()), 0);
  assert.deepEqual(restored.list(), journal.list());
  assert.equal(restored.list()[0].recipe.revision, 3);
  assert.equal(restored.list()[0].observation.actual_water_g, '151.2');
});

test('conflicting import is atomic and storage failures do not acknowledge a save', () => {
  const storage = createStorage();
  const journal = createBrewJournal(storage);
  journal.save(starterRecipe, first);
  const original = journal.exportBackup();

  const another = createBrewJournal(createStorage());
  another.save(starterRecipe, { ...first, request_id: 'new' });
  another.save(starterRecipe, { ...first, tasting_notes: 'Changed' });
  assert.throws(() => journal.merge(another.exportBackup()));
  assert.equal(journal.exportBackup(), original);

  const failed = createBrewJournal({
    getItem: storage.getItem,
    setItem: () => {
      throw new Error('Quota exceeded');
    }
  });
  assert.throws(() => failed.save(starterRecipe, { ...first, request_id: 'new' }), JournalRejected);
  assert.equal(JSON.parse(storage.values.get(JOURNAL_KEY)!).brews.length, 1);
});

test('explicit removal frees storage while exported revision remains restorable', () => {
  const storage = createStorage();
  const journal = createBrewJournal(storage);
  journal.save(starterRecipe, first);
  const backup = journal.exportBackup();
  journal.remove(first.request_id);
  assert.deepEqual(journal.list(), []);
  assert.equal(journal.merge(backup), 1);
  assert.equal(journal.list()[0].request_id, first.request_id);
});
