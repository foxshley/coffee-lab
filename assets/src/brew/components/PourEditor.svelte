<script lang="ts">
  import { tick } from 'svelte';
  import PourRow from './PourRow.svelte';
  import { MAX_POURS, newDraftPour, type EditorDraft } from '../state/editor';

  let { draft = $bindable() }: { draft: EditorDraft } = $props();
  let list: HTMLDivElement;
  let addButton: HTMLButtonElement;

  async function addPour() {
    if (draft.pours.length >= MAX_POURS) return;

    draft.pours.push(newDraftPour(draft));
    await tick();
    list.lastElementChild?.querySelector<HTMLInputElement>('[data-pour="grams"]')?.focus();
  }

  async function removePour(index: number) {
    if (draft.pours.length <= 1) return;

    draft.pours.splice(index, 1);
    await tick();
    const adjacent = list.children[Math.min(index, draft.pours.length - 1)];
    (adjacent?.querySelector<HTMLInputElement>('[data-pour="start"]') ?? addButton).focus();
  }
</script>

<p class="brew-help">
  Edit individual pours. Leave duration and rate unknown by choosing “Unspecified”. The simulation
  uses a separate assumption, not a recorded measurement.
</p>

<div id="brew-pour-list" bind:this={list}>
  {#each draft.pours as pour, index (pour.id)}
    <PourRow
      bind:pour={draft.pours[index]}
      {index}
      removable={draft.pours.length > 1}
      onRemove={() => removePour(index)}
    />
  {/each}
</div>

<button
  type="button"
  id="brew-add-pour"
  bind:this={addButton}
  disabled={draft.pours.length >= MAX_POURS}
  onclick={addPour}
>
  + Add pour
</button>
