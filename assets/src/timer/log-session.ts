import { parseObservation, type ObservationDetails } from './observation';
import {
  attemptKey,
  emptyMeasurements,
  parseFailure,
  parseSavedReply,
  restoreAttempt,
  savedMessage
} from './log-attempt';
import {
  MEASUREMENTS,
  type Attempt,
  type Measurement,
  type SavedReply,
  type TimerOptions
} from './timer-types';

const ACK_TIMEOUT_MS = 10_000;

function samePayload(left: Attempt | null, right: Attempt): boolean {
  return left !== null && JSON.stringify(left.payload) === JSON.stringify(right.payload);
}

/** A recipe revision has at most one recoverable, immutable brew-log attempt. */
export function createLogSession(
  { recipe, canSave, send, environment, recovery }: TimerOptions,
  onChange: () => void
) {
  const key = attemptKey(recipe);

  let measurements = emptyMeasurements();
  let details: ObservationDetails = { measured_pours: null, scale_trace: null };
  let attempt: Attempt | null = null;
  let pending = false;
  let busy = false;
  let cancelAcknowledgement: (() => void) | null = null;
  let status = recovery?.warning ?? '';
  let detailError = '';
  let validationError = false;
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
      const raw = recovery ? null : environment.storage.getItem(key);
      const restored = recovery ? recovery.restored : raw === null ? null : restoreAttempt(raw);

      if (!restored) return null;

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
    const ready = !pending && !busy;

    return {
      canReset: ready && (attempt === null || saved),
      resetLabel: saved ? ('New brew' as const) : ('Reset' as const),
      measurementsLocked: busy || attempt !== null,
      canSubmit: canSave && ready && !saved && !detailError && !recovery?.legacyBlocked,
      saveLabel:
        attempt && !saved && ready ? ('Retry same log' as const) : ('Save brew log' as const),
      measurements: { ...measurements },
      details: structuredClone(details),
      advancedError: Boolean(detailError || validationError),
      status: detailError || status
    };
  }

  async function reset(): Promise<boolean> {
    if (disposed || !snapshot().canReset) return false;

    if (attempt) {
      const previous = attempt;
      busy = true;
      onChange();

      let cleared = false;

      try {
        cleared = recovery
          ? await recovery.store.transact((current) =>
              current === null || samePayload(current, previous)
                ? { next: null, result: true }
                : { result: false }
            )
          : persist(null);
      } catch {
        // Keep the previous attempt if storage cannot confirm deletion.
      } finally {
        busy = false;
      }

      if (!cleared) {
        status = 'Could not clear this attempt. Check brew history before resetting.';
        if (!disposed) onChange();
        return false;
      }
    }

    generation++;
    attempt = null;
    measurements = emptyMeasurements();
    details = { measured_pours: null, scale_trace: null };
    detailError = '';
    validationError = false;
    status = recovery?.warning ?? '';

    return !disposed;
  }

  function setMeasurement(field: Measurement, value: string): void {
    if (attempt || busy || disposed || !canSave) return;

    measurements = { ...measurements, [field]: value };
    onChange();
  }

  function setDetails(value: Partial<ObservationDetails>): void {
    if (attempt || busy || disposed || !canSave) return;

    details = structuredClone({ ...details, ...value });
    onChange();
  }

  function setDetailError(value: string): void {
    if (attempt || busy || disposed || !canSave) return;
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

  function clearTabAttempt(): true {
    if (!persist(null)) throw new Error('Could not clear tab storage.');

    return true;
  }

  async function receive(id: number, reply: unknown): Promise<void> {
    if (disposed || id !== generation || !attempt) return;

    pending = false;
    busy = true;
    clearAcknowledgement();

    const previous = attempt;
    const confirmed = parseSavedReply(reply);
    const failure = parseFailure(reply);

    try {
      if (confirmed) {
        attempt = { ...previous, confirmed };

        // The network acknowledgement is authoritative. If local confirmation
        // fails, replaying the original stored payload is still idempotent.
        if (recovery) {
          const next = attempt;
          await recovery.store.transact((current) =>
            samePayload(current, previous) ? { next, result: null } : { result: null }
          );
        } else {
          persist(attempt);
        }

        status = savedMessage(confirmed);
      } else if (failure.rejected) {
        const cleared = recovery
          ? await recovery.store.transact<boolean | SavedReply>((current) => {
              if (current?.confirmed && samePayload(current, previous)) {
                return { result: current.confirmed };
              }
              if (samePayload(current, previous)) return { next: null, result: true as const };
              return { result: false as const };
            })
          : clearTabAttempt();

        if (cleared === true) {
          attempt = null;
          status = failure.message || 'Not saved. Check the observation.';
        } else if (cleared) {
          attempt = { ...previous, confirmed: cleared };
          status = savedMessage(cleared);
        } else {
          status =
            'The recovery record changed in another tab. Check brew history and reopen the timer.';
        }
      } else {
        status = failure.message || 'No confirmation. Retry the same log.';
      }
    } catch {
      status = confirmed
        ? savedMessage(confirmed)
        : 'Not saved. Could not clear the recovery record. Check brew history before retrying.';
    } finally {
      busy = false;
      if (!disposed) onChange();
    }
  }

  async function submit(startedAt: string, elapsedSeconds: number): Promise<void> {
    if (disposed || !snapshot().canSubmit) return;

    const previous = attempt;
    let next: Attempt;

    try {
      next = previous ?? makeAttempt(startedAt, elapsedSeconds);
      validationError = false;
    } catch (error) {
      validationError = true;
      status =
        error instanceof Error
          ? 'Check the log values: ' + error.message
          : 'Could not create a recoverable save attempt. No log was sent.';
      onChange();
      return;
    }

    if (recovery) {
      busy = true;
      status = 'Preparing save…';
      onChange();
      let prepared = false;

      try {
        const stored = await recovery.store.transact((current) => {
          if (current) {
            return { result: samePayload(current, next) ? current : null };
          }

          // An old tab must never resurrect an attempt another tab settled.
          return previous ? { result: null } : { next, result: next };
        });

        if (!stored) {
          status =
            'Another tab changed the recovery record. Check brew history and reopen the timer before retrying.';
          return;
        }

        attempt = stored;
        prepared = !stored.confirmed;

        if (stored.confirmed) status = savedMessage(stored.confirmed);
      } catch {
        status = 'Cannot store a recoverable save attempt in this browser. No log was sent.';
        return;
      } finally {
        busy = false;
        if (!disposed && !prepared) onChange();
      }

      if (disposed || !prepared) return;
    } else if (!previous) {
      // Offline journal persistence is separate. Preserve its tab-scoped
      // attempt envelope while keeping the server recovery store independent.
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
      const reply = await send(next.payload);
      await receive(id, reply);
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
