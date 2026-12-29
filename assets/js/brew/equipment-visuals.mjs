/**
 * Scene-space equipment geometry, not measured manufacturer dimensions or
 * hydraulic parameters. Names identify visual families, not particular SKUs.
 */
import { resolveDripperId } from './equipment.mjs';

const freeze = Object.freeze;
const clamp = (v, min, max) => Math.min(max, Math.max(min, v));

const DRIPPERS = {
  ud71: {
    id: 'ud71', material: 'clear', floorY: 1.78, rimY: 2.98, drainY: 1.63, outlets: 3,
    outletRadius: .15, thickness: .048, baseRadius: .85, pleats: 20,
    contour: [[1.78, .43], [1.83, .50], [2.10, .62], [2.50, .78], [2.96, 1.04], [2.98, 1.05]]
  },
  v60: {
    id: 'v60', material: 'glazed', floorY: 1.65, rimY: 3.10, drainY: 1.55, outlets: 1,
    outletRadius: 0, thickness: .067, baseRadius: .91, handle: true, pleats: 0,
    contour: [[1.65, .16], [1.72, .205], [2.30, .56], [3.07, 1.11], [3.10, 1.11]]
  },
  origami: {
    id: 'origami', material: 'matte', floorY: 1.65, rimY: 3.07, drainY: 1.55, outlets: 1,
    outletRadius: 0, thickness: .07, baseRadius: .83, flutes: 20, pleats: 20,
    contour: [[1.65, .18], [1.77, .26], [2.26, .57], [3.07, 1.13]]
  },
  crystalEye: {
    id: 'crystalEye', material: 'clear', floorY: 1.65, rimY: 2.98, drainY: 1.55, outlets: 1,
    outletRadius: 0, thickness: .09, baseRadius: .86, flutes: 12, pleats: 0,
    contour: [[1.65, .19], [1.76, .27], [2.23, .61], [2.73, .95], [2.98, 1.10]]
  },
  deep27: {
    id: 'deep27', material: 'smoke', floorY: 1.65, rimY: 3.20, drainY: 1.55, outlets: 1,
    outletRadius: 0, thickness: .062, baseRadius: .78, flutes: 12, pleats: 0,
    contour: [[1.65, .13], [1.82, .18], [2.47, .45], [3.20, .80]]
  }
};

const SERVERS = {
  carafe: {
    id: 'carafe', material: 'clear', capacityMl: 360, bottomY: .16, fullY: 1.39,
    handle: true, spout: true,
    contour: [[.16,.61],[.185,.67],[.22,.73],[.27,.78],[.33,.82],[.42,.85],
      [.53,.86],[.65,.85],[.77,.82],[.89,.77],[1.0,.71],[1.12,.63],
      [1.23,.54],[1.32,.49],[1.39,.49],[1.44,.52],[1.48,.55]]
  },
  beaker: {
    id: 'beaker', material: 'clear', capacityMl: 270, bottomY: .14, fullY: 1.39,
    handle: false, spout: true, markings: true,
    contour: [[.14,.54],[.20,.61],[.37,.62],[1.27,.65],[1.40,.66],[1.48,.67]]
  },
  ceramic: {
    id: 'ceramic', material: 'glazed', capacityMl: 300, bottomY: .18, fullY: 1.39,
    handle: true, spout: true,
    contour: [[.18,.52],[.23,.62],[.37,.73],[.63,.79],[.87,.77],[1.12,.70],
      [1.35,.58],[1.48,.60]]
  }
};

for (const profile of [...Object.values(DRIPPERS), ...Object.values(SERVERS)]) {
  profile.contour.forEach(freeze);
  freeze(profile.contour);
  freeze(profile);
}

const GENERIC_DRIPPER=freeze({...DRIPPERS.ud71,id:'generic'});

const normalized = value => typeof value === 'string' ? value.toLowerCase().replace(/[^a-z0-9]/g, '') : '';
export function visualEquipment(equipment = {}) {
  const name = equipment?.dripper?.model;
  const id = resolveDripperId(name);
  const dripper = DRIPPERS[id] ?? (normalized(name) ? GENERIC_DRIPPER : DRIPPERS.ud71);
  const collector = normalized(equipment?.server?.model);
  const server = collector.includes('beaker') ? SERVERS.beaker
    : collector.includes('ceramic') ? SERVERS.ceramic : SERVERS.carafe;
  const filter = normalized(equipment?.filter?.model);
  const pleats = /wave|kalita|155|185|flatbottom/.test(filter) ? 20
    : /cone|cafec|hario|v60|deep27/.test(filter) ? 0 : dripper.pleats;
  return { dripper, server, pleats };
}

export function radiusAt(contour, height) {
  if (height <= contour[0][0]) return contour[0][1];
  for (let i = 1; i < contour.length; i++) {
    const [y1, r1] = contour[i];
    if (height <= y1) {
      const [y0, r0] = contour[i - 1];
      return r0 + (r1 - r0) * ((height - y0) / (y1 - y0));
    }
  }
  return contour.at(-1)[1];
}

function frustumVolume(height, r0, r1) {
  return Math.PI * height * (r0 * r0 + r0 * r1 + r1 * r1) / 3;
}

/** Revolve the piecewise-linear profile around its vertical axis. */
export function volumeBetween(contour, low, high, inset = 0) {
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
export function levelForVolume(contour, bottom, ceiling, volume, inset = 0) {
  if (!Number.isFinite(volume) || volume <= 0) return bottom;
  if (volume >= volumeBetween(contour, bottom, ceiling, inset)) return ceiling;
  let lo = bottom, hi = ceiling;
  for (let step = 0; step < 17; step++) {
    const mid = (lo + hi) / 2;
    if (volumeBetween(contour, bottom, mid, inset) < volume) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

export function serverLiquidLevel(profile, drainedG) {
  const fraction = clamp(Number.isFinite(drainedG) ? drainedG / profile.capacityMl : 0, 0, 1);
  const volume = volumeBetween(profile.contour, profile.bottomY, profile.fullY);
  // Coffee density is approximated as 1 g/mL for display only.
  return levelForVolume(profile.contour, profile.bottomY, profile.fullY, volume * fraction);
}
