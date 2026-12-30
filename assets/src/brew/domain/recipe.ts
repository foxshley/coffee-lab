import type model from '../../../../priv/recipes/water-model-v2.json';

export const AGITATIONS = ['none', 'minimal', 'swirl', 'stir'] as const;
export type Agitation = (typeof AGITATIONS)[number];

export function isAgitation(value: unknown): value is Agitation {
  return AGITATIONS.some((agitation) => agitation === value);
}

export interface Pour {
  start_s: number;
  grams: number;
  duration_s?: number | null;
  rate_g_s?: number | null;
  agitation?: Agitation | null;
}

export interface NamedEquipment {
  model: string;
}

export interface Grinder extends NamedEquipment {
  setting?: number | null;
  unit?: string | null;
}

export interface Equipment {
  dripper: NamedEquipment;
  grinder?: Grinder | null;
  filter?: NamedEquipment | null;
  server?: NamedEquipment | null;
}

export type WaterParameter = keyof typeof model.parameters;
export type WaterOverrides = Partial<Record<WaterParameter, number>>;
export type WaterParameters = Record<WaterParameter, number>;

export interface SimulationSnapshot {
  version: string;
  overrides: WaterOverrides;
}

/** Identical field names to the versioned recipe contract served by Phoenix. */
export interface RecipeData {
  title: string;
  bean?: string | null;
  coffee_g: number;
  water_g: number;
  temp_c: number;
  equipment: Equipment;
  pours: Pour[];
  target_drawdown_s?: { min: number; max: number } | null;
  simulation_snapshot?: SimulationSnapshot | null;
}

export type RecipeDraft = RecipeData;

export interface Recipe extends RecipeData {
  recipe_slug: string;
  revision: number;
  schema_version?: 1;
}

/** The water solver also accepts measurements and fixtures without recipe metadata. */
export interface SimulationRecipe {
  coffee_g: number;
  water_g: number;
  temp_c?: number | null;
  equipment?: Equipment | null;
  pours: readonly Pour[];
}
