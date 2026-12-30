<script lang="ts">
  import { EQUIPMENT_PRESETS, recommendedFilters } from '../domain/equipment';
  import { pourTotal, type EditorDraft } from '../state/editor';
  import PourEditor from './PourEditor.svelte';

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
  let total = $derived(pourTotal(draft));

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
  <summary title="Equipment and individual pours" aria-label="Equipment and pour schedule">
    Equipment
  </summary>

  <div class="brew-detail-body">
    <p id="brew-pour-summary">
      {draft.pours.length}
      {draft.pours.length === 1 ? 'pour' : 'pours'} ·
      {Number.isFinite(total) ? String(Math.round(total * 10) / 10) : '—'} g
    </p>

    <div class="brew-grid">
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

      {#each catalogKinds as kind}
        <label class="brew-field-label">
          {displayNames[kind]} preset
          <select
            data-catalog-field={kind}
            class="brew-input"
            onchange={(event) => choosePreset(kind, event.currentTarget)}
          >
            <option value="">Choose preset</option>
            {#each presets(kind) as entry}
              <option value={entry.model} data-unit={entry.unit ?? undefined}>
                {entry.model}{kind === 'filter' && suggestedFilters.has(entry.model)
                  ? ' · suggested'
                  : ''}
              </option>
            {/each}
          </select>
        </label>
      {/each}
    </div>

    <div class="brew-grid">
      <label class="brew-field-label">
        Grinder model
        <input
          id="brew_grinder_model"
          class="brew-input"
          maxlength="120"
          bind:value={draft.grinder}
        />
      </label>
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
      <label class="brew-field-label">
        Dripper
        <input
          id="brew_dripper_model"
          class="brew-input"
          maxlength="120"
          bind:value={draft.dripper}
        />
      </label>
      <label class="brew-field-label">
        Filter (optional)
        <input
          id="brew_filter_model"
          class="brew-input"
          maxlength="120"
          bind:value={draft.filter}
        />
      </label>
      <label class="brew-field-label">
        Server (optional)
        <input
          id="brew_server_model"
          class="brew-input"
          maxlength="120"
          bind:value={draft.server}
        />
      </label>
    </div>

    <p class="brew-help" id="brew-hardware-note">
      Choose a supported brewer for its 3D shape and water model. Other equipment uses a general
      approximation.
    </p>

    <div class="brew-grid">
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
      <label class="brew-field-label">
        Bean (optional)
        <input id="brew_bean" class="brew-input" maxlength="120" bind:value={draft.bean} />
      </label>
      <label class="brew-field-label">
        Target minimum (s)
        <input
          id="brew_target_min"
          class="brew-input"
          type="number"
          min="0"
          max="3600"
          step="1"
          bind:value={draft.targetMin}
        />
      </label>
      <label class="brew-field-label">
        Target maximum (s)
        <input
          id="brew_target_max"
          class="brew-input"
          type="number"
          min="0"
          max="3600"
          step="1"
          bind:value={draft.targetMax}
        />
      </label>
    </div>

    <PourEditor bind:draft />
  </div>
</details>
