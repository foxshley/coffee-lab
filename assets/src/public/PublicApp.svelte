<script lang="ts">
  import { flushSync, onMount } from 'svelte';
  import BrewStudio from '../brew/BrewStudio.svelte';
  import type { Recipe } from '../brew/domain/recipe';
  import type { SaveReply, SaveRequest } from '../brew/transport/recipe-save';
  import RecipeLibrary from './RecipeLibrary.svelte';
  import LocalTimer from './LocalTimer.svelte';
  import OfflineUpdateNotice from './OfflineUpdateNotice.svelte';
  import { createRecipeRepository } from './recipe-repository';
  import { createBrewJournal, type LastActualBrew } from './brew-journal';
  import type { ExperimentMode } from '../brew/state/brew-experiment';
  import { withLibraryStorage, watchLibraryChanges, legacyStorageWarning } from './library-storage';
  import { starterCatalog, starterRecipe } from './starter';
  import {
    animateRouteEntry,
    focusRouteHeading,
    startRouteTransition
  } from '../navigation/view-transition';

  let recipes = $state.raw<Recipe[]>([]);
  let historyBySlug = $state.raw(new Map<string, Recipe[]>());
  let trash = $state.raw<Recipe[]>([]);
  let lastBrews = $state.raw(new Map<string, LastActualBrew>());
  let trashHistory = $state.raw(new Map<string, Recipe[]>());
  let offlineStatus = $state('Preparing offline access…');
  let selected = $state.raw<Recipe>(starterRecipe);
  let page = $state('brew');
  let canUpdate = $state(false);
  let resumePlayback = $state(false);
  let experimentMode = $state<ExperimentMode | undefined>();
  let storageError = $state('');
  let migrationWarning = $state<string | null>(null);
  let loaded = $state(false);
  let refreshSequence = 0;
  let routeKey = $state(0);
  let activeTransition: ViewTransition | null = null;
  let navigationSequence = 0;
  let studio = $state.raw<
    { guardNavigation(resume: () => void): boolean; handoffPlayback(): void } | undefined
  >();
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

  async function refresh() {
    const sequence = ++refreshSequence;
    try {
      const { snapshot, actualBrews } = await withLibraryStorage((storage) => {
        const snapshot = createRecipeRepository(storage).snapshot();
        let actualBrews = new Map<string, LastActualBrew>();

        try {
          actualBrews = createBrewJournal(storage).latestActive(snapshot.history);
        } catch {
          // BrewJournal reports corrupt journal data. Keep valid recipes accessible.
        }

        return { snapshot, actualBrews };
      });
      if (sequence !== refreshSequence) return snapshot;
      recipes = snapshot.latest;
      historyBySlug = snapshot.history;
      trash = snapshot.trash;
      lastBrews = actualBrews;
      trashHistory = snapshot.trashHistory;
      storageError = '';
      migrationWarning = legacyStorageWarning();
      return snapshot;
    } catch (error) {
      if (sequence !== refreshSequence) return;
      recipes = [];
      historyBySlug = new Map();
      trash = [];
      lastBrews = new Map();
      trashHistory = new Map();
      storageError = error instanceof Error ? error.message : 'Browser storage is unavailable.';
    }
  }

  function navigate(snapshot?: ReturnType<ReturnType<typeof createRecipeRepository>['snapshot']>) {
    loaded = true;

    const [target, slug, revision, mode] = location.hash.slice(1).split('/');
    page =
      target === 'recipes' || target === 'trash' ? target : target === 'timer' ? 'timer' : 'brew';
    selected = starterRecipe;
    canUpdate = false;
    resumePlayback = (target === 'brew' || target === '') && !slug;
    experimentMode = undefined;

    if (slug) {
      try {
        const versions = snapshot?.history.get(slug);
        const saved = versions?.find((recipe) => recipe.revision === Number(revision));

        if (saved) {
          selected = saved;
          canUpdate = true;
          if (target === 'brew' && mode === 'experiment') {
            experimentMode = saved.revision === versions?.[0]?.revision ? 'revision' : 'copy';
          }
        } else {
          page = 'recipes';
        }
      } catch {
        page = 'recipes';
      }
    }

    routeKey++;
  }

  async function navigateWithMotion() {
    const sequence = ++navigationSequence;
    activeTransition?.skipTransition();
    const snapshot = await refresh();
    if (sequence !== navigationSequence) return;

    const update = () => {
      // Rapid back/forward navigation may supersede a queued snapshot.
      if (sequence !== navigationSequence) return;

      // A keyed replacement may initialize before the old editor is destroyed.
      // Hand off its playback before the replacement consumes the suspended state.
      if (page === 'brew') studio?.handoffPlayback();
      flushSync(() => navigate(snapshot));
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
      const saved = await withLibraryStorage((storage) =>
        createRecipeRepository(storage).save(request)
      );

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

  onMount(() => {
    position = positionInHistory() ?? 0;
    committedHash = location.hash;
    markPosition(position);
    void navigateWithMotion();
    const stopWatching = watchLibraryChanges(refresh);

    window.addEventListener('hashchange', onRouteChange);
    window.addEventListener('popstate', onRouteChange);

    return () => {
      window.removeEventListener('hashchange', onRouteChange);
      window.removeEventListener('popstate', onRouteChange);
      navigationSequence++;
      activeTransition?.skipTransition();
      refreshSequence++;
      stopWatching();
    };
  });
</script>

{#if storageError}
  <div class="public-storage-error" role="alert">Recipe storage unavailable: {storageError}</div>
{/if}

{#if migrationWarning}
  <div class="public-storage-error" role="alert">{migrationWarning}</div>
{/if}

<OfflineUpdateNotice onStatus={(status) => (offlineStatus = status)} />

{#if loaded}
  {#key routeKey}
    {#if page === 'recipes' || page === 'trash'}
      <RecipeLibrary
        {recipes}
        {historyBySlug}
        {trash}
        {trashHistory}
        {lastBrews}
        {offlineStatus}
        {refresh}
        showTrash={page === 'trash'}
      />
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
          {experimentMode}
          {resumePlayback}
          localLibrary
          {saveRecipe}
        />
      </main>
    {/if}
  {/key}
{/if}
