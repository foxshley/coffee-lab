<script lang="ts">
  import { changeTiming, type EditablePour, type TimingMode } from '../state/editor';
  import { companionTiming, displayQuantity } from '../state/pour-display';

  interface Props {
    pour: EditablePour;
    index: number;
    expanded: boolean;
    onToggle: () => void;
    removable: boolean;
    onRemove: () => void;
  }

  let { pour = $bindable(), index, expanded, onToggle, removable, onRemove }: Props = $props();

  let companion = $derived(companionTiming(pour));
  let [companionName, companionUnit] = $derived(companion.label.split(/ (?=\()/));
  let timingSummary = $derived(
    pour.timing === 'unknown' ? 'Timing unspecified' : displayQuantity(pour.value)
  );
  let invalidTiming = $derived(
    pour.timing !== 'unknown' &&
      (pour.value == null ||
        !Number.isFinite(pour.value) ||
        pour.value < 0.000001 ||
        pour.value > (pour.timing === 'rate' ? 500 : 3600) ||
        Math.round(pour.value * 1_000_000) / 1_000_000 !== pour.value)
  );
  // Invalid fields must stay reachable for the form's native validation.
  let showDetails = $derived(expanded || invalidTiming);
</script>

<fieldset class="pour-step" aria-label="Pour {index + 1}">
  <button
    class="step-toggle"
    type="button"
    aria-expanded={showDetails}
    aria-controls="pour-edit-{pour.id}"
    onclick={onToggle}
  >
    <span class="step-index inspector-reading">{String(index + 1).padStart(2, '0')}</span>
    <span class="step-title inspector-section-title">Pour {index + 1}</span>
    <span class="step-timing">
      {#if pour.timing === 'unknown'}
        <span class="inspector-meta">{timingSummary}</span>
      {:else}
        <span class="inspector-reading">{timingSummary}</span>
        <span class="inspector-unit">{pour.timing === 'rate' ? 'g/s' : 's'}</span>
      {/if}
    </span>
    <span class="step-arrow" aria-hidden="true">{showDetails ? '⌃' : '⌄'}</span>
  </button>

  <div class="step-amounts">
    <label class="brew-field-label">
      Start <span class="inspector-unit">(s)</span>
      <input
        class="brew-input"
        data-pour="start"
        type="number"
        min="0"
        max="3600"
        step="0.000001"
        bind:value={pour.start}
        required
      />
    </label>

    <label class="brew-field-label">
      Amount <span class="inspector-unit">(g)</span>
      <input
        class="brew-input"
        data-pour="grams"
        type="number"
        min="0.000001"
        max="5000"
        step="0.000001"
        bind:value={pour.grams}
        required
      />
    </label>
  </div>

  <div class="step-details" id="pour-edit-{pour.id}" hidden={!showDetails}>
    <label class="brew-field-label">
      Edit timing by
      <select
        class="brew-input"
        data-pour="timing"
        value={pour.timing}
        onchange={(event) => changeTiming(pour, event.currentTarget.value as TimingMode)}
      >
        <option value="unknown">Unspecified</option>
        <option value="duration">Duration</option>
        <option value="rate">Rate</option>
      </select>
    </label>

    {#if pour.timing === 'unknown'}
      <p class="brew-help inspector-note">Simulation uses the model's assumed rate.</p>
    {:else}
      <div class="timing-values">
        <label class="brew-field-label">
          <span data-pour-unit>
            {pour.timing === 'rate' ? 'Rate' : 'Duration'}
            <span class="inspector-unit">{pour.timing === 'rate' ? '(g/s)' : '(s)'}</span>
          </span>
          <input
            class="brew-input"
            data-pour="value"
            type="number"
            min="0.000001"
            max={pour.timing === 'rate' ? 500 : 3600}
            step="0.000001"
            required
            bind:value={pour.value}
          />
        </label>

        <div class="companion">
          <span class="inspector-label">
            {companionName}
            {#if companionUnit}<span class="inspector-unit">{companionUnit}</span>{/if}
          </span>
          <output class="inspector-reading" data-pour-calculated>
            {displayQuantity(companion.value)}
          </output>
          <small class="inspector-meta">{companion.recorded ? 'Recorded' : 'Calculated'}</small>
        </div>
      </div>
    {/if}

    <label class="brew-field-label">
      Agitation
      <select class="brew-input" data-pour="agitation" bind:value={pour.agitation}>
        <option value="">Unknown</option>
        <option value="none">None</option>
        <option value="minimal">Minimal</option>
        <option value="swirl">Swirl</option>
        <option value="stir">Stir</option>
      </select>
    </label>

    <button
      class="remove-step"
      data-remove-pour
      type="button"
      aria-label="Remove pour {index + 1}"
      disabled={!removable}
      onclick={onRemove}
    >
      Remove pour
    </button>
  </div>
</fieldset>

<style>
  .pour-step {
    min-width: 0;
    padding: 0;
    border: 1px solid var(--brew-line);
    border-radius: var(--brew-radius-field);
    background: var(--brew-highlight);
  }

  :global(#brew-studio) .step-toggle {
    display: grid;
    grid-template-columns: auto 1fr minmax(0, auto) auto;
    align-items: center;
    justify-items: start;
    gap: var(--brew-space-sm);
    width: 100%;
    min-height: var(--brew-control-height);
    padding: var(--brew-space-sm);
    border: 0;
    color: var(--brew-ink);
    background: transparent;
    box-shadow: none;
    border-radius: var(--brew-radius-field) var(--brew-radius-field) 0 0;
  }

  .step-index {
    display: grid;
    place-items: center;
    min-width: 28px;
    aspect-ratio: 1;
    border: 1px solid var(--brew-line-strong);
    border-radius: 50%;
  }

  .step-timing {
    text-align: right;
    color: var(--brew-soft);
    overflow-wrap: anywhere;
  }

  .step-arrow {
    font-size: 1rem;
  }

  .step-amounts,
  .timing-values {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--brew-space-sm);
  }

  .step-amounts,
  .step-details {
    padding: 0 var(--brew-space-sm) var(--brew-space-sm);
  }

  .step-details:not([hidden]) {
    display: grid;
    gap: var(--brew-space-sm);
    padding-top: var(--brew-space-sm);
    border-top: 1px solid var(--brew-line);
  }

  .companion {
    display: grid;
    align-content: start;
    min-width: 0;
    gap: var(--brew-space-xs);
    color: var(--brew-soft);
  }

  .companion output {
    min-height: var(--brew-control-height);
    padding: var(--brew-space-sm);
    border: 1px solid var(--brew-line);
    background: var(--brew-highlight);
    border-radius: var(--brew-radius-field);
    color: var(--brew-ink);
    font-variant-numeric: tabular-nums;
    overflow-wrap: anywhere;
  }

  .pour-step .remove-step {
    min-height: var(--brew-control-height);
    color: var(--brew-danger-ink);
  }
</style>
