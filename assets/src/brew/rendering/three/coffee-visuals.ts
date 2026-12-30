import * as THREE from 'three';
import { TAU, clamp, seededRandom, mesh, ring, disk } from './mesh-primitives';
import { dripperFillLevels, radiusAt, serverLiquidLevel } from '../equipment-visuals';
import { grainTexture } from './vessel-materials';
import { radialGeometry } from './vessel-shapes';
import type { Contour, DripperProfile, ServerProfile, VisualProfile } from '../equipment-visuals';
import type { RenderState } from '../types';

type FillLevels = ReturnType<typeof dripperFillLevels>;
type CoffeeVisual = ReturnType<typeof createCoffee>;

interface Motion {
  time: number;
  retained: number;
  bloom: number;
  ripple: number;
  stirring: number;
}

export interface LiquidVisual {
  surfaceY: number;
  surfaceRadius: number;
  liquidY: number;
  displayCapped: boolean;
}

// A small dynamic sleeve: no allocations or shader variant changes during
// playback. Its side follows the selected interior contour; the top is separate.
const SLEEVE_ROWS = 14;
const SLEEVE_SEGMENTS = 64;

function createSleeve<M extends THREE.Material>(material: M) {
  const rings = Array.from({ length: SLEEVE_ROWS + 1 }, (_, i) => [i / SLEEVE_ROWS]);
  const geometry = radialGeometry(rings, SLEEVE_SEGMENTS, ([v]) => [1, v]);
  (geometry.attributes.position as THREE.BufferAttribute).setUsage(THREE.DynamicDrawUsage);

  const object = mesh(geometry, material);
  object.frustumCulled = false;

  return object;
}

function fillSleeve(
  object: THREE.Mesh,
  contour: Contour,
  bottom: number,
  top: number,
  inset: number
) {
  const now = object.userData;
  if (now.bottom === bottom && Math.abs((now.top ?? -1) - top) < 0.0005) return;
  now.bottom = bottom;
  now.top = top;

  const pos = object.geometry.attributes.position;

  for (let row = 0; row <= SLEEVE_ROWS; row++) {
    const y = bottom + ((top - bottom) * row) / SLEEVE_ROWS;
    const r = Math.max(0.01, radiusAt(contour, y) - inset);

    for (let i = 0; i <= SLEEVE_SEGMENTS; i++) {
      const angle = (i / SLEEVE_SEGMENTS) * TAU;
      pos.setXYZ(row * (SLEEVE_SEGMENTS + 1) + i, Math.cos(angle) * r, y, Math.sin(angle) * r);
    }
  }

  pos.needsUpdate = true;
  object.geometry.computeVertexNormals();
}

