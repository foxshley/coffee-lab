<script lang="ts">
  import { onDestroy, untrack } from 'svelte';
  import BrewTimer from '../timer/BrewTimer.svelte';
  import { createTimerController } from '../timer/timer-controller';
  import { browserTimerEnvironment } from '../timer/log-attempt';
  import type { Recipe } from '../brew/domain/recipe';
  import { createBrewJournal, JournalRejected } from './brew-journal';
  import { withLibraryStorage } from './library-storage';
  import AppNavigation from '../navigation/AppNavigation.svelte';

  let { recipe, saved = false }: { recipe: Recipe; saved?: boolean } = $props();
  const selected = untrack(() => recipe);

  let total = 0;
  const steps = selected.pours.map((pour) => {
    total += Math.round(pour.grams * 1_000_000);
    return { ...pour, cumulative_water: String(total / 1_000_000) };
  });

  const canSave = untrack(() => saved);
  const controller = createTimerController({
    recipe: selected,
    canSave,
    send: async (payload) => {
      try {
        return await withLibraryStorage((storage) =>
          createBrewJournal(storage).save(selected, payload)
        );
      } catch (reason) {
        return {
          ok: false,
          rejected: reason instanceof JournalRejected,
          message: reason instanceof Error ? reason.message : 'Could not confirm the local save.'
        };
      }
    },
    environment: browserTimerEnvironment()
  });

  onDestroy(() => controller.dispose());
</script>

<main class="brew-library timer-page">
  <AppNavigation
    current="timer"
    studioHref={saved ? `#brew/${selected.recipe_slug}/${selected.revision}` : '#brew'}
    recipesHref="#recipes"
    timerHref="#timer"
  />

  <header class="library-heading">
    <p class="brew-eyebrow">REAL BREW · 1×</p>
    <h1>{selected.title}</h1>
    <p>{selected.coffee_g} g coffee · {selected.water_g} g water · {selected.temp_c}°C</p>
    <p class="library-note">
      {saved ? `Using saved revision ${selected.revision}.` : 'Using the reference recipe.'} Unsaved studio
      edits are not included.
    </p>
  </header>

  <div id="brew-timer">
    <BrewTimer
      {controller}
      recipe={selected}
      {steps}
      {canSave}
      historyUrl="#recipes"
      saveRecipeUrl={saved ? undefined : '#brew'}
      localLibrary
    />
  </div>
</main>
