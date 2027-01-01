<script lang="ts">
  import type { Recipe } from '../brew/domain/recipe';
  import { createRecipeRepository } from './recipe-repository';
  import { withLibraryStorage } from './library-storage';
  import BrewJournal from './BrewJournal.svelte';
  import type { LastActualBrew } from './brew-journal';
  import AppNavigation from '../navigation/AppNavigation.svelte';

  interface Props {
    recipes: Recipe[];
    historyBySlug: Map<string, Recipe[]>;
    trash: Recipe[];
    trashHistory: Map<string, Recipe[]>;
    showTrash: boolean;
    lastBrews: Map<string, LastActualBrew>;
    offlineStatus: string;
    refresh: () => void;
  }

  let {
    recipes,
    historyBySlug,
    trash,
    trashHistory,
    showTrash,
    lastBrews,
    offlineStatus,
    refresh
  }: Props = $props();
  let query = $state('');
  let status = $state('');
  let deleting = $state<string | null>(null);
  let busy = $state(false);

  let matches = $derived(
    (showTrash ? trash : recipes).filter((recipe) =>
      [recipe.title, recipe.bean, recipe.equipment.dripper.model]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(query.trim().toLowerCase())
    )
  );

  async function moveToTrash(recipe: Recipe) {
    busy = true;

    try {
      await withLibraryStorage((storage) =>
        createRecipeRepository(storage).moveToTrash(recipe.recipe_slug)
      );
      deleting = null;
      status = 'Recipe moved to Trash.';
      refresh();
    } catch (error) {
      status = error instanceof Error ? error.message : 'Could not delete recipe.';
    } finally {
      busy = false;
    }
  }

  async function restore(recipe: Recipe) {
    busy = true;

    try {
      await withLibraryStorage((storage) =>
        createRecipeRepository(storage).restore(recipe.recipe_slug)
      );
      status = 'Recipe restored.';
      refresh();
    } catch (error) {
      status = error instanceof Error ? error.message : 'Could not restore recipe.';
    } finally {
      busy = false;
    }
  }

  async function importBackup(event: Event) {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;

    busy = true;

    try {
      if (file.size > 5_000_000) throw new Error('Recipe backup exceeds 5 MB.');
      const raw = await file.text();
      const count = await withLibraryStorage((storage) =>
        createRecipeRepository(storage).merge(raw)
      );
      status = `Imported ${count} recipe revision(s).`;
      refresh();
    } catch (error) {
      status = error instanceof Error ? error.message : 'Could not import recipes.';
    } finally {
      busy = false;
      input.value = '';
    }
  }

  async function exportBackup() {
    try {
      const data = await withLibraryStorage((storage) =>
        createRecipeRepository(storage).exportBackup()
      );
      const url = URL.createObjectURL(new Blob([data], { type: 'application/json' }));
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = 'coffee-lab-recipes.json';
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      status = 'Backup exported.';
    } catch (error) {
      status = error instanceof Error ? error.message : 'Could not export recipes.';
    }
  }
</script>

