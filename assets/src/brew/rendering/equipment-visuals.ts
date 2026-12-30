import { resolveDripperId } from '../domain/equipment';
import type { RenderEquipment } from './types';

type DripperId = 'ud71' | 'v60' | 'origami' | 'crystalEye' | 'deep27';
export type VesselMaterial = 'clear' | 'smoke' | 'glazed' | 'matte';
export type Contour = readonly (readonly [height: number, radius: number])[];

export interface DripperProfile {
  id: DripperId | 'generic';
  material: VesselMaterial;
  floorY: number;
  rimY: number;
  drainY: number;
  outlets: number;
  outletRadius: number;
  thickness: number;
  baseRadius: number;
  pleats: number;
  contour: Contour;
  handle?: boolean;
  flutes?: number;
}

export interface ServerProfile {
  id: 'carafe' | 'beaker' | 'ceramic';
  material: VesselMaterial;
  capacityMl: number;
  bottomY: number;
  fullY: number;
  handle: boolean;
  spout: boolean;
  markings?: boolean;
  contour: Contour;
}

export interface VisualProfile {
  dripper: DripperProfile;
  server: ServerProfile;
  pleats: number;
}

interface FillInput {
  coffeeG: number;
  retainedFraction?: number;
  bloom?: number;
  pooledG?: number;
  surfaceClearG?: number;
}

const freeze = Object.freeze;
const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

// Scene-space geometry is illustrative, not a manufacturer's measured dimensions.
const DRIPPERS: Record<DripperId, DripperProfile> = {
  ud71: {
    id: 'ud71',
    material: 'clear',
    floorY: 1.78,
    rimY: 2.98,
    drainY: 1.63,
    outlets: 3,
    outletRadius: 0.15,
    thickness: 0.048,
    baseRadius: 0.85,
    pleats: 20,
    contour: [
      [1.78, 0.43],
      [1.83, 0.5],
      [2.1, 0.62],
      [2.5, 0.78],
      [2.96, 1.04],
      [2.98, 1.05]
    ]
  },
  v60: {
    id: 'v60',
    material: 'glazed',
    floorY: 1.65,
    rimY: 3.1,
    drainY: 1.55,
    outlets: 1,
    outletRadius: 0,
    thickness: 0.067,
    baseRadius: 0.91,
    handle: true,
    pleats: 0,
    contour: [
      [1.65, 0.16],
      [1.71, 0.185],
      [2.08, 0.418],
      [2.65, 0.762],
      [3.1, 1.04]
    ]
  },
  origami: {
    id: 'origami',
    material: 'matte',
    floorY: 1.65,
    rimY: 3.07,
    drainY: 1.55,
    outlets: 1,
    outletRadius: 0,
    thickness: 0.07,
    baseRadius: 0.83,
    flutes: 20,
    pleats: 20,
    contour: [
      [1.65, 0.18],
      [1.77, 0.26],
      [2.26, 0.57],
      [3.07, 1.13]
    ]
  },
  crystalEye: {
    id: 'crystalEye',
    material: 'clear',
    floorY: 1.65,
    rimY: 2.98,
    drainY: 1.55,
    outlets: 1,
    outletRadius: 0,
    thickness: 0.09,
    baseRadius: 0.86,
    flutes: 12,
    pleats: 0,
    contour: [
      [1.65, 0.19],
      [1.76, 0.27],
      [2.23, 0.61],
      [2.73, 0.95],
      [2.98, 1.1]
    ]
  },
  deep27: {
    id: 'deep27',
    material: 'smoke',
    floorY: 1.65,
    rimY: 3.2,
    drainY: 1.55,
    outlets: 1,
    outletRadius: 0,
    thickness: 0.062,
    baseRadius: 0.78,
    flutes: 12,
    pleats: 0,
    contour: [
      [1.65, 0.13],
      [1.82, 0.18],
      [2.47, 0.45],
      [3.2, 0.8]
    ]
  }
};

