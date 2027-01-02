<script lang="ts">
  import { onMount, tick, untrack } from 'svelte';
  import type { Recipe, Equipment } from './domain/recipe';
  import { parseRecipe } from './domain/recipe-codec';
  import {
    createWaterSimulation,
    simulationSnapshot,
    type WaterSimulation
  } from './simulation/physics';
  import {
    replayState,
    validateResolvedSchedule,
    type ActiveReplayState
  } from './simulation/replay';
  import type { CameraMode } from './rendering/render-loop';
  import SimulationCanvas from './components/SimulationCanvas.svelte';
  import { editableRecipe, validateDraft, type EditorDraft } from './state/editor';
  import { draftFingerprint } from './state/draft-fingerprint';
  import { validationIssue, type ValidationIssue } from './state/validation-feedback';
  import { createRecipeIdentity } from './state/recipe-identity';
  import DraftLeaveDialog from './components/DraftLeaveDialog.svelte';
  import { modelFields, modelOverrides, type ModelFields } from './state/model-settings';
  import { PlaybackClock } from './state/playback';
  import { suspendStudioPlayback, takeStudioPlayback } from './state/studio-playback';
  import { createRecipeSaver, type SaveRecipe, type SaveState } from './transport/recipe-save';
  import RecipeForm from './components/RecipeForm.svelte';
  import SaveToast from './components/SaveToast.svelte';
  import PlaybackControls from './components/PlaybackControls.svelte';
  import type { Catalog } from './domain/catalog';
  import BrewExperiment from './components/BrewExperiment.svelte';
  import {
    experimentChanges,
    experimentRecipe,
    experimentSaveIssue,
    type ExperimentMode
  } from './state/brew-experiment';

  interface Props {
    selected: Recipe;
    reference: Recipe;
    catalog: Catalog;
    canSave: boolean;
    baselineUrl?: string;
    localLibrary?: boolean;
    canUpdate?: boolean;
    experimentMode?: ExperimentMode;
    resumePlayback?: boolean;
    ownerSignOut?: boolean;
    saveRecipe: SaveRecipe;
  }

  let {
    selected,
    reference,
    catalog,
    canSave,
    baselineUrl,
    saveRecipe,
    localLibrary = false,
    canUpdate = true,
    experimentMode,
    resumePlayback = false,
    ownerSignOut = false
  }: Props = $props();
  // The selected revision initializes an editable draft once. It is not a live prop.
  const suspended = untrack(() => takeStudioPlayback(resumePlayback));
  const initial = untrack(() => suspended?.recipe ?? selected);
  const originalDraft = editableRecipe(initial);
  const originalModel = modelFields(initial.simulation_snapshot);
  let experiment = $state<ExperimentMode | undefined>(
    untrack(() => (suspended ? suspended.experiment : experimentMode))
  );
  let recipe = $state.raw<Recipe>(initial);
  let draft = $state<EditorDraft>(editableRecipe(initial));
  let fields = $state<ModelFields>({});
  let loadStatus = $state('Loading recipe…');
  let loadFailed = $state(false);
  let loaded = $state(false);
  let error = $state<ValidationIssue | null>(null);
  let saveState = $state.raw<SaveState>({ pending: false, message: '' });
  let baselineFingerprint = $state('');
  let hasSavedRevision = $state(suspended?.editableRevision ?? false);
  let editableRevision = $derived(canUpdate || hasSavedRevision);
  let saveInPlace = $derived(editableRevision && experiment !== 'copy');
  let changes = $derived(
    experiment ? experimentChanges(originalDraft, draft, originalModel, fields) : []
  );
  let dirty = $derived(loaded && draftFingerprint(draft, fields) !== baselineFingerprint);
  let pendingNavigation = $state.raw<(() => void) | null>(null);
  let navigationSaving = false;
  let navigationError = $state('');
  let navigationSlug = $state('');
  let slug = $state('');
  const newIdentity = createRecipeIdentity();

  // Keep numerical models and frame snapshots outside deep UI reactivity.
  // The only per-frame values published to Svelte are playback display values.
  let simulation = $state.raw<WaterSimulation | null>(null);
  let replayRecipe = $state.raw<Recipe | null>(null);
  let frame = $state.raw<ActiveReplayState | null>(null);
  let running = $state(false);
  let displayCapped = $state(false);
  let clock: PlaybackClock | null = null;
  let playbackHandedOff = false;
  let scene: { wake(now?: number): void } | undefined;
  let dock: HTMLElement;
  const mountedAt = performance.now();
  const abort = new AbortController();

  let title = $derived(frame?.phase ?? (draft.title.trim() || recipe.title));
  let subtitle = $derived(
    [draft.dripper.trim(), draft.grinder.trim()].filter(Boolean).join(' · ') || 'Brewing studio'
  );
  let ratio = $derived(
    draft.coffee && draft.water && draft.coffee > 0 && draft.water > 0
      ? `1:${Math.round((draft.water / draft.coffee) * 10) / 10}`
      : '—'
  );

  const saver = createRecipeSaver(
    (request, reply) => saveRecipe(request, reply),
    (result) => {
      if (result.saved) {
        hasSavedRevision = true;
        experiment = undefined;
        slug = '';
        newIdentity.clear();
        applyRecipe(result.saved);
        resetPlayback();
      }

      saveState = result;

      if (navigationSaving && !result.pending) {
        navigationSaving = false;
        if (result.saved) continueNavigation();
        else navigationError = result.message;
      }
    }
  );

  function applyRecipe(value: Recipe) {
    const restored = modelFields(value.simulation_snapshot);
    recipe = value;
    draft = editableRecipe(value);
    fields = restored;
    baselineFingerprint = draftFingerprint(draft, fields);
    error = null;
  }

  async function loadRecipe() {
    loaded = false;
    loadFailed = false;
    loadStatus = 'Loading recipe…';

    try {
      let value = selected;
      if (baselineUrl) {
        const response = await fetch(baselineUrl, {
          signal: abort.signal,
          credentials: 'same-origin',
          headers: { Accept: 'application/json' }
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        value = parseRecipe(await response.json());
      }

      applyRecipe(value);
      loaded = true;
      loadStatus = '';
      await tick();
      scene?.wake();
    } catch (cause) {
      if (abort.signal.aborted) return;
      loadStatus = cause instanceof Error ? cause.message : 'The recipe could not load.';
      loadFailed = true;
    }
  }

  function previewEquipment(): Equipment {
    return {
      dripper: { model: draft.dripper },
      grinder: draft.grinder ? { model: draft.grinder } : null,
      filter: draft.filter ? { model: draft.filter } : null,
      server: draft.server ? { model: draft.server } : null
    };
  }

  function focus(id: string) {
    // Focus is the only direct interaction with the rendered form here.
    void tick().then(() => document.getElementById(id)?.focus({ preventScroll: true }));
  }

  function startPlayback() {
    try {
      const value = validateDraft(draft, recipe);
      const model = createWaterSimulation(value, modelOverrides(fields));
      validateResolvedSchedule(model.pours);

      error = null;
      simulation = model;
      replayRecipe = value;
      clock = new PlaybackClock(model.duration_s);
      clock.play(performance.now());
      running = true;
      const initial = replayState(model, 0);
      if (!initial.idle) frame = initial;
      void tick().then(() => scene?.wake());
      focus('brew-play');
    } catch (cause) {
      error = validationIssue(cause);
      focus('brew-error');
    }
  }

  function resetPlayback(restoreFocus = false) {
    simulation = null;
    replayRecipe = null;
    frame = null;
    clock = null;
    running = false;
    displayCapped = false;
    void tick().then(() => scene?.wake());

    if (restoreFocus) focus('brew-start');
  }

  function togglePlayback() {
    if (!clock) return;

    const now = performance.now();
    if (clock.running) clock.pause(now);
    else clock.play(now);
    running = clock.running;
    scene?.wake(now);
  }

  function seek(seconds: number) {
    if (!clock || !simulation) return;

    clock.seek(seconds);
    running = false;

    // Publish the selected sample before the renderer's next animation frame.
    // Navigation can hand off the paused clock before that frame is drawn.
    const selectedFrame = replayState(simulation, clock.position(performance.now()));
    if (!selectedFrame.idle) frame = selectedFrame;
    scene?.wake();
  }

  function handleSave(newSlug?: string): boolean {
    if (!canSave || saveState.pending || (newSlug === undefined && !saveInPlace)) return false;

    try {
      const validated = validateDraft(draft, recipe);
      const issue = experiment ? experimentSaveIssue(changes) : null;
      if (issue) throw new Error(issue);

      const value = experiment
        ? experimentRecipe(initial, validated, changes)
        : { ...validated, simulation_snapshot: simulationSnapshot(modelOverrides(fields)) };
      const expected = newSlug === undefined ? recipe.revision : 0;

      if (newSlug !== undefined) {
        const identity = newSlug || newIdentity.forTitle(value.title);
        if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(identity) || identity.length > 80) {
          throw new Error('Use a unique recipe ID with lowercase letters, numbers and hyphens.');
        }

        value.recipe_slug = identity;
      }

      saver.save(parseRecipe(value), expected);
      return true;
    } catch (cause) {
      saveState = {
        pending: false,
        message: cause instanceof Error ? cause.message : 'Check draft values.'
      };
      return false;
    }
  }

  /** Public hash navigation also calls this after an attempted history traversal. */
  export function guardNavigation(resume: () => void): boolean {
    if (pendingNavigation) return true;
    if (!dirty && !saveState.pending) return false;

    pendingNavigation = resume;
    navigationError = '';
    const enteredSlug = slug.trim();
    navigationSlug = enteredSlug === recipe.recipe_slug && saveInPlace ? '' : enteredSlug;
    return true;
  }

  function stay() {
    pendingNavigation = null;
    navigationSaving = false;
  }

  function continueNavigation() {
    const resume = pendingNavigation;
    stay();
    // The saved revision and its links are updated before navigation is retried.
    if (resume) void tick().then(resume);
  }

  function discard() {
    if (saveState.pending) return;
    applyRecipe(recipe);
    resetPlayback();
    continueNavigation();
  }

  function saveAndLeave(slug?: string) {
    navigationSaving = true;
    navigationError = '';
    if (!handleSave(slug)) {
      navigationSaving = false;
      navigationError = saveState.message || 'Check the recipe before saving.';
    }
  }

  function guardLink(event: MouseEvent) {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.altKey ||
      event.shiftKey ||
      !(event.target instanceof Element)
    )
      return;

    const link = event.target.closest<HTMLAnchorElement>('a[href]');
    if (!link || (link.target && link.target !== '_self') || link.hasAttribute('download')) return;

    const target = new URL(link.href);
    if (target.origin !== location.origin || target.href === location.href) return;

    // Links remain native anchors. Reuse the same element after saving so that
    // Timer resolves to the new revision rather than the original one.
    const isHistoryLink = Boolean(link.closest('#brew-save-toast'));
    if (
      !guardNavigation(() => {
        const updatedLink = isHistoryLink
          ? document.querySelector<HTMLAnchorElement>('#brew-save-toast a')
          : null;
        if (updatedLink) updatedLink.click();
        else if (link.isConnected) link.click();
        else location.assign(target.href);
      })
    )
      return;
    event.preventDefault();
    event.stopImmediatePropagation();
  }

  function guardSignOut(event: SubmitEvent) {
    if (event.defaultPrevented || !(event.currentTarget instanceof HTMLFormElement)) return;

    const form = event.currentTarget;
    if (guardNavigation(() => form.requestSubmit())) event.preventDefault();
  }

  function guardLiveHistory(event: Event) {
    const { pop, direction } = (event as CustomEvent<{ pop: boolean; direction: string }>).detail;
    if (!pop) return;

    const entryKey = window.navigation?.currentEntry?.key;
    if (
      guardNavigation(() => {
        if (entryKey && window.navigation)
          void window.navigation.traverseTo(entryKey).finished?.catch(() => {});
        else if (direction === 'backward') history.back();
        else history.forward();
      })
    ) {
      // LiveView's supported cancellation hook restores the previous entry itself.
      event.preventDefault();
    }
  }

  // Full-page reloads and visits outside the app use the browser's native prompt.
  $effect(() => {
    if (!dirty && !saveState.pending) return;
    const beforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', beforeUnload);
    return () => window.removeEventListener('beforeunload', beforeUnload);
  });

  // Keep a visual snapshot for the render loop rather than binding geometry to
  // the form. Only equipment and dose edits wake a stationary idle scene.
  let idleSetup = { equipment: initial.equipment, coffee: initial.coffee_g as number | null };
  $effect(() => {
    idleSetup = { equipment: previewEquipment(), coffee: draft.coffee };
    if (!simulation) void tick().then(() => scene?.wake());
  });

  function getFrame(now: number, cameraMode: CameraMode) {
    const time = clock?.advance(now) ?? 0;
    const state = replayState(simulation, time, (now - mountedAt) / 1000);
    if (!state.idle) frame = state;
    running = clock?.running ?? false;

    const coffee = replayRecipe?.coffee_g ?? idleSetup.coffee;

    return {
      state: {
        ...state,
        cameraMode,
        equipment: replayRecipe?.equipment ?? idleSetup.equipment,
        coffeeG: coffee != null && coffee > 0 ? coffee : undefined
      },
      running,
      idleOrbit: !simulation && cameraMode === 'auto'
    };
  }

  function pauseWhenHidden(now: number) {
    if (!clock?.running) return;

    clock.pause(now);
    running = false;

    if (simulation) {
      const paused = replayState(simulation, clock.position(now));
      if (!paused.idle) frame = paused;
    }
  }

  /** Capture the replay before a replacement Studio can consume it. */
  export function handoffPlayback(): void {
    if (playbackHandedOff) return;
    playbackHandedOff = true;

    // Explicit Save/Discard and Edit setup already reset playback. A clean
    // departure pauses the model rather than running it out of sight.
    suspendStudioPlayback(
      simulation && replayRecipe && clock && !dirty && !saveState.pending
        ? {
            recipe,
            replayRecipe,
            simulation,
            position: clock.position(performance.now()),
            editableRevision,
            experiment
          }
        : null
    );
  }

  onMount(() => {
    if (suspended) {
      applyRecipe(suspended.recipe);
      simulation = suspended.simulation;
      replayRecipe = suspended.replayRecipe;
      clock = new PlaybackClock(simulation.duration_s);
      clock.seek(suspended.position);
      const restored = replayState(simulation, suspended.position);
      if (!restored.idle) frame = restored;
      loaded = true;
      loadStatus = '';
      void tick().then(() => scene?.wake());
    } else {
      void loadRecipe();
    }

    document.addEventListener('click', guardLink, true);
    if (!localLibrary) window.addEventListener('phx:before-navigate', guardLiveHistory);

    // The native form belongs to the static root layout, so LiveView cannot
    // detach it by unmounting this Studio before the browser submits it.
    const signOutForm =
      ownerSignOut && !localLibrary
        ? document.querySelector<HTMLFormElement>('#owner-sign-out-form')
        : null;
    signOutForm?.addEventListener('submit', guardSignOut);

    return () => {
      handoffPlayback();
      abort.abort();
      saver.dispose();
      document.removeEventListener('click', guardLink, true);
      window.removeEventListener('phx:before-navigate', guardLiveHistory);
      signOutForm?.removeEventListener('submit', guardSignOut);
    };
  });
