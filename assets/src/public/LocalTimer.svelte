<script lang="ts">
  import { onDestroy, untrack } from 'svelte';
  import BrewTimer from '../timer/BrewTimer.svelte';
  import { createTimerController } from '../timer/timer-controller';
  import { browserTimerEnvironment } from '../timer/log-attempt';
  import type { Recipe } from '../brew/domain/recipe';

  let { recipe }: { recipe: Recipe } = $props();
  const selected = untrack(() => recipe);

  let total = 0;
  const steps = selected.pours.map((pour) => {
    total += Math.round(pour.grams * 1_000_000);
    return { ...pour, cumulative_water: String(total / 1_000_000) };
  });

  const controller = createTimerController({
    recipe: selected,
    canSave: false,
    send: async () => ({ ok: false, message: 'Brew logs are not available in this edition.' }),
    environment: browserTimerEnvironment()
  });

  onDestroy(() => controller.dispose());
</script>

<main class="brew-library">
  <nav class="library-nav">
    <a class="brew-brand" href="#brew">COFFEE LAB</a>
    <a class="library-button" href="#recipes">Recipes</a>
  </nav>

  <header class="library-heading">
    <p class="brew-eyebrow">BREW TIMER</p>
    <h1>{selected.title}</h1>
    <p>{selected.coffee_g} g coffee · {selected.water_g} g water · {selected.temp_c}°C</p>
  </header>

  <div id="brew-timer">
    <BrewTimer {controller} recipe={selected} {steps} canSave={false} historyUrl="#recipes" />
  </div>
</main>
