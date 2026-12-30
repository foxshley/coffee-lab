<script lang="ts">
  let { title, description }: { title: string; description?: string } = $props();

  function close(event: MouseEvent) {
    const details = (event.currentTarget as HTMLButtonElement).closest('details');
    if (!details) return;

    details.open = false;
    // Modal inspectors restore focus after their background has been released.
    const summary = details.querySelector('summary');
    if (!summary?.inert) summary?.focus({ preventScroll: true });
  }
</script>

<header class="inspector-heading">
  <div>
    <h2>{title}</h2>
    {#if description}<p>{description}</p>{/if}
  </div>
  <button type="button" class="inspector-close" aria-label="Close {title}" onclick={close}>
    <span aria-hidden="true">×</span>
  </button>
</header>
