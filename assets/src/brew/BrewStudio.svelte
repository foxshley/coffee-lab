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
  import { modelFields, modelOverrides, type ModelFields } from './state/model-settings';
  import { PlaybackClock } from './state/playback';
  import { createRecipeSaver, type SaveRecipe, type SaveState } from './transport/recipe-save';
  import RecipeForm from './components/RecipeForm.svelte';
  import PlaybackControls from './components/PlaybackControls.svelte';
  import type { Catalog } from './domain/catalog';

  interface Props {
    selected: Recipe;
    reference: Recipe;
    catalog: Catalog;
    canSave: boolean;
    baselineUrl?: string;
    localLibrary?: boolean;
    canUpdate?: boolean;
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
    canUpdate = true
  }: Props = $props();
  // The selected revision initializes an editable draft once. It is not a live prop.
  const initial = untrack(() => selected);
  let recipe = $state.raw<Recipe>(initial);
  let draft = $state<EditorDraft>(editableRecipe(initial));
  let fields = $state<ModelFields>({});
  let loadStatus = $state('Loading recipe…');
  let loadFailed = $state(false);
  let loaded = $state(false);
  let error = $state('');
  let saveState = $state.raw<SaveState>({ pending: false, message: '' });

  // Keep numerical models and frame snapshots outside deep UI reactivity.
  // The only per-frame values published to Svelte are playback display values.
  let simulation = $state.raw<WaterSimulation | null>(null);
  let replayRecipe = $state.raw<Recipe | null>(null);
  let frame = $state.raw<ActiveReplayState | null>(null);
  let running = $state(false);
  let displayCapped = $state(false);
  let clock: PlaybackClock | null = null;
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
        applyRecipe(result.saved);
        resetPlayback();
      }

      saveState = result;
    }
  );

  function applyRecipe(value: Recipe) {
    const restored = modelFields(value.simulation_snapshot);
    recipe = value;
    draft = editableRecipe(value);
    fields = restored;
    error = '';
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

      error = '';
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
      error = cause instanceof Error ? cause.message : 'This pour schedule could not be simulated.';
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
    clock?.seek(seconds);
    running = false;
    scene?.wake();
  }

  function handleSave(newSlug?: string) {
    if (!canSave || saveState.pending || (newSlug === undefined && !canUpdate && !saveState.saved))
      return;

    try {
      const value = validateDraft(draft, recipe);
      value.simulation_snapshot = simulationSnapshot(modelOverrides(fields));
      const expected = newSlug === undefined ? recipe.revision : 0;

      if (newSlug !== undefined) {
        if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(newSlug) || newSlug.length > 80) {
          focus('brew-new-slug');
          throw new Error('Use a unique recipe ID with lowercase letters, numbers and hyphens.');
        }

        value.recipe_slug = newSlug;
      }

      saver.save(value, expected);
    } catch (cause) {
      saveState = {
        pending: false,
        message: cause instanceof Error ? cause.message : 'Check draft values.'
      };
    }
  }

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

  onMount(() => {
    void loadRecipe();

    return () => {
      abort.abort();
      saver.dispose();
    };
  });
</script>

<SimulationCanvas
  bind:this={scene}
  timerHref={localLibrary && !canUpdate && !saveState.saved
    ? '#timer'
    : `${localLibrary ? '#timer' : '/timer'}/${encodeURIComponent(recipe.recipe_slug)}/${recipe.revision}`}
  libraryHref={localLibrary ? '#recipes' : '/recipes'}
  liveNavigation={!localLibrary}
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
      {recipe}
      {reference}
      {catalog}
      {canSave}
      {localLibrary}
      canUpdate={canUpdate || Boolean(saveState.saved)}
      {saveState}
      {error}
      hidden={Boolean(simulation)}
      onError={(message) => (error = message)}
      onStart={startPlayback}
      onSave={handleSave}
    />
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
