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

  const timingLabels: Record<TimingMode, string> = {
    unknown: 'Timing',
    duration: 'Duration (s)',
    rate: 'Rate (g/s)'
  };

  let companion = $derived(companionTiming(pour));
  let timingSummary = $derived(
    pour.timing === 'unknown'
      ? 'Timing unspecified'
      : `${displayQuantity(pour.value)} ${pour.timing === 'rate' ? 'g/s' : 's'}`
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
    <span class="step-index">{String(index + 1).padStart(2, '0')}</span>
    <span class="step-title">Pour {index + 1}</span>
    <span class="step-timing">{timingSummary}</span>
    <span class="step-arrow" aria-hidden="true">{showDetails ? '⌃' : '⌄'}</span>
  </button>

  <div class="step-amounts">
    <label class="brew-field-label">
      Start (s)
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
      Amount (g)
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
      <p class="brew-help">Simulation uses the model's assumed rate.</p>
    {:else}
      <div class="timing-values">
        <label class="brew-field-label">
          <span data-pour-unit>{timingLabels[pour.timing]}</span>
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
          <span>{companion.label}</span>
          <output data-pour-calculated>{displayQuantity(companion.value)}</output>
          <small>{companion.recorded ? 'Recorded' : 'Calculated'}</small>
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
    font-family: var(--brew-font-instrument);
  }

  .step-title {
    font-weight: var(--brew-type-section-title-weight);
  }

  .step-timing {
    text-align: right;
    color: var(--brew-soft);
    font-size: 0.75rem;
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
    padding: 0 var(--brew-space-md) var(--brew-space-md);
  }

  .step-details:not([hidden]) {
    display: grid;
    gap: var(--brew-space-md);
    padding-top: var(--brew-space-md);
    border-top: 1px solid var(--brew-line);
  }

  .companion {
    display: grid;
    align-content: start;
    min-width: 0;
    gap: var(--brew-space-xs);
    color: var(--brew-soft);
    font-size: 0.875rem;
  }

  .companion output {
    min-height: var(--brew-control-height);
    padding: var(--brew-space-sm);
    border: 1px solid var(--brew-line);
    border-radius: var(--brew-radius-field);
    color: var(--brew-ink);
    font-variant-numeric: tabular-nums;
    overflow-wrap: anywhere;
  }

  .companion small {
    font-size: 0.75rem;
  }

  .pour-step .remove-step {
    min-height: var(--brew-control-height);
    color: var(--brew-danger-ink);
  }
</style>
