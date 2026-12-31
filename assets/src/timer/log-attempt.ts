import { parseMeasuredPours, parseScaleTrace } from './observation';
import {
  MEASUREMENTS,
  type Attempt,
  type BrewLogPayload,
  type Measurements,
  type SavedReply,
  type SaveFailure,
  type TimerEnvironment,
  type TimerRecipe
} from './timer-types';

export function emptyMeasurements(): Measurements {
  return {
    actual_dose_g: '',
    beverage_g: '',
    tds_percent: '',
    rating: '',
    tasting_notes: '',
    actual_water_g: '',
    actual_temp_c: '',
    surface_clear_s: '',
    beverage_at_s: ''
  };
}

export function attemptKey(recipe: Pick<TimerRecipe, 'recipe_slug' | 'revision'>): string {
  return `coffee-lab.brew-attempt.v1:${encodeURIComponent(recipe.recipe_slug)}:${recipe.revision}`;
}

export function browserTimerEnvironment(): TimerEnvironment {
  return {
    monotonicNow: () => performance.now(),
    wallClockNow: () => new Date().toISOString(),
    requestId() {
      const random = crypto.getRandomValues(new Uint8Array(16));

      return Array.from(random, (byte) => byte.toString(16).padStart(2, '0')).join('');
    },
    // Resolve storage lazily: merely accessing sessionStorage can fail in a
    // restricted browser. Treat that as a failed save prerequisite.
    storage: {
      getItem: (key) => sessionStorage.getItem(key),
      setItem: (key, value) => sessionStorage.setItem(key, value),
      removeItem: (key) => sessionStorage.removeItem(key)
    },
    after(callback, delayMs) {
      const timer = setTimeout(callback, delayMs);

      return () => clearTimeout(timer);
    }
  };
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object';
}

export function parseSavedReply(value: unknown): SavedReply | null {
  if (!isObject(value) || value.ok !== true) return null;

  const extractionYield = value.extraction_yield;

  return {
    ok: true,
    extraction_yield:
      typeof extractionYield === 'number' || typeof extractionYield === 'string'
        ? extractionYield
        : null
  };
}

export function parseFailure(value: unknown): SaveFailure {
  const failure: SaveFailure = { ok: false };

  if (isObject(value)) {
    failure.rejected = value.rejected === true;

    if (typeof value.message === 'string') {
      failure.message = value.message;
    }
  }

  return failure;
}

export function restoreAttempt(raw: string): Attempt {
  const record: unknown = JSON.parse(raw);

  if (!isObject(record) || !isObject(record.payload)) {
    throw new Error('Invalid saved brew attempt.');
  }

  const payload = record.payload;
  if (
    typeof payload.request_id !== 'string' ||
    payload.request_id.length === 0 ||
    typeof payload.started_at !== 'string' ||
    !Number.isFinite(Date.parse(payload.started_at)) ||
    typeof payload.elapsed_seconds !== 'number' ||
    !Number.isSafeInteger(payload.elapsed_seconds) ||
    payload.elapsed_seconds < 0 ||
    !MEASUREMENTS.every((field) => payload[field] == null || typeof payload[field] === 'string')
  ) {
    throw new Error('Invalid saved brew observation.');
  }

  if (payload.measured_pours != null) parseMeasuredPours(payload.measured_pours);
  if (payload.scale_trace != null) parseScaleTrace(payload.scale_trace);

  // The storage entry is the immutable payload already submitted to the server.
  // Preserve it exactly rather than rebuilding it from restored form controls.
  const restored = Object.freeze(payload) as BrewLogPayload;
  const confirmed = parseSavedReply(record.confirmed);

  return { payload: restored, ...(confirmed ? { confirmed } : {}) };
}

export function savedMessage(reply: SavedReply): string {
  return (
    'Saved actual brew.' +
    (reply.extraction_yield == null
      ? ' Extraction yield unavailable without all three measurements.'
      : ` Extraction yield: ${reply.extraction_yield}%.`)
  );
}
