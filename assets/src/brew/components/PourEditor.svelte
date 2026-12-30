<script lang="ts">
  import { tick } from 'svelte';
  import PourRow from './PourRow.svelte';
  import { MAX_POURS, newDraftPour, type EditorDraft } from '../state/editor';

  let { draft = $bindable() }: { draft: EditorDraft } = $props();
  let list: HTMLDivElement;
  let addButton: HTMLButtonElement;
  let expandedId = $state<number | null>(null);

  async function addPour() {
    if (draft.pours.length >= MAX_POURS) return;

    const pour = newDraftPour(draft);
    draft.pours.push(pour);
    expandedId = pour.id;

    await tick();
    list.lastElementChild?.querySelector<HTMLInputElement>('[data-pour="grams"]')?.focus();
  }

  async function removePour(index: number) {
    if (draft.pours.length <= 1) return;

    draft.pours.splice(index, 1);
    const next = Math.min(index, draft.pours.length - 1);
    expandedId = draft.pours[next].id;

    await tick();
    (
      list.children[next]?.querySelector<HTMLInputElement>('[data-pour="start"]') ?? addButton
    ).focus();
  }
</script>

<div id="brew-pour-list" bind:this={list}>
  {#each draft.pours as pour, index (pour.id)}
    <PourRow
      bind:pour={draft.pours[index]}
      {index}
      expanded={expandedId === pour.id}
      onToggle={() => (expandedId = expandedId === pour.id ? null : pour.id)}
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

<style>
  #brew-pour-list {
    display: grid;
    gap: var(--brew-space-sm);
  }
</style>
