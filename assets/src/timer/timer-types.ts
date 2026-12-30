export interface TimerPour {
  start_s: number;
  grams: number;
  agitation?: string | null;
}

export interface TimerRecipe {
  recipe_slug: string;
  revision: number;
  coffee_g: number;
  pours: readonly TimerPour[];
}

export interface TimerStep extends TimerPour {
  cumulative_water: string;
}

export const MEASUREMENTS = [
  'actual_dose_g',
  'beverage_g',
  'tds_percent',
  'rating',
  'tasting_notes'
] as const;

export type Measurement = (typeof MEASUREMENTS)[number];
export type Measurements = Record<Measurement, string>;

export interface Observation {
  started_at: string;
  elapsed_seconds: number;
  actual_dose_g: string | null;
  beverage_g: string | null;
  tds_percent: string | null;
  rating: string | null;
  tasting_notes: string | null;
}

export type BrewLogPayload = Readonly<Observation & { request_id: string }>;

export interface SavedReply {
  ok: true;
  extraction_yield: string | number | null;
}

export interface SaveFailure {
  ok: false;
  rejected?: boolean;
  message?: string;
}

export type SaveReply = SavedReply | SaveFailure;

export interface Attempt {
  payload: BrewLogPayload;
  confirmed?: SavedReply;
}

export interface TimerEnvironment {
  monotonicNow(): number;
  wallClockNow(): string;
  requestId(): string;
  storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
  after(callback: () => void, delayMs: number): () => void;
}

export interface TimerOptions {
  recipe: TimerRecipe;
  canSave: boolean;
  send(payload: BrewLogPayload): Promise<unknown>;
  environment: TimerEnvironment;
}

export interface TimerView {
  elapsed: string;
  cue: string;
  activeStep: number;
  toggleLabel: 'Start' | 'Pause' | 'Resume';
  canToggle: boolean;
  canFinish: boolean;
  canReset: boolean;
  logVisible: boolean;
  measurementsLocked: boolean;
  canSubmit: boolean;
  saveLabel: 'Save brew log' | 'Retry same log';
  measurements: Readonly<Measurements>;
  status: string;
}
