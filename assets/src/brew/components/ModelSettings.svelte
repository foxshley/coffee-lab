<script lang="ts">
  import InspectorHeading from './InspectorHeading.svelte';
  import type { EditorDraft } from '../state/editor';
  import type { WaterParameter } from '../domain/recipe';
  import { WATER_PARAMETER_BOUNDS } from '../simulation/physics';
  import {
    effectiveModelSettings,
    modelFields,
    modelKeys,
    modelLabels,
    type ModelFields
  } from '../state/model-settings';

  let { fields = $bindable(), draft }: { fields: ModelFields; draft: EditorDraft } = $props();

  interface ModelGroup {
    label: string;
    description: string;
    keys: WaterParameter[];
  }

  const groups: ModelGroup[] = [
    {
      label: 'Flow',
      description: 'Assumed speed applies only to pours without recorded duration or rate.',
      keys: ['assumed_pour_rate_g_s']
    },
    {
      label: 'Resistance',
      description: 'Bed, filter and outlet assumptions determine how water drains.',
      keys: [
        'drain_conductance_g_s_per_cm',
        'bed_resistance_scale',
        'filter_resistance_scale',
        'dripper_resistance_scale'
      ]
    },
    {
      label: 'Retention',
      description: 'Water held by the coffee grounds before drainage.',
      keys: ['retention_g_per_g']
    },
    {
      label: 'Agitation',
      description:
        'Zero changes only the animation. A positive value increases bed resistance for swirl and stir pours.',
      keys: ['agitation_resistance_delta']
    }
  ];

  const advanced: ModelGroup = {
    label: 'Geometry and replay',
    description:
      'Assumptions for bed geometry, water and the simulation endpoint. Grinder settings are not particle-size measurements.',
    keys: [
      'effective_area_cm2',
      'particle_diameter_um',
      'water_density_g_cm3',
      'surface_clear_g',
      'max_tail_s'
    ]
  };

  let overrides = $derived(modelKeys.filter((key) => fields[key] != null).length);
  let effective = $derived(effectiveModelSettings(draft, fields));
  let manualConductance = $derived(fields.drain_conductance_g_s_per_cm != null);

  function display(value: number | null) {
    if (value == null) return '—';
    return new Intl.NumberFormat(undefined, { maximumFractionDigits: 4 }).format(value);
  }
</script>

{#snippet group(group: ModelGroup)}
  <fieldset class="model-group">
    <legend>{group.label}</legend>
    <p class="brew-help">{group.description}</p>

    {#each group.keys as key (key)}
      <div class="model-field">
        <label class="brew-field-label">
          {modelLabels[key]}
          <input
            data-model-param={key}
            class="brew-input"
            type="number"
            step="any"
            min={WATER_PARAMETER_BOUNDS[key][0]}
            max={WATER_PARAMETER_BOUNDS[key][1]}
            placeholder={display(effective[key].value)}
            aria-describedby={`brew-model-source-${key}`}
            bind:value={fields[key]}
          />
        </label>
        <div class="model-source">
          <small id={`brew-model-source-${key}`}>
            {effective[key].source} · {display(effective[key].value)}
          </small>
          {#if fields[key] != null}
            <button
              type="button"
              class="model-auto"
              aria-label={`Reset ${modelLabels[key]} to Auto`}
              onclick={() => (fields[key] = null)}
            >
              Auto
            </button>
          {/if}
        </div>
      </div>
    {/each}
  </fieldset>
{/snippet}

<details class="brew-details" id="brew-model-settings" name="brew-tools">
  <summary>Model</summary>

  <section class="brew-detail-body brew-inspector" aria-label="Water model">
    <InspectorHeading
      title="Water model"
      description="Water-flow assumptions, not measured extraction or TDS."
    />

    <div class="model-status">
      <strong id="brew-model-mode">
        {overrides ? `Custom · ${overrides} override${overrides === 1 ? '' : 's'}` : 'Auto'}
      </strong>
      <button
        type="button"
        id="brew-model-reset"
        disabled={!overrides}
        onclick={() => (fields = modelFields())}
      >
        Restore Auto
      </button>
    </div>
    <p class="brew-help">
      Blank fields follow the displayed estimate or model default. Enter a value only to override
      it.
    </p>

    {#if manualConductance}
      <p class="model-notice" role="status">
        A manual conductance replaces the combined bed, filter, dripper, temperature and agitation
        effects.
      </p>
    {/if}

    {#each groups as section (section.label)}
      {@render group(section)}
    {/each}

    <details class="model-advanced" id="brew-model-advanced">
      <summary>Advanced geometry and replay</summary>
      {@render group(advanced)}
    </details>

    <p class="brew-help">
      The server affects visuals only. These estimates are not calibrated to actual equipment.
    </p>
  </section>
</details>

<style>
  .model-status {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--brew-space-sm);
    padding: var(--brew-space-sm) var(--brew-space-md);
    border: 1px solid var(--brew-line-strong);
    border-radius: var(--brew-radius-panel);
  }

  .model-group {
    display: grid;
    gap: var(--brew-space-sm);
    min-width: 0;
    margin: var(--brew-space-lg) 0 0;
    padding: 0;
    border: 0;
  }

  .model-group legend {
    padding: 0;
    font-size: 0.95rem;
    font-weight: 600;
    color: var(--brew-ink);
  }

  .model-group p {
    margin: 0;
  }

  .model-source {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--brew-space-sm);
    color: var(--brew-soft);
    min-height: 1.4rem;
  }

  .model-auto {
    padding: var(--brew-space-xs) var(--brew-space-sm);
    font-size: 0.75rem;
  }

  .model-advanced {
    margin-top: var(--brew-space-lg);
    border-top: 1px solid var(--brew-line);
    padding-top: var(--brew-space-md);
  }

  .model-advanced summary {
    cursor: pointer;
    color: var(--brew-ink);
  }

  .model-notice {
    border-left: 2px solid var(--brew-line-strong);
    padding-left: var(--brew-space-sm);
  }
</style>
