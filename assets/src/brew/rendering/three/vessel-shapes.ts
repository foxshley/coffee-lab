import * as THREE from 'three';
import { FILTER_WALL_INSET, radiusAt } from '../equipment-visuals';
import type { DripperProfile, ServerProfile } from '../equipment-visuals';

const TAU = 2 * Math.PI;
const clamp = (value: number) => Math.min(1, Math.max(0, value));
const ease = (value: number) => {
  const t = clamp(value);
  return t * t * (3 - 2 * t);
};

// Scene units, not equipment measurements. The jet and the open nozzle share
// a world-space origin so camera motion cannot separate the two.
export const POUR_ORIGIN = Object.freeze([-0.22, 4.32, -0.08] as const);

/** Revolve rings in bottom-to-top exterior, top-to-bottom interior order. */
export function radialGeometry<R>(
  rings: readonly R[],
  points: number,
  evaluate: (ring: R, angle: number) => readonly [number, number]
) {
  const positions = [];
  const uvs = [];
  const indices = [];

  for (let row = 0; row < rings.length; row++) {
    for (let column = 0; column <= points; column++) {
      const u = column / points;
      const angle = u * TAU;
      const [radius, height] = evaluate(rings[row], angle);
      positions.push(Math.cos(angle) * radius, height, Math.sin(angle) * radius);
      uvs.push(u, row / (rings.length - 1));

      if (row < rings.length - 1 && column < points) {
        const a = row * (points + 1) + column;
        const b = a + points + 1;
        indices.push(a, b, a + 1, a + 1, b, b + 1);
      }
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();

  // Coincident seam vertices need separate UVs but share a smoothed normal.
  const normals = geometry.attributes.normal;

  for (let row = 0; row < rings.length; row++) {
    const a = row * (points + 1);
    const b = a + points;
    const x = normals.getX(a) + normals.getX(b);
    const y = normals.getY(a) + normals.getY(b);
    const z = normals.getZ(a) + normals.getZ(b);
    const length = Math.hypot(x, y, z) || 1;
    normals.setXYZ(a, x / length, y / length, z / length);
    normals.setXYZ(b, x / length, y / length, z / length);
  }

  return geometry;
}

function spiralRib(v: number, angle: number) {
  // The ribs run the length of the upper cone, softening into the lip and bore.
  const ridge = Math.max(0, Math.cos(angle * 12 - v * 4.8));
  return ridge ** 3 * ease(v / 0.15) * (1 - ease((v - 0.91) / 0.09));
}

function wallRelief(profile: DripperProfile, v: number, angle: number, inner: boolean) {
  if (profile.id === 'v60') return inner ? -0.029 * spiralRib(v, angle) : 0;
  if (profile.id === 'origami') {
    const fold = Math.cos(angle * (profile.flutes ?? 0));
    return fold * (0.012 + 0.055 * v) * ease(v / 0.14) * (inner ? 0.35 : 1);
  }

  if (profile.id === 'crystalEye' || profile.id === 'deep27') {
    const end = 1 - ease((v - 0.8) / 0.19);
    const phase = profile.id === 'crystalEye' ? Math.min(0.42, v) * 2.9 : 0;
    const rib = Math.cos(angle * (profile.flutes ?? 0) - phase);

    return rib * end * ease(v / 0.18) * (inner ? 0.017 : 0.034);
  }

  if (profile.id === 'ud71') {
    const flutes = (0.5 + 0.5 * Math.cos(angle * 18)) ** 2;
    const taper = ease(v / 0.17) * (1 - ease((v - 0.76) / 0.24));

    return flutes * taper * (inner ? 0.021 : 0.057);
  }

  return 0;
}

export function filterWall(profile: DripperProfile, pleats: number) {
  const floor = profile.floorY + 0.012;
  const top = profile.rimY - (profile.id === 'v60' ? 0.13 : 0.09);
  const rings = Array.from({ length: 17 }, (_, i) => i / 16);

  return radialGeometry(rings, pleats ? 120 : 96, (v, angle) => {
    const height = floor + (top - floor) * v;
    const fold = pleats ? (0.5 + 0.5 * Math.cos(angle * pleats)) * (0.008 + 0.041 * v) : 0;
    const lip = pleats ? Math.cos(angle * pleats) * 0.009 : Math.sin(angle * 2 + 1) * 0.006;

    const paperHeight = height + lip * v ** 4;
    // The paper bridges the ribs rather than intersecting the ceramic.
    return [radiusAt(profile.contour, paperHeight) - FILTER_WALL_INSET - fold, paperHeight];
  });
}

export function dripperShell(profile: DripperProfile) {
  const { floorY, rimY, contour, thickness } = profile;
  const lipRadius = thickness / 2;
  const lipBase = rimY - lipRadius;
  const rows = 28;
  const wall = Array.from(
    { length: rows },
    (_, i) => floorY + ((lipBase - floorY) * i) / (rows - 1)
  );

  const rings = [
    // The bore is genuinely open. Its bottom surface rolls into the stem.
    [floorY - 0.059, floorY, 0.012, 1],
    [floorY - 0.064, floorY, thickness * 0.62, 0],
    [floorY - 0.038, floorY, thickness, 0],
    ...wall.map((height) => [height, height, thickness, 0]),
    ...Array.from({ length: 5 }, (_, i) => {
      const angle = (Math.PI * (i + 1)) / 6;
      return [
        lipBase + lipRadius * Math.sin(angle),
        lipBase,
        lipRadius * (1 + Math.cos(angle)),
        angle / Math.PI
      ];
    }),
    ...[...wall].reverse().map((height) => [height, height, 0, 1]),
    [floorY - 0.032, floorY, 0.005, 1],
    [floorY - 0.059, floorY, 0.012, 1]
  ];

  return radialGeometry(rings, 120, ([height, reference, offset, innerWeight], angle) => {
    const v = (reference - floorY) / (rimY - floorY);
    const outer = wallRelief(profile, v, angle, false);
    const inner = wallRelief(profile, v, angle, true);
    const radius = radiusAt(contour, reference) + offset + outer + (inner - outer) * innerWeight;

    return [radius, height];
  });
}

/** The solid heel is the contact surface, below the liquid's interior floor. */
export function serverFootY(profile: ServerProfile) {
  return profile.contour[0][0] - 0.082;
}

export function serverShell(profile: ServerProfile) {
  const { contour } = profile;
  const [lipY, lipRadius] = contour[contour.length - 1];
  const thickness = profile.material === 'glazed' ? 0.067 : 0.036;
  const [floorY, floorRadius] = contour[0];
  const footY = serverFootY(profile);

  const rings = [
    [footY, 0.001],
    [footY, floorRadius - 0.032],
    [footY + 0.004, floorRadius - 0.011],
    [footY + 0.016, floorRadius + 0.012],
    ...contour.map(([height, radius], index) => [
      // The bottom has a thicker button of pressed glass. The top edge is
      // rolled rather than giving the walls a blunt, flat cap.
      height - (index === contour.length - 1 ? 0.014 : 0.048),
      radius + thickness
    ]),
    [lipY + 0.009, lipRadius + thickness * 0.82],
    [lipY + 0.019, lipRadius + thickness * 0.47],
    [lipY + 0.012, lipRadius + thickness * 0.12],
    ...[...contour].reverse(),
    [floorY, 0.001]
  ];

  return radialGeometry(rings, 96, ([height, radius], angle) => {
    const beak = profile.spout
      ? Math.max(0, -Math.cos(angle)) ** 29 * ease((height - lipY + 0.21) / 0.21)
      : 0;
    return [radius + beak * (profile.id === 'beaker' ? 0.12 : 0.16), height + beak * 0.021];
  });
}

/** Surface profile of the base, including the rim bevel and drain opening. */
export function baseProfile(profile: DripperProfile): [number, number][] {
  const radius = profile.baseRadius;
  const stem = radiusAt(profile.contour, profile.floorY);
  const joinY = profile.floorY - 0.045;

  if (profile.id === 'v60') {
    return [
      [stem - 0.013, 1.484],
      [radius - 0.042, 1.484],
      [radius - 0.015, 1.49],
      [radius, 1.506],
      [radius + 0.002, 1.536],
      [radius - 0.012, 1.55],
      [radius - 0.042, 1.56],
      [stem + 0.143, 1.569],
      [stem + 0.097, 1.59],
      [stem + 0.06, joinY],
      [stem - 0.013, joinY],
      [stem - 0.013, 1.484]
    ];
  }

  const ring = profile.id === 'origami';
  const inner = ring ? stem + 0.03 : Math.max(0.09, stem - 0.07);
  const shoulderY = ring ? 1.58 : 1.555;

  return [
    [inner, 1.482],
    [radius - 0.031, 1.482],
    [radius, 1.504],
    [radius, shoulderY - 0.012],
    [radius - 0.032, shoulderY],
    [Math.max(inner + 0.04, stem + 0.087), joinY],
    [inner, joinY],
    [inner, 1.482]
  ];
}

/**
 * A rounded molded loop. The cross-section is flatter in profile than a
 * circular rod, with wider pads where it meets the vessel wall.
 */
export function moldedHandle(
  points: readonly (readonly [number, number])[],
  silhouetteRadius: number,
  depthRadius: number
) {
  const path = new THREE.CatmullRomCurve3(points.map(([x, y]) => new THREE.Vector3(x, y, 0)));
  const along = 32;
  const around = 12;
  const positions = [];
  const indices = [];

  for (let row = 0; row <= along; row++) {
    const t = row / along;
    const center = path.getPointAt(t);
    const tangent = path.getTangentAt(t);
    // The ends fold back into the glaze so the narrow side catches a highlight
    // without leaving an open tube visible where it meets the cone.
    const pad = 1 + 0.2 * (Math.abs(t - 0.5) * 2) ** 3;

    for (let column = 0; column < around; column++) {
      const angle = (column / around) * TAU;
      const c = Math.cos(angle);
      const s = Math.sin(angle);
      const width = Math.sign(c) * Math.abs(c) ** 0.78 * silhouetteRadius * pad;
      const depth = Math.sign(s) * Math.abs(s) ** 0.78 * depthRadius * pad;
      positions.push(center.x - tangent.y * width, center.y + tangent.x * width, depth);

      if (row < along) {
        const a = row * around + column;
        const b = row * around + ((column + 1) % around);
        indices.push(a, b, a + around, b, b + around, a + around);
      }
    }
  }

  const shape = new THREE.BufferGeometry();
  shape.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  shape.setIndex(indices);
  shape.computeVertexNormals();

  return shape;
}

export function gooseneckGeometry() {
  const tip = new THREE.Vector3(...POUR_ORIGIN);
  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-5, 3.08, -0.77),
    new THREE.Vector3(-1.76, 3.48, -0.33),
    new THREE.Vector3(-0.89, 4.19, -0.21),
    new THREE.Vector3(-0.5, 4.46, -0.17),
    new THREE.Vector3(-0.37, 4.45, -0.14),
    tip
  ]);
  // A constant narrow tube reads as a gooseneck, leaving the visible pour
  // attached to a hollow, angled metal tip rather than appearing in mid-air.
  return new THREE.TubeGeometry(curve, 40, 0.047, 12, false);
}
