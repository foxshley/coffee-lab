import { parseObservation, type ObservationDetails } from './observation';
import {
  attemptKey,
  emptyMeasurements,
  parseFailure,
  parseSavedReply,
  restoreAttempt,
  savedMessage
} from './log-attempt';
import { MEASUREMENTS, type Attempt, type Measurement, type TimerOptions } from './timer-types';

const ACK_TIMEOUT_MS = 10_000;

/** A tab owns one recoverable, immutable brew-log attempt per recipe revision. */
export function createLogSession(
  { recipe, canSave, send, environment }: TimerOptions,
  onChange: () => void
) {
  const key = attemptKey(recipe);

  let measurements = emptyMeasurements();
  let details: ObservationDetails = { measured_pours: null, scale_trace: null };
  let attempt: Attempt | null = null;
  let pending = false;
  let cancelAcknowledgement: (() => void) | null = null;
  let status = '';
  let detailError = '';
  let generation = 0;
  let disposed = false;

  function persist(value: Attempt | null): boolean {
    try {
      if (value === null) {
        environment.storage.removeItem(key);
      } else {
        environment.storage.setItem(key, JSON.stringify(value));
      }

      return true;
    } catch {
      return false;
    }
  }

  function recover(): Attempt | null {
    if (!canSave) return null;

    try {
      const raw = environment.storage.getItem(key);
      if (raw === null) return null;

      const restored = restoreAttempt(raw);

      for (const field of MEASUREMENTS) {
        measurements[field] = restored.payload[field] ?? '';
      }

      details = {
        measured_pours: restored.payload.measured_pours ?? null,
        scale_trace: restored.payload.scale_trace ?? null
      };

      status = restored.confirmed
        ? savedMessage(restored.confirmed)
        : 'Recovered an unconfirmed log. Retry the same attempt.';

      return restored;
    } catch {
      status = 'Recovery storage is unavailable. No automatic log was submitted.';
      return null;
    }
  }

  function snapshot() {
    const saved = Boolean(attempt?.confirmed);

    return {
      canReset: !pending && (attempt === null || saved),
      measurementsLocked: attempt !== null,
      canSubmit: canSave && !pending && !saved && !detailError,
      saveLabel:
        attempt && !saved && !pending ? ('Retry same log' as const) : ('Save brew log' as const),
      measurements: { ...measurements },
      details: structuredClone(details),
      status: detailError || status
    };
  }

  function reset(): boolean {
    if (disposed || !snapshot().canReset) return false;

    if (attempt && !persist(null)) {
      status = 'Could not clear the saved attempt. Reset again before starting another brew.';
      onChange();
      return false;
    }

    generation++;
    attempt = null;
    measurements = emptyMeasurements();
    details = { measured_pours: null, scale_trace: null };
    detailError = '';
    status = '';

    return true;
  }

  function setMeasurement(field: Measurement, value: string): void {
    if (attempt || disposed || !canSave) return;

    measurements = { ...measurements, [field]: value };
    onChange();
  }

  function setDetails(value: Partial<ObservationDetails>): void {
    if (attempt || disposed || !canSave) return;

    details = structuredClone({ ...details, ...value });
    onChange();
  }

  function setDetailError(value: string): void {
    if (attempt || disposed || !canSave) return;
    detailError = value;
    onChange();
  }

  function clearAcknowledgement(): void {
    cancelAcknowledgement?.();
    cancelAcknowledgement = null;
  }

  function uncertain(): void {
    if (!pending || disposed) return;

    clearAcknowledgement();
    pending = false;

    // The request may already have committed. Keep the same identity and
    // every observation until a confirmed or explicitly rejected receipt.
    status = 'No confirmation. Retry the same log; it cannot create a duplicate.';
    onChange();
  }

  function makeAttempt(startedAt: string, elapsedSeconds: number): Attempt {
    const value = (field: Measurement) => measurements[field].trim() || null;
    const observation = {
      started_at: startedAt,
      elapsed_seconds: elapsedSeconds,
      ...Object.fromEntries(MEASUREMENTS.map((field) => [field, value(field)])),
      ...details
    };
    // Validate measurements before committing a recoverable submission.
    const validated = parseObservation(observation);

    return {
      payload: Object.freeze({ request_id: environment.requestId(), ...validated })
    };
  }

  function receive(id: number, reply: unknown): void {
    if (disposed || id !== generation || !attempt) return;

    pending = false;
    clearAcknowledgement();

    const confirmed = parseSavedReply(reply);

    if (confirmed) {
      attempt = { ...attempt, confirmed };

      // If confirmation cannot be written to storage, the earlier attempt
      // remains safely replayable against the server's idempotency receipt.
      persist(attempt);
      status = savedMessage(confirmed);
    } else {
      const failure = parseFailure(reply);

      if (failure.rejected) {
        if (persist(null)) {
          attempt = null;
          status = failure.message || 'Not saved. Check the observation.';
        } else {
          status = 'Not saved. Could not clear the attempt; retry before editing.';
        }
      } else {
        status = failure.message || 'No confirmation. Retry the same log.';
      }
    }

    onChange();
  }

  async function submit(startedAt: string, elapsedSeconds: number): Promise<void> {
    if (disposed || !snapshot().canSubmit) return;

    if (!attempt) {
      let next: Attempt;

      try {
        next = makeAttempt(startedAt, elapsedSeconds);
      } catch (error) {
        status =
          error instanceof Error
            ? 'Check the log values: ' + error.message
            : 'Could not create a recoverable save attempt. No log was sent.';
        onChange();
        return;
      }

      // Never send an observation the browser cannot recover after a lost
      // reply, navigation or reload.
      if (!persist(next)) {
        status = 'Cannot store a recoverable save attempt in this browser. No log was sent.';
        onChange();
        return;
      }

      attempt = next;
    }

    const id = ++generation;
    pending = true;
    status = 'Saving…';
    onChange();

    cancelAcknowledgement = environment.after(uncertain, ACK_TIMEOUT_MS);

    try {
      const reply = await send(attempt.payload);
      receive(id, reply);
    } catch {
      if (id === generation) uncertain();
    }
  }

  function dispose(): void {
    disposed = true;
    clearAcknowledgement();
  }

  attempt = recover();

  return {
    snapshot,
    restoredTiming: attempt
      ? { startedAt: attempt.payload.started_at, elapsedMs: attempt.payload.elapsed_seconds * 1000 }
      : null,
    reset,
    setMeasurement,
    setDetails,
    setDetailError,
    submit,
    disconnected: uncertain,
    dispose
  };
}
