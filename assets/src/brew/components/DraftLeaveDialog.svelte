<script lang="ts">
  import { onMount, untrack } from 'svelte';

  interface Props {
    dirty: boolean;
    canSave: boolean;
    canUpdate: boolean;
    pending: boolean;
    error: string;
    initialSlug: string;
    title: string;
    onSave: (slug?: string) => void;
    onDiscard: () => void;
    onStay: () => void;
  }

  let {
    dirty,
    canSave,
    canUpdate,
    pending,
    error,
    initialSlug,
    title = $bindable(),
    onSave,
    onDiscard,
    onStay
  }: Props = $props();
  let slug = $state(untrack(() => initialSlug));
  let saveAsNew = $state(untrack(() => !canUpdate || Boolean(initialSlug)));
  let dialog: HTMLDialogElement;
  let stay: HTMLButtonElement;

  onMount(() => {
    dialog.showModal();
    stay.focus();

    return () => dialog.close();
  });

  function save(event: SubmitEvent) {
    event.preventDefault();
    onSave(saveAsNew ? slug.trim() : undefined);
  }
</script>

<dialog
  id="brew-leave-dialog"
  class="leave-dialog"
  aria-labelledby="brew-leave-title"
  aria-describedby="brew-leave-description"
  bind:this={dialog}
  oncancel={(event) => {
    event.preventDefault();
    onStay();
  }}
>
  <h2 id="brew-leave-title">
    {dirty ? 'Unsaved recipe changes' : pending ? 'Saving recipe' : 'Recipe saved'}
  </h2>
  <p id="brew-leave-description">
    {pending
      ? 'Wait for confirmation before leaving this page.'
      : dirty
        ? canSave
          ? 'Save your edits before leaving, or discard them to continue.'
          : 'Changes in this preview cannot be saved. Stay to keep editing, or discard the draft to leave.'
        : 'Your changes have been saved. You can continue to the requested page.'}
  </p>

  <form onsubmit={save}>
    {#if dirty && canSave}
      <label class="brew-field-label">
        Recipe name
        <input
          id="brew-leave-name"
          class="brew-input"
          maxlength="120"
          required
          disabled={pending}
          bind:value={title}
        />
      </label>
    {/if}
    {#if dirty && canSave && canUpdate}
      <label class="leave-mode">
        <input type="checkbox" bind:checked={saveAsNew} disabled={pending} />
        Save as a separate recipe
      </label>
    {/if}
    {#if dirty && canSave && saveAsNew}
      <p>A unique ID is generated from the name.</p>
      <details open={Boolean(initialSlug)}>
        <summary>Advanced recipe ID</summary>
        <label class="brew-field-label">
          New recipe ID (optional)
          <input
            id="brew-leave-slug"
            class="brew-input"
            maxlength="80"
            pattern="[a-z0-9]+(?:-[a-z0-9]+)*"
            placeholder="Automatic"
            disabled={pending}
            bind:value={slug}
          />
        </label>
      </details>
    {/if}

    {#if error}
      <p id="brew-leave-error" class="leave-error" role="alert">{error}</p>
    {/if}

    <div class="leave-actions">
      <button id="brew-leave-stay" type="button" bind:this={stay} onclick={onStay}>Stay</button>
      {#if dirty}
        <button id="brew-leave-discard" type="button" disabled={pending} onclick={onDiscard}>
          Discard changes
        </button>
        {#if canSave}
          <button id="brew-leave-save" type="submit" class="brew-primary" disabled={pending}>
            {pending ? 'Saving…' : 'Save and leave'}
          </button>
        {/if}
      {:else if !pending}
        <button id="brew-leave-discard" type="button" class="brew-primary" onclick={onDiscard}>
          Continue
        </button>
      {/if}
    </div>
  </form>
</dialog>

<style>
  .leave-dialog {
    position: fixed;
    inset: 0;
    width: min(28rem, calc(100% - var(--brew-space-2xl)));
    max-height: calc(100% - var(--brew-space-2xl));
    margin: auto;
    padding: var(--brew-space-2xl);
    overflow-y: auto;
    border: 1px solid var(--brew-line-strong);
    border-radius: var(--brew-radius-panel);
    background: var(--brew-card);
    color: var(--brew-ink);
    font-family: var(--brew-font-primary);
    box-shadow: var(--brew-panel-shadow);
  }

  .leave-dialog::backdrop {
    background: rgb(0 0 0 / 0.68);
  }

  h2 {
    margin: 0 0 var(--brew-space-sm);
    font-size: 1.45rem;
    font-weight: var(--brew-type-section-title-weight);
    line-height: 1.2;
  }

  p {
    margin: 0 0 var(--brew-space-lg);
    color: var(--brew-soft);
    line-height: 1.5;
  }
  .leave-error {
    margin: var(--brew-space-sm) 0;
    color: var(--brew-danger-ink);
  }

  .leave-mode {
    display: flex;
    align-items: center;
    gap: var(--brew-space-sm);
    margin-bottom: var(--brew-space-md);
    color: var(--brew-soft);
    min-height: var(--brew-control-height);
  }

  .leave-mode input {
    accent-color: var(--brew-primary-bg);
  }

  .leave-actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: var(--brew-space-sm);
    margin-top: var(--brew-space-lg);
  }

  button {
    flex: 1 1 auto;
    min-height: var(--brew-control-height);
    padding: var(--brew-space-sm) var(--brew-space-md);
  }
</style>
