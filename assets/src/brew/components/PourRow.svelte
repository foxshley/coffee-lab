<script lang="ts">
  import { changeTiming, type EditablePour, type TimingMode } from '../state/editor';

  interface Props {
    pour: EditablePour;
    index: number;
    removable: boolean;
    onRemove: () => void;
  }

  let { pour = $bindable(), index, removable, onRemove }: Props = $props();

  const timingLabels: Record<TimingMode, string> = {
    unknown: 'Value',
    duration: 'Duration (s)',
    rate: 'Rate (g/s)'
  };
</script>

<fieldset class="brew-pour-row">
  <legend>Pour {index + 1}</legend>

  <div class="brew-pour-fields">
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

    <label class="brew-field-label">
      Timing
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

    <label class="brew-field-label">
      <span data-pour-unit>{timingLabels[pour.timing]}</span>
      <input
        class="brew-input"
        data-pour="value"
        type="number"
        min="0.000001"
        max={pour.timing === 'rate' ? 500 : 3600}
        step="0.000001"
        disabled={pour.timing === 'unknown'}
        required={pour.timing !== 'unknown'}
        bind:value={pour.value}
      />
    </label>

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
      class="brew-remove"
      data-remove-pour
      type="button"
      aria-label="Remove pour {index + 1}"
      disabled={!removable}
      onclick={onRemove}
    >
      ×
    </button>
  </div>
</fieldset>
