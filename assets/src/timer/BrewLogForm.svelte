<script lang="ts">
  import AdvancedMeasurements from './AdvancedMeasurements.svelte';
  import type { TimerController } from './timer-controller';
  import type { TimerView } from './timer-types';

  interface Props {
    controller: TimerController;
    view: TimerView;
    plannedDose: number;
    historyUrl: string;
  }

  let { controller, view, plannedDose, historyUrl }: Props = $props();

  // Native number validation happens before submit, even inside a disclosure.
  function revealInvalidField(event: Event): void {
    let field = event.target as HTMLElement | null;

    while (field && field !== event.currentTarget) {
      if (field instanceof HTMLDetailsElement) field.open = true;
      field = field.parentElement;
    }
  }

  function submit(event: SubmitEvent): void {
    event.preventDefault();
    void controller.submit();
  }
</script>

<section id="timer-log" class="library-card timer-log" hidden={!view.logVisible}>
  <h2>Quick brew log</h2>
  <p class="library-note">How did it taste? Measurements are optional.</p>

  <form id="timer-form" class="timer-form" onsubmit={submit} oninvalidcapture={revealInvalidField}>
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

    <AdvancedMeasurements {controller} {view} {plannedDose} />

    <button
      id="timer-save"
      class="library-button library-primary"
      type="submit"
      disabled={!view.canSubmit}
    >
      {view.saveLabel}
    </button>

    <p
      id="timer-log-status"
      role="status"
      class={['timer-log-status', { 'library-notice': view.advancedError }]}
    >
      {view.status}
    </p>
  </form>
  <a class="library-button" href={historyUrl} data-phx-link="redirect" data-phx-link-state="push">
    Recipe &amp; log history
  </a>
</section>
