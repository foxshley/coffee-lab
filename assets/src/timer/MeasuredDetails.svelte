<script lang="ts">
  import { AGITATIONS, type Agitation } from '../brew/domain/recipe';
  import {
    importScaleTrace,
    parseMeasuredPours,
    SCALE_LABELS,
    type ScaleKind
  } from './observation';
  import type { TimerController } from './timer-controller';
  import type { TimerView } from './timer-types';

  interface Props {
    controller: TimerController;
    view: TimerView;
  }

  interface PourDraft {
    id: number;
    start_s: string;
    duration_s: string;
    grams: string;
    agitation: Agitation | '';
  }

  let { controller, view }: Props = $props();
  let nextId = 0;
  let rows = $state<PourDraft[]>([]);
  let kind = $state<ScaleKind>('scale_load');
  let error = $state('');
  let loading = $state(false);
  let synchronized = false;

  // Restored, immutable attempts must show the exact data that will be retried.
  $effect(() => {
    if (!view.logVisible) {
      rows = [];
      synchronized = false;
      error = '';
    } else if (!synchronized && view.measurementsLocked) {
      synchronized = true;
      rows = (view.details.measured_pours ?? []).map((pour) => ({
        id: nextId++,
        start_s: String(pour.start_s),
        duration_s: String(pour.duration_s),
        grams: String(pour.grams),
        agitation: pour.agitation ?? ''
      }));
    }
  });

  function apply(rowsToSave: PourDraft[]) {
    try {
      if (
        rowsToSave.some((row) => !row.start_s.trim() || !row.duration_s.trim() || !row.grams.trim())
      ) {
        throw new Error('Complete every measured pour or remove it.');
      }

      const pours = rowsToSave.length
        ? parseMeasuredPours(
            rowsToSave.map((row) => ({
              start_s: Number(row.start_s),
              duration_s: Number(row.duration_s),
              grams: Number(row.grams),
              agitation: row.agitation || null
            }))
          )
        : null;

      controller.setDetails({ measured_pours: pours });
      controller.setDetailError('');
      error = '';
    } catch (reason) {
      error = reason instanceof Error ? reason.message : 'Invalid measurements.';
      controller.setDetailError(error);
    }
  }

  function addPour() {
    rows.push({ id: nextId++, start_s: '', duration_s: '', grams: '', agitation: '' });
    apply(rows);
  }

  function removePour(id: number) {
    rows = rows.filter((row) => row.id !== id);
    apply(rows);
  }

  async function importTrace(event: Event) {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    loading = true;
    controller.setDetailError('Importing scale trace…');

    try {
      if (file.size > 1_000_000) throw new Error('Scale file exceeds 1 MB.');
      const raw = await file.text();
      const trace = importScaleTrace(
        raw,
        file.name.toLowerCase().endsWith('.json') ? 'json' : 'csv',
        kind
      );
      if (!view.logVisible || view.measurementsLocked) return;
      controller.setDetails({ scale_trace: trace });
      apply(rows);
    } catch (reason) {
      controller.setDetailError('');
      apply(rows);
      error = reason instanceof Error ? reason.message : 'Could not import scale trace.';
    } finally {
      input.value = '';
      loading = false;
    }
  }
</script>

<details id="measured-brew-details" class="library-history">
  <summary>Measured pours &amp; scale data</summary>
  <p class="library-note">
    Record the complete pour schedule in seconds from brew start. If you did not measure every pour,
    leave the schedule empty. The increments must add up to actual water when both are entered.
  </p>
  {#each rows as row, index (row.id)}
    <fieldset data-measured-pour class="brew-grid" disabled={view.measurementsLocked || loading}>
      <legend>Measured pour {index + 1}</legend>
      <label class="brew-field-label">
        Start (s)
        <input
          class="brew-input"
          type="number"
          min="0"
          step="any"
          value={row.start_s}
          oninput={(event) => {
            row.start_s = event.currentTarget.value;
            apply(rows);
          }}
        />
      </label>
      <label class="brew-field-label">
        Duration (s)
        <input
          class="brew-input"
          type="number"
          min="0.000001"
          step="any"
          value={row.duration_s}
          oninput={(event) => {
            row.duration_s = event.currentTarget.value;
            apply(rows);
          }}
        />
      </label>
      <label class="brew-field-label">
        Incremental mass (g)
        <input
          class="brew-input"
          type="number"
          min="0.000001"
          step="any"
          value={row.grams}
          oninput={(event) => {
            row.grams = event.currentTarget.value;
            apply(rows);
          }}
        />
      </label>
      <label class="brew-field-label">
        Observed agitation
        <select
          class="brew-input"
          value={row.agitation}
          onchange={(event) => {
            row.agitation = event.currentTarget.value as Agitation | '';
            apply(rows);
          }}
        >
          <option value="">Not measured</option>
          {#each AGITATIONS as agitation (agitation)}
            <option value={agitation}>{agitation}</option>
          {/each}
        </select>
      </label>
      <button type="button" class="library-button library-quiet" onclick={() => removePour(row.id)}>
        Remove pour
      </button>
    </fieldset>
  {/each}
  <button
    type="button"
    class="library-button"
    disabled={view.measurementsLocked || loading || rows.length >= 100}
    onclick={addPour}
  >
    Add measured pour
  </button>

  <p class="library-note">
    Import a CSV with time_s,grams columns, or JSON with kind and samples. No water flow is inferred
    from a scale load.
  </p>
  <label class="brew-field-label">
    Scale measurement
    <select class="brew-input" bind:value={kind} disabled={view.measurementsLocked || loading}>
      {#each Object.entries(SCALE_LABELS) as [value, label] (value)}
        <option {value}>{label}</option>
      {/each}
    </select>
  </label>
  <label class="brew-field-label">
    Import scale trace
    <input
      class="brew-input"
      type="file"
      accept=".csv,.json,text/csv,application/json"
      onchange={importTrace}
      disabled={view.measurementsLocked || loading}
    />
  </label>
  {#if view.details.scale_trace}
    <p>
      {SCALE_LABELS[view.details.scale_trace.kind]} · {view.details.scale_trace.samples.length} samples
    </p>
    <button
      type="button"
      class="library-button library-quiet"
      disabled={view.measurementsLocked || loading}
      onclick={() => controller.setDetails({ scale_trace: null })}
    >
      Remove trace
    </button>
  {/if}
  {#if error}<p class="library-notice" role="alert">{error}</p>{/if}
</details>
