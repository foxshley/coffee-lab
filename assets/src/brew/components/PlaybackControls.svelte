<script lang="ts">
  import type { Recipe } from '../domain/recipe';
  import type { WaterSimulation } from '../simulation/physics';
  import { formatTime, type ActiveReplayState } from '../simulation/replay';
  import MeasuredBrew from './MeasuredBrew.svelte';

  interface Props {
    simulation: WaterSimulation;
    recipe: Recipe;
    frame: ActiveReplayState;
    running: boolean;
    displayCapped: boolean;
    onToggle: () => void;
    onSeek: (seconds: number) => void;
    onReset: () => void;
  }

  let { simulation, recipe, frame, running, displayCapped, onToggle, onSeek, onReset }: Props =
    $props();
  let detailsOpen = $state(false);
  let done = $derived(frame.t >= simulation.duration_s);
  let stamp = $derived(`${formatTime(frame.t)} / ${formatTime(simulation.duration_s)}`);
  const grams = new Intl.NumberFormat(undefined, {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1
  });

  const stats = [
    ['poured', 'Poured'],
    ['pooled', 'Pooled'],
    ['retained', 'Retained'],
    ['drained', 'Drained']
  ] as const;

  let assumptions = $derived.by(() => {
    const count = simulation.pours.filter((pour) => pour.assumed_rate).length;
    const params = simulation.parameters;
    const timing = count
      ? `${count} ${count === 1 ? 'pour uses' : 'pours use'} an assumed ${params.assumed_pour_rate_g_s} g/s.`
      : 'All pour timings come from your inputs.';
    const resistance = simulation.hydraulics.manualConductance
      ? 'Manual conductance overrides individual resistance effects.'
      : `Illustrative resistance profiles: ${simulation.hydraulics.profile.dripper ?? 'generic dripper'}, ${simulation.hydraulics.profile.filter ?? 'generic filter'}.`;

    return [
      timing,
      `The bed retains up to ${params.retention_g_per_g} g water per g coffee.`,
      `Effective area ${params.effective_area_cm2} cm², calm conductance ${params.drain_conductance_g_s_per_cm.toFixed(2)} g/s/cm.`,
      resistance,
      `Surface-clear threshold: ${params.surface_clear_g} g pooled. These settings are not measurements.`
    ].join(' ');
  });

  let target = $derived(
    recipe.target_drawdown_s
      ? `Expected brew time: ${formatTime(recipe.target_drawdown_s.min)}–${formatTime(recipe.target_drawdown_s.max)}. Not a measured time or a simulation input.`
      : 'No expected brew time is recorded.'
  );
</script>

<div id="brew-playback" data-replay-details={detailsOpen}>
  <div class="brew-stats" id="brew-water-stats" aria-label="Modeled water balance">
    {#each stats as [key, label]}
      <div>
        <span id="brew-{key}">{grams.format(frame.sample[`${key}_g`])} g</span>
        <small>{label}</small>
      </div>
    {/each}
  </div>

  <p id="brew-visual-limit" class="brew-help" role="status" hidden={!displayCapped}>
    The illustrated vessel is at capacity. Modeled water figures remain unchanged.
  </p>

  <div class="brew-transport">
    <button
      id="brew-play"
      type="button"
      aria-label={running ? 'Pause replay' : done ? 'Restart replay' : 'Resume replay'}
      onclick={onToggle}
    >
      {running ? 'Ⅱ' : done ? '↻' : '▶'}
    </button>
    <label class="sr-only" for="brew-timeline">Seek through modeled brewing time</label>
    <input
      id="brew-timeline"
      type="range"
      min="0"
      max={simulation.duration_s}
      step="any"
      value={frame.t}
      aria-valuetext={stamp}
      oninput={(event) => onSeek(event.currentTarget.valueAsNumber)}
    />
    <output id="brew-time" for="brew-timeline">{stamp}</output>
    <button id="brew-reset" type="button" onclick={onReset}>Edit setup</button>
    <button
      id="brew-expand-replay"
      type="button"
      aria-expanded={detailsOpen}
      aria-controls="brew-water-stats brew-replay-details"
      onclick={() => (detailsOpen = !detailsOpen)}
    >
      {detailsOpen ? 'Less' : 'Details'}
    </button>
  </div>

  <div id="brew-replay-details">
    <div class="brew-steps" id="brew-steps" aria-label="Jump to pour">
      {#each simulation.pours as pour, index}
        <button
          type="button"
          data-brew-seek={pour.start_s}
          aria-current={frame.step === index ? 'step' : undefined}
          onclick={() => onSeek(pour.start_s)}
        >
          {formatTime(pour.start_s)} &nbsp;Pour {index + 1}
        </button>
      {/each}
    </div>

    <details class="brew-details brew-model" id="brew-model">
      <summary>Model &amp; assumptions</summary>
      <div class="brew-detail-body">
        <p id="brew-assumptions">{assumptions}</p>
        <p id="brew-target-drawdown">{target}</p>
        <p>
          The model is water-only. A grinder dial value is not a particle-size measurement.
          Agitation can use an explicit assumption rather than a calibrated effect. No extraction or
          TDS is predicted.
        </p>

        <MeasuredBrew {recipe} overrides={simulation.model_overrides} />
      </div>
    </details>
  </div>
</div>
