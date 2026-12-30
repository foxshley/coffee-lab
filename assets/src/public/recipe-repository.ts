import { parseRecipe } from '../brew/domain/recipe-codec';
import type { Recipe } from '../brew/domain/recipe';
import type { SaveRequest } from '../brew/transport/recipe-save';

export const STORAGE_KEY = 'coffee-lab.public.recipes.v1';

interface Library {
  version: 1;
  recipes: Recipe[];
}

/** The backup format and storage format share the same validated recipe contract. */
export function decodeLibrary(raw: string): Library {
  const value: unknown = JSON.parse(raw);

  if (
    !value ||
    typeof value !== 'object' ||
    !('version' in value) ||
    value.version !== 1 ||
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

  return { version: 1, recipes };
}

export function createRecipeRepository(storage: Pick<Storage, 'getItem' | 'setItem'>) {
  function read(): Library {
    const raw = storage.getItem(STORAGE_KEY);
    return raw === null ? { version: 1, recipes: [] } : decodeLibrary(raw);
  }

  function write(library: Library): void {
    // A single storage update keeps revisions and their metadata together.
    // Let quota or storage errors reach the UI instead of reporting a false save.
    storage.setItem(STORAGE_KEY, JSON.stringify(library));
  }

  function revisions(slug: string): Recipe[] {
    return read()
      .recipes.filter((recipe) => recipe.recipe_slug === slug)
      .sort((a, b) => b.revision - a.revision);
  }

  function snapshot() {
    const history = new Map<string, Recipe[]>();

    for (const recipe of read().recipes) {
      const versions = history.get(recipe.recipe_slug) ?? [];
      versions.push(recipe);
      history.set(recipe.recipe_slug, versions);
    }

    for (const versions of history.values()) {
      versions.sort((a, b) => b.revision - a.revision);
    }

    const latest = [...history.values()]
      .map((versions) => versions[0])
      .sort((a, b) => a.title.localeCompare(b.title));

    return { latest, history };
  }

  function latest(): Recipe[] {
    return snapshot().latest;
  }

  function save(request: SaveRequest): Recipe {
    const library = read();
    const { recipe, expected_revision: expected } = request;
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

  function remove(slug: string): void {
    const library = read();
    write({ ...library, recipes: library.recipes.filter((recipe) => recipe.recipe_slug !== slug) });
  }

  function merge(raw: string): number {
    const incoming = decodeLibrary(raw);
    const library = read();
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

    // Commit only after the entire import has been checked for conflicts.
    write(library);
    return count;
  }

  return {
    latest,
    snapshot,
    revisions,
    save,
    remove,
    merge,
    exportBackup: () => JSON.stringify(read(), null, 2)
  };
}

export type RecipeRepository = ReturnType<typeof createRecipeRepository>;

/** Serialize competing writes from tabs on browsers supporting Web Locks. */
export async function withLibraryLock<T>(operation: () => T): Promise<T> {
  return navigator.locks ? navigator.locks.request(STORAGE_KEY, operation) : operation();
}
