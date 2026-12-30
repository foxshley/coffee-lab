<script lang="ts">
  import InspectorHeading from './InspectorHeading.svelte';
  import { DEFAULT_WATER_PARAMETERS, WATER_PARAMETER_BOUNDS } from '../simulation/physics';
  import {
    modelFields,
    modelKeys,
    modelLabels,
    autoParameters,
    type ModelFields
  } from '../state/model-settings';

  let { fields = $bindable() }: { fields: ModelFields } = $props();
</script>

<details class="brew-details" id="brew-model-settings" name="brew-tools">
  <summary>Model</summary>

  <section class="brew-detail-body brew-inspector" aria-label="Water model">
    <InspectorHeading title="Water model" description="Advanced simulation settings." />
    <p>
      These settings are illustrative, not measured. Auto conductance combines coffee-bed, filter
      and dripper resistance at the recipe temperature. Grinder dials are not directly convertible
      to particle size. The server affects visuals only.
    </p>

    <div class="brew-grid">
      {#each modelKeys as key}
        <label class="brew-field-label">
          {modelLabels[key]}
          <input
            data-model-param={key}
            class="brew-input"
            type="number"
            step="any"
            min={WATER_PARAMETER_BOUNDS[key][0]}
            max={WATER_PARAMETER_BOUNDS[key][1]}
            placeholder={autoParameters.has(key) ? 'Auto' : String(DEFAULT_WATER_PARAMETERS[key])}
            bind:value={fields[key]}
          />
        </label>
      {/each}
    </div>

    <p class="brew-help">
      Blank fields use model defaults. Area and conductance can use hardware-based assumptions.
      Entering a total conductance overrides individual resistance, temperature and agitation
      effects. Agitation defaults to visual only. For example, 0.2 assumes 20% greater bed
      resistance during a swirl or stir pour.
    </p>

    <button type="button" id="brew-model-reset" onclick={() => (fields = modelFields())}>
      Restore model defaults
    </button>
  </section>
</details>
