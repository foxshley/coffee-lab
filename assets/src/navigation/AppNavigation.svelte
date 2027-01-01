<script lang="ts">
  import type { Snippet } from 'svelte';

  interface Props {
    current: 'studio' | 'recipes' | 'timer';
    studioHref: string;
    recipesHref: string;
    timerHref: string;
    live?: boolean;
    immersive?: boolean;
    ownerSignOut?: boolean;
    controls?: Snippet;
  }

  let {
    current,
    studioHref,
    recipesHref,
    timerHref,
    live = false,
    immersive = false,
    ownerSignOut = false,
    controls
  }: Props = $props();

  const routes = $derived([
    { id: 'studio', label: 'Studio', href: studioHref },
    { id: 'recipes', label: 'Recipes', href: recipesHref },
    { id: 'timer', label: 'Timer', href: timerHref }
  ]);
</script>

<header class={['app-navigation', immersive && 'immersive']}>
  <div class="app-nav-brand">
    <div class="brew-brand"><span class="brand-mark" aria-hidden="true"></span> COFFEE LAB</div>
  </div>
  <div class="app-nav-utilities">
    <a
      class="app-source-link"
      href="/legal/index.html"
      target="_blank"
      rel="noopener"
      aria-label="Source &amp; license (opens in a new tab)"
    >
      Source &amp; license
    </a>
    {#if ownerSignOut}
      <details class="app-account-menu">
        <summary>Account <span class="app-account-chevron" aria-hidden="true"></span></summary>
        <form action="/auth/logout" method="post" class="app-account-panel">
          <button type="submit">Sign out</button>
        </form>
      </details>
    {/if}
  </div>
  <nav class="app-nav-tabs" aria-label="Coffee Lab">
    {#each routes as route}
      {#if route.id === current}
        <span class="app-nav-tab" aria-current="page">{route.label}</span>
      {:else}
        <a
          id={route.id === 'timer' && current === 'studio' ? 'brew-real-timer' : undefined}
          href={route.href}
          class="app-nav-tab"
          aria-label={route.id === 'timer' && current === 'studio' ? 'Real brew timer' : undefined}
          title={route.id === 'timer' && current === 'studio'
            ? 'Uses the saved recipe revision, not the unsaved draft'
            : undefined}
          data-phx-link={live ? 'redirect' : undefined}
          data-phx-link-state={live ? 'push' : undefined}
        >
          {route.label}
        </a>
      {/if}
    {/each}
  </nav>
  {@render controls?.()}
</header>