export function createCoffee(profile: VisualProfile, bedMap = grainTexture('coffee')) {
  const group = new THREE.Group();
  const bedMaterial = new THREE.MeshStandardMaterial({
    map: bedMap,
    bumpMap: bedMap,
    bumpScale: 0.028,
    color: 0xd5b99a,
    roughness: 0.95
  });
  const bed = createSleeve(bedMaterial);
  const bedTop = disk(1, 0, bedMaterial);
  group.add(bed, bedTop);

  // Deterministic GPU instancing keeps the surface grains to one draw call.
  const particles = new THREE.InstancedMesh(
    new THREE.IcosahedronGeometry(0.012, 0),
    new THREE.MeshStandardMaterial({ roughness: 0.84, color: 0xffffff }),
    720
  );
  const granules = Array.from({ length: particles.count }, (_, i) => ({
    angle: seededRandom(i + 2) * TAU,
    radial: Math.sqrt(seededRandom(i + 133)),
    size: 0.46 + seededRandom(i + 401) * 0.85,
    offset: seededRandom(i + 703) * 0.013,
    float: seededRandom(i + 1000),
    phase: seededRandom(i + 2000) * TAU
  }));
  const dark = new THREE.Color(0x170d08);
  const light = new THREE.Color(0x68462d);
  for (let i = 0; i < particles.count; i++)
    particles.setColorAt(i, dark.clone().lerp(light, seededRandom(i + 991)));
  particles.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  particles.frustumCulled = false;
  group.add(particles);

  const water = new THREE.MeshPhysicalMaterial({
    color: 0x451f0d,
    transparent: true,
    opacity: 0.65,
    depthWrite: false,
    roughness: 0.2,
    metalness: 0,
    clearcoat: 0.5,
    envMapIntensity: 0.89
  });
  const volume = createSleeve(water);
  volume.renderOrder = 3;
  group.add(volume);

  const surface = disk(
    1,
    0,
    new THREE.MeshPhysicalMaterial({
      color: 0x351909,
      transparent: true,
      opacity: 0.83,
      depthWrite: false,
      roughness: 0.24,
      metalness: 0,
      clearcoat: 0.57,
      envMapIntensity: 1
    })
  );
  surface.renderOrder = 4;
  group.add(surface);

  const collected = new THREE.MeshPhysicalMaterial({
    color: 0x321a10,
    roughness: 0.18,
    metalness: 0,
    clearcoat: 0.86,
    envMapIntensity: 1.08
  });
  const serverCoffee = createSleeve(collected);
  const collectedTop = disk(
    1,
    0,
    new THREE.MeshPhysicalMaterial({
      color: 0x4b2511,
      roughness: 0.14,
      metalness: 0,
      clearcoat: 0.9,
      envMapIntensity: 1.15
    })
  );
  group.add(serverCoffee, collectedTop);

  const bubbles = new THREE.InstancedMesh(
    new THREE.SphereGeometry(0.013, 8, 6),
    new THREE.MeshPhysicalMaterial({
      color: 0xb88b60,
      roughness: 0.24,
      clearcoat: 1,
      metalness: 0
    }),
    76
  );
  bubbles.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  bubbles.frustumCulled = false;
  group.add(bubbles);

  const ripples = Array.from({ length: 4 }, () => {
    const object = ring(
      1,
      0,
      0.004,
      new THREE.MeshBasicMaterial({
        color: 0xffddb5,
        transparent: true,
        opacity: 0,
        depthWrite: false
      }),
      40
    );
    object.renderOrder = 6;
    group.add(object);

    return object;
  });

  return {
    group,
    profile,
    bed,
    bedTop,
    particles,
    granules,
    volume,
    surface,
    serverCoffee,
    collectedTop,
    bubbles,
    ripples,
    dummy: new THREE.Object3D(),
    idleDose: null as number | null,
    idleLiquid: null as LiquidVisual | null
  };
}

function setDisk(disk: THREE.Mesh, radius: number, y: number) {
  disk.position.y = y;
  disk.scale.set(radius, radius, 1);
}

function updateBed(
  coffee: CoffeeVisual,
  dripper: DripperProfile,
  fill: FillLevels,
  retained: number
) {
  const { floorY, bedY, bedRadius, inset } = fill;

  fillSleeve(coffee.bed, dripper.contour, floorY, bedY, inset);
  setDisk(coffee.bedTop, bedRadius, bedY + 0.001);
  coffee.bed.material.color.setHex(0xd5b99a).multiplyScalar(1 - 0.43 * retained);
}

function updatePool(
  coffee: CoffeeVisual,
  dripper: DripperProfile,
  fill: FillLevels,
  stirring: number
) {
  const { bedY, surfaceY, surfaceRadius, inset, wet } = fill;

  coffee.volume.visible = coffee.surface.visible = wet;

  if (wet) {
    fillSleeve(coffee.volume, dripper.contour, bedY, surfaceY, inset);
    setDisk(coffee.surface, surfaceRadius, surfaceY + 0.003);
    coffee.surface.material.roughness = 0.22 + stirring * 0.12;
  }
}

function updateCollector(coffee: CoffeeVisual, server: ServerProfile, drainedG: number) {
  const liquidY = serverLiquidLevel(server, drainedG);
  coffee.serverCoffee.visible = coffee.collectedTop.visible = liquidY > server.bottomY + 0.001;

  if (coffee.serverCoffee.visible) {
    fillSleeve(coffee.serverCoffee, server.contour, server.bottomY, liquidY, 0.01);
    setDisk(coffee.collectedTop, radiusAt(server.contour, liquidY) - 0.01, liquidY + 0.001);
  }

  return liquidY;
}

