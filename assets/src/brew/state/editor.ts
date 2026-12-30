import type { Agitation, Equipment, Pour, Recipe, RecipeData } from '../domain/recipe';
import { SCHEMA_VERSION, exactMassTotal, quantity, validateSchedule } from '../domain/validation';
import { scalePourAmounts, templateSchedule } from '../domain/templates';
import { grinderSettingUnit } from '../domain/equipment';

export type TimingMode = 'unknown' | 'duration' | 'rate';

export interface EditablePour {
  id: number;
  start: number | null;
  grams: number | null;
  timing: TimingMode;
  value: number | null;
  agitation: Agitation | '';
  recorded?: { duration: number; rate: number; grams: number };
}

export interface EditorDraft {
  title: string;
  bean: string;
  coffee: number | null;
  water: number | null;
  temperature: number | null;
  grinder: string;
  grindSetting: string;
  grindUnit: string;
  dripper: string;
  filter: string;
  server: string;
  targetMin: number | null;
  targetMax: number | null;
  pours: EditablePour[];
}

export const MAX_POURS = 30;
let nextPourId = 0;

export function editablePour(pour: Partial<Pour> = {}): EditablePour {
  const duration = pour.duration_s ?? undefined;
  const rate = pour.rate_g_s ?? undefined;

  return {
    id: ++nextPourId,
    start: pour.start_s ?? null,
    grams: pour.grams ?? null,
    timing: duration !== undefined ? 'duration' : rate !== undefined ? 'rate' : 'unknown',
    value: duration ?? rate ?? null,
    agitation: pour.agitation ?? '',
    // A recorded duration and rounded rate may both be part of the saved observation.
    recorded:
      duration !== undefined && rate !== undefined && pour.grams !== undefined
        ? { duration, rate, grams: pour.grams }
        : undefined
  };
}

export function editableRecipe(recipe: RecipeData): EditorDraft {
  return {
    title: recipe.title,
    bean: recipe.bean ?? '',
    coffee: recipe.coffee_g,
    water: recipe.water_g,
    temperature: recipe.temp_c,
    grinder: recipe.equipment.grinder?.model ?? '',
    grindSetting: String(recipe.equipment.grinder?.setting ?? ''),
    grindUnit: recipe.equipment.grinder?.unit ?? '',
    dripper: recipe.equipment.dripper.model,
    filter: recipe.equipment.filter?.model ?? '',
    server: recipe.equipment.server?.model ?? '',
    targetMin: recipe.target_drawdown_s?.min ?? null,
    targetMax: recipe.target_drawdown_s?.max ?? null,
    pours: recipe.pours.map(editablePour)
  };
}

export function changeTiming(pour: EditablePour, timing: TimingMode): void {
  pour.timing = timing;
  pour.value = null;
  delete pour.recorded;
}

/** Convert the editor to facts, preserving a recorded rate only while its inputs match. */
export function readPour(pour: EditablePour): Pour {
  const unchanged =
    pour.recorded && pour.recorded.duration === pour.value && pour.recorded.grams === pour.grams;

  return {
    start_s: pour.start ?? NaN,
    grams: pour.grams ?? NaN,
    duration_s: pour.timing === 'duration' ? (pour.value ?? NaN) : null,
    rate_g_s:
      pour.timing === 'rate'
        ? (pour.value ?? NaN)
        : pour.timing === 'duration' && unchanged
          ? pour.recorded!.rate
          : null,
    agitation: pour.agitation || null
  };
}

export function pourTotal(draft: EditorDraft): number {
  return draft.pours.reduce((total, pour) => total + (pour.grams ?? NaN), 0);
}

const mass = new Intl.NumberFormat(undefined, { maximumFractionDigits: 6 });

export function waterMismatch(draft: EditorDraft): string {
  const total = pourTotal(draft);
  const water = draft.water;

  if (!Number.isFinite(total) || water == null || water < 0.000001 || water > 5000) return '';

  try {
    if (exactMassTotal(draft.pours.map(readPour), water)) return '';
  } catch (error) {
    return error instanceof Error ? error.message : 'Check the pour amounts.';
  }

  return `Pours total ${mass.format(total)} g; water target is ${mass.format(water)} g. Scale pours to match or edit them individually.`;
}

export class DraftValidationError extends Error {
  constructor(
    message: string,
    readonly field?: keyof EditorDraft,
    readonly mismatch = false
  ) {
    super(message);
    this.name = 'DraftValidationError';
  }
}

