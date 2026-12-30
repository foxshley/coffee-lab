<script lang="ts">
  import { onMount } from 'svelte';
  import { initialOfflineState, watchOffline, type OfflineStatus } from './offline-installation';

  let { onStatus }: { onStatus: (status: OfflineStatus) => void } = $props();

  let offline = $state(initialOfflineState);
  let dismissed = $state(false);

  onMount(() =>
    watchOffline(navigator.serviceWorker, (next) => {
      if (next.update !== offline.update) dismissed = false;
      offline = next;
      onStatus(next.status);
    })
  );
</script>

{#if offline.update !== 'none' && !dismissed}
  <aside class="update-notice" aria-label="Application update">
    <div role="status">
      <strong>Update ready</strong>
      <p>
        {offline.update === 'waiting'
          ? 'Save your work, then close all Coffee Lab tabs and reopen to update.'
          : 'Save your work, then reload to use the new version.'}
      </p>
    </div>
    <button type="button" onclick={() => (dismissed = true)} aria-label="Dismiss update notice">
      Dismiss
    </button>
  </aside>
{/if}

<style>
  .update-notice {
    position: fixed;
    z-index: 6;
    top: calc(max(var(--brew-space-lg), env(safe-area-inset-top)) + 60px);
    left: 50%;
    transform: translateX(-50%);
    display: flex;
    align-items: center;
    gap: var(--brew-space-sm);
    width: min(calc(100% - var(--brew-space-2xl)), 520px);
    padding: var(--brew-space-md);
    border: 1px solid var(--brew-line-strong);
    border-radius: var(--brew-radius-card);
    background: var(--brew-surface);
    color: var(--brew-ink);
    box-shadow: var(--brew-panel-shadow);
    font-family: var(--brew-font-primary);
    font-size: var(--brew-type-context-size);
  }

  /* The compact equipment inspector is modal. Hide this sibling notice
     until the editor closes so its dismiss button cannot escape focus isolation. */
  :global(body:has(#brew-studio .brew-inspector[aria-modal='true'])) .update-notice {
    visibility: hidden;
  }

  .update-notice > div {
    min-width: 0;
    overflow-wrap: anywhere;
  }

  p {
    margin: var(--brew-space-xs) 0 0;
    color: var(--brew-soft);
  }

  button {
    flex: none;
    min-height: var(--brew-control-height);
    border: 1px solid var(--brew-line-strong);
    border-radius: var(--brew-radius-field);
    padding: var(--brew-space-sm);
    background: var(--brew-selected);
    color: inherit;
    cursor: pointer;
    font: inherit;
  }

  button:focus-visible {
    outline: 2px solid var(--brew-accent);
    outline-offset: 3px;
  }
</style>