function updateGrains(
  coffee: CoffeeVisual,
  fill: FillLevels,
  { time, retained, stirring }: Motion
) {
  const { bedY, bedRadius, surfaceY, surfaceRadius, wet } = fill;
  const { dummy } = coffee;
  const visibleParticles = wet ? 720 : 580;
  coffee.particles.count = visibleParticles;

  for (let i = 0; i < visibleParticles; i++) {
    const grain = coffee.granules[i];
    const floating = wet ? clamp((grain.float - 0.24) * 1.4 + stirring * 0.5) : 0;
    const angle = grain.angle + time * (0.009 + stirring * 0.07) * floating;
    const radial = grain.radial * (bedRadius + (surfaceRadius - bedRadius) * floating) * 0.98;
    const lift =
      (surfaceY - bedY) * floating +
      stirring * 0.018 * Math.sin(time * 0.9 + grain.phase) * floating;
    dummy.position.set(
      Math.cos(angle) * radial,
      bedY + grain.offset + lift,
      Math.sin(angle) * radial
    );
    dummy.rotation.set(grain.phase, time * 0.06 * floating + grain.angle, grain.angle);
    dummy.scale.setScalar(grain.size * (1 + retained * 0.09));
    dummy.updateMatrix();
    coffee.particles.setMatrixAt(i, dummy.matrix);
  }

  coffee.particles.instanceMatrix.needsUpdate = true;
}

function updateBubbles(
  coffee: CoffeeVisual,
  fill: FillLevels,
  { time, retained, bloom, stirring }: Motion
) {
  const { surfaceY, surfaceRadius } = fill;
  const { dummy } = coffee;

  coffee.bubbles.visible = retained > 0.01 && (bloom > 0.002 || stirring > 0.002);

  if (coffee.bubbles.visible) {
    for (let i = 0; i < coffee.bubbles.count; i++) {
      const angle = seededRandom(i + 1770) * TAU + time * 0.03;
      const radius = Math.sqrt(seededRandom(i + 1430)) * Math.max(0.01, surfaceRadius - 0.02);
      const life = (time * 0.11 + seededRandom(i + 1330)) % 1;
      const strength = Math.max(bloom * 0.75, stirring * 0.35) * Math.sin(life * Math.PI);
      dummy.position.set(Math.cos(angle) * radius, surfaceY + 0.009, Math.sin(angle) * radius);
      dummy.scale.setScalar(strength * (0.3 + seededRandom(i + 330) * 1.3));
      dummy.updateMatrix();
      coffee.bubbles.setMatrixAt(i, dummy.matrix);
    }

    coffee.bubbles.instanceMatrix.needsUpdate = true;
  }
}

function updateRipples(coffee: CoffeeVisual, fill: FillLevels, { time, ripple }: Motion) {
  const { wet, surfaceY, surfaceRadius } = fill;

  coffee.ripples.forEach((object, i) => {
    const progress = (time * 0.16 + i / 4) % 1;
    object.visible = wet && ripple > 0.01;
    object.position.y = surfaceY + 0.008;
    object.scale.setScalar(0.022 + progress * surfaceRadius * 0.94);
    object.material.opacity = (1 - progress) * ripple * 0.4;
  });
}

/** Update the coffee bed, pooled water and collector from a single replay sample. */
export function updateCoffee(coffee: CoffeeVisual, state: RenderState) {
  const { dripper, server } = coffee.profile;
  const dose =
    typeof state.coffeeG === 'number' && Number.isFinite(state.coffeeG) ? state.coffeeG : 6;

  // Camera-only idle motion need not rebuild identical grain matrices.
  if (state.idle && coffee.idleLiquid && coffee.idleDose === dose) {
    return coffee.idleLiquid;
  }

  const time = state.t ?? 0;
  const retained = clamp(state.retainedFraction ?? 0);
  const bloom = clamp(state.bloom ?? 0);
  const ripple = clamp(state.ripple ?? 0);
  const stirring = clamp((state.swirl ?? 0) * 0.85 + ripple * 0.5 + (state.stream ?? 0) * 0.12);
  const motion = { time, retained, bloom, ripple, stirring };

  const fill = dripperFillLevels(coffee.profile, {
    coffeeG: dose,
    retainedFraction: retained,
    bloom,
    pooledG: state.pooledG ?? 0,
    surfaceClearG: state.surfaceClearG ?? 0.25
  });

  updateBed(coffee, dripper, fill, retained);
  updatePool(coffee, dripper, fill, stirring);

  const liquidY = updateCollector(coffee, server, state.drainedG ?? 0);

  updateGrains(coffee, fill, motion);
  updateBubbles(coffee, fill, motion);
  updateRipples(coffee, fill, motion);

  const liquid = {
    surfaceY: fill.surfaceY,
    surfaceRadius: fill.surfaceRadius,
    liquidY,
    displayCapped: fill.displayCapped || (state.drainedG ?? 0) > server.capacityMl
  };

  coffee.idleDose = dose;
  coffee.idleLiquid = state.idle ? liquid : null;

  return liquid;
}
