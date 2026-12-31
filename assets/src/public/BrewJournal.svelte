<script lang="ts">
  import { onMount } from 'svelte';
  import { createBrewJournal, type BrewJournal } from './brew-journal';
  import { withLibraryStorage, watchLibraryChanges } from './library-storage';
  import BrewComparison from '../comparison/BrewComparison.svelte';
  import { extractionYield, SCALE_LABELS } from '../timer/observation';

  let records = $state.raw<ReturnType<BrewJournal['list']>>([]);
  let status = $state('');
  let busy = $state(false);
  let deleting = $state<string | null>(null);

  async function refresh() {
    try {
      records = await withLibraryStorage((storage) => createBrewJournal(storage).list());
    } catch (reason) {
      status = reason instanceof Error ? reason.message : 'Brew journal unavailable.';
    }
  }

  onMount(() => {
    refresh();
    return watchLibraryChanges(refresh);
  });

  async function exportBackup() {
    try {
      const url = URL.createObjectURL(
        new Blob(
          [await withLibraryStorage((storage) => createBrewJournal(storage).exportBackup())],
          { type: 'application/json' }
        )
      );
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = 'coffee-lab-brews.json';
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      status = 'Brew journal exported.';
    } catch (reason) {
      status = reason instanceof Error ? reason.message : 'Could not export journal.';
    }
  }

  async function importBackup(event: Event) {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    busy = true;

    try {
      if (file.size > 20_000_000) throw new Error('Brew journal exceeds 20 MB.');
      const raw = await file.text();
      const count = await withLibraryStorage((storage) => createBrewJournal(storage).merge(raw));
      status = `Imported ${count} brew observation(s).`;
      refresh();
    } catch (reason) {
      status = reason instanceof Error ? reason.message : 'Could not import journal.';
    } finally {
      busy = false;
      input.value = '';
    }
  }

  async function remove(requestId: string) {
    busy = true;
    try {
      await withLibraryStorage((storage) => createBrewJournal(storage).remove(requestId));
      deleting = null;
      status = 'Brew observation removed from this device.';
      refresh();
    } catch (reason) {
      status = reason instanceof Error ? reason.message : 'Could not remove observation.';
    } finally {
      busy = false;
    }
  }

  function measurement(value: string | null, unit: string): string {
    return value === null ? 'Not measured' : `${value}${unit}`;
  }
</script>

<section id="local-brew-journal" class="library-card">
  <header class="library-heading">
    <p class="brew-eyebrow">NOTEBOOK</p>
    <h2>Actual brews</h2>
    <p>Recorded locally with their original recipe revisions.</p>
  </header>
  {#each records as entry (entry.request_id)}
    <article class="library-history">
      <h3>{entry.recipe.title} · Version {entry.recipe.revision}</h3>
      <p>
        <time datetime={entry.observation.started_at}>{entry.observation.started_at}</time> · {entry
          .observation.elapsed_seconds} s
      </p>
      <p>
        Actual dose: {measurement(entry.observation.actual_dose_g, ' g')} · Water: {measurement(
          entry.observation.actual_water_g,
          ' g'
        )} · Temperature: {measurement(entry.observation.actual_temp_c, ' °C')}
      </p>
      <p>
        Surface clear: {measurement(entry.observation.surface_clear_s, ' s')} · Beverage: {measurement(
          entry.observation.beverage_g,
          ' g'
        )} · Beverage time: {measurement(entry.observation.beverage_at_s, ' s')}
      </p>
      <p>
        TDS: {measurement(entry.observation.tds_percent, '%')} · Extraction yield: {measurement(
          extractionYield(entry.observation),
          '%'
        )}
      </p>
      {#if entry.observation.rating}<p>Rating: {entry.observation.rating}/5</p>{/if}
      {#if entry.observation.tasting_notes}<p>{entry.observation.tasting_notes}</p>{/if}
      {#if entry.observation.measured_pours}
        <details>
          <summary>Measured pours</summary>
          <ol>
            {#each entry.observation.measured_pours as pour, index (index)}
              <li>
                {pour.start_s} s · {pour.duration_s} s · {pour.grams} g · {pour.agitation ??
                  'Unknown'} agitation
              </li>
            {/each}
          </ol>
        </details>
      {/if}
      {#if entry.observation.scale_trace}
        <p>
          {SCALE_LABELS[entry.observation.scale_trace.kind]} · {entry.observation.scale_trace
            .samples.length} samples
        </p>
      {/if}
      <details>
        <summary>Recipe and model snapshot</summary>
        <p>
          {entry.recipe.coffee_g} g coffee · {entry.recipe.water_g} g water · {entry.recipe
            .temp_c}°C
        </p>
        <p>
          {entry.recipe.equipment.dripper.model} · {entry.recipe.equipment.filter?.model ??
            'Unknown filter'} · {entry.recipe.equipment.grinder?.model ?? 'Unknown grinder'}
          {entry.recipe.equipment.grinder?.setting ?? ''}
          {entry.recipe.equipment.grinder?.unit ?? ''}
        </p>
        <p>{entry.recipe.simulation_snapshot?.version ?? 'No explicit model snapshot'}</p>
      </details>
      <BrewComparison recipe={entry.recipe} observation={entry.observation} />
      <div class="library-actions">
        {#if deleting === entry.request_id}
          <p>Remove this observation? Export your journal first if you want to keep a backup.</p>
          <button
            type="button"
            class="library-button library-danger"
            disabled={busy}
            onclick={() => remove(entry.request_id)}
          >
            Confirm remove brew
          </button>
          <button type="button" class="library-button" onclick={() => (deleting = null)}>
            Cancel
          </button>
        {:else}
          <button
            type="button"
            class="library-button library-quiet"
            disabled={busy}
            onclick={() => (deleting = entry.request_id)}
          >
            Remove brew
          </button>
        {/if}
      </div>
    </article>
  {:else}
    <p>No recorded brews yet. Open a saved recipe's timer to record one.</p>
  {/each}
  <div class="library-actions">
    <button type="button" class="library-button" onclick={exportBackup}>Export brew journal</button>
    <label class="library-button public-import">
      Import brew journal
      <input
        type="file"
        id="journal-import"
        accept=".json,application/json"
        disabled={busy}
        onchange={importBackup}
      />
    </label>
  </div>
  <p role="status">{status}</p>
</section>