const SERVERS: Record<string, ServerProfile> = {
  carafe: {
    id: 'carafe',
    material: 'clear',
    capacityMl: 360,
    bottomY: 0.16,
    fullY: 1.39,
    handle: true,
    spout: true,
    contour: [
      [0.16, 0.61],
      [0.185, 0.67],
      [0.22, 0.73],
      [0.27, 0.78],
      [0.33, 0.82],
      [0.42, 0.85],
      [0.53, 0.86],
      [0.65, 0.85],
      [0.77, 0.82],
      [0.89, 0.77],
      [1.0, 0.71],
      [1.12, 0.63],
      [1.23, 0.54],
      [1.32, 0.49],
      [1.39, 0.49],
      [1.44, 0.52],
      [1.48, 0.55]
    ]
  },
  beaker: {
    id: 'beaker',
    material: 'clear',
    capacityMl: 270,
    bottomY: 0.14,
    fullY: 1.39,
    handle: false,
    spout: true,
    markings: true,
    contour: [
      [0.14, 0.54],
      [0.2, 0.61],
      [0.37, 0.62],
      [1.27, 0.65],
      [1.4, 0.66],
      [1.48, 0.67]
    ]
  },
  ceramic: {
    id: 'ceramic',
    material: 'glazed',
    capacityMl: 300,
    bottomY: 0.18,
    fullY: 1.39,
    handle: true,
    spout: true,
    contour: [
      [0.18, 0.52],
      [0.23, 0.62],
      [0.37, 0.73],
      [0.63, 0.79],
      [0.87, 0.77],
      [1.12, 0.7],
      [1.35, 0.58],
      [1.48, 0.6]
    ]
  }
};

for (const profile of [...Object.values(DRIPPERS), ...Object.values(SERVERS)]) {
  profile.contour.forEach(freeze);
  freeze(profile.contour);
  freeze(profile);
}

const GENERIC_DRIPPER: DripperProfile = freeze({ ...DRIPPERS.ud71, id: 'generic' });

const normalized = (value: unknown) =>
  typeof value === 'string' ? value.toLowerCase().replace(/[^a-z0-9]/g, '') : '';
export function visualEquipment(equipment: RenderEquipment | null = {}): VisualProfile {
  const name = equipment?.dripper?.model;
  const id = resolveDripperId(name);
  const dripper =
    (id !== null ? DRIPPERS[id] : undefined) ??
    (normalized(name) ? GENERIC_DRIPPER : DRIPPERS.ud71);
  const collector = normalized(equipment?.server?.model);
  const server = collector.includes('beaker')
    ? SERVERS.beaker
    : collector.includes('ceramic')
      ? SERVERS.ceramic
      : SERVERS.carafe;
  const filter = normalized(equipment?.filter?.model);
  const pleats = /wave|kalita|155|185|flatbottom/.test(filter)
    ? 20
    : /cone|cafec|hario|v60|deep27/.test(filter)
      ? 0
      : dripper.pleats;

  return { dripper, server, pleats };
}

export function radiusAt(contour: Contour, height: number) {
  if (height <= contour[0][0]) return contour[0][1];
  for (let i = 1; i < contour.length; i++) {
    const [y1, r1] = contour[i];

    if (height <= y1) {
      const [y0, r0] = contour[i - 1];
      return r0 + (r1 - r0) * ((height - y0) / (y1 - y0));
    }
  }

  return contour[contour.length - 1][1];
}

function frustumVolume(height: number, r0: number, r1: number) {
  return (Math.PI * height * (r0 * r0 + r0 * r1 + r1 * r1)) / 3;
}

