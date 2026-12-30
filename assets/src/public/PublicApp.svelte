<script lang="ts">
  import { flushSync, onMount } from 'svelte';
  import BrewStudio from '../brew/BrewStudio.svelte';
  import type { Recipe } from '../brew/domain/recipe';
  import type { SaveReply, SaveRequest } from '../brew/transport/recipe-save';
  import RecipeLibrary from './RecipeLibrary.svelte';
  import LocalTimer from './LocalTimer.svelte';
  import { createRecipeRepository, STORAGE_KEY, withLibraryLock } from './recipe-repository';
  import { starterCatalog, starterRecipe } from './starter';
  import {
    animateRouteEntry,
    focusRouteHeading,
    startRouteTransition
  } from '../navigation/view-transition';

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
  let studio = $state.raw<{ guardNavigation(resume: () => void): boolean } | undefined>();
  // Native fragment changes can arrive from Back/Forward as well as clicks.
  // Tag entries so a cancelled traversal can restore the exact prior position.
  const positionKey = 'coffeeLabRoutePosition';
  let position = 0;
  let committedHash = '';
  let restoring = false;
  let resumeAfterRestore: (() => void) | null = null;

  function positionInHistory(): number | undefined {
    const value = history.state?.[positionKey];
    return Number.isSafeInteger(value) ? value : undefined;
  }

  function markPosition(value: number, url = location.href) {
    history.replaceState({ ...history.state, [positionKey]: value }, '', url);
  }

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
      focusRouteHeading();
    };

    activeTransition = startRouteTransition(update);
    if (!activeTransition) animateRouteEntry();
  }

  function onRouteChange() {
    if (location.hash === committedHash) {
      if (restoring) {
        restoring = false;
        const resume = resumeAfterRestore;
        resumeAfterRestore = null;
        resume?.();
      } else {
        // A browser history entry may share the current fragment.
        position = positionInHistory() ?? position;
      }
      return;
    }

    const targetHash = location.hash;
    const targetPosition = positionInHistory() ?? position + 1;
    markPosition(targetPosition);

    // Mutating a hash has already moved the address bar. Restore it without
    // changing the rendered editor until the user chooses Save or Discard.
    const delta = targetPosition - position;
    const resume = () => {
      const navigateToTarget = () => {
        if (delta) history.go(delta);
        else location.hash = targetHash;
      };
      if (restoring) resumeAfterRestore = navigateToTarget;
      else navigateToTarget();
    };

    if (page === 'brew' && studio?.guardNavigation(resume)) {
      if (delta) {
        if (!restoring) {
          restoring = true;
          history.go(-delta);
        }
      } else markPosition(position, committedHash || '/');
      return;
    }

    position = targetPosition;
    committedHash = targetHash;
    navigateWithMotion();
  }

  async function saveRecipe(request: SaveRequest, reply: (result: SaveReply) => void) {
    const editorRoute = routeKey;

    try {
      const saved = await withLibraryLock(() => repository.save(request));

      // Keep the editor mounted so its save acknowledgement and draft remain visible.
      if (routeKey === editorRoute) {
        markPosition(position, `#brew/${saved.recipe_slug}/${saved.revision}`);
        committedHash = location.hash;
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
    position = positionInHistory() ?? 0;
    committedHash = location.hash;
    markPosition(position);
    navigate();
    void registerOffline();
    const storageChanged = (event: StorageEvent) => {
      if (event.key === STORAGE_KEY || event.key === null) refresh();
    };

    window.addEventListener('hashchange', onRouteChange);
    window.addEventListener('popstate', onRouteChange);
    window.addEventListener('storage', storageChanged);

    return () => {
      window.removeEventListener('hashchange', onRouteChange);
      window.removeEventListener('popstate', onRouteChange);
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
        bind:this={studio}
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
