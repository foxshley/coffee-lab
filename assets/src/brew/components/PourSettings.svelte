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
          <span class="inspector-label">Target</span>
          <strong class="inspector-reading">
            {displayQuantity(budget.target)} <small class="inspector-unit">g</small>
          </strong>
        </div>
        <div>
          <span class="inspector-label">Scheduled</span>
          <strong class="inspector-reading">
            {displayQuantity(budget.scheduled)} <small class="inspector-unit">g</small>
          </strong>
        </div>
        <div class={{ over: budget.remaining != null && budget.remaining < 0 }}>
          <span class="inspector-label">
            {budget.remaining != null && budget.remaining < 0 ? 'Over target' : 'Remaining'}
          </span>
          <strong class="inspector-reading">
            {displayQuantity(budget.remaining == null ? null : Math.abs(budget.remaining))}
            <small class="inspector-unit">g</small>
          </strong>
        </div>
      </div>

      <PourEditor bind:draft />
    </div>

    <div class="inspector-section">
      <h3>Expected brew time</h3>
      <div class="brew-grid">
        <DrawdownInput id="brew_target_min" label="Minimum" bind:seconds={draft.targetMin} />
        <DrawdownInput id="brew_target_max" label="Maximum" bind:seconds={draft.targetMax} />
      </div>
      <p class="brew-help">
        From brew start until draining finishes. Optional reference, not a simulation input. Enter
        both bounds (e.g. 2:30–3:00), or leave both blank.
      </p>
    </div>
  </section>
</details>

<style>
  .water-budget {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    padding: var(--brew-space-sm) 0;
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

  .water-budget strong {
    overflow-wrap: anywhere;
    text-align: center;
  }

  .water-budget .over {
    --brew-inspector-reading-ink: var(--brew-danger-ink);
  }
</style>
