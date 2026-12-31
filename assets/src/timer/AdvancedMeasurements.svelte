<script lang="ts">
  import MeasuredDetails from './MeasuredDetails.svelte';
  import type { TimerController } from './timer-controller';
  import type { TimerView } from './timer-types';

  interface Props {
    controller: TimerController;
    view: TimerView;
    plannedDose: number;
  }

  let { controller, view, plannedDose }: Props = $props();

  let advanced = $state<HTMLDetailsElement>();

  $effect(() => {
    if (advanced && (!view.logVisible || view.advancedError)) {
      advanced.open = view.logVisible && view.advancedError;
    }
  });

  const extraMeasurements = [
    ['actual_water_g', 'Actual water (g)'],
    ['actual_temp_c', 'Actual water temperature (°C)'],
    ['surface_clear_s', 'Surface-clear time (s)']
  ] as const;
</script>

<details id="advanced-measurements" class="timer-advanced" bind:this={advanced}>
  <summary>
    Advanced measurements
    <span class="library-note">{view.advancedError ? 'Check measurements' : 'Optional'}</span>
  </summary>
  <div class="timer-advanced-body">
    <p class="library-note">
      Planned dose: {plannedDose} g. Enter only what you measured. Surface clear is when no water remains
      above the coffee bed. Edit or clear timing markers here if needed.
    </p>

    <div class="brew-grid">
      <label class="brew-field-label">
        Actual coffee dose (g)
        <input
          id="log_actual_dose_g"
          name="log[actual_dose_g]"
          type="number"
          min="0.01"
          step="any"
          class="brew-input"
          value={view.measurements.actual_dose_g}
          disabled={view.measurementsLocked}
          oninput={(event) => controller.setMeasurement('actual_dose_g', event.currentTarget.value)}
        />
      </label>

      {#each extraMeasurements as [field, label] (field)}
        <label class="brew-field-label">
          {label}
          <input
            id={'log_' + field}
            name={'log[' + field + ']'}
            type="number"
            step="any"
            min="0"
            class="brew-input"
            value={view.measurements[field]}
            disabled={view.measurementsLocked}
            oninput={(event) => controller.setMeasurement(field, event.currentTarget.value)}
          />
        </label>
      {/each}

      <label class="brew-field-label">
        Final beverage mass (g)
        <input
          id="log_beverage_g"
          name="log[beverage_g]"
          type="number"
          min="0.01"
          step="any"
          class="brew-input"
          value={view.measurements.beverage_g}
          disabled={view.measurementsLocked}
          oninput={(event) => controller.setMeasurement('beverage_g', event.currentTarget.value)}
        />
      </label>

      <label class="brew-field-label">
        Final beverage measurement time (s)
        <input
          id="log_beverage_at_s"
          name="log[beverage_at_s]"
          type="number"
          min="0"
          step="any"
          class="brew-input"
          value={view.measurements.beverage_at_s}
          disabled={view.measurementsLocked}
          oninput={(event) => controller.setMeasurement('beverage_at_s', event.currentTarget.value)}
        />
      </label>

      <label class="brew-field-label">
        Measured TDS (%)
        <input
          id="log_tds_percent"
          name="log[tds_percent]"
          type="number"
          min="0"
          max="100"
          step="any"
          class="brew-input"
          value={view.measurements.tds_percent}
          disabled={view.measurementsLocked}
          oninput={(event) => controller.setMeasurement('tds_percent', event.currentTarget.value)}
        />
      </label>
    </div>

    <MeasuredDetails {controller} {view} />
  </div>
</details>
