import type { Recipe } from '../domain/recipe';
import { readPour, type EditorDraft } from './editor';
import type { ModelFields } from './model-settings';

export type ExperimentMode = 'revision' | 'copy';

export interface ExperimentChange {
  group: string;
  label: string;
  before: string;
  after: string;
}

function display(value: unknown, unit = ''): string {
  if (value == null || value === '') return 'Not set';
  if (typeof value === 'number' && !Number.isFinite(value)) return 'Invalid';
  return `${value}${unit}`;
}

function grindValue(text: string): string | number {
  const setting = text.trim();
  return /^(?:\d+(?:\.\d*)?|\.\d+)$/.test(setting) ? Number(setting) : setting;
}

function timings(pours: EditorDraft['pours']): string {
  return pours
    .map((pour) => {
      const value = readPour(pour);
      const timing =
        value.duration_s != null
          ? display(value.duration_s, ' s')
          : display(value.rate_g_s, ' g/s');
      return `${display(value.start_s, ' s')} start / ${timing} / ${display(value.agitation)}`;
    })
    .join(' · ');
}

/** Distinguish pour amounts (linked to water) from timing and agitation. */
export function experimentChanges(
  before: EditorDraft,
  after: EditorDraft,
  originalModel: ModelFields,
  editedModel: ModelFields
): ExperimentChange[] {
  const changes: ExperimentChange[] = [];

  function compare(group: string, label: string, first: unknown, next: unknown, unit = '') {
    if (!Object.is(first, next)) {
      changes.push({ group, label, before: display(first, unit), after: display(next, unit) });
    }
  }

  compare('bean', 'Bean', before.bean.trim(), after.bean.trim());
  compare('dose', 'Coffee dose', before.coffee, after.coffee, ' g');
  compare('water', 'Water target', before.water, after.water, ' g');
  compare('temperature', 'Water temperature', before.temperature, after.temperature, ' °C');
  compare('grind', 'Grinder', before.grinder, after.grinder);
  compare(
    'grind',
    'Grind setting',
    grindValue(before.grindSetting),
    grindValue(after.grindSetting)
  );
  compare('grind', 'Grind setting unit', before.grindUnit.trim(), after.grindUnit.trim());
  compare('dripper', 'Dripper', before.dripper, after.dripper);
  compare('filter', 'Filter', before.filter, after.filter);
  compare('server', 'Server', before.server, after.server);
  compare('target', 'Expected brew time minimum', before.targetMin, after.targetMin, ' s');
  compare('target', 'Expected brew time maximum', before.targetMax, after.targetMax, ' s');

  // Adding or removing a pour changes the schedule even if total water is unchanged.
  const amountGroup = before.pours.length === after.pours.length ? 'water' : 'schedule';
  compare(
    amountGroup,
    'Pour amounts',
    before.pours.map((pour) => display(pour.grams, ' g')).join(' + '),
    after.pours.map((pour) => display(pour.grams, ' g')).join(' + ')
  );
  compare('schedule', 'Pour timing and agitation', timings(before.pours), timings(after.pours));

  for (const key of new Set([...Object.keys(originalModel), ...Object.keys(editedModel)])) {
    const field = key as keyof ModelFields;
    compare(
      'model',
      key.replaceAll('_', ' '),
      originalModel[field] ?? null,
      editedModel[field] ?? null
    );
  }

  return changes;
}

export function experimentSaveIssue(changes: ExperimentChange[]): string | null {
  if (changes.some(({ group }) => group === 'model' || group === 'target')) {
    return 'Keep model settings and expected brew time unchanged for this experiment.';
  }

  const count = new Set(changes.map(({ group }) => group)).size;
  if (count === 0) return 'Change one brewing parameter before saving.';
  if (count > 1) return 'Keep one brewing change. Revert the others or exit experiment mode.';
  return null;
}

/** Preserve exact untouched recipe facts, including the saved simulation snapshot. */
export function experimentRecipe(
  baseline: Recipe,
  validated: Recipe,
  changes: ExperimentChange[]
): Recipe {
  const group = changes[0]?.group;

  return {
    ...baseline,
    schema_version: validated.schema_version,
    title: validated.title,
    ...(group === 'bean' ? { bean: validated.bean } : {}),
    ...(group === 'dose' ? { coffee_g: validated.coffee_g } : {}),
    ...(group === 'temperature' ? { temp_c: validated.temp_c } : {}),
    ...(group === 'water' ? { water_g: validated.water_g, pours: validated.pours } : {}),
    ...(group === 'schedule' ? { pours: validated.pours } : {}),
    equipment:
      group === 'grind'
        ? { ...baseline.equipment, grinder: validated.equipment.grinder }
        : group === 'dripper'
          ? { ...baseline.equipment, dripper: validated.equipment.dripper }
          : group === 'filter'
            ? { ...baseline.equipment, filter: validated.equipment.filter }
            : group === 'server'
              ? { ...baseline.equipment, server: validated.equipment.server ?? null }
              : baseline.equipment
  };
}
