<script lang="ts">
  import type { EditorDraft } from '../state/editor';
  import { displayQuantity, waterBudget } from '../state/pour-display';
  import PourEditor from './PourEditor.svelte';
  import DrawdownInput from './DrawdownInput.svelte';
  import InspectorHeading from './InspectorHeading.svelte';

  let { draft = $bindable() }: { draft: EditorDraft } = $props();
  let budget = $derived(waterBudget(draft));
</script>

<details id="brew-pour-details" class="brew-details" name="brew-tools">
  <summary>Pours</summary>
  <section class="brew-detail-body brew-inspector" aria-label="Pour schedule">
    <InspectorHeading title="Pour schedule" />

    <div class="inspector-section">
      <div id="brew-pour-summary" class="water-budget" aria-live="polite">
        <div>
          <span>Target</span>
          <strong>{displayQuantity(budget.target)} <small>g</small></strong>
        </div>
        <div>
          <span>Scheduled</span>
          <strong>{displayQuantity(budget.scheduled)} <small>g</small></strong>
        </div>
        <div class={{ over: budget.remaining != null && budget.remaining < 0 }}>
          <span>
            {budget.remaining != null && budget.remaining < 0 ? 'Over target' : 'Remaining'}
          </span>
          <strong>
            {displayQuantity(budget.remaining == null ? null : Math.abs(budget.remaining))}
            <small>g</small>
          </strong>
        </div>
      </div>

      <PourEditor bind:draft />
    </div>

    <div class="inspector-section">
      <h3>Drawdown target</h3>
      <div class="brew-grid">
        <DrawdownInput id="brew_target_min" label="Minimum" bind:seconds={draft.targetMin} />
        <DrawdownInput id="brew_target_max" label="Maximum" bind:seconds={draft.targetMax} />
      </div>
      <p class="brew-help">Optional. Use both bounds (e.g. 2:30–3:00), or leave both blank.</p>
    </div>
  </section>
</details>

<style>
  .water-budget {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    padding: var(--brew-space-md) 0;
    gap: var(--brew-space-sm);
    background: var(--brew-inset);
    border: 1px solid var(--brew-line);
    border-radius: var(--brew-radius-field);
  }

  .water-budget > div {
    display: grid;
    min-width: 0;
    justify-items: center;
    gap: var(--brew-space-xs);
    padding-inline: var(--brew-space-xs);
  }

  .water-budget > div + div {
    border-left: 1px solid var(--brew-line);
  }

  .water-budget span {
    color: var(--brew-soft);
    font-size: var(--brew-type-measure-label-size);
  }

  .water-budget strong {
    font: var(--brew-type-reading-weight) var(--brew-type-reading-size-small)
      var(--brew-font-instrument);
    overflow-wrap: anywhere;
    text-align: center;
  }

  .water-budget small {
    font: var(--brew-type-unit-scale) var(--brew-font-unit);
    color: var(--brew-soft);
  }

  .water-budget .over strong {
    color: var(--brew-danger-ink);
  }
</style>