</script>

<SimulationCanvas
  bind:this={scene}
  timerHref={!editableRevision
    ? localLibrary
      ? '#timer'
      : '/timer'
    : `${localLibrary ? '#timer' : '/timer'}/${encodeURIComponent(recipe.recipe_slug)}/${recipe.revision}`}
  libraryHref={localLibrary ? '#recipes' : '/recipes'}
  liveNavigation={!localLibrary}
  ownerSignOut={ownerSignOut && !localLibrary}
  dockTop={() => dock?.getBoundingClientRect().top ?? window.innerHeight}
  {getFrame}
  onFrame={(capped) => (displayCapped = capped)}
  onHidden={pauseWhenHidden}
/>

<section class="brew-dock" aria-label="Brewing controls" bind:this={dock}>
  <div class="brew-dock-heading">
    <p class="brew-eyebrow" id="brew-phase-meta">
      {simulation ? 'BREW SIMULATION · 6×' : 'SET UP YOUR BREW'}
    </p>
    <h1 id="brew-phase">{title}</h1>
    <div class="brew-dock-context">
      <p id="brew-subtitle">{subtitle}</p>
      <span id="brew-ratio-panel" title="Brew ratio" hidden={Boolean(simulation)}>
        <span class="sr-only">Brew ratio</span>
        <span id="brew-ratio">{ratio}</span>
      </span>
    </div>
  </div>

  <p class="brew-status" id="brew-load-status" role="status" hidden={loaded}>{loadStatus}</p>
  <button id="brew-retry" type="button" hidden={!loadFailed} onclick={loadRecipe}>
    Retry loading recipe
  </button>

  {#if loaded}
    <RecipeForm
      bind:draft
      bind:fields
      bind:slug
      {dirty}
      {recipe}
      {reference}
      {catalog}
      {canSave}
      {localLibrary}
      canUpdate={saveInPlace}
      {saveState}
      {error}
      hidden={Boolean(simulation)}
      onError={(message) => (error = message ? { kind: 'recipe', message } : null)}
      onStart={startPlayback}
      onSave={handleSave}
    />
    {#if experiment && !simulation}
      <BrewExperiment
        revision={initial.revision}
        copyOnly={experiment === 'copy'}
        {changes}
        exit={() => (experiment = undefined)}
      />
    {/if}
  {/if}

  {#if simulation && replayRecipe && frame}
    <PlaybackControls
      {simulation}
      recipe={replayRecipe}
      {frame}
      {running}
      {displayCapped}
      onToggle={togglePlayback}
      onSeek={seek}
      onReset={() => resetPlayback(true)}
    />
  {/if}

  <div class="brew-fineprint">
    <span>6× replay · model time</span>
    <span>Water balance, not measured flow</span>
  </div>
</section>

{#if saveState.saved}
  {#key saveState.saved}
    <SaveToast
      recipe={saveState.saved}
      {localLibrary}
      message={saveState.message}
      onDismiss={() => focus('brew-save-summary')}
    />
  {/key}
{/if}

{#if pendingNavigation}
  <DraftLeaveDialog
    {dirty}
    {canSave}
    canUpdate={saveInPlace}
    pending={saveState.pending}
    error={navigationError}
    initialSlug={navigationSlug}
    bind:title={draft.title}
    onSave={saveAndLeave}
    onDiscard={discard}
    onStay={stay}
  />
{/if}
