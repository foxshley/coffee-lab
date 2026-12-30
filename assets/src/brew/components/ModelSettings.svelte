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
    id: string;
    label: string;
    unit: string;
    description: string;
    keys: WaterParameter[];
  }

  const groups: ModelGroup[] = [
    {
      id: 'flow',
      label: 'Flow',
      unit: 'g/s',
      description: 'Assumed speed applies only to pours without recorded duration or rate.',
      keys: ['assumed_pour_rate_g_s']
    },
    {
      id: 'resistance',
      label: 'Resistance',
      unit: 'g/s/cm',
      description: 'Bed, filter and outlet assumptions determine how water drains.',
      keys: [
        'drain_conductance_g_s_per_cm',
        'bed_resistance_scale',
        'filter_resistance_scale',
        'dripper_resistance_scale'
      ]
    },
    {
      id: 'retention',
      label: 'Retention',
      unit: 'g/g',
      description: 'Water held by the coffee grounds before drainage.',
      keys: ['retention_g_per_g']
    },
    {
      id: 'agitation',
      label: 'Agitation',
      unit: 'fraction',
      description:
        'Zero changes only the animation. A positive value increases bed resistance for swirl and stir pours.',
      keys: ['agitation_resistance_delta']
    }
  ];

  const advanced: ModelGroup = {
    id: 'geometry',
    label: 'Geometry and replay',
    unit: 'cm²',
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

  function summaryValue(section: ModelGroup): string {
    const value = effective[section.keys[0]].value;
    if (section.id === 'agitation' && value != null) {
      return value === 0 ? 'Visual only' : `${display(value * 100)}% greater bed resistance`;
    }

    return `${display(value)} ${section.unit}`;
  }

  function overrideLabel(section: ModelGroup) {
    const count = section.keys.filter((key) => fields[key] != null).length;
    return count ? `${count} custom` : 'Auto';
  }

  function display(value: number | null) {
    if (value == null) return '—';
    return new Intl.NumberFormat(undefined, { maximumFractionDigits: 4 }).format(value);
  }
</script>

{#snippet group(group: ModelGroup)}
  <fieldset class="model-group">
    <legend class="sr-only">{group.label}</legend>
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

{#snippet groupDisclosure(section: ModelGroup)}
  <details
    class="model-group-panel"
    id={section.id === 'geometry' ? 'brew-model-advanced' : undefined}
    data-model-group={section.id}
  >
    <summary class="model-group-summary">
      <span>
        <strong>{section.label}</strong>
        <small>
          {summaryValue(section)} · {effective[section.keys[0]].source}
        </small>
      </span>
      <span class="model-mode-label">{overrideLabel(section)}</span>
      <span class="model-chevron" aria-hidden="true"></span>
    </summary>
    {@render group(section)}
  </details>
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
    <p class="brew-help">Expand any group to inspect or override its assumptions.</p>

    {#if manualConductance}
      <p class="model-notice" role="status">
        A manual conductance replaces the combined bed, filter, dripper, temperature and agitation
        effects.
      </p>
    {/if}

    <div class="model-groups">
      {#each [...groups, advanced] as section (section.id)}
        {@render groupDisclosure(section)}
      {/each}
    </div>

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
    margin: 0;
    padding: var(--brew-space-md);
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

  .model-groups {
    display: grid;
    gap: var(--brew-space-sm);
  }

  .model-group-panel {
    border: 1px solid var(--brew-line);
    border-radius: var(--brew-radius-field);
    background: var(--brew-card);
  }

  .model-group-summary {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto auto;
    align-items: center;
    gap: var(--brew-space-sm);
    min-height: var(--brew-control-height);
    padding: var(--brew-space-md);
    cursor: pointer;
    list-style: none;
    color: var(--brew-ink);
  }

  .model-group-summary::-webkit-details-marker {
    display: none;
  }

  .model-group-summary > span:first-child {
    display: grid;
    min-width: 0;
    gap: var(--brew-space-xs);
  }

  .model-group-summary small,
  .model-mode-label {
    font-size: 0.75rem;
    color: var(--brew-soft);
  }

  .model-chevron {
    width: 7px;
    height: 7px;
    border-right: 1px solid var(--brew-soft);
    border-bottom: 1px solid var(--brew-soft);
    transform: rotate(45deg);
  }

  .model-group-panel[open] .model-chevron {
    transform: rotate(225deg);
  }

  .model-group-panel[open] .model-group {
    border-top: 1px solid var(--brew-line);
  }

  .model-notice {
    border-left: 2px solid var(--brew-line-strong);
    padding-left: var(--brew-space-sm);
  }
</style>
