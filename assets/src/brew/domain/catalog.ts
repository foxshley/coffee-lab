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
