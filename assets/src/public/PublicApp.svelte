<script lang="ts">
  import { flushSync, onMount } from 'svelte';
  import BrewStudio from '../brew/BrewStudio.svelte';
  import type { Recipe } from '../brew/domain/recipe';
  import type { SaveReply, SaveRequest } from '../brew/transport/recipe-save';
  import RecipeLibrary from './RecipeLibrary.svelte';
  import LocalTimer from './LocalTimer.svelte';
  import { createRecipeRepository, STORAGE_KEY, withLibraryLock } from './recipe-repository';
  import { starterCatalog, starterRecipe } from './starter';
  import { animateRouteEntry, startRouteTransition } from '../navigation/view-transition';

  const repository = createRecipeRepository({
    getItem: (key) => localStorage.getItem(key),
    setItem: (key, value) => localStorage.setItem(key, value)
  });

  let recipes = $state.raw<Recipe[]>([]);
  let historyBySlug = $state.raw(new Map<string, Recipe[]>());
  let offlineStatus = $state('Preparing offline access…');
  let selected = $state.raw<Recipe>(starterRecipe);
  let page = $state('brew');
  let canUpdate = $state(false);
  let storageError = $state('');
  let routeKey = $state(0);
  let activeTransition: ViewTransition | null = null;
  let navigationSequence = 0;

  function refresh() {
    try {
      const snapshot = repository.snapshot();
      recipes = snapshot.latest;
      historyBySlug = snapshot.history;
      storageError = '';
    } catch (error) {
      recipes = [];
      historyBySlug = new Map();
      storageError = error instanceof Error ? error.message : 'Browser storage is unavailable.';
    }
  }

  function navigate() {
    refresh();

    const [target, slug, revision] = location.hash.slice(1).split('/');
    page = target === 'recipes' ? 'recipes' : target === 'timer' ? 'timer' : 'brew';
    selected = starterRecipe;
    canUpdate = false;

    if (slug) {
      try {
        const saved = historyBySlug
          .get(slug)
          ?.find((recipe) => recipe.revision === Number(revision));

        if (saved) {
          selected = saved;
          canUpdate = true;
        } else {
          page = 'recipes';
        }
      } catch {
        page = 'recipes';
      }
    }

    routeKey++;
  }

  function navigateWithMotion() {
    const sequence = ++navigationSequence;
    activeTransition?.skipTransition();

    const update = () => {
      // Rapid back/forward navigation may supersede a queued snapshot.
      if (sequence !== navigationSequence) return;

      flushSync(navigate);
      window.scrollTo({ top: 0, behavior: 'instant' });
    };

    activeTransition = startRouteTransition(update);
    if (!activeTransition) animateRouteEntry();
  }

  async function saveRecipe(request: SaveRequest, reply: (result: SaveReply) => void) {
    const editorRoute = routeKey;

    try {
      const saved = await withLibraryLock(() => repository.save(request));

      // Keep the editor mounted so its save acknowledgement and draft remain visible.
      if (routeKey === editorRoute) {
        history.replaceState(null, '', `#brew/${saved.recipe_slug}/${saved.revision}`);
        canUpdate = true;
      }
      refresh();
      reply({ ok: true, recipe: saved });
    } catch (error) {
      reply({
        ok: false,
        message: error instanceof Error ? error.message : 'Could not save recipe.'
      });
    }
  }

  async function registerOffline() {
    if (!('serviceWorker' in navigator)) {
      offlineStatus = 'Offline installation unavailable';
      return;
    }

    if (navigator.serviceWorker.controller) offlineStatus = 'Ready offline';

    try {
      await navigator.serviceWorker.register('/sw.js');
      await navigator.serviceWorker.ready;
      offlineStatus = 'Ready offline';
    } catch {
      if (!navigator.serviceWorker.controller) offlineStatus = 'Offline installation unavailable';
    }
  }

  onMount(() => {
    navigate();
    void registerOffline();
    const storageChanged = (event: StorageEvent) => {
      if (event.key === STORAGE_KEY || event.key === null) refresh();
    };

    window.addEventListener('hashchange', navigateWithMotion);
    window.addEventListener('storage', storageChanged);

    return () => {
      window.removeEventListener('hashchange', navigateWithMotion);
      navigationSequence++;
      activeTransition?.skipTransition();
      window.removeEventListener('storage', storageChanged);
    };
  });
</script>

{#if storageError}
  <div class="public-storage-error" role="alert">Recipe storage unavailable: {storageError}</div>
{/if}

{#key routeKey}
  {#if page === 'recipes'}
    <RecipeLibrary {repository} {recipes} {historyBySlug} {offlineStatus} {refresh} />
  {:else if page === 'timer'}
    <LocalTimer recipe={selected} saved={canUpdate} />
  {:else}
    <main id="brew-studio">
      <BrewStudio
        {selected}
        reference={starterRecipe}
        catalog={starterCatalog}
        canSave={!storageError}
        {canUpdate}
        localLibrary
        {saveRecipe}
      />
    </main>
  {/if}
{/key}
