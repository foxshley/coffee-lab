<script lang="ts">
  import type { Recipe } from '../brew/domain/recipe';
  import type { RecipeRepository } from './recipe-repository';
  import { withLibraryLock } from './recipe-repository';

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
  <nav class="library-nav">
    <a class="brew-brand" href="#brew">COFFEE LAB</a>
    <a class="library-button library-primary" href="#brew">New recipe</a>
  </nav>

  <header class="library-heading">
    <p class="brew-eyebrow">YOUR NOTEBOOK</p>
    <h1>Recipes</h1>
    <p>Saved on this device. No account required.</p>
    <p class="public-offline-status" role="status">{offlineStatus}</p>
  </header>

  <div class="library-actions">
    <button class="library-button" type="button" onclick={exportBackup}>Export backup</button>
    <label class="library-button public-import">
      Import backup
      <input type="file" accept=".json,application/json" onchange={importBackup} disabled={busy} />
    </label>
  </div>

  <p class="library-note">Clearing browser data removes local recipes. Keep an exported backup.</p>
  <p class="library-note" role="status">{status}</p>

  <label class="library-search">
    <span class="sr-only">Search recipes</span>
    <input
      class="brew-input"
      type="search"
      placeholder="Search by recipe, bean or dripper"
      bind:value={query}
    />
  </label>

  <div class="library-grid">
    {#each matches as recipe (recipe.recipe_slug)}
      <article class="library-card">
        <p class="brew-eyebrow">{recipe.equipment.dripper.model}</p>
        <h2>{recipe.title}</h2>
        <p class="library-stats">{recipe.coffee_g} g / {recipe.water_g} g · {recipe.temp_c}°C</p>
        {#if recipe.bean}<p>{recipe.bean}</p>{/if}

        <div class="library-actions">
          <a
            class="library-button library-primary"
            href="#brew/{recipe.recipe_slug}/{recipe.revision}"
          >
            Open
          </a>
          <a class="library-button" href="#timer/{recipe.recipe_slug}/{recipe.revision}">Timer</a>
          <button
            type="button"
            class="library-button"
            onclick={() => (deleting = recipe.recipe_slug)}
            disabled={busy}
          >
            Delete
          </button>
        </div>

        {#if deleting === recipe.recipe_slug}
          <p>Delete this recipe and all saved versions?</p>
          <div class="library-actions">
            <button
              class="library-button"
              type="button"
              onclick={() => remove(recipe)}
              disabled={busy}
            >
              Confirm delete
            </button>
            <button class="library-button" type="button" onclick={() => (deleting = null)}>
              Cancel
            </button>
          </div>
        {/if}

        <details class="library-history">
          <summary>Version history</summary>
          {#each historyBySlug.get(recipe.recipe_slug) ?? [] as version (version.revision)}
            <p>
              <a href="#brew/{version.recipe_slug}/{version.revision}">
                Version {version.revision} · {version.title}
              </a>
            </p>
          {/each}
        </details>
      </article>
    {:else}
      <p class="library-notice">
        {query
          ? 'No matching recipes.'
          : 'No saved recipes yet. Start with a template to create one.'}
      </p>
    {/each}
  </div>
</main>
