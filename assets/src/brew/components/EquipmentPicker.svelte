<script lang="ts">
  import { onMount, tick } from 'svelte';
  import type { PickerOption } from '../domain/catalog';
  import type { FilterCompatibility } from '../domain/equipment';

  interface Props {
    kind: string;
    label: string;
    selected: string;
    options: PickerOption[];
    optional?: boolean;
    compatibility?: (model: string) => FilterCompatibility;
    onSelect: (option: PickerOption | null) => void;
  }

  let {
    kind,
    label,
    selected,
    options,
    optional = false,
    compatibility,
    onSelect
  }: Props = $props();

  let details: HTMLDetailsElement;
  let summary: HTMLElement;
  let customInput = $state<HTMLInputElement>();
  let query = $state('');
  let custom = $state(false);
  let customName = $state('');
  let showOther = $state(false);
  let selectable = $derived(
    selected && !options.some(({ model }) => model === selected)
      ? [{ id: 'current', model: selected }, ...options]
      : options
  );
  let matches = $derived(
    selectable
      .filter(({ model }) => model.toLowerCase().includes(query.trim().toLowerCase()))
      .map((option) => ({ ...option, fit: compatibility?.(option.model) ?? 'unknown' }))
      .sort((left, right) => Number(right.fit === 'suggested') - Number(left.fit === 'suggested'))
  );
  let hasOther = $derived(matches.some(({ fit }) => fit === 'different-shape'));
  let results = $derived(
    matches.filter(
      ({ fit, model }) =>
        fit !== 'different-shape' || model === selected || showOther || query.trim() !== ''
    )
  );

  function resetSearch() {
    query = '';
    custom = false;
    customName = '';
    showOther = false;
  }

  function choose(option: PickerOption | null) {
    onSelect(option);
    details.dispatchEvent(new Event('change', { bubbles: true }));
    details.open = false;
    summary.focus({ preventScroll: true });
    resetSearch();
  }

  async function openCustom() {
    customName = query || selected;
    custom = true;
    await tick();
    customInput?.focus();
    customInput?.select();
  }

  function saveCustom() {
    const model = customName.trim();
    if (!model) return;

    // The typed name is not a known selection ID. Keep the actual equipment
    // name and let the existing family resolver describe its approximation.
    choose({ id: 'custom', model });
  }

  onMount(() => {
    const picker = details;
    picker.addEventListener('keydown', handleKeys);
    return () => picker.removeEventListener('keydown', handleKeys);
  });

  function handleKeys(event: KeyboardEvent) {
    if (event.key === 'Escape' && details.open) {
      event.preventDefault();
      event.stopPropagation();
      details.open = false;
      summary.focus({ preventScroll: true });
      resetSearch();
    }
  }
</script>

<div class="equipment-picker" data-equipment-picker={kind}>
  <span class="brew-field-label" id="gear-{kind}-label">
    {label}{optional ? ' (optional)' : ''}
  </span>
  <details
    class="picker"
    name="gear-model"
    bind:this={details}
    ontoggle={() => {
      if (!details.open) resetSearch();
    }}
  >
    <summary
      class="brew-input inspector-value"
      aria-labelledby="gear-{kind}-label gear-{kind}-value"
      data-selected-model={selected}
      bind:this={summary}
    >
      <span id="gear-{kind}-value">{selected || (optional ? 'None' : 'Choose a model')}</span>
      <span class="picker-chevron" aria-hidden="true"></span>
    </summary>

    <div class="picker-body">
      <label class="brew-field-label">
        Search {label.toLowerCase()}
        <input
          type="search"
          class="brew-input"
          data-picker-search
          placeholder={kind === 'bean' ? 'Search beans' : `Search ${label.toLowerCase()}s`}
          bind:value={query}
          onkeydown={(event) => {
            if (event.key === 'Enter') event.preventDefault();
          }}
        />
      </label>

      <span class="sr-only" aria-live="polite">{results.length} matching options</span>
      <div class="picker-results" role="group" aria-label="{label} choices">
        {#if optional && !query.trim()}
          <button
            type="button"
            data-picker-none
            aria-pressed={!selected}
            onclick={() => choose(null)}
          >
            None
          </button>
        {/if}

        {#each results as option (option.id)}
          <button
            type="button"
            data-option-id={option.id}
            data-model={option.model}
            aria-pressed={selected === option.model}
            onclick={() => choose(option)}
          >
            <span class="inspector-value">{option.model}</span>
            {#if selected === option.model}
              <small class="inspector-meta">Selected ✓</small>
            {:else if option.fit === 'suggested'}
              <small class="inspector-meta">Suggested</small>
            {:else if option.fit === 'different-shape'}
              <small class="inspector-meta">Different shape</small>
            {/if}
          </button>
        {/each}

        {#if hasOther && !showOther && !query.trim()}
          <button type="button" data-other-filters onclick={() => (showOther = true)}>
            Show other filter shapes
          </button>
        {/if}

        {#if !results.length && query.trim()}
          <p class="brew-help">No matching model.</p>
        {/if}
      </div>

      {#if !custom}
        <button type="button" class="custom-toggle" data-picker-custom onclick={openCustom}>
          {kind === 'bean' ? 'Enter a bean name' : 'Enter a custom model'}
          <span aria-hidden="true">+</span>
        </button>
      {:else}
        <label class="brew-field-label">
          {kind === 'bean' ? 'Bean name' : 'Model name'}
          <input
            type="text"
            class="brew-input"
            data-custom-model
            maxlength="120"
            bind:value={customName}
            bind:this={customInput}
            onkeydown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                saveCustom();
              }
            }}
          />
        </label>
        <button type="button" data-apply-custom disabled={!customName.trim()} onclick={saveCustom}>
          Use this {kind === 'bean' ? 'bean' : 'model'}
        </button>
      {/if}
    </div>
  </details>
</div>

<style>
  .equipment-picker {
    display: grid;
    gap: var(--brew-space-xs);
    min-width: 0;
  }

  .picker {
    min-width: 0;
  }

  .picker summary {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: var(--brew-space-sm);
    overflow-wrap: anywhere;
    cursor: pointer;
    list-style: none;
  }

  .picker summary > span:first-child {
    min-width: 0;
    margin: 0;
    font: inherit;
    color: var(--brew-ink);
  }

  .picker summary::-webkit-details-marker {
    display: none;
  }

  .picker-chevron {
    width: 8px;
    height: 8px;
    flex: 0 0 8px;
    transform: translateY(-2px) rotate(45deg);
    border-right: 1px solid currentColor;
    border-bottom: 1px solid currentColor;
    margin-right: 4px;
  }

  .picker[open] .picker-chevron {
    transform: translateY(2px) rotate(225deg);
  }

  .picker-body {
    display: grid;
    gap: var(--brew-space-sm);
    margin-top: var(--brew-space-sm);
    padding: var(--brew-space-sm);
    border: 1px solid var(--brew-line-strong);
    border-radius: var(--brew-radius-field);
    background: var(--brew-inset);
  }

  .picker-results {
    display: grid;
    gap: var(--brew-space-xs);
    max-height: 260px;
    overflow-y: auto;
    overscroll-behavior: contain;
    scrollbar-width: thin;
    padding: 3px;
  }

  .picker-results button,
  .custom-toggle {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: var(--brew-space-sm);
    text-align: left;
    white-space: normal;
    overflow-wrap: anywhere;
  }

  .picker-results button small {
    flex-shrink: 0;
    color: var(--brew-soft);
  }
</style>
