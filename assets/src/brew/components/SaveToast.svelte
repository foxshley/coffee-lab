<script lang="ts">
  import { onMount } from 'svelte';
  import type { Recipe } from '../domain/recipe';

  interface Props {
    recipe: Recipe;
    localLibrary: boolean;
    message: string;
    onDismiss: () => void;
  }

  let { recipe, localLibrary, message, onDismiss }: Props = $props();
  let shown = $state(true);
  let announcement = $state('');
  let toast = $state<HTMLElement>();

  onMount(() => {
    // A pre-existing live region reliably announces the confirmed receipt.
    announcement = message;
    let timeout: ReturnType<typeof setTimeout>;

    function expire() {
      // Do not remove a link while someone is reading or interacting with it.
      if (toast?.matches(':hover, :focus-within')) timeout = setTimeout(expire, 2000);
      else shown = false;
    }

    timeout = setTimeout(expire, 10_000);
    return () => clearTimeout(timeout);
  });

  function dismiss() {
    shown = false;
    onDismiss();
  }
</script>

<p class="sr-only" role="status" aria-live="polite">{announcement}</p>
{#if shown}
  <aside id="brew-save-toast" aria-label="Save confirmation" bind:this={toast}>
    <div>
      <p class="toast-title">Recipe saved</p>
      <p class="toast-message">{recipe.title} · Revision {recipe.revision}</p>
      <a
        data-phx-link={localLibrary ? undefined : 'redirect'}
        data-phx-link-state={localLibrary ? undefined : 'push'}
        href={localLibrary
          ? '#recipes'
          : `/recipes/${encodeURIComponent(recipe.recipe_slug)}?revision=${recipe.revision}`}
      >
        View saved history ↗
      </a>
    </div>
    <button type="button" aria-label="Dismiss saved recipe confirmation" onclick={dismiss}>
      ×
    </button>
  </aside>
{/if}

<style>
  aside {
    position: absolute;
    z-index: 6;
    top: calc(max(16px, env(safe-area-inset-top)) + 62px);
    left: var(--brew-edge);
    width: min(360px, calc(100% - 2 * var(--brew-edge)));
    display: flex;
    align-items: flex-start;
    gap: 0.75rem;
    justify-content: space-between;
    padding: 14px;
    border: 1px solid var(--brew-line-strong);
    border-radius: var(--brew-radius-card);
    background: var(--brew-surface);
    box-shadow: var(--brew-panel-shadow);
    overflow-wrap: anywhere;
  }

  .toast-title {
    color: var(--brew-ink);
    font-weight: 650;
  }

  .toast-message {
    color: var(--brew-soft);
    font-size: 0.875rem;
  }

  a {
    display: inline-block;
    margin-top: 0.4rem;
    color: var(--brew-accent);
    text-decoration: underline;
  }

  button {
    flex: 0 0 auto;
    min-width: 40px;
    font-size: 1.25rem;
  }

  @media (max-width: 600px) {
    aside {
      top: calc(max(16px, env(safe-area-inset-top)) + 112px);
    }
  }
</style>
