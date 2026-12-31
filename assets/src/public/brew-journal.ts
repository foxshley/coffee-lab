import { createRecipeRepository } from './recipe-repository';
import type { Recipe } from '../brew/domain/recipe';
import { parseRecipe } from '../brew/domain/recipe-codec';
import { extractionYield, parseObservation, type Observation } from '../timer/observation';
import type { BrewLogPayload, SavedReply } from '../timer/timer-types';

export const JOURNAL_KEY = 'coffee-lab.public.brews.v1';

interface RecordedBrew {
  request_id: string;
  recipe: Recipe;
  observation: Observation;
}

export interface LastActualBrew {
  revision: number;
  startedAt: string;
  note: string | null;
  beverage: string | null;
  rating: string | null;
}

interface Journal {
  version: 1;
  brews: RecordedBrew[];
}

function parseEntry(value: unknown): RecordedBrew {
  if (
    !value ||
    typeof value !== 'object' ||
    !('request_id' in value) ||
    typeof value.request_id !== 'string' ||
    !value.request_id.trim() ||
    value.request_id.length > 128 ||
    value.request_id.includes('\0') ||
    !('recipe' in value) ||
    !('observation' in value)
  ) {
    throw new Error('Invalid recorded brew.');
  }

  return {
    request_id: value.request_id,
    recipe: parseRecipe(value.recipe),
    observation: parseObservation(value.observation)
  };
}

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value !== null && typeof value === 'object') {
    const object = value as Record<string, unknown>;
    return Object.fromEntries(
      Object.keys(object)
        .sort()
        .map((key) => [key, canonical(object[key])])
    );
  }

  return value;
}

export class JournalRejected extends Error {}

export function decodeJournal(raw: string): Journal {
  const value: unknown = JSON.parse(raw);

  if (
    !value ||
    typeof value !== 'object' ||
    !('version' in value) ||
    value.version !== 1 ||
    !('brews' in value) ||
    !Array.isArray(value.brews)
  ) {
    throw new Error('Unsupported brew journal format.');
  }

  const brews = value.brews.map(parseEntry);
  if (new Set(brews.map((brew) => brew.request_id)).size !== brews.length) {
    throw new Error('Duplicate brew identities in the journal.');
  }

  return { version: 1, brews };
}

/**
 * A separate journal key keeps older recipe-only builds from dropping logs.
 * Each immutable observation carries its full recipe revision and settings,
 * so an exported log still makes sense after recipe deletion.
 */
export function createBrewJournal(storage: Pick<Storage, 'getItem' | 'setItem'>) {
  const recipes = createRecipeRepository(storage);

  function read(): Journal {
    const raw = storage.getItem(JOURNAL_KEY);
    return raw === null ? { version: 1, brews: [] } : decodeJournal(raw);
  }

  function write(journal: Journal): void {
    const encoded = JSON.stringify(journal);

    try {
      storage.setItem(JOURNAL_KEY, encoded);
    } catch {
      throw new JournalRejected(
        'Local brew journal storage is unavailable or full. Export a backup and free space before retrying.'
      );
    }
  }

  function compareIdentity(journal: Journal, entry: RecordedBrew): boolean {
    const previous = journal.brews.find((brew) => brew.request_id === entry.request_id);
    if (!previous) return false;

    if (JSON.stringify(canonical(previous)) !== JSON.stringify(canonical(entry))) {
      throw new JournalRejected(
        'This attempt ID belongs to a different observation or recipe revision. Check journal history.'
      );
    }

    return true;
  }

  function save(recipe: Recipe, payload: BrewLogPayload): SavedReply {
    try {
      return persistObservation(recipe, payload);
    } catch (reason) {
      // A synchronous validation or localStorage write failure cannot have
      // committed a brew. Lock-layer errors after a write remain uncertain.
      throw new JournalRejected(
        reason instanceof Error ? reason.message : 'Storage rejected the observation.'
      );
    }
  }

  function persistObservation(recipe: Recipe, payload: BrewLogPayload): SavedReply {
    const journal = read();
    const { request_id, ...observation } = payload;
    const entry = parseEntry({ request_id, recipe, observation });

    if (!compareIdentity(journal, entry)) {
      // The library lock covers both this check and the write. A completed
      // attempt may be acknowledged again, but a stale timer cannot add a brew
      // to a recipe that is no longer active or a different revision.
      const revision = recipes
        .revisions(recipe.recipe_slug)
        .find((saved) => saved.revision === recipe.revision);

      if (
        !revision ||
        JSON.stringify(canonical(revision)) !== JSON.stringify(canonical(entry.recipe))
      ) {
        throw new JournalRejected(
          'This saved recipe is unavailable. Restore it or reopen the recipe before recording a brew.'
        );
      }

      journal.brews.push(entry);
      write(journal);
    }

    return { ok: true, extraction_yield: extractionYield(entry.observation) };
  }

  function merge(raw: string): number {
    const incoming = decodeJournal(raw);
    const journal = read();
    let count = 0;

    for (const entry of incoming.brews) {
      if (compareIdentity(journal, entry)) continue;
      journal.brews.push(entry);
      count++;
    }

    // The whole import is validated before the single storage write.
    write(journal);
    return count;
  }

  function remove(requestId: string): void {
    const journal = read();
    write({ ...journal, brews: journal.brews.filter((brew) => brew.request_id !== requestId) });
  }

  function list(): RecordedBrew[] {
    return read().brews.sort((a, b) =>
      b.observation.started_at.localeCompare(a.observation.started_at)
    );
  }

  function latestActive(history: Map<string, Recipe[]>): Map<string, LastActualBrew> {
    const latest = new Map<string, LastActualBrew>();

    // Journal imports can contain a revision that is absent or exists under
    // the same ID with different values. Neither is a safe repeat target.
    for (const { recipe, observation } of list()) {
      if (latest.has(recipe.recipe_slug)) continue;

      const saved = history
        .get(recipe.recipe_slug)
        ?.find((version) => version.revision === recipe.revision);

      if (!saved || JSON.stringify(canonical(saved)) !== JSON.stringify(canonical(recipe)))
        continue;

      latest.set(recipe.recipe_slug, {
        revision: recipe.revision,
        startedAt: observation.started_at,
        note: observation.tasting_notes,
        beverage: observation.beverage_g,
        rating: observation.rating
      });
    }

    return latest;
  }

  return {
    save,
    list,
    latestActive,
    merge,
    remove,
    exportBackup: () => JSON.stringify(read(), null, 2)
  };
}

export type BrewJournal = ReturnType<typeof createBrewJournal>;
