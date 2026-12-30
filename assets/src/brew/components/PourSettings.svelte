<script lang="ts">
  import type { EditorDraft } from '../state/editor';
  import { pourTotal } from '../state/editor';
  import PourEditor from './PourEditor.svelte';
  import InspectorHeading from './InspectorHeading.svelte';

  let { draft = $bindable() }: { draft: EditorDraft } = $props();
  let total = $derived(pourTotal(draft));
</script>

<details id="brew-pour-details" class="brew-details" name="brew-tools">
  <summary>Pours</summary>
  <section class="brew-detail-body brew-inspector" aria-label="Pour schedule">
    <InspectorHeading
      title="Pour schedule"
      description="Edit the sequence and timing for this brew."
    />
    <div class="inspector-section">
      <p id="brew-pour-summary" class="inspector-total">
        {draft.pours.length}
        {draft.pours.length === 1 ? 'pour' : 'pours'} ·
        {Number.isFinite(total) ? String(Math.round(total * 10) / 10) : '—'} g
      </p>
      <PourEditor bind:draft />
    </div>
    <div class="inspector-section">
      <h3>Drawdown target</h3>
      <div class="brew-grid">
        <label class="brew-field-label">
          Minimum (s)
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
          Maximum (s)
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
    </div>
  </section>
</details>
