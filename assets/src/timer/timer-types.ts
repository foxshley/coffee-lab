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

export { SCALAR_MEASUREMENTS as MEASUREMENTS } from './observation';
import type { Observation, ObservationDetails, ScalarMeasurement } from './observation';

export type Measurement = ScalarMeasurement;
export type Measurements = Record<Measurement, string>;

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
  recovery?: import('./pending-brew-storage').PendingBrewRecovery;
}

export interface TimerView {
  elapsed: string;
  cue: string;
  activeStep: number;
  toggleLabel: 'Start' | 'Pause' | 'Resume';
  canToggle: boolean;
  canFinish: boolean;
  canMarkMeasurement: boolean;
  canReset: boolean;
  resetLabel: 'Reset' | 'New brew';
  logVisible: boolean;
  measurementsLocked: boolean;
  canSubmit: boolean;
  saveLabel: 'Save brew log' | 'Retry same log';
  measurements: Readonly<Measurements>;
  details: Readonly<ObservationDetails>;
  advancedError: boolean;
  status: string;
}
