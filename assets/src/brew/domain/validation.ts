import type { Pour } from './recipe';

// Version 1 recipe quantities, matching the server contract. Bounds apply to
// stored recipe facts, not to inferred simulation settings.
export const SCHEMA_VERSION = 1;
export const PRECISION = 6;
export const UNITS = 1_000_000;
export const LIMITS = Object.freeze({
  coffee_g: [0.000001, 1000],
  water_g: [0.000001, 5000],
  temp_c: [0, 100],
  start_s: [0, 3600],
  grams: [0.000001, 5000],
  duration_s: [0.000001, 3600],
  rate_g_s: [0.000001, 500],
  grind_setting: [0, 10000]
});

export function decimalUnits(value: number, name: string) {
  const units = Math.round(value * UNITS);

  if (!Number.isFinite(value) || !Number.isSafeInteger(units) || units / UNITS !== value) {
    throw new RangeError(`${name} must be a finite decimal with at most six decimal places.`);
  }

  return BigInt(units);
}

export function quantity(value: number, name: keyof typeof LIMITS) {
  const [min, max] = LIMITS[name];
  const units = decimalUnits(value, name);

  if (value < min || value > max) {
    throw new RangeError(`${name} must be between ${min} and ${max}.`);
  }

  return units;
}

export function exactMassTotal(pours: readonly Pick<Pour, 'grams'>[], water: number) {
  return (
    pours.reduce((sum, pour) => sum + quantity(pour.grams, 'grams'), 0n) ===
    quantity(water, 'water_g')
  );
}

export function validateSchedule(pours: readonly Pour[]) {
  if (!pours.length || pours.length > 30) {
    throw new RangeError('One to thirty pours are required.');
  }

  // Cross products in integer micro-units keep decimal boundaries exact.
  const rows = pours.map((pour) => ({
    start: quantity(pour.start_s, 'start_s'),
    mass: quantity(pour.grams, 'grams'),
    duration: pour.duration_s == null ? null : quantity(pour.duration_s, 'duration_s'),
    rate: pour.rate_g_s == null ? null : quantity(pour.rate_g_s, 'rate_g_s')
  }));
  const scale = BigInt(UNITS);
  const endLimit = 7200n * scale;

  function endsBy(row: (typeof rows)[number], deadline: bigint) {
    const gap = deadline - row.start;
    if (row.duration !== null) return row.duration <= gap;
    if (row.rate !== null) return row.mass * scale <= gap * row.rate;

    // Unknown timing is validated separately after resolving the model rate.
    return true;
  }

  for (let index = 0; index < rows.length; index++) {
    const row = rows[index];
    const next = rows[index + 1];

    if (row.duration !== null && row.rate !== null) {
      const error = row.duration * row.rate - row.mass * scale;
      if (error > (scale * scale) / 10n || error < (-scale * scale) / 10n)
        throw new Error(`Pour ${index + 1} rate and duration do not match grams.`);
    }

    if (!endsBy(row, endLimit)) throw new Error(`Pour ${index + 1} ends beyond 7200 seconds.`);
    if (next && next.start <= row.start) {
      throw new Error(`Pour ${index + 2} must start after pour ${index + 1}.`);
    }

    if (next && !endsBy(row, next.start)) {
      throw new Error(
        `Pour ${index + 2} overlaps pour ${index + 1}. Adjust start time, rate or duration.`
      );
    }
  }
}
