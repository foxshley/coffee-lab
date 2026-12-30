import type {
  Equipment,
  Grinder,
  NamedEquipment,
  Pour,
  Recipe,
  SimulationSnapshot,
  WaterOverrides
} from './recipe';
import { isAgitation } from './recipe';
import { LIMITS, SCHEMA_VERSION, exactMassTotal, quantity, validateSchedule } from './validation';
import { WATER_MODEL_VERSION, simulationSnapshot } from './water-model';

type WireObject = Record<string, unknown>;
type QuantityName = keyof typeof LIMITS;

function invalid(field: string, message: string): never {
  throw new TypeError(`Invalid recipe field "${field}": ${message}.`);
}

function object(value: unknown, field: string): WireObject {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    invalid(field, 'expected an object');
  }

  // JSON object values are inspected before the typed recipe is constructed.
  return value as WireObject;
}

function requiredText(value: unknown, field: string, limit: number): string {
  if (typeof value !== 'string' || !value.trim()) {
    invalid(field, 'expected nonempty text');
  }

  enforceTextLength(value, field, limit);

  return value;
}

function optionalText(value: unknown, field: string, limit: number): string | null | undefined {
  if (value == null) return value;
  if (typeof value !== 'string') invalid(field, 'expected text or null');

  enforceTextLength(value, field, limit);

  return value;
}

function enforceTextLength(value: string, field: string, limit: number) {
  // Ecto counts graphemes, not UTF-16 code units. On older browsers let the
  // server's existing validation own the length check rather than reject emoji.
  if (typeof Intl.Segmenter !== 'function') return;

  const segments = new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(value);
  if ([...segments].length > limit) invalid(field, `expected at most ${limit} characters`);
}

function integer(value: unknown, field: string, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    invalid(field, `expected an integer from ${min} to ${max}`);
  }

  return value;
}

function decimal(value: unknown, quantityName: QuantityName, field: string = quantityName): number {
  let number: number;

  if (typeof value === 'number') {
    number = value;
  } else if (
    typeof value === 'string' &&
    /^[+-]?\d+(?:\.\d+)?$/.test(value) &&
    value.length <= 24 &&
    value.trim() === value
  ) {
    // The external contract also accepts compact decimal strings. Reject
    // excess significant fractional digits before converting to a JS number.
    const fractional = value.split('.')[1] ?? '';
    if (fractional.replace(/0+$/, '').length > 6) invalid(field, 'too many decimal places');

    number = Number(value);
  } else {
    invalid(field, 'expected a decimal number');
  }

  try {
    quantity(number, quantityName);
  } catch {
    const [min, max] = LIMITS[quantityName];
    invalid(field, `expected a decimal from ${min} to ${max} with at most six decimal places`);
  }

  return number;
}

function optionalDecimal(
  value: unknown,
  quantityName: QuantityName,
  field: string
): number | null | undefined {
  return value == null ? value : decimal(value, quantityName, field);
}

function decodeNamedEquipment(value: unknown, field: string): NamedEquipment {
  const item = object(value, field);

  return { ...item, model: requiredText(item.model, `${field}.model`, 120) };
}

function optionalEquipment(value: unknown, field: string): NamedEquipment | null | undefined {
  return value == null ? value : decodeNamedEquipment(value, field);
}

function decodeGrinder(value: unknown): Grinder | null | undefined {
  if (value == null) return value;

  const field = 'equipment.grinder';
  const grinder = object(value, field);
  const setting = optionalDecimal(grinder.setting, 'grind_setting', `${field}.setting`);
  const unit = optionalText(grinder.unit, `${field}.unit`, 40);

  if ((setting == null) !== (unit == null)) {
    invalid(field, 'setting and unit must be recorded together');
  }

  return {
    ...grinder,
    model: requiredText(grinder.model, `${field}.model`, 120),
    ...('setting' in grinder ? { setting } : {}),
    ...('unit' in grinder ? { unit } : {})
  };
}

function decodeEquipment(value: unknown): Equipment {
  const equipment = object(value, 'equipment');

  return {
    ...equipment,
    dripper: decodeNamedEquipment(equipment.dripper, 'equipment.dripper'),
    ...('grinder' in equipment ? { grinder: decodeGrinder(equipment.grinder) } : {}),
    ...('filter' in equipment
      ? { filter: optionalEquipment(equipment.filter, 'equipment.filter') }
      : {}),
    ...('server' in equipment
      ? { server: optionalEquipment(equipment.server, 'equipment.server') }
      : {})
  };
}