function readEquipment(draft: EditorDraft): Equipment {
  // The picker stores canonical names only for explicit known-model selections.
  // Unchanged legacy labels are part of the recipe snapshot.
  const recordedName = (name: string) => (name.trim() ? name : '');
  const model = recordedName(draft.grinder);
  const setting = draft.grindSetting.trim();
  const unit = grinderSettingUnit(model, draft.grindUnit);
  const dripper = recordedName(draft.dripper);
  const filter = recordedName(draft.filter);
  const server = recordedName(draft.server);

  if (!dripper) throw new DraftValidationError('Enter the dripper model.', 'dripper');
  if (!model && (setting || unit)) {
    throw new DraftValidationError('Choose a grinder before entering its setting.', 'grinder');
  }

  if (setting && !unit) {
    throw new DraftValidationError('Enter the unit used by this grinder setting.', 'grindUnit');
  }

  if (setting) {
    if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(setting)) {
      throw new DraftValidationError('Enter a numeric grind setting.', 'grindSetting');
    }

    try {
      quantity(Number(setting), 'grind_setting');
    } catch (error) {
      throw new DraftValidationError(
        error instanceof Error ? error.message : 'Check the grind setting.',
        'grindSetting'
      );
    }
  }

  return {
    grinder: model
      ? { model, setting: setting ? Number(setting) : null, unit: setting ? unit : null }
      : null,
    dripper: { model: dripper },
    filter: filter ? { model: filter } : null,
    ...(server ? { server: { model: server } } : {})
  };
}

export function validateDraft(draft: EditorDraft, baseline: Recipe): Recipe {
  const mismatch = waterMismatch(draft);
  if (mismatch) throw new DraftValidationError(mismatch, 'water', true);

  const pours = draft.pours.map(readPour);
  const coffee = draft.coffee ?? NaN;
  const water = draft.water ?? NaN;
  const temperature = draft.temperature ?? NaN;

  quantity(coffee, 'coffee_g');
  quantity(water, 'water_g');
  quantity(temperature, 'temp_c');
  validateSchedule(pours);

  const title = draft.title.trim();
  if (!title) throw new DraftValidationError('Enter a recipe title.', 'title');

  const { targetMin, targetMax } = draft;
  if (
    (targetMin == null) !== (targetMax == null) ||
    (targetMin != null && targetMax != null && targetMin > targetMax)
  ) {
    throw new DraftValidationError(
      'Enter both target bounds in ascending order, or leave both blank.',
      'targetMin'
    );
  }

  if (targetMin != null && targetMax != null) {
    if (
      !Number.isInteger(targetMin) ||
      !Number.isInteger(targetMax) ||
      targetMin < 0 ||
      targetMax > 3600
    )
      throw new DraftValidationError(
        'Target bounds must be whole seconds between 0 and 3600.',
        'targetMin'
      );
  }

  return {
    ...baseline,
    schema_version: SCHEMA_VERSION,
    title,
    bean: draft.bean.trim() || null,
    coffee_g: coffee,
    water_g: water,
    temp_c: temperature,
    equipment: readEquipment(draft),
    target_drawdown_s:
      targetMin != null && targetMax != null ? { min: targetMin, max: targetMax } : null,
    pours
  };
}

export function scaleDraftPours(draft: EditorDraft): void {
  const amounts = scalePourAmounts(draft.pours.map(readPour), draft.water ?? NaN);

  for (const [index, amount] of amounts.entries()) {
    draft.pours[index].grams = amount;
  }

  validateSchedule(draft.pours.map(readPour));
}

export function applyPourPattern(draft: EditorDraft, pattern: string): void {
  const schedule = templateSchedule(pattern, draft.water ?? NaN);
  draft.pours = schedule.map(editablePour);
  draft.targetMin = null;
  draft.targetMax = null;
}

export function newDraftPour(draft: EditorDraft): EditablePour {
  const last = readPour(draft.pours[draft.pours.length - 1]);
  const remaining = (draft.water ?? NaN) - pourTotal(draft);
  const duration = last.duration_s ?? (last.rate_g_s ? last.grams / last.rate_g_s : 0);

  return editablePour({
    start_s: Number.isFinite(last.start_s)
      ? Math.ceil(last.start_s + Math.max(15, duration))
      : undefined,
    grams: remaining >= 0.000001 ? Number(remaining.toFixed(6)) : undefined
  });
}
