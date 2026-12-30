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
  }

  let { controller, recipe, steps, canSave, historyUrl }: Props = $props();

  let view = $state(untrack(() => controller.snapshot()));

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

<section class="library-card timer-card">
  <p class="brew-eyebrow">ELAPSED TIME · 1×</p>
  <output id="timer-clock" class="timer-clock">{view.elapsed}</output>
  <p id="timer-cue" role="status">{view.cue}</p>

  <div class="library-actions">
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
      class="library-button"
      onclick={controller.reset}
      disabled={!view.canReset}
    >
      Reset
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

  <ol class="timer-steps">
    {#each steps as pour, index (index)}
      <li data-timer-step={index} aria-current={index === view.activeStep ? 'step' : undefined}>
        <strong>{pour.start_s} s · Pour {index + 1}</strong>
        <span class="block">Add {pour.grams} g · {pour.cumulative_water} g total</span>
        {#if pour.agitation}
          <span class="block">Agitation: {pour.agitation}</span>
        {/if}
      </li>
    {/each}
  </ol>
</section>

{#if !canSave}
  <p class="library-notice">
    Follow the pours at your own pace. This preview does not save brew logs.
  </p>
{/if}

<BrewLogForm {controller} {view} plannedDose={recipe.coffee_g} {historyUrl} />
