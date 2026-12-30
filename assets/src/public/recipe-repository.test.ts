import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRecipeRepository, decodeLibrary, STORAGE_KEY } from './recipe-repository';
import { starterRecipe } from './starter';

function storage() {
  const entries = new Map<string, string>();
  return {
    getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, value: string) => entries.set(key, value)
  };
}

test('local saves append immutable revisions and survive a new repository instance', () => {
  const browser = storage();
  const repository = createRecipeRepository(browser);
  const first = repository.save({
    request_id: 'first',
    recipe: starterRecipe,
    expected_revision: 0
  });
  const second = repository.save({
    request_id: 'second',
    recipe: { ...first, title: 'A later brew' },
    expected_revision: 1
  });

  assert.equal(second.revision, 2);
  const reopened = createRecipeRepository(browser);
  assert.deepEqual(reopened.latest(), [second]);
  assert.deepEqual(reopened.revisions(first.recipe_slug), [second, first]);
  assert.throws(
    () => reopened.save({ request_id: 'stale', recipe: first, expected_revision: 1 }),
    /newer version/
  );

  reopened.remove(first.recipe_slug);
  assert.deepEqual(reopened.latest(), []);
});

test('new identifiers cannot overwrite existing recipes, and contract validation is shared', () => {
  const repository = createRecipeRepository(storage());
  repository.save({ request_id: 'first', recipe: starterRecipe, expected_revision: 0 });
  assert.throws(
    () => repository.save({ request_id: 'second', recipe: starterRecipe, expected_revision: 0 }),
    /already exists/
  );
  assert.throws(
    () =>
      repository.save({
        request_id: 'invalid',
        recipe: { ...starterRecipe, recipe_slug: 'wrong', water_g: 100 },
        expected_revision: 0
      }),
    /water target/
  );
  assert.equal(repository.latest().length, 1);
});

test('backup import is atomic, preserves versions and does not overwrite conflicts', () => {
  const a = createRecipeRepository(storage());
  const first = a.save({ request_id: 'first', recipe: starterRecipe, expected_revision: 0 });
  a.save({
    request_id: 'second',
    recipe: { ...first, title: 'Version two' },
    expected_revision: 1
  });

  const b = createRecipeRepository(storage());
  assert.equal(b.merge(a.exportBackup()), 2);
  assert.equal(b.merge(a.exportBackup()), 0);
  assert.deepEqual(b.revisions(first.recipe_slug), a.revisions(first.recipe_slug));

  const conflicting = createRecipeRepository(storage());
  conflicting.save({
    request_id: 'extra',
    recipe: { ...starterRecipe, recipe_slug: 'extra' },
    expected_revision: 0
  });
  conflicting.save({
    request_id: 'bad',
    recipe: { ...starterRecipe, title: 'Other recipe' },
    expected_revision: 0
  });
  assert.throws(() => b.merge(conflicting.exportBackup()), /Conflicting revision/);
  assert.equal(b.latest().length, 1);
});

test('invalid backups and failed writes do not become empty libraries or successful saves', () => {
  const browser = storage();
  const repository = createRecipeRepository(browser);
  browser.setItem(STORAGE_KEY, '{"version":2,"recipes":[]}');
  assert.throws(() => repository.latest(), /Unsupported/);
  assert.throws(
    () => decodeLibrary(JSON.stringify({ version: 1, recipes: [starterRecipe, starterRecipe] })),
    /duplicate/
  );

  const unavailable = createRecipeRepository({
    getItem: () => null,
    setItem: () => {
      throw new Error('Quota exceeded');
    }
  });
  assert.throws(
    () => unavailable.save({ request_id: 'first', recipe: starterRecipe, expected_revision: 0 }),
    /Quota exceeded/
  );
});
