<script lang="ts">
  import { EQUIPMENT_PRESETS, recommendedFilters } from '../domain/equipment';
  import type { EditorDraft } from '../state/editor';
  import InspectorHeading from './InspectorHeading.svelte';

  import {
    catalogKinds,
    type Catalog,
    type CatalogItem,
    type CatalogKind
  } from '../domain/catalog';

  let { draft = $bindable(), catalog }: { draft: EditorDraft; catalog: Catalog } = $props();

  const displayNames = {
    grinder: 'Grinder',
    dripper: 'Dripper',
    filter: 'Filter',
    server: 'Server'
  };

  let grindPlaceholder = $state('Setting unit');
  let suggestedFilters = $derived(new Set(recommendedFilters(draft.dripper)));

  // Catalog entries win over built-in examples when the names match.
  function presets(kind: CatalogKind): CatalogItem[] {
    const items = [...catalog[kind]];

    for (const entry of EQUIPMENT_PRESETS[kind]) {
      if (!items.some((item) => item.model.toLowerCase() === entry.model.toLowerCase()))
        items.push(entry);
    }

    return items;
  }

  function choosePreset(kind: CatalogKind, select: HTMLSelectElement) {
    const model = select.value;
    if (!model) return;

    draft[kind] = model;

    if (kind === 'grinder') {
      draft.grindSetting = '';
      draft.grindUnit = '';
      grindPlaceholder = presets(kind).find((item) => item.model === model)?.unit || 'Setting unit';
    }

    // The preset picker is an action, while the field holds the chosen value.
    select.value = '';
  }
</script>

<details id="brew-draft-details" class="brew-details" name="brew-tools">
  <summary aria-label="Equipment">
    <span class="gear-label-wide">Equipment</span><span class="gear-label-narrow">Gear</span>
  </summary>

  <section class="brew-detail-body brew-inspector" aria-label="Equipment and recipe">
    <InspectorHeading title="Equipment" description="Choose your brewer and record your setup." />

    <div class="inspector-section">
      <h3>Recipe</h3>
      <label class="brew-field-label">
        Recipe title
        <input
          id="brew_title"
          class="brew-input"
          maxlength="120"
          bind:value={draft.title}
          required
        />
      </label>

      <label class="brew-field-label" hidden={catalog.beans.length === 0}>
        Bean preset
        <select
          data-catalog-field="bean"
          class="brew-input"
          onchange={(event) => {
            if (event.currentTarget.value) draft.bean = event.currentTarget.value;
            event.currentTarget.value = '';
          }}
        >
          <option value="">Choose preset</option>
          {#each catalog.beans as bean}
            <option value={bean}>{bean}</option>
          {/each}
        </select>
      </label>

      <label class="brew-field-label">
        Bean (optional)
        <input id="brew_bean" class="brew-input" maxlength="120" bind:value={draft.bean} />
      </label>
    </div>

    <div class="inspector-section">
      <h3>Brewing gear</h3>
      {#each catalogKinds as kind}
        <div class="equipment-field">
          <label class="brew-field-label">
            {displayNames[kind]}{kind === 'filter' || kind === 'server' ? ' (optional)' : ''}
            <input
              id={`brew_${kind}_model`}
              class="brew-input"
              maxlength="120"
              bind:value={draft[kind]}
            />
          </label>
          <label class="brew-field-label">
            Preset
            <select
              data-catalog-field={kind}
              class="brew-input"
              onchange={(event) => choosePreset(kind, event.currentTarget)}
            >
              <option value="">Choose</option>
              {#each presets(kind) as entry}
                <option value={entry.model} data-unit={entry.unit ?? undefined}>
                  {entry.model}{kind === 'filter' && suggestedFilters.has(entry.model)
                    ? ' · suggested'
                    : ''}
                </option>
              {/each}
            </select>
          </label>
        </div>
        {#if kind === 'grinder'}
          <label class="brew-field-label">
            Setting unit
            <input
              id="brew_grind_unit"
              class="brew-input"
              maxlength="40"
              placeholder={grindPlaceholder}
              bind:value={draft.grindUnit}
            />
          </label>
        {/if}
      {/each}
      <p class="brew-help" id="brew-hardware-note">
        Supported brewers use their own shape and water model. Other equipment uses a general
        approximation.
      </p>
    </div>
  </section>
</details>
