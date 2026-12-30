<script lang="ts">
  import { tick } from 'svelte';
  import type { Recipe, WaterOverrides, Agitation } from '../domain/recipe';
  import { compareMeasuredBrew, comparisonLines } from '../simulation/measurement';

  let { recipe, overrides }: { recipe: Recipe; overrides: WaterOverrides } = $props();

  interface MeasuredPour {
    id: number;
    start: number | null;
    duration: number | null;
    mass: number | null;
    agitation: Agitation | '';
  }

  let nextId = 0;
  function blankPour(): MeasuredPour {
    return { id: ++nextId, start: null, duration: null, mass: null, agitation: '' };
  }

  let dose = $state<number | null>(null);
  let surfaceClear = $state<number | null>(null);
  let beverage = $state<number | null>(null);
  let beverageAt = $state<number | null>(null);
  let pours = $state<MeasuredPour[]>([blankPour()]);
  let status = $state('Compare using the current replay settings.');
  let lines = $state<string[]>([]);
  let rows: HTMLDivElement;
  let doseInput: HTMLInputElement;
  let addButton: HTMLButtonElement;

  function invalidate() {
    if (lines.length || status) {
      lines = [];
      status = 'Measurements changed. Compare again.';
    }
  }

  async function addPour() {
    if (pours.length >= 30) return;
    pours.push(blankPour());
    invalidate();
    await tick();
    rows.lastElementChild?.querySelector<HTMLInputElement>('input')?.focus();
  }

  function removePour(index: number) {
    if (pours.length <= 1) return;
    pours.splice(index, 1);
    invalidate();
    addButton.focus();
  }

  function clear() {
    dose = surfaceClear = beverage = beverageAt = null;
    pours = [blankPour()];
    status = '';
    lines = [];
    doseInput.focus();
  }

  const measured = (value: number | null) => (value == null ? '' : String(value));

  function compare(event: SubmitEvent) {
    event.preventDefault();
    lines = [];

    try {
      const report = compareMeasuredBrew(recipe, overrides, {
        dose: measured(dose),
        surfaceClear: measured(surfaceClear),
        beverage: measured(beverage),
        beverageAt: measured(beverageAt),
        pours: pours.map((pour) => ({
          start: measured(pour.start),
          duration: measured(pour.duration),
          mass: measured(pour.mass),
          agitation: pour.agitation
        }))
      });
      lines = comparisonLines(report);
      status = 'Comparison complete. No recipe or model settings were changed.';
    } catch (error) {
      status = error instanceof Error ? error.message : 'Check the measured values.';
    }
  }
</script>

<details class="brew-details" id="brew-measured">
  <summary>Compare measured brew</summary>

  <div class="brew-detail-body">
    <p class="brew-help">
      Use the replay's equipment, temperature and assumptions with your actual coffee dose and
      complete measured pour schedule. All times are seconds from the same brew start. Nothing here
      is saved or used to fit the model automatically.
    </p>

    <form
      id="brew-measured-form"
      novalidate
      onsubmit={compare}
      oninput={invalidate}
      onchange={invalidate}
    >
      <label class="brew-field-label">
        Actual coffee dose (g)
        <input
          data-measured="dose"
          class="brew-input"
          type="number"
          min="0"
          step="any"
          bind:value={dose}
          bind:this={doseInput}
        />
      </label>

      <div id="brew-measured-pours" bind:this={rows}>
        {#each pours as pour, index (pour.id)}
          <fieldset class="brew-pour-row">
            <legend>Actual pour {index + 1}</legend>
            <div class="brew-pour-fields">
              <label class="brew-field-label">
                Start (s)
                <input
                  data-measured="start"
                  class="brew-input"
                  type="number"
                  min="0"
                  step="any"
                  bind:value={pour.start}
                />
              </label>
              <label class="brew-field-label">
                Duration (s)
                <input
                  data-measured="duration"
                  class="brew-input"
                  type="number"
                  min="0"
                  step="any"
                  bind:value={pour.duration}
                />
              </label>
              <label class="brew-field-label">
                Water (g)
                <input
                  data-measured="mass"
                  class="brew-input"
                  type="number"
                  min="0"
                  step="any"
                  bind:value={pour.mass}
                />
              </label>
              <label class="brew-field-label">
                Agitation
                <select data-measured="agitation" class="brew-input" bind:value={pour.agitation}>
                  <option value="">Not recorded</option>
                  <option value="none">None</option>
                  <option value="minimal">Minimal</option>
                  <option value="swirl">Swirl</option>
                  <option value="stir">Stir</option>
                </select>
              </label>
              <button
                data-measured-remove
                type="button"
                class="brew-remove"
                disabled={pours.length === 1}
                aria-label="Remove actual pour {index + 1}"
                onclick={() => removePour(index)}
              >
                Remove
              </button>
            </div>
          </fieldset>
        {/each}
      </div>

      <button
        type="button"
        id="brew-measured-add"
        bind:this={addButton}
        disabled={pours.length >= 30}
        onclick={addPour}
      >
        Add actual pour
      </button>
      <p class="brew-help">
        Enter the time at which no standing water remains after the last pour, or a final beverage
        weight and its measurement time. Both can be compared.
      </p>

      <div class="brew-grid">
        <label class="brew-field-label">
          Surface-clear time (s)
          <input
            data-measured="surface-clear"
            class="brew-input"
            type="number"
            min="0"
            step="any"
            bind:value={surfaceClear}
          />
        </label>
        <label class="brew-field-label">
          Beverage (g)
          <input
            data-measured="beverage"
            class="brew-input"
            type="number"
            min="0"
            step="any"
            bind:value={beverage}
          />
        </label>
        <label class="brew-field-label">
          Beverage measured at (s)
          <input
            data-measured="beverage-at"
            class="brew-input"
            type="number"
            min="0"
            step="any"
            bind:value={beverageAt}
          />
        </label>
      </div>

      <div class="brew-actions">
        <button type="submit">Compare</button>
        <button type="button" id="brew-measured-clear" onclick={clear}>Clear measurements</button>
      </div>
    </form>

    <div id="brew-measured-status" class="brew-help" role="status">{status}</div>
    <div id="brew-measured-result" aria-live="polite">
      {#each lines as line}
        <p>{line}</p>
      {/each}
    </div>
    <p>
      Difference = modeled minus observed. Beverage differences are approximate. The model tracks
      drained water only, excluding dissolved coffee solids. No TDS prediction.
    </p>
  </div>
</details>