<main class="brew-library">
  <AppNavigation current="recipes" studioHref="#brew" recipesHref="#recipes" timerHref="#timer" />

  <header class="library-heading library-heading-row">
    <div>
      <p class="brew-eyebrow">NOTEBOOK</p>
      <h1>{showTrash ? 'Trash' : 'Recipes'}</h1>
      {#if showTrash}
        <p>
          {trash.length}
          {trash.length === 1 ? 'recipe' : 'recipes'} · All saved versions are kept
        </p>
      {:else}
        <p>{recipes.length} {recipes.length === 1 ? 'recipe' : 'recipes'} · Saved on this device</p>
      {/if}
    </div>
    <div class="library-actions">
      {#if showTrash}
        <a class="library-button" href="#recipes">Back to recipes</a>
      {:else}
        <a class="library-button" href="#trash">Trash ({trash.length})</a>
        <a class="library-button library-primary" href="#brew?new=1">+ New recipe</a>
      {/if}
    </div>
  </header>

  <div class="notebook-toolbar">
    <label class="library-search">
      <span class="sr-only">Search recipes</span>
      <input
        class="brew-input"
        type="search"
        placeholder="Search recipes, beans or brewers"
        bind:value={query}
      />
    </label>
    <span class="storage-status" role="status">
      <span class="status-dot" aria-hidden="true"></span>{offlineStatus}
    </span>
  </div>

  <p class="library-note" role="status">{status}</p>

  <div class="library-grid recipe-grid">
    {#each matches as recipe (recipe.recipe_slug)}
      {const lastBrew = $derived(lastBrews.get(recipe.recipe_slug))}
      <article class="library-card recipe-card">
        <div class="recipe-card-head">
          <p class="brew-eyebrow">{recipe.equipment.dripper.model}</p>
          <span class="revision-tag">V{recipe.revision}</span>
        </div>
        <h2>{recipe.title}</h2>
        {#if recipe.bean}<p>{recipe.bean}</p>{/if}

        <dl class="recipe-metrics">
          <div>
            <dt>Dose</dt>
            <dd>{recipe.coffee_g}<small> g</small></dd>
          </div>
          <div>
            <dt>Water</dt>
            <dd>{recipe.water_g}<small> g</small></dd>
          </div>
          <div>
            <dt>Temp</dt>
            <dd>{recipe.temp_c}<small>°C</small></dd>
          </div>
        </dl>

        {#if showTrash}
          <p class="library-note">
            {trashHistory.get(recipe.recipe_slug)?.length ?? 0} saved versions
          </p>
          <button
            type="button"
            class="library-button library-primary"
            onclick={() => restore(recipe)}
            aria-label={`Restore ${recipe.title}`}
            disabled={busy}
          >
            Restore
          </button>
        {:else}
          <div class="library-actions recipe-actions">
            <a
              class="library-button library-primary"
              href="#brew/{recipe.recipe_slug}/{recipe.revision}"
            >
              Edit in studio
            </a>
            <a class="library-button" href="#timer/{recipe.recipe_slug}/{recipe.revision}">Timer</a>
          </div>

          {#if lastBrew}
            <section class="last-actual-brew" aria-label="Last actual brew for {recipe.title}">
              <h3>Last actual brew</h3>
              <p>
                Revision {lastBrew.revision} · Started
                <time datetime={lastBrew.startedAt}>
                  {lastBrew.startedAt.slice(0, 16).replace('T', ' ')} UTC
                </time>
              </p>
              <p class="last-brew-note">{lastBrew.note || 'No tasting note recorded.'}</p>
              {#if lastBrew.beverage}<p>Measured beverage: {lastBrew.beverage} g</p>{/if}
              {#if lastBrew.rating}<p>Rating: {lastBrew.rating}/5</p>{/if}
              <div class="library-actions">
                <a
                  class="library-button library-primary"
                  href="#timer/{recipe.recipe_slug}/{lastBrew.revision}"
                >
                  Repeat unchanged
                </a>
                <a
                  class="library-button"
                  href="#brew/{recipe.recipe_slug}/{lastBrew.revision}/experiment"
                >
                  Try one change
                </a>
              </div>
            </section>
          {/if}

          <details class="recipe-options library-history">
            <summary>History &amp; options</summary>
            {#each historyBySlug.get(recipe.recipe_slug) ?? [] as version (version.revision)}
              <p>
                <a href="#brew/{version.recipe_slug}/{version.revision}">
                  Version {version.revision} · {version.title}
                </a>
              </p>
            {/each}
          </details>
          <button
            type="button"
            class="library-button library-quiet"
            onclick={() => (deleting = recipe.recipe_slug)}
            aria-label={`Delete ${recipe.title}`}
            disabled={busy}
          >
            Delete recipe
          </button>
          {#if deleting === recipe.recipe_slug}
            <p>Move this recipe to Trash? All saved versions and brew observations are kept.</p>
            <div class="library-actions">
              <button
                type="button"
                class="library-button library-danger"
                onclick={() => moveToTrash(recipe)}
                disabled={busy}
              >
                Move to Trash
              </button>
              <button type="button" class="library-button" onclick={() => (deleting = null)}>
                Cancel
              </button>
            </div>
          {/if}
        {/if}
      </article>
    {:else}
      <section class="notebook-empty">
        <div class="empty-recipe-mark" aria-hidden="true">○</div>
        <h2>
          {query ? 'No matching recipes' : showTrash ? 'Trash is empty' : 'Your notebook is empty'}
        </h2>
        <p>
          {query
            ? 'Try a different search.'
            : showTrash
              ? 'Deleted recipes appear here until you restore them.'
              : 'Start with a template and save your first brew.'}
        </p>
        {#if !query && !showTrash}<a class="library-button library-primary" href="#brew?new=1">
            Create a recipe
          </a>{/if}
      </section>
    {/each}
  </div>

  {#if !showTrash}
    <details class="notebook-utilities">
      <summary>Manage local backups</summary>
      <p class="library-note">
        The recipe backup includes Trash. Clearing browser data removes recipes and brew
        observations. Export the recipe backup and brew journal separately.
      </p>
      <div class="library-actions">
        <button class="library-button" type="button" onclick={exportBackup}>Export backup</button>
        <label class="library-button public-import">
          Import backup
          <input
            type="file"
            accept=".json,application/json"
            onchange={importBackup}
            disabled={busy}
          />
        </label>
      </div>
    </details>
    <BrewJournal />
  {/if}
</main>
