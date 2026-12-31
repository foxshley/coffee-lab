import specification from '../../../priv/brews/observation-v1.json';

import type { Agitation } from '../brew/domain/recipe';

export type ScaleKind = 'water_input' | 'beverage_output' | 'scale_load';

export interface MeasuredPour {
  start_s: number;
  duration_s: number;
  grams: number;
  agitation?: Agitation | null;
}

export interface ScaleTrace {
  kind: ScaleKind;
  samples: { time_s: number; grams: number }[];
}

export const SCALE_LABELS: Record<ScaleKind, string> = {
  water_input: 'Water input (cumulative mass)',
  beverage_output: 'Beverage output (cumulative mass)',
  scale_load: 'Raw scale load (no inferred flow)'
};

const MAX_FILE_BYTES = 1_000_000;
const micro = 10 ** specification.decimal_places;
const detailedScalars = [
  'actual_water_g',
  'actual_temp_c',
  'surface_clear_s',
  'beverage_at_s'
] as const;

export const SCALAR_MEASUREMENTS = [
  'actual_dose_g',
  'beverage_g',
  'tds_percent',
  'rating',
  'tasting_notes',
  ...detailedScalars
] as const;

export type ScalarMeasurement = (typeof SCALAR_MEASUREMENTS)[number];

export interface ObservationDetails {
  measured_pours: MeasuredPour[] | null;
  scale_trace: ScaleTrace | null;
}

export type Observation = {
  started_at: string;
  elapsed_seconds: number;
} & Record<ScalarMeasurement, string | null> &
  ObservationDetails;

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('An observation must be an object.');
  }

  return value as Record<string, unknown>;
}

function onlyKeys(value: Record<string, unknown>, allowed: readonly string[]): void {
  if (Object.keys(value).some((key) => !allowed.includes(key))) {
    throw new Error('Unexpected field in observation.');
  }
}

function measuredNumber(value: unknown, name: string, min: number, max: number): number {
  if (
    typeof value !== 'number' ||
    !Number.isFinite(value) ||
    value < min ||
    value > max ||
    Math.abs(value * micro - Math.round(value * micro)) >= 0.0001
  ) {
    throw new Error(`${name} is outside its measured range or has more than six decimal places.`);
  }

  return value;
}

export function parseMeasuredPours(value: unknown): MeasuredPour[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > specification.max_pours) {
    throw new Error('Record 1–100 measured pours or leave the schedule empty.');
  }

  let end = 0;

  return value.map((entry, index) => {
    const pour = record(entry);
    onlyKeys(pour, ['start_s', 'duration_s', 'grams', 'agitation']);

    const name = `Pour ${index + 1}`;
    const start_s = measuredNumber(pour.start_s, `${name} start`, 0, specification.max_seconds);
    const duration_s = measuredNumber(
      pour.duration_s,
      `${name} duration`,
      1 / micro,
      specification.max_seconds
    );
    const grams = measuredNumber(pour.grams, `${name} mass`, 1 / micro, specification.max_mass_g);

    if (Math.round(start_s * micro) < end)
      throw new Error('Measured pours overlap or are unordered.');
    end = Math.round(start_s * micro) + Math.round(duration_s * micro);

    if (end > specification.max_seconds * micro) throw new Error('Measured pour ends too late.');

    if (pour.agitation != null && !specification.agitations.some((a) => a === pour.agitation)) {
      throw new Error('Unknown measured agitation.');
    }

    return { start_s, duration_s, grams, agitation: (pour.agitation ?? null) as Agitation | null };
  });
}

export function parseScaleTrace(value: unknown): ScaleTrace {
  const trace = record(value);
  onlyKeys(trace, ['kind', 'samples']);

  if (!specification.scale_kinds.some((kind) => kind === trace.kind)) {
    throw new Error('Specify whether the scale measured water input, beverage output or raw load.');
  }

  const kind = trace.kind as ScaleKind;

  if (
    !Array.isArray(trace.samples) ||
    trace.samples.length < 1 ||
    trace.samples.length > specification.max_samples
  ) {
    throw new Error('A trace must have 1–5000 samples.');
  }

  let previous = -1;

  const samples = trace.samples.map((entry, index) => {
    const sample = record(entry);
    onlyKeys(sample, ['time_s', 'grams']);
    const time_s = measuredNumber(
      sample.time_s,
      `Sample ${index + 1} time`,
      0,
      specification.max_seconds
    );
    const grams = measuredNumber(
      sample.grams,
      `Sample ${index + 1} mass`,
      kind === 'scale_load' ? -specification.max_mass_g : 0,
      specification.max_mass_g
    );

    if (time_s <= previous) throw new Error('Trace timestamps must be strictly increasing.');
    previous = time_s;

    return { time_s, grams };
  });

  return { kind, samples };
}

/** Accept an explicit structured format rather than guessing device semantics. */
export function importScaleTrace(raw: string, format: 'csv' | 'json', kind: ScaleKind): ScaleTrace {
  if (new TextEncoder().encode(raw).length > MAX_FILE_BYTES) throw new Error('Trace exceeds 1 MB.');

  if (format === 'json') {
    const trace = parseScaleTrace(JSON.parse(raw));

    if (trace.kind !== kind)
      throw new Error('Choose the measurement type declared in the JSON file.');

    return trace;
  }

  const lines = raw
    .replace(/^\uFEFF/, '')
    .trim()
    .split(/\r?\n/);
  if (lines.shift()?.trim() !== 'time_s,grams') {
    throw new Error('CSV header must be time_s,grams.');
  }

  if (lines.length > specification.max_samples) throw new Error('Trace exceeds 5000 samples.');

  const samples = lines.map((line) => {
    const fields = line.split(',').map((field) => field.trim());

    if (fields.length !== 2 || fields.some((field) => !/^-?\d+(\.\d+)?$/.test(field))) {
      throw new Error('CSV rows require numeric time_s and grams.');
    }

    const [time_s, grams] = fields.map(Number);
    return { time_s, grams };
  });

  return parseScaleTrace({ kind, samples });
}

