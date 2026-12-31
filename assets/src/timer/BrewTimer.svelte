<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import BrewLogForm from './BrewLogForm.svelte';
  import type { TimerController } from './timer-controller';
  import type { TimerRecipe, TimerStep } from './timer-types';

  interface Props {
    controller: TimerController;
    recipe: TimerRecipe;
    steps: readonly TimerStep[];
    canSave: boolean;
    historyUrl: string;
    saveRecipeUrl?: string;
    localLibrary?: boolean;
  }

  let {
    controller,
    recipe,
    steps,
    canSave,
    historyUrl,
    saveRecipeUrl,
    localLibrary = false
  }: Props = $props();

  let view = $state.raw(untrack(() => controller.snapshot()));
  let current = $derived(view.activeStep < 0 ? undefined : steps[view.activeStep]);
  let instruction = $derived(current ?? steps[view.activeStep + 1]);

  onMount(() => {
    const unsubscribe = controller.subscribe((snapshot) => {
      view = snapshot;
    });

    // Sampling updates the display, not the clock itself. A browser may
    // suspend intervals without changing the actual elapsed brew time.
    const interval = setInterval(controller.tick, 200);

    return () => {
      unsubscribe();
      clearInterval(interval);
    };
  });
</script>

{#if !canSave}
  <section class="library-card" id="reference-brew-notice">
    <h2>Practice timer</h2>
    {#if saveRecipeUrl}
      <p>
        Finish a practice brew without saving, or save a recipe in Studio first to record
        observations.
      </p>
      <a
        class="library-button library-primary"
        data-phx-link={localLibrary ? undefined : 'redirect'}
        data-phx-link-state={localLibrary ? undefined : 'push'}
        href={saveRecipeUrl}
      >
        Open Studio to save a recipe
      </a>
    {:else}
      <p>This preview does not save brew observations.</p>
    {/if}
  </section>
{/if}

<section class="timer-layout" aria-label="Brew timer">
  <div class="timer-readout">
    <p class="brew-eyebrow">ELAPSED</p>
    <output id="timer-clock" class="timer-clock">{view.elapsed}</output>
    <p id="timer-cue" role="status">{view.cue}</p>

    {#if view.canToggle}
      <div class="timer-instruction">
        <p class="brew-eyebrow">{current ? 'CURRENT POUR' : 'FIRST POUR'}</p>
        {#if instruction}
          <strong>{instruction.grams}<small> g</small></strong>
          <p>
            {current ? 'Add water' : `At ${instruction.start_s} s`} · {instruction.cumulative_water} g
            total
          </p>
        {/if}
      </div>
    {/if}

    <div class="timer-actions library-actions">
      <button
        id="timer-toggle"
        type="button"
        class="library-button library-primary"
        onclick={controller.toggle}
        disabled={!view.canToggle}
      >
        {view.toggleLabel}
      </button>
      <button
        id="timer-reset"
        type="button"
        class="library-button library-quiet"
        onclick={controller.reset}
        disabled={!view.canReset}
      >
        {view.resetLabel}
      </button>
      <button
        id="timer-finish"
        type="button"
        class="library-button"
        onclick={controller.finish}
        disabled={!view.canFinish}
      >
        {canSave ? 'Finish & log' : 'Finish'}
      </button>
    </div>
    {#if view.canMarkMeasurement}
      <div class="library-actions timer-markers">
        <button
          type="button"
          class="library-button library-quiet"
          onclick={() => controller.markMeasurement('surface_clear_s')}
        >
          Mark surface clear
        </button>
        <button
          type="button"
          class="library-button library-quiet"
          onclick={() => controller.markMeasurement('beverage_at_s')}
        >
          Capture beverage time
        </button>
      </div>
      <p class="library-note" role="status">
        Surface clear: {view.measurements.surface_clear_s || 'Not marked'}{view.measurements
          .surface_clear_s
          ? ' s'
          : ''} · Beverage time: {view.measurements.beverage_at_s || 'Not marked'}{view.measurements
          .beverage_at_s
          ? ' s'
          : ''}
      </p>
      <p class="library-note">
        Markers include pauses. Beverage time requires a measured beverage mass.
      </p>
    {/if}
  </div>

  <div class="timer-timeline">
    <div class="timer-schedule-heading">
      <h2>Pour schedule</h2>
      <span>{steps.length} pours</span>
    </div>
    <ol class="timer-steps">
      {#each steps as pour, index (index)}
        <li
          data-timer-step={index}
          data-stage={index < view.activeStep
            ? 'past'
            : index === view.activeStep
              ? 'current'
              : index === view.activeStep + 1
                ? 'next'
                : 'upcoming'}
          aria-current={index === view.activeStep ? 'step' : undefined}
        >
          <span class="timer-step-time">{pour.start_s}<small> s</small></span>
          <div class="timer-step-description">
            <strong>Pour {index + 1}</strong>
            <span class="block">Add {pour.grams} g · {pour.cumulative_water} g total</span>
            {#if pour.agitation}<span class="block">Agitation: {pour.agitation}</span>{/if}
          </div>
          {#if index === view.activeStep}<span class="timer-stage-tag">
              Now
            </span>{:else if index === view.activeStep + 1}<span class="timer-stage-tag">
              Next
            </span>{/if}
        </li>
      {/each}
    </ol>
  </div>
</section>

<BrewLogForm {controller} {view} plannedDose={recipe.coffee_g} {historyUrl} />