function decodePour(value: unknown, index: number): Pour {
  const field = `pours[${index}]`;
  const pour = object(value, field);
  const agitation = pour.agitation;

  if (agitation != null && !isAgitation(agitation)) {
    invalid(`${field}.agitation`, 'unsupported agitation');
  }

  return {
    ...pour,
    start_s: decimal(pour.start_s, 'start_s', `${field}.start_s`),
    grams: decimal(pour.grams, 'grams', `${field}.grams`),
    ...('duration_s' in pour
      ? { duration_s: optionalDecimal(pour.duration_s, 'duration_s', `${field}.duration_s`) }
      : {}),
    ...('rate_g_s' in pour
      ? { rate_g_s: optionalDecimal(pour.rate_g_s, 'rate_g_s', `${field}.rate_g_s`) }
      : {}),
    ...('agitation' in pour ? { agitation } : {})
  };
}

function decodeDrawdown(value: unknown): Recipe['target_drawdown_s'] {
  if (value == null) return value;

  const field = 'target_drawdown_s';
  const target = object(value, field);
  const min = integer(target.min, `${field}.min`, 0, 3600);
  const max = integer(target.max, `${field}.max`, 0, 3600);

  if (min > max) invalid(field, 'expected ascending bounds');

  return { ...target, min, max };
}

function decodeSnapshot(value: unknown): SimulationSnapshot | null | undefined {
  if (value == null) return value;

  const field = 'simulation_snapshot';
  const snapshot = object(value, field);
  if (snapshot.version !== WATER_MODEL_VERSION || Object.keys(snapshot).length !== 2) {
    invalid(field, 'unsupported water-model version or snapshot structure');
  }

  const overrides = object(snapshot.overrides, `${field}.overrides`);

  // Validate numbers before narrowing the dynamic keys; simulationSnapshot
  // checks the supported parameter names and bounds from the shared model.
  for (const setting of Object.values(overrides)) {
    if (typeof setting !== 'number' || !Number.isFinite(setting)) {
      invalid(`${field}.overrides`, 'expected bounded numeric values');
    }
  }

  return simulationSnapshot(overrides as WaterOverrides);
}

/**
 * Decode a server recipe or a versioned reference at the browser boundary.
 * Keep optional metadata and unknown extension fields intact for editor round
 * trips. Known values must satisfy the saved-recipe contract; assumed timing
 * remains unknown until simulation. Phoenix still validates every save.
 */
export function parseRecipe(value: unknown): Recipe {
  const wire = object(value, 'recipe');
  const slug = requiredText(wire.recipe_slug, 'recipe_slug', 80);

  if (slug.trim() !== slug || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) {
    invalid('recipe_slug', 'expected a lowercase slug');
  }

  if (wire.schema_version !== undefined && wire.schema_version !== SCHEMA_VERSION) {
    invalid('schema_version', 'unsupported recipe schema');
  }

  if (!Array.isArray(wire.pours) || !wire.pours.length || wire.pours.length > 30) {
    invalid('pours', 'expected one to thirty pours');
  }

  const water = decimal(wire.water_g, 'water_g');
  const pours = wire.pours.map(decodePour);

  validateSchedule(pours);
  if (!exactMassTotal(pours, water))
    invalid('pours', 'water target does not match total poured grams');

  return {
    ...wire,
    recipe_slug: slug,
    revision: integer(wire.revision, 'revision', 1, 2_147_483_647),
    ...(wire.schema_version === SCHEMA_VERSION ? { schema_version: SCHEMA_VERSION } : {}),
    title: requiredText(wire.title, 'title', 120),
    coffee_g: decimal(wire.coffee_g, 'coffee_g'),
    water_g: water,
    temp_c: decimal(wire.temp_c, 'temp_c'),
    equipment: decodeEquipment(wire.equipment),
    pours,
    ...('bean' in wire ? { bean: optionalText(wire.bean, 'bean', 120) } : {}),
    ...('target_drawdown_s' in wire
      ? { target_drawdown_s: decodeDrawdown(wire.target_drawdown_s) }
      : {}),
    ...('simulation_snapshot' in wire
      ? { simulation_snapshot: decodeSnapshot(wire.simulation_snapshot) }
      : {})
  };
}
