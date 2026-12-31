import { parseRecipe } from '../brew/domain/recipe-codec';
import type { Recipe } from '../brew/domain/recipe';
import type { SaveRequest } from '../brew/transport/recipe-save';

export { withLibraryLock } from './library-lock';

export const STORAGE_KEY = 'coffee-lab.public.recipes.v1';

interface Library {
  version: 2;
  recipes: Recipe[];
  trashed_slugs: string[];
}

/** The backup format and storage format share the same validated recipe contract. */
export function decodeLibrary(raw: string): Library {
  const value: unknown = JSON.parse(raw);

  if (
    !value ||
    typeof value !== 'object' ||
    !('version' in value) ||
    (value.version !== 1 && value.version !== 2) ||
    !('recipes' in value) ||
    !Array.isArray(value.recipes)
  ) {
    throw new Error('Unsupported recipe library format.');
  }

  const recipes = value.recipes.map(parseRecipe);
  const keys = new Set<string>();

  for (const recipe of recipes) {
    const key = `${recipe.recipe_slug}:${recipe.revision}`;
    if (keys.has(key)) throw new Error('The library contains duplicate recipe revisions.');
    keys.add(key);
  }

  // Version 1 backups contain only active recipes. A version 2 document must
  // include explicit trash metadata so older clients cannot rewrite it as v1.
  const slugs = new Set(recipes.map((recipe) => recipe.recipe_slug));
  const trashed = value.version === 1 ? [] : 'trashed_slugs' in value && value.trashed_slugs;

  if (
    !Array.isArray(trashed) ||
    trashed.some((slug) => typeof slug !== 'string' || !slugs.has(slug)) ||
    new Set(trashed).size !== trashed.length
  ) {
    throw new Error('Invalid recipe trash metadata.');
  }

  return { version: 2, recipes, trashed_slugs: trashed };
}

export function createRecipeRepository(storage: Pick<Storage, 'getItem' | 'setItem'>) {
  function read(): Library {
    const raw = storage.getItem(STORAGE_KEY);
    return raw === null ? { version: 2, recipes: [], trashed_slugs: [] } : decodeLibrary(raw);
  }

  function write(library: Library): void {
    // A single storage update keeps revisions and their metadata together.
    // Let quota or storage errors reach the UI instead of reporting a false save.
    storage.setItem(STORAGE_KEY, JSON.stringify(library));
  }

  function revisions(slug: string): Recipe[] {
    const library = read();
    if (library.trashed_slugs.includes(slug)) return [];

    return library.recipes
      .filter((recipe) => recipe.recipe_slug === slug)
      .sort((a, b) => b.revision - a.revision);
  }

  function snapshot() {
    const history = new Map<string, Recipe[]>();

    const library = read();
    const trashed = new Set(library.trashed_slugs);
    const trashHistory = new Map<string, Recipe[]>();

    for (const recipe of library.recipes) {
      const group = trashed.has(recipe.recipe_slug) ? trashHistory : history;
      const versions = group.get(recipe.recipe_slug) ?? [];
      versions.push(recipe);
      group.set(recipe.recipe_slug, versions);
    }

    for (const versions of [...history.values(), ...trashHistory.values()]) {
      versions.sort((a, b) => b.revision - a.revision);
    }

    const latest = [...history.values()]
      .map((versions) => versions[0])
      .sort((a, b) => a.title.localeCompare(b.title));

    const trash = [...trashHistory.values()]
      .map((versions) => versions[0])
      .sort((a, b) => a.title.localeCompare(b.title));

    return { latest, history, trash, trashHistory };
  }

  function latest(): Recipe[] {
    return snapshot().latest;
  }

  function save(request: SaveRequest): Recipe {
    const library = read();
    const { recipe, expected_revision: expected } = request;
    if (library.trashed_slugs.includes(recipe.recipe_slug)) {
      throw new Error('This recipe is in Trash. Restore it before saving changes.');
    }

    const current = library.recipes
      .filter((entry) => entry.recipe_slug === recipe.recipe_slug)
      .reduce((max, entry) => Math.max(max, entry.revision), 0);

    if (expected !== current) {
      throw new Error(
        'This recipe ID already exists or has a newer version. Open the library or choose a new ID.'
      );
    }

    const saved = parseRecipe({ ...recipe, schema_version: 1, revision: current + 1 });

    library.recipes.push(saved);
    write(library);
    return saved;
  }

  function moveToTrash(slug: string): void {
    const library = read();
    if (!library.recipes.some((recipe) => recipe.recipe_slug === slug)) {
      throw new Error('Recipe not found.');
    }

    if (!library.trashed_slugs.includes(slug)) {
      library.trashed_slugs.push(slug);
      write(library);
    }
  }

  function restore(slug: string): void {
    const library = read();
    if (!library.trashed_slugs.includes(slug)) {
      throw new Error('This recipe is no longer in Trash.');
    }

    library.trashed_slugs = library.trashed_slugs.filter((entry) => entry !== slug);
    write(library);
  }

  function merge(raw: string): number {
    const incoming = decodeLibrary(raw);
    const library = read();
    const existingSlugs = new Set(library.recipes.map((recipe) => recipe.recipe_slug));
    let count = 0;

    for (const recipe of incoming.recipes) {
      const existing = library.recipes.find(
        (entry) => entry.recipe_slug === recipe.recipe_slug && entry.revision === recipe.revision
      );

      if (existing) {
        if (JSON.stringify(existing) !== JSON.stringify(recipe)) {
          throw new Error(
            `Conflicting revision: ${recipe.recipe_slug}, version ${recipe.revision}. No recipes were imported.`
          );
        }

        continue;
      }

      library.recipes.push(recipe);
      count++;
    }

    // Keep the current device's trash state for existing recipes. Importing
    // an older backup must not undo an explicit delete or restore.
    for (const slug of incoming.trashed_slugs) {
      if (!existingSlugs.has(slug)) library.trashed_slugs.push(slug);
    }

    // Commit only after the entire import has been checked for conflicts.
    write(library);
    return count;
  }

  return {
    latest,
    snapshot,
    revisions,
    save,
    moveToTrash,
    restore,
    merge,
    exportBackup: () => JSON.stringify(read(), null, 2)
  };
}

export type RecipeRepository = ReturnType<typeof createRecipeRepository>;
