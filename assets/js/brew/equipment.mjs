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

const key = (name) =>
  typeof name === 'string'
    ? name
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]/g, '')
    : '';
const item = (table, name) => Object.keys(table).find((label) => key(label) === key(name));
/** Shared family selection for hydraulic assumptions and rendered geometry. */
export function resolveDripperId(name) {
  const family = key(name);
  if (family.includes('ud71')) return 'ud71';
  if (family.includes('v60')) return 'v60';
  if (family.includes('origami')) return 'origami';
  if (family.includes('crystaleye')) return 'crystalEye';
  if (family.includes('deep27')) return 'deep27';
  return null;
}

export const EQUIPMENT_PRESETS = Object.freeze({
  grinder: Object.freeze([{ model: 'Timemore S5 Pro', unit: 'S5 Pro dial' }]),
  dripper: Object.freeze(Object.values(drippers).map(({ model }) => ({ model }))),
  filter: Object.freeze(Object.keys(filters).map((model) => ({ model }))),
  server: Object.freeze(
    ['Glass carafe', 'Glass beaker', 'Ceramic server'].map((model) => ({ model }))
  )
});

export function equipmentAssumptions(equipment) {
  const dripper = drippers[resolveDripperId(equipment?.dripper?.model)];
  const filter = item(filters, equipment?.filter?.model);

  return {
    dripper: dripper?.model ?? null,
    filter: filter ?? null,
    areaCm2: dripper?.areaCm2 ?? 30,
    outletFactor: dripper?.outletFactor ?? 1,
    filterFactor: filters[filter]?.factor ?? 1
  };
}

export function recommendedFilters(name) {
  const pattern = drippers[resolveDripperId(name)]?.filterPattern;
  if (!pattern) return [];
  return Object.keys(filters).filter(
    (model) =>
      filters[model].pattern === pattern ||
      (pattern === 'either' && filters[model].pattern !== 'deep')
  );
}