/** Revolve the piecewise-linear profile around its vertical axis. */
export function volumeBetween(contour: Contour, low: number, high: number, inset = 0) {
  if (high <= low) return 0;
  let y0 = low;
  let r0 = Math.max(0, radiusAt(contour, low) - inset);
  let sum = 0;

  for (const [y1, r] of contour) {
    if (y1 <= low || y1 >= high) continue;
    const r1 = Math.max(0, r - inset);
    sum += frustumVolume(y1 - y0, r0, r1);
    y0 = y1;
    r0 = r1;
  }

  return sum + frustumVolume(high - y0, r0, Math.max(0, radiusAt(contour, high) - inset));
}

/** Invert normalized vessel volume, rather than scaling its radius with fill. */
export function levelForVolume(
  contour: Contour,
  bottom: number,
  ceiling: number,
  volume: number,
  inset = 0
) {
  if (!Number.isFinite(volume) || volume <= 0) return bottom;
  if (volume >= volumeBetween(contour, bottom, ceiling, inset)) return ceiling;
  let lo = bottom,
    hi = ceiling;

  for (let step = 0; step < 17; step++) {
    const mid = (lo + hi) / 2;
    if (volumeBetween(contour, bottom, mid, inset) < volume) lo = mid;
    else hi = mid;
  }

  return (lo + hi) / 2;
}

export function serverLiquidLevel(profile: ServerProfile, drainedG: number) {
  const fraction = clamp(Number.isFinite(drainedG) ? drainedG / profile.capacityMl : 0, 0, 1);
  const volume = volumeBetween(profile.contour, profile.bottomY, profile.fullY);
  // Coffee density is approximated as 1 g/mL for display only.
  return levelForVolume(profile.contour, profile.bottomY, profile.fullY, volume * fraction);
}

// A plausible scene scale across vessels, not a fit to manufacturer dimensions
// or a change to the hydraulic model. Water is approximately 1 g/mL here.
export const SCENE_UNIT_METERS = 0.05;
const MILLILITERS_PER_SCENE_VOLUME = SCENE_UNIT_METERS ** 3 * 1_000_000;
const LOOSE_BED_DENSITY_G_PER_ML = 0.34;
// Leave room between the deepest wall relief, paper and the rendered contents.
export const FILTER_WALL_INSET = 0.045;
export const MAX_FILTER_FOLD_DEPTH = 0.049;

export function dripperFillLevels(
  { dripper, pleats }: VisualProfile,
  { coffeeG, retainedFraction = 0, bloom = 0, pooledG = 0, surfaceClearG = 0.25 }: FillInput
) {
  const inset = FILTER_WALL_INSET + (pleats ? MAX_FILTER_FOLD_DEPTH : 0) + 0.008;
  const floorY = dripper.floorY + 0.018;
  const ceiling = dripper.rimY - 0.12;
  const expansion = 1 + 0.15 * retainedFraction + 0.12 * bloom;
  const bedVolume =
    (clamp(coffeeG, 0.1, 120) * expansion) /
    (LOOSE_BED_DENSITY_G_PER_ML * MILLILITERS_PER_SCENE_VOLUME);
  const bedCeiling = ceiling - 0.12;
  const bedY = levelForVolume(dripper.contour, floorY, bedCeiling, bedVolume, inset);
  const bedCapacity = volumeBetween(dripper.contour, floorY, bedCeiling, inset);
  const poolCapacity = volumeBetween(dripper.contour, bedY, ceiling, inset);
  const wet = pooledG > surfaceClearG;
  const surfaceY = wet
    ? levelForVolume(dripper.contour, bedY, ceiling, pooledG / MILLILITERS_PER_SCENE_VOLUME, inset)
    : bedY;

  return {
    floorY,
    bedY,
    surfaceY,
    bedRadius: radiusAt(dripper.contour, bedY) - inset,
    surfaceRadius: radiusAt(dripper.contour, surfaceY) - inset,
    inset,
    wet,
    displayCapped:
      coffeeG > 120 ||
      bedVolume > bedCapacity ||
      pooledG / MILLILITERS_PER_SCENE_VOLUME > poolCapacity
  };
}
