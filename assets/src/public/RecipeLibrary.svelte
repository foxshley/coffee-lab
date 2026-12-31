<script lang="ts">
  import type { Recipe } from '../brew/domain/recipe';
  import type { RecipeRepository } from './recipe-repository';
  import { withLibraryLock } from './recipe-repository';
  import BrewJournal from './BrewJournal.svelte';
  import AppNavigation from '../navigation/AppNavigation.svelte';

  interface Props {
    repository: RecipeRepository;
    recipes: Recipe[];
    historyBySlug: Map<string, Recipe[]>;
    offlineStatus: string;
    refresh: () => void;
  }

  let { repository, recipes, historyBySlug, offlineStatus, refresh }: Props = $props();
  let query = $state('');
  let status = $state('');
  let deleting = $state<string | null>(null);
  let busy = $state(false);

  let matches = $derived(
    recipes.filter((recipe) =>
      [recipe.title, recipe.bean, recipe.equipment.dripper.model]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(query.trim().toLowerCase())
    )
  );

  async function remove(recipe: Recipe) {
    busy = true;

    try {
      await withLibraryLock(() => repository.remove(recipe.recipe_slug));
      deleting = null;
      status = 'Recipe deleted from this device.';
      refresh();
    } catch (error) {
      status = error instanceof Error ? error.message : 'Could not delete recipe.';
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
      const count = await withLibraryLock(() => repository.merge(raw));
      status = `Imported ${count} recipe revision(s).`;
      refresh();
    } catch (error) {
      status = error instanceof Error ? error.message : 'Could not import recipes.';
    } finally {
      busy = false;
      input.value = '';
    }
  }

  function exportBackup() {
    try {
      const data = repository.exportBackup();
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
      <h1>Recipes</h1>
      <p>{recipes.length} {recipes.length === 1 ? 'recipe' : 'recipes'} · Saved on this device</p>
    </div>
    <a class="library-button library-primary" href="#brew">+ New recipe</a>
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

        <div class="library-actions recipe-actions">
          <a
            class="library-button library-primary"
            href="#brew/{recipe.recipe_slug}/{recipe.revision}"
          >
            Open recipe
          </a>
          <a class="library-button" href="#timer/{recipe.recipe_slug}/{recipe.revision}">Timer</a>
        </div>

        <details class="recipe-options library-history">
          <summary>History &amp; options</summary>
          {#each historyBySlug.get(recipe.recipe_slug) ?? [] as version (version.revision)}
            <p>
              <a href="#brew/{version.recipe_slug}/{version.revision}">
                Version {version.revision} · {version.title}
              </a>
            </p>
          {/each}
          <button
            type="button"
            class="library-button library-danger"
            onclick={() => (deleting = recipe.recipe_slug)}
            disabled={busy}
          >
            Delete
          </button>
          {#if deleting === recipe.recipe_slug}
            <p>Delete this recipe and all saved versions?</p>
            <div class="library-actions">
              <button
                type="button"
                class="library-button library-danger"
                onclick={() => remove(recipe)}
                disabled={busy}
              >
                Confirm delete
              </button>
              <button type="button" class="library-button" onclick={() => (deleting = null)}>
                Cancel
              </button>
            </div>
          {/if}
        </details>
      </article>
    {:else}
      <section class="notebook-empty">
        <div class="empty-recipe-mark" aria-hidden="true">○</div>
        <h2>{query ? 'No matching recipes' : 'Your notebook is empty'}</h2>
        <p>
          {query ? 'Try a different search.' : 'Start with a template and save your first brew.'}
        </p>
        {#if !query}<a class="library-button library-primary" href="#brew">Create a recipe</a>{/if}
      </section>
    {/each}
  </div>

  <details class="notebook-utilities">
    <summary>Manage local backups</summary>
    <p class="library-note">
      Clearing browser data removes recipes and brew observations. Export the recipe backup and brew
      journal separately.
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
</main>
