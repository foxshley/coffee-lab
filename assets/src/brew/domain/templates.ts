import type { Pour, RecipeData } from './recipe';
import { DEFAULT_WATER_PARAMETERS } from '../simulation/physics';

const MICROGRAMS_PER_GRAM = 1_000_000;

// Each recipe is an editable starting point, not an observed brew or a
// calibrated recommendation. Start times and masses are a planned schedule.
interface RecipeStarter {
  title: string;
  dripper: string;
  dose: number;
  water: number;
  temp: number;
  steps: readonly [number, number][];
}

const RECIPE_STARTERS: Readonly<Record<string, RecipeStarter>> = Object.freeze({
  'deep27-small': {
    title: 'Deep 27 Small Cup',
    dripper: 'CAFEC Deep 27',
    dose: 8,
    water: 120,
    temp: 90,
    steps: [
      [0, 24],
      [30, 36],
      [60, 60]
    ]
  },
  'ud71-balanced': {
    title: 'UD71 Balanced',
    dripper: 'UD71',
    dose: 10,
    water: 160,
    temp: 88,
    steps: [
      [0, 30],
      [35, 65],
      [70, 65]
    ]
  },
  'v60-daily': {
    title: 'V60 Daily',
    dripper: 'Hario V60',
    dose: 15,
    water: 250,
    temp: 92,
    steps: [
      [0, 45],
      [40, 100],
      [80, 105]
    ]
  },
  'origami-four-pour': {
    title: 'Origami Four Pour',
    dripper: 'Origami ReWork',
    dose: 15,
    water: 240,
    temp: 90,
    steps: [
      [0, 40],
      [40, 70],
      [75, 65],
      [110, 65]
    ]
  },
  'crystal-eye-two-cups': {
    title: 'Crystal Eye Two Cups',
    dripper: 'Timemore Crystal Eye',
    dose: 20,
    water: 320,
    temp: 92,
    steps: [
      [0, 60],
      [45, 90],
      [85, 85],
      [125, 85]
    ]
  },
  'v60-batch': {
    title: 'V60 Larger Batch',
    dripper: 'Hario V60',
    dose: 25,
    water: 400,
    temp: 91,
    steps: [
      [0, 75],
      [45, 85],
      [80, 80],
      [115, 80],
      [150, 80]
    ]
  }
});

export const FULL_RECIPE_TEMPLATES: readonly [string, string][] = Object.freeze([
  ...Object.entries(RECIPE_STARTERS).map(([key, r]): [string, string] => [
    key,
    `${r.title} · ${r.dose} g / ${r.water} g`
  ])
]);
export const POUR_TEMPLATES: readonly [string, string][] = Object.freeze([
  ['single-pour', 'Single pour'],
  ['bloom-two-pours', 'Bloom + two pours']
]);

/** Return a fresh editable draft, without a saved recipe ID or measured results. */
export function recipeTemplate(key: string): RecipeData | null {
  if (!Object.hasOwn(RECIPE_STARTERS, key)) return null;
  const r = RECIPE_STARTERS[key];

  return {
    title: r.title,
    bean: null,
    target_drawdown_s: null,
    coffee_g: r.dose,
    water_g: r.water,
    temp_c: r.temp,
    equipment: {
      dripper: { model: r.dripper },
      grinder: { model: 'Timemore S5 Pro', setting: null, unit: null },
      filter: null
    },
    pours: r.steps.map(([start_s, grams]) => ({
      start_s,
      grams,
      duration_s: null,
      rate_g_s: null,
      agitation: null
    }))
  };
}

/** Schedules are editable starting points; unspecified timing is never fabricated. */
export function templateSchedule(key: string, waterG: number): Pour[] {
  if (!Number.isFinite(waterG) || waterG < 1 || waterG > 5000) {
    throw new RangeError('Enter a water amount from 1 to 5,000 g first.');
  }

  const step = (start_s: number, grams: number): Pour => ({
    start_s,
    grams,
    duration_s: null,
    rate_g_s: null,
    agitation: null
  });

  switch (key) {
    case 'single-pour':
      return [step(0, waterG)];
    case 'bloom-two-pours': {
      const totalUnits = Math.round(waterG * MICROGRAMS_PER_GRAM);
      if (totalUnits / MICROGRAMS_PER_GRAM !== waterG) {
        throw new RangeError(
          'The split template supports water amounts with up to six decimal places.'
        );
      }
      // Subtract integer units rather than floats so saved Decimal grams also sum exactly.
      const bloomUnits = Math.round(totalUnits / 5);
      const middleUnits = Math.round((2 * totalUnits) / 5);
      const bloom = bloomUnits / MICROGRAMS_PER_GRAM;
      const middle = middleUnits / MICROGRAMS_PER_GRAM;
      const last = (totalUnits - bloomUnits - middleUnits) / MICROGRAMS_PER_GRAM;
      const pace = DEFAULT_WATER_PARAMETERS.assumed_pour_rate_g_s;
      const gap = (grams: number) => Math.max(30, Math.ceil(grams / pace) + 1);

      return [step(0, bloom), step(gap(bloom), middle), step(gap(bloom) + gap(middle), last)];
    }
    default:
      throw new RangeError('Unknown schedule template.');
  }
}

/** Apportion an explicitly requested total while preserving relative pour weights.
 * Use integer micrograms so decimal recipe validation is exact. Timing is not edited.
 */
export function scalePourAmounts(pours: readonly Pick<Pour, 'grams'>[], waterG: number): number[] {
  if (!Number.isFinite(waterG) || waterG < 1 || waterG > 5000 || !pours.length) {
    throw new RangeError('Enter a valid water target and pour amounts first.');
  }

  const units = (grams: number) => {
    const amount = Math.round(grams * MICROGRAMS_PER_GRAM);
    if (!Number.isFinite(grams) || grams < 0.01 || amount / MICROGRAMS_PER_GRAM !== grams) {
      throw new RangeError('Scaling requires valid pour amounts with at most six decimal places.');
    }
    return BigInt(amount);
  };
  const target = units(waterG);
  const weights = pours.map((pour) => units(pour.grams));
  const sum = weights.reduce((a, b) => a + b, 0n);
  const allocations = weights.map((weight, index) => ({
    index,
    amount: (target * weight) / sum,
    remainder: (target * weight) % sum
  }));
  let remaining = target - allocations.reduce((a, item) => a + item.amount, 0n);
  const ranked = [...allocations].sort((a, b) =>
    a.remainder === b.remainder ? a.index - b.index : a.remainder > b.remainder ? -1 : 1
  );
  for (let i = 0; remaining > 0n; i++, remaining--) ranked[i].amount++;
  if (allocations.some((item) => item.amount < 10_000n)) {
    throw new RangeError('A scaled pour would be too small (minimum 0.01 g). Edit pours manually.');
  }
  return allocations.map((item) => Number(item.amount) / MICROGRAMS_PER_GRAM);
}