function parseScalar(key: ScalarMeasurement, value: unknown): string | null {
  if (value == null) return null;
  if (typeof value !== 'string') throw new Error(`Invalid ${key}.`);
  const stringValue = value.trim();
  if (!stringValue) return null;

  if (key === 'tasting_notes') {
    if (stringValue.length > 4000) throw new Error('Tasting notes exceed 4000 characters.');
    return stringValue;
  }

  if (!/^[+-]?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(stringValue)) {
    throw new Error(`Invalid ${key}.`);
  }

  const number = Number(stringValue);
  const bounds = specification.measurements[key];
  measuredNumber(number, key, bounds.min, bounds.max);

  if (key === 'rating' && !Number.isInteger(number)) throw new Error('Rating must be 1–5.');

  // Preserve the entered decimal, but normalize equivalent numeric spellings.
  return String(number);
}

function toMicroUnits(value: string): bigint {
  return BigInt(Math.round(Number(value) * micro));
}

export function parseObservation(value: unknown): Observation {
  const data = record(value);
  onlyKeys(data, [
    'started_at',
    'elapsed_seconds',
    ...SCALAR_MEASUREMENTS,
    'measured_pours',
    'scale_trace'
  ]);
  if (
    typeof data.started_at !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(data.started_at) ||
    !Number.isFinite(Date.parse(data.started_at)) ||
    !Number.isInteger(data.elapsed_seconds) ||
    Number(data.elapsed_seconds) <= 0 ||
    Number(data.elapsed_seconds) > specification.max_seconds
  ) {
    throw new Error('Record a valid brew time.');
  }

  const date = data.started_at as string;
  const canonicalDate = date.replace(
    /(?:\.(\d{1,3}))?Z$/,
    (_, fraction: string | undefined) => '.' + (fraction ?? '').padEnd(3, '0') + 'Z'
  );
  if (new Date(date).toISOString() !== canonicalDate) throw new Error('Invalid calendar date.');

  const fields = Object.fromEntries(
    SCALAR_MEASUREMENTS.map((key) => [key, parseScalar(key, data[key])])
  ) as Record<ScalarMeasurement, string | null>;
  const measured_pours =
    data.measured_pours == null ? null : parseMeasuredPours(data.measured_pours);
  const scale_trace = data.scale_trace == null ? null : parseScaleTrace(data.scale_trace);

  if (measured_pours) {
    const last = measured_pours[measured_pours.length - 1];
    const end = Math.round(last.start_s * micro) + Math.round(last.duration_s * micro);

    for (const key of ['surface_clear_s', 'beverage_at_s'] as const) {
      if (fields[key] !== null && Math.round(Number(fields[key]) * micro) < end) {
        throw new Error('Measurement time precedes the end of the final recorded pour.');
      }
    }
  }

  if (measured_pours) {
    const total = measured_pours.reduce((sum, pour) => sum + Math.round(pour.grams * micro), 0);
    if (total > specification.max_mass_g * micro)
      throw new Error('Total pour mass exceeds 5000 g.');
    if (
      fields.actual_water_g !== null &&
      total !== Math.round(Number(fields.actual_water_g) * micro)
    ) {
      throw new Error('The complete measured pour schedule must sum to actual water.');
    }
  }

  if (fields.beverage_at_s !== null && fields.beverage_g === null) {
    throw new Error('Beverage measurement time requires final beverage mass.');
  }

  if (
    fields.surface_clear_s !== null &&
    fields.beverage_at_s !== null &&
    Number(fields.beverage_at_s) < Number(fields.surface_clear_s)
  ) {
    throw new Error('Final beverage measurement must follow surface clear.');
  }

  const { actual_dose_g: dose, beverage_g: beverage, tds_percent: tds } = fields;

  if (
    dose !== null &&
    beverage !== null &&
    tds !== null &&
    toMicroUnits(beverage) * toMicroUnits(tds) > toMicroUnits(dose) * BigInt(100 * micro)
  ) {
    throw new Error('Measurements imply more than 100% extraction.');
  }

  return {
    started_at: new Date(data.started_at).toISOString(),
    elapsed_seconds: Number(data.elapsed_seconds),
    ...fields,
    measured_pours,
    scale_trace
  };
}

export function extractionYield(observation: Observation): string | null {
  const { actual_dose_g: dose, beverage_g: beverage, tds_percent: tds } = observation;
  if (dose === null || beverage === null || tds === null) return null;

  // Decimal.round uses half-up rounding. Keep the displayed result identical
  // across adapters, including values exactly on a hundredth-percent boundary.
  const numerator = toMicroUnits(beverage) * toMicroUnits(tds) * 100n;
  const denominator = toMicroUnits(dose) * BigInt(micro);
  const hundredths = (2n * numerator + denominator) / (2n * denominator);

  return String(hundredths / 100n) + '.' + String(hundredths % 100n).padStart(2, '0');
}
