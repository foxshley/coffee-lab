<script lang="ts">
  import MeasuredDetails from './MeasuredDetails.svelte';
  import type { TimerController } from './timer-controller';
  import type { TimerView } from './timer-types';

  interface Props {
    controller: TimerController;
    view: TimerView;
    plannedDose: number;
    historyUrl: string;
  }

  let { controller, view, plannedDose, historyUrl }: Props = $props();

  const extraMeasurements = [
    ['actual_water_g', 'Actual water (g)'],
    ['actual_temp_c', 'Actual water temperature (°C)'],
    ['surface_clear_s', 'Surface-clear time (s)']
  ] as const;

  function submit(event: SubmitEvent): void {
    event.preventDefault();
    void controller.submit();
  }
</script>

<section id="timer-log" class="library-card timer-log" hidden={!view.logVisible}>
  <h2>Record your actual brew</h2>
  <p>
    Leave measurements blank if you did not take them. Planned dose is not a measured dose. Nothing
    is saved until you explicitly submit. Measured times count from brew start. Surface clear means
    no standing water is visible, not the last drip. The elapsed timer can pause or finish before a
    measurement is taken.
  </p>

  {#if view.canMarkMeasurement}
    <div class="library-actions">
      <button
        type="button"
        class="library-button library-quiet"
        onclick={() => controller.markMeasurement('surface_clear_s')}
      >
        Mark surface clear
      </button>
      <button
        type="button"
        class="library-button library-quiet"
        onclick={() => controller.markMeasurement('beverage_at_s')}
      >
        Capture beverage time
      </button>
    </div>
    <p class="library-note">
      Markers use this session’s clock, including pauses. Correct or clear a marker if the device
      slept or the time was missed.
    </p>
  {/if}

  <form id="timer-form" class="timer-form" onsubmit={submit}>
    <p>Planned recipe dose: {plannedDose} g. Confirm your actual dose manually if known.</p>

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

      <label class="brew-field-label">
        Rating
        <select
          id="log_rating"
          name="log[rating]"
          class="brew-input"
          value={view.measurements.rating}
          disabled={view.measurementsLocked}
          oninput={(event) => controller.setMeasurement('rating', event.currentTarget.value)}
        >
          <option value="">Unrated</option>
          {#each [1, 2, 3, 4, 5] as rating (rating)}
            <option value={String(rating)}>{rating}</option>
          {/each}
        </select>
      </label>
    </div>

    <label class="brew-field-label">
      Tasting notes
      <textarea
        id="log_tasting_notes"
        name="log[tasting_notes]"
        maxlength="4000"
        rows="3"
        class="brew-input"
        value={view.measurements.tasting_notes}
        disabled={view.measurementsLocked}
        oninput={(event) => controller.setMeasurement('tasting_notes', event.currentTarget.value)}
      ></textarea>
    </label>

    <MeasuredDetails {controller} {view} />

    <button
      id="timer-save"
      class="library-button library-primary"
      type="submit"
      disabled={!view.canSubmit}
    >
      {view.saveLabel}
    </button>
  </form>

  <p id="timer-log-status" role="status">{view.status}</p>
  <a class="library-button" href={historyUrl} data-phx-link="redirect" data-phx-link-state="push">
    Recipe &amp; log history
  </a>
</section>
