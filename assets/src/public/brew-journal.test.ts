import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createRecipeRepository } from './recipe-repository';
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

function seedRecipe(storage: ReturnType<typeof createStorage>, revision = 1) {
  const repository = createRecipeRepository(storage);
  let recipe = starterRecipe;

  for (let index = 0; index < revision; index++) {
    recipe = repository.save({ request_id: 'seed', recipe, expected_revision: index });
  }

  return recipe;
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
  const recipe = seedRecipe(storage, 3);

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
  const recipe = seedRecipe(storage);
  journal.save(recipe, first);
  const original = journal.exportBackup();

  const anotherStorage = createStorage();
  const another = createBrewJournal(anotherStorage);
  const anotherRecipe = seedRecipe(anotherStorage);
  another.save(anotherRecipe, { ...first, request_id: 'new' });
  another.save(anotherRecipe, { ...first, tasting_notes: 'Changed' });
  assert.throws(() => journal.merge(another.exportBackup()));
  assert.equal(journal.exportBackup(), original);

  const failed = createBrewJournal({
    getItem: storage.getItem,
    setItem: () => {
      throw new Error('Quota exceeded');
    }
  });
  assert.throws(() => failed.save(recipe, { ...first, request_id: 'new' }), JournalRejected);
  assert.equal(JSON.parse(storage.values.get(JOURNAL_KEY)!).brews.length, 1);
});

test('explicit removal frees storage while exported revision remains restorable', () => {
  const storage = createStorage();
  const journal = createBrewJournal(storage);
  const recipe = seedRecipe(storage);
  journal.save(recipe, first);
  const backup = journal.exportBackup();
  journal.remove(first.request_id);
  assert.deepEqual(journal.list(), []);
  assert.equal(journal.merge(backup), 1);
  assert.equal(journal.list()[0].request_id, first.request_id);
});

test('trash retains recorded facts and blocks new observations from a stale timer', () => {
  const storage = createStorage();
  const repository = createRecipeRepository(storage);
  const journal = createBrewJournal(storage);
  const recipe = seedRecipe(storage);
  journal.save(recipe, first);
  const original = journal.exportBackup();

  repository.moveToTrash(recipe.recipe_slug);
  assert.throws(() => journal.save(recipe, { ...first, request_id: 'later' }), /unavailable/);
  assert.deepEqual(journal.save(recipe, first), { ok: true, extraction_yield: null });
  assert.equal(journal.exportBackup(), original);

  repository.restore(recipe.recipe_slug);
  journal.save(recipe, { ...first, request_id: 'later' });
  assert.equal(journal.list().length, 2);
});

test('last actual brew uses the matching historical revision and excludes trashed or mismatched imports', () => {
  const storage = createStorage();
  const journal = createBrewJournal(storage);
  const historical = seedRecipe(storage);
  const repository = createRecipeRepository(storage);

  journal.save(historical, first);
  const latest = repository.save({
    request_id: 'new-revision',
    recipe: { ...historical, title: 'Later recipe title' },
    expected_revision: 1
  });
  journal.save(latest, {
    ...first,
    request_id: 'late-entry',
    started_at: '2026-12-30T00:00:00.000Z',
    tasting_notes: 'Earlier brew entered later'
  });

  const mismatch = { ...historical, title: 'Different library' };
  const otherStorage = createStorage();
  createRecipeRepository(otherStorage).save({
    recipe: mismatch,
    request_id: 'mismatch-recipe',
    expected_revision: 0
  });
  const other = createBrewJournal(otherStorage);
  other.save(mismatch, {
    ...first,
    request_id: 'mismatch',
    started_at: '2027-01-01T01:00:00.000Z'
  });
  journal.merge(other.exportBackup());

  const slug = historical.recipe_slug;
  assert.deepEqual(journal.latestActive(repository.snapshot().history).get(slug), {
    revision: historical.revision,
    startedAt: first.started_at,
    note: 'Sweet',
    beverage: '129.4',
    rating: null
  });

  repository.moveToTrash(slug);
  assert.equal(journal.latestActive(repository.snapshot().history).has(slug), false);
  repository.restore(slug);
  assert.equal(journal.latestActive(repository.snapshot().history).get(slug)?.revision, 1);
});
