import { quantity, UNITS } from '../domain/validation';
import { readPour, type EditablePour, type EditorDraft } from './editor';

const decimal = new Intl.NumberFormat(undefined, { maximumFractionDigits: 6 });

export function displayQuantity(value: number | null) {
  return value != null && Number.isFinite(value) ? decimal.format(value) : '—';
}

/** Display the opposite timing value without adding a fact to the recipe. */
export function companionTiming(pour: EditablePour) {
  const { duration_s, rate_g_s, grams } = readPour(pour);

  if (pour.timing === 'unknown') return { label: 'Timing', value: null, recorded: false };
  const rateMode = pour.timing === 'rate';
  const label = rateMode ? 'Duration (s)' : 'Rate (g/s)';

  if (!Number.isFinite(grams) || grams <= 0 || pour.value == null || pour.value <= 0) {
    return { label, value: null, recorded: false };
  }

  if (!rateMode && rate_g_s != null) {
    return { label, value: rate_g_s, recorded: true };
  }

  const value = rateMode ? grams / rate_g_s! : grams / duration_s!;

  return { label, value: Number.isFinite(value) ? value : null, recorded: false };
}

/** Use the same exact micro-unit arithmetic as recipe validation. */
export function waterBudget(draft: EditorDraft) {
  let target: bigint | null = null;
  let scheduled: bigint | null = null;

  try {
    target = quantity(draft.water ?? NaN, 'water_g');
  } catch {
    // An incomplete target is not a zero-water recipe.
  }

  try {
    scheduled = draft.pours.reduce((sum, pour) => sum + quantity(pour.grams ?? NaN, 'grams'), 0n);
  } catch {
    // A missing or invalid amount makes the sum unknown.
  }

  return {
    target: target == null ? null : Number(target) / UNITS,
    scheduled: scheduled == null ? null : Number(scheduled) / UNITS,
    remaining: target == null || scheduled == null ? null : Number(target - scheduled) / UNITS
  };
}

export function formatDrawdown(seconds: number | null) {
  if (seconds == null || !Number.isFinite(seconds)) return '';
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

/** Blank means unknown. Invalid text stays invalid rather than becoming a prior value. */
export function parseDrawdown(text: string): number | null {
  if (text === '') return null;
  const match = /^(\d{1,2}):([0-5]\d)$/.exec(text);
  if (!match) return NaN;

  const seconds = Number(match[1]) * 60 + Number(match[2]);
  return seconds <= 3600 ? seconds : NaN;
}
