import { EQUIPMENT_PRESETS, knownPreset } from './equipment';

export interface CatalogItem {
  model: string;
  unit?: string | null;
}

export const catalogKinds = ['grinder', 'dripper', 'filter', 'server'] as const;
export type CatalogKind = (typeof catalogKinds)[number];
export type Catalog = Record<CatalogKind, CatalogItem[]> & { beans: string[] };

/** Decode the editor's projection of the server-side catalog. */
export function parseCatalog(value: unknown): Catalog {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new TypeError('Invalid recipe catalog.');

  const raw = value as Record<string, unknown>;
  const beans = raw.beans;
  if (!Array.isArray(beans) || !beans.every((bean) => typeof bean === 'string'))
    throw new TypeError('Invalid bean catalog.');

  const catalog: Catalog = { beans, grinder: [], dripper: [], filter: [], server: [] };

  for (const kind of catalogKinds) {
    const items = raw[kind];
    if (!Array.isArray(items)) throw new TypeError(`Invalid ${kind} catalog.`);

    catalog[kind] = items.map((entry: unknown) => {
      if (!entry || typeof entry !== 'object') throw new TypeError(`Invalid ${kind} preset.`);
      const { model, unit } = entry as Record<string, unknown>;

      if (typeof model !== 'string' || (unit != null && typeof unit !== 'string'))
        throw new TypeError(`Invalid ${kind} preset.`);

      return { model, unit };
    });
  }

  return catalog;
}

export interface PickerOption {
  id: string;
  model: string;
  unit?: string;
}

function labelKey(label: string): string {
  return label.trim().normalize('NFC').toLowerCase();
}

/**
 * Built-in model IDs and canonical names define the selection boundary.
 * Distinct catalog names remain user-defined entries, not guessed aliases.
 */
export function equipmentOptions(kind: CatalogKind, items: CatalogItem[]): PickerOption[] {
  const options: PickerOption[] = [...EQUIPMENT_PRESETS[kind]];
  const seen = new Set(options.map(({ model }) => labelKey(model)));

  for (const { model, unit } of items) {
    const name = model.trim();
    const key = labelKey(name);
    if (!name || knownPreset(kind, name) || seen.has(key)) continue;

    seen.add(key);
    options.push({
      id: `catalog:${kind}:${encodeURIComponent(key)}`,
      model: name,
      ...(unit?.trim() ? { unit: unit.trim() } : {})
    });
  }

  return options;
}

export function beanOptions(beans: string[]): PickerOption[] {
  const options: PickerOption[] = [];
  const seen = new Set<string>();

  for (const bean of beans) {
    const model = bean.trim();
    const key = labelKey(model);
    if (!model || seen.has(key)) continue;

    seen.add(key);
    options.push({ id: 'bean:' + encodeURIComponent(key), model });
  }

  return options;
}
