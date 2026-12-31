<script lang="ts">
  import { compareRecordedBrew } from './recorded-brew';

  let { recipe, observation }: { recipe: unknown; observation: unknown } = $props();
  let expanded = $state(false);
  let result = $derived(expanded ? compareRecordedBrew(recipe, observation) : null);
  let clear = $derived(result?.ok ? result.report.surface_clear_s : null);
  let beverage = $derived(result?.ok ? result.report.beverage_g : null);

  function quantity(value: number, unit: string): string {
    return `${value.toFixed(1)} ${unit}`;
  }

  function difference(value: number, unit: string): string {
    return `${value > 0 ? '+' : ''}${quantity(value, unit)}`;
  }
</script>

<details
  class="mt-3 border-t border-white/10 pt-2"
  ontoggle={(event) => (expanded = event.currentTarget.open)}
>
  <summary class="cursor-pointer font-medium">Compare with simulation</summary>
  {#if result?.ok}
    <div class="space-y-3 py-3" data-brew-comparison-result>
      <p class="brew-eyebrow">Revision {result.revision} · {result.report.version}</p>
      <p class="library-note">
        Retrospective water-model calculation.
        {result.snapshotRecorded
          ? 'Uses saved explicit settings and this model’s automatic equipment assumptions.'
          : 'No saved model snapshot. Uses current model defaults and equipment assumptions; historical settings are unknown.'}
      </p>
      <p>
        Measured pours total {quantity(result.report.measured_water_g, 'g')} · Recipe water target {quantity(
          result.report.target_water_g,
          'g'
        )} ·
        {quantity(result.temperature_c, '°C')}
        {result.temperatureAssumed ? '(recipe temperature assumed)' : '(measured temperature)'}
      </p>
      {#if clear}
        <section class="library-note">
          <h4 class="font-medium">Surface-clear time</h4>
          <p>Observed: {quantity(clear.observed, 's')}</p>
          {#if clear.modeled !== null && clear.residual !== null}
            <p>
              Modeled: {quantity(clear.modeled, 's')} · Difference: {difference(
                clear.residual,
                's'
              )}
            </p>
          {:else}
            <p>No modeled surface-clear estimate within the replay limit.</p>
          {/if}
        </section>
      {/if}
      {#if beverage}
        <section class="library-note">
          <h4 class="font-medium">Mass at {quantity(beverage.at_s, 's')} from brew start</h4>
          <p>Observed beverage: {quantity(beverage.observed, 'g')}</p>
          <p>
            Modeled drained water: {quantity(beverage.modeled, 'g')} · Difference: {difference(
              beverage.residual,
              'g'
            )}
          </p>
          <p class="library-note">
            Beverage includes dissolved solids. This difference is approximate, not a direct
            water-mass error.
          </p>
        </section>
      {:else if result.beverageTimeMissing}
        <p class="library-note">
          Beverage mass was recorded without its measurement time, so it cannot be compared.
        </p>
      {/if}
      <p class="library-note">
        Difference = modeled − observed. Surface clear is not last drip. The model does not predict
        extraction or TDS.
      </p>
    </div>
  {:else if result}
    <p class="library-note py-2" data-brew-comparison-unavailable>
      Comparison unavailable: {result.reason}
    </p>
  {/if}
</details>
