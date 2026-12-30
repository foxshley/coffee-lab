import type { Equipment } from './recipe';

/*
 * Named equipment offers usable starting points, not claims about actual
 * dripper dimensions, filter permeability or hardware ownership.
 */
const drippers = Object.freeze({
  ud71: { model: 'UD71', areaCm2: 30, outletFactor: 1, filterPattern: 'wave' },
  v60: { model: 'Hario V60', areaCm2: 36, outletFactor: 0.8, filterPattern: 'cone' },
  origami: { model: 'Origami ReWork', areaCm2: 35, outletFactor: 0.85, filterPattern: 'either' },
  crystalEye: {
    model: 'Timemore Crystal Eye',
    areaCm2: 34,
    outletFactor: 0.95,
    filterPattern: 'cone'
  },
  deep27: { model: 'CAFEC Deep 27', areaCm2: 22, outletFactor: 1.1, filterPattern: 'deep' }
});

const filters = Object.freeze({
  'Wave 155 paper': { factor: 1, pattern: 'wave' },
  'Hario V60 paper': { factor: 1, pattern: 'cone' },
  'CAFEC T-90': { factor: 0.9, pattern: 'cone' },
  'CAFEC T-92': { factor: 1.15, pattern: 'cone' },
  'CAFEC Deep 27 paper': { factor: 1.05, pattern: 'deep' }
});

const key = (name: unknown) =>
  typeof name === 'string'
    ? name
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]/g, '')
    : '';

type DripperId = keyof typeof drippers;
type FilterName = keyof typeof filters;

function item<T extends object>(table: T, name: unknown): keyof T | undefined {
  return (Object.keys(table) as (keyof T)[]).find((label) => key(label) === key(name));
}

/** Shared family selection for hydraulic assumptions and rendered geometry. */
export function resolveDripperId(name: unknown): DripperId | null {
  const family = key(name);
  if (family.includes('ud71')) return 'ud71';
  if (family.includes('v60')) return 'v60';
  if (family.includes('origami')) return 'origami';
  if (family.includes('crystaleye')) return 'crystalEye';
  if (family.includes('deep27')) return 'deep27';
  return null;
}

export interface EquipmentPreset {
  model: string;
  unit?: string | null;
}

export const EQUIPMENT_PRESETS: Readonly<
  Record<'grinder' | 'dripper' | 'filter' | 'server', readonly EquipmentPreset[]>
> = Object.freeze({
  grinder: Object.freeze([{ model: 'Timemore S5 Pro', unit: 'S5 Pro dial' }]),
  dripper: Object.freeze(Object.values(drippers).map(({ model }) => ({ model }))),
  filter: Object.freeze(Object.keys(filters).map((model) => ({ model }))),
  server: Object.freeze(
    ['Glass carafe', 'Glass beaker', 'Ceramic server'].map((model) => ({ model }))
  )
});

export function equipmentAssumptions(equipment?: Equipment | null) {
  const id = resolveDripperId(equipment?.dripper?.model);
  const dripper = id === null ? undefined : drippers[id];
  const filter = item(filters, equipment?.filter?.model);

  return {
    dripper: dripper?.model ?? null,
    filter: filter ?? null,
    areaCm2: dripper?.areaCm2 ?? 30,
    outletFactor: dripper?.outletFactor ?? 1,
    filterFactor: filter === undefined ? 1 : filters[filter].factor
  };
}

export function recommendedFilters(name: unknown): string[] {
  const id = resolveDripperId(name);
  const pattern = id === null ? undefined : drippers[id].filterPattern;
  if (!pattern) return [];
  return (Object.keys(filters) as FilterName[]).filter(
    (model) =>
      filters[model].pattern === pattern ||
      (pattern === 'either' && filters[model].pattern !== 'deep')
  );
}
