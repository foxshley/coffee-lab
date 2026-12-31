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

  reopened.moveToTrash(first.recipe_slug);
  assert.deepEqual(reopened.latest(), []);
  assert.deepEqual(reopened.revisions(first.recipe_slug), []);
  assert.deepEqual(reopened.snapshot().trash, [second]);
  assert.deepEqual(reopened.snapshot().trashHistory.get(first.recipe_slug), [second, first]);

  for (const expected_revision of [0, 2]) {
    assert.throws(
      () => reopened.save({ request_id: 'trashed', recipe: second, expected_revision }),
      /in Trash/
    );
  }

  reopened.restore(first.recipe_slug);
  assert.deepEqual(reopened.revisions(first.recipe_slug), [second, first]);
  assert.equal(
    reopened.save({ request_id: 'third', recipe: second, expected_revision: 2 }).revision,
    3
  );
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
  browser.setItem(STORAGE_KEY, '{"version":3,"recipes":[]}');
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

test('legacy backups remain active and imports preserve the local trash state', () => {
  const original = createRecipeRepository(storage());
  const first = original.save({ request_id: 'first', recipe: starterRecipe, expected_revision: 0 });
  const legacy = JSON.stringify({ version: 1, recipes: [first] });

  original.moveToTrash(first.recipe_slug);
  const trashedBackup = original.exportBackup();
  assert.equal(JSON.parse(trashedBackup).version, 2);

  const reopened = createRecipeRepository(storage());
  assert.equal(reopened.merge(trashedBackup), 1);
  assert.deepEqual(reopened.latest(), []);
  assert.deepEqual(reopened.snapshot().trash, [first]);
  assert.equal(reopened.merge(legacy), 0);
  assert.deepEqual(reopened.latest(), []);

  reopened.restore(first.recipe_slug);
  assert.equal(reopened.merge(trashedBackup), 0);
  assert.deepEqual(reopened.latest(), [first]);

  const fresh = createRecipeRepository(storage());
  assert.equal(fresh.merge(legacy), 1);
  assert.deepEqual(fresh.latest(), [first]);
});

test('unknown or duplicate trash identifiers invalidate the whole import', () => {
  const repository = createRecipeRepository(storage());

  for (const trashed_slugs of [
    ['unknown'],
    [starterRecipe.recipe_slug, starterRecipe.recipe_slug]
  ]) {
    assert.throws(
      () =>
        repository.merge(JSON.stringify({ version: 2, recipes: [starterRecipe], trashed_slugs })),
      /Invalid recipe trash metadata/
    );
  }

  assert.deepEqual(repository.latest(), []);
});

test('a v1 stored library migrates in place and keeps its revisions', () => {
  const browser = storage();
  const legacy = { version: 1, recipes: [starterRecipe] };
  browser.setItem(STORAGE_KEY, JSON.stringify(legacy));
  const repository = createRecipeRepository(browser);
  assert.deepEqual(repository.latest(), [starterRecipe]);

  repository.moveToTrash(starterRecipe.recipe_slug);
  const upgraded = JSON.parse(browser.getItem(STORAGE_KEY)!);
  assert.equal(upgraded.version, 2);
  assert.deepEqual(upgraded.recipes, legacy.recipes);
  assert.deepEqual(upgraded.trashed_slugs, [starterRecipe.recipe_slug]);
});
