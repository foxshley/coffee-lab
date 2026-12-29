import * as THREE from 'three';
import {
  dripperFillLevels,
  radiusAt,
  serverLiquidLevel,
  SCENE_UNIT_METERS
} from './equipment-visuals.mjs';
import { jetRadiusScale } from './water-motion.mjs';
import {
  baseProfile,
  dripperShell,
  filterWall,
  gooseneckGeometry,
  moldedHandle,
  POUR_ORIGIN,
  radialGeometry,
  serverShell
} from './vessel-shapes.mjs';

const TAU = Math.PI * 2;
const clamp = (x, min = 0, max = 1) => Math.max(min, Math.min(max, x));
const random = (n) => {
  const x = Math.sin(n * 127.1 + 37.91) * 43758.5453;
  return x - Math.floor(x);
};

const mesh = (geometry, material) => new THREE.Mesh(geometry, material);
const lathe = (profile, material, segments = 64) =>
  mesh(
    new THREE.LatheGeometry(
      profile.map(([r, y]) => new THREE.Vector2(r, y)),
      segments
    ),
    material
  );
function ring(radius, y, thickness, material, segments = 64) {
  const object = mesh(new THREE.TorusGeometry(radius, thickness, 7, segments), material);
  object.rotation.x = Math.PI / 2;
  object.position.y = y;
  return object;
}
function disk(radius, y, material, segments = 64) {
  const object = mesh(new THREE.CircleGeometry(radius, segments), material);
  object.rotation.x = -Math.PI / 2;
  object.position.y = y;
  return object;
}

// Thin-walled desktop dielectric. On phones, approximate grazing-angle
// reflections without reading a separate transmission buffer per frame.
function glassMaterial(kind = 'clear', transmission = false, thickness = 0.045) {
  const smoke = kind === 'smoke';
  const material = new THREE.MeshPhysicalMaterial({
    color: smoke ? 0xb6b8bd : 0xffffff,
    metalness: 0,
    roughness: smoke ? 0.14 : 0.059,
    ior: 1.46,
    specularIntensity: 1,
    envMapIntensity: 1.28,
    transparent: !transmission,
    depthWrite: false,
    ...(transmission
      ? {
          transmission: 0.987,
          thickness,
          attenuationColor: smoke ? 0xaaa9ae : 0xebf3ef,
          attenuationDistance: smoke ? 0.38 : 5.0
        }
      : {})
  });
  if (transmission) return material;

  material.onBeforeCompile = (shader) => {
    // Keep grazing-angle reflections without a separate color-buffer pass.
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <opaque_fragment>',
      `float edge = pow(1.0 - clamp(abs(dot(normal, normalize(vViewPosition))), 0.0, 1.0), 2.3);
float reflection = smoothstep(0.018, 0.19, max(max(totalSpecular.r, totalSpecular.g), totalSpecular.b));
diffuseColor.a = clamp(${smoke ? '0.16' : '0.055'} + 0.52 * edge + 0.78 * reflection, 0.0, 0.92);
outgoingLight += vec3(0.11) * edge;
#include <opaque_fragment>`
    );
  };
  material.customProgramCacheKey = () => `coffee-thin-dielectric-${smoke ? 'smoke' : 'clear'}`;
  return material;
}

function vesselMaterial(kind, transmission) {
  if (kind === 'glazed')
    return new THREE.MeshPhysicalMaterial({
      color: 0xe8e7e2,
      roughness: 0.29,
      metalness: 0,
      ior: 1.49,
      clearcoat: 0.8,
      clearcoatRoughness: 0.16,
      envMapIntensity: 0.91
    });
  if (kind === 'matte')
    return new THREE.MeshStandardMaterial({
      color: 0xb4b8b9,
      roughness: 0.63,
      metalness: 0,
      envMapIntensity: 0.6
    });
  return glassMaterial(kind, transmission);
}

// Procedural cellulose fibers and microtexture: no licensed external assets.
function grainTexture(kind) {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const context = canvas.getContext('2d');
  const image = context.createImageData(size, size);
  const paper = kind === 'paper';
  for (let i = 0; i < size * size; i++) {
    const v = random(i + 1);
    const shade = paper ? 208 + 38 * v : 24 + 57 * v;
    image.data.set([shade, paper ? shade : shade * 0.59, paper ? shade : shade * 0.38, 255], i * 4);
  }
  context.putImageData(image, 0, 0);
  if (paper) {
    context.lineWidth = 0.6;
    for (let i = 0; i < 540; i++) {
      const x = random(i + 1031) * size,
        y = random(i + 301) * size;
      const length = 1 + random(i + 201) * 5,
        theta = random(i + 667) * TAU;
      context.strokeStyle = i % 2 ? 'rgba(255,255,255,.27)' : 'rgba(135,135,135,.16)';
      context.beginPath();
      context.moveTo(x, y);
      context.lineTo(x + length * Math.cos(theta), y + length * Math.sin(theta));
      context.stroke();
    }
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(paper ? 5 : 3, paper ? 2 : 3);
  texture.anisotropy = 2;
  return texture;
}

// Keep surface textures alive across equipment changes and dispose them with
// the scene. Equipment selection does not regenerate identical grain images.
export function createVesselTextures() {
  return { paper: grainTexture('paper'), coffee: grainTexture('coffee') };
}

function serverHandle(server, material, transmission) {
  const porcelain = server.material === 'glazed';
  const top = 1.23;
  const bottom = 0.36;
  const handleMaterial = porcelain ? material : glassMaterial('clear', transmission, 0.095);

  return mesh(
    moldedHandle(
      [
        [radiusAt(server.contour, top) + 0.008, top],
        [0.91, 1.29],
        [1.27, 1.07],
        [1.25, 0.76],
        [1.07, 0.46],
        [radiusAt(server.contour, bottom) + 0.005, bottom]
      ],
      porcelain ? 0.069 : 0.038,
      porcelain ? 0.095 : 0.059
    ),
    handleMaterial
  );
}

function brewerHandle(dripper, material) {
  const top = dripper.rimY - 0.22;
  const bottom = dripper.rimY - 0.75;
  const weldedRadius = (height) => radiusAt(dripper.contour, height) + dripper.thickness * 0.42;

  return mesh(
    moldedHandle(
      [
        [weldedRadius(top), top],
        [1.18, top + 0.045],
        [1.4, top - 0.045],
        [1.43, top - 0.2],
        [1.25, bottom + 0.045],
        [weldedRadius(bottom), bottom]
      ],
      0.061,
      0.1
    ),
    material
  );
}

function beakerTicks(server) {
  const positions = [];
  const normals = [];
  // Decorative etched graduations, not an exposed measurement scale.
  for (let i = 0; i < 7; i++) {
    const y = 0.33 + 0.132 * i;
    const width = i % 2 === 0 ? 0.12 : 0.075;
    const radius = radiusAt(server.contour, y + 0.048) + 0.038;
    const point = (x, height) => [x, height, Math.sqrt(radius * radius - x * x)];
    const a = point(-width, y);
    const b = point(0, y);
    const c = point(0, y + 0.011);
    const d = point(-width, y + 0.011);

    positions.push(...a, ...b, ...c, ...a, ...c, ...d);
    for (let vertex = 0; vertex < 6; vertex++) normals.push(0, 0, 1);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));

  return mesh(
    geometry,
    new THREE.MeshBasicMaterial({
      color: 0xecf0ef,
      transparent: true,
      opacity: 0.58,
      depthWrite: false
    })
  );
}

export function createVessel({ dripper, server, pleats }, { transmission = false, paperMap } = {}) {
  const group = new THREE.Group();
  const collectorMaterial = vesselMaterial(server.material, transmission);
  const collector = mesh(serverShell(server), collectorMaterial);
  collector.renderOrder = 11;
  group.add(collector);

  if (server.handle) {
    const grip = serverHandle(server, collectorMaterial, transmission);
    grip.renderOrder = 11;
    group.add(grip);
  }

  if (server.markings) {
    const ticks = beakerTicks(server);
    ticks.renderOrder = 13;
    group.add(ticks);
  }

  const brewerMaterial = vesselMaterial(dripper.material, transmission);
  const body = mesh(dripperShell(dripper), brewerMaterial);
  body.renderOrder = 12;
  group.add(body);

  // The ceramic V60 base is integral. The Origami rests in a separate ring.
  const baseMaterial =
    dripper.material === 'glazed' || dripper.material === 'clear'
      ? brewerMaterial
      : new THREE.MeshStandardMaterial({ color: 0x242525, roughness: 0.58, metalness: 0 });
  const base = lathe(baseProfile(dripper), baseMaterial, 72);
  base.renderOrder = 12;
  group.add(base);

  if (dripper.handle) group.add(brewerHandle(dripper, brewerMaterial));

  const outletMaterial = new THREE.MeshStandardMaterial({
    color: 0x131413,
    roughness: 0.96,
    side: THREE.DoubleSide
  });
  for (let i = 0; i < dripper.outlets; i++) {
    const angle = (i * TAU) / dripper.outlets;
    const outlet = disk(
      dripper.outlets === 1 ? 0.083 : 0.036,
      dripper.drainY - 0.012,
      outletMaterial,
      20
    );
    outlet.position.x = Math.cos(angle) * dripper.outletRadius;
    outlet.position.z = Math.sin(angle) * dripper.outletRadius;
    group.add(outlet);
  }

  const fibers = paperMap ?? grainTexture('paper');
  const paper = new THREE.MeshStandardMaterial({
    map: fibers,
    bumpMap: fibers,
    bumpScale: 0.004,
    color: 0xebe7dc,
    roughness: 0.95,
    side: THREE.DoubleSide
  });
  const uprightPaper = mesh(filterWall(dripper, pleats), paper);
  const floorRadius = radiusAt(dripper.contour, dripper.floorY) - 0.023;
  group.add(uprightPaper, disk(floorRadius, dripper.floorY + 0.014, paper));
  group.userData.paperMaterial = paper;

  return group;
}

// A small dynamic sleeve: no allocations or shader variant changes during
// playback. Its side follows the selected interior contour; the top is separate.
const SLEEVE_ROWS = 14;
const SLEEVE_SEGMENTS = 64;
function createSleeve(material) {
  const rings = Array.from({ length: SLEEVE_ROWS + 1 }, (_, i) => [i / SLEEVE_ROWS]);
  const geometry = radialGeometry(rings, SLEEVE_SEGMENTS, ([v]) => [1, v]);
  geometry.attributes.position.setUsage(THREE.DynamicDrawUsage);
  const object = mesh(geometry, material);
  object.frustumCulled = false;
  return object;
}

function fillSleeve(object, contour, bottom, top, inset) {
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

export function createCoffee(profile, bedMap = grainTexture('coffee')) {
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
    angle: random(i + 2) * TAU,
    radial: Math.sqrt(random(i + 133)),
    size: 0.46 + random(i + 401) * 0.85,
    offset: random(i + 703) * 0.013,
    float: random(i + 1000),
    phase: random(i + 2000) * TAU
  }));
  const dark = new THREE.Color(0x170d08),
    light = new THREE.Color(0x68462d);
  for (let i = 0; i < particles.count; i++)
    particles.setColorAt(i, dark.clone().lerp(light, random(i + 991)));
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
    dummy: new THREE.Object3D()
  };
}

function setDisk(disk, radius, y) {
  disk.position.y = y;
  disk.scale.set(radius, radius, 1);
}

export function updateCoffee(coffee, state) {
  const { dripper, server } = coffee.profile;
  const dose = Number.isFinite(state.coffeeG) ? state.coffeeG : 6;
  // Camera-only idle motion need not rebuild identical grain matrices.
  if (state.idle && coffee.idleLiquid && coffee.idleDose === dose) return coffee.idleLiquid;
  const t = state.t ?? 0;
  const retained = clamp(state.retainedFraction ?? 0);
  const bloom = clamp(state.bloom ?? 0);
  const ripple = clamp(state.ripple ?? 0);
  const stirring = clamp((state.swirl ?? 0) * 0.85 + ripple * 0.5 + (state.stream ?? 0) * 0.12);
  const { floorY, bedY, surfaceY, bedRadius, surfaceRadius, inset, wet, displayCapped } =
    dripperFillLevels(coffee.profile, {
      coffeeG: dose,
      retainedFraction: retained,
      bloom,
      pooledG: state.pooledG ?? 0,
      surfaceClearG: state.surfaceClearG ?? 0.25
    });
  fillSleeve(coffee.bed, dripper.contour, floorY, bedY, inset);
  setDisk(coffee.bedTop, bedRadius, bedY + 0.001);
  coffee.bed.material.color.setHex(0xd5b99a).multiplyScalar(1 - 0.43 * retained);

  coffee.volume.visible = coffee.surface.visible = wet;
  if (wet) {
    fillSleeve(coffee.volume, dripper.contour, bedY, surfaceY, inset);
    setDisk(coffee.surface, surfaceRadius, surfaceY + 0.003);
    coffee.surface.material.roughness = 0.22 + stirring * 0.12;
  }

  const liquidY = serverLiquidLevel(server, state.drainedG ?? 0);
  coffee.serverCoffee.visible = coffee.collectedTop.visible = liquidY > server.bottomY + 0.001;
  if (coffee.serverCoffee.visible) {
    fillSleeve(coffee.serverCoffee, server.contour, server.bottomY, liquidY, 0.01);
    setDisk(coffee.collectedTop, radiusAt(server.contour, liquidY) - 0.01, liquidY + 0.001);
  }

  const { dummy } = coffee;
  const visibleParticles = wet ? 720 : 580;
  coffee.particles.count = visibleParticles;
  for (let i = 0; i < visibleParticles; i++) {
    const g = coffee.granules[i];
    const floating = wet ? clamp((g.float - 0.24) * 1.4 + stirring * 0.5) : 0;
    const angle = g.angle + t * (0.009 + stirring * 0.07) * floating;
    const radial = g.radial * (bedRadius + (surfaceRadius - bedRadius) * floating) * 0.98;
    const lift =
      (surfaceY - bedY) * floating + stirring * 0.018 * Math.sin(t * 0.9 + g.phase) * floating;
    dummy.position.set(Math.cos(angle) * radial, bedY + g.offset + lift, Math.sin(angle) * radial);
    dummy.rotation.set(g.phase, t * 0.06 * floating + g.angle, g.angle);
    dummy.scale.setScalar(g.size * (1 + retained * 0.09));
    dummy.updateMatrix();
    coffee.particles.setMatrixAt(i, dummy.matrix);
  }
  coffee.particles.instanceMatrix.needsUpdate = true;

  coffee.bubbles.visible = retained > 0.01 && (bloom > 0.002 || stirring > 0.002);
  if (coffee.bubbles.visible) {
    for (let i = 0; i < coffee.bubbles.count; i++) {
      const angle = random(i + 1770) * TAU + t * 0.03;
      const r = Math.sqrt(random(i + 1430)) * Math.max(0.01, surfaceRadius - 0.02);
      const life = (t * 0.11 + random(i + 1330)) % 1;
      const strength = Math.max(bloom * 0.75, stirring * 0.35) * Math.sin(life * Math.PI);
      dummy.position.set(Math.cos(angle) * r, surfaceY + 0.009, Math.sin(angle) * r);
      dummy.scale.setScalar(strength * (0.3 + random(i + 330) * 1.3));
      dummy.updateMatrix();
      coffee.bubbles.setMatrixAt(i, dummy.matrix);
    }
    coffee.bubbles.instanceMatrix.needsUpdate = true;
  }
  coffee.ripples.forEach((object, i) => {
    const progress = (t * 0.16 + i / 4) % 1;
    object.visible = wet && ripple > 0.01;
    object.position.y = surfaceY + 0.008;
    object.scale.setScalar(0.022 + progress * surfaceRadius * 0.94);
    object.material.opacity = (1 - progress) * ripple * 0.4;
  });
  const liquid = {
    surfaceY,
    surfaceRadius,
    liquidY,
    displayCapped: displayCapped || (state.drainedG ?? 0) > server.capacityMl
  };
  coffee.idleDose = dose;
  coffee.idleLiquid = state.idle ? liquid : null;
  return liquid;
}

const JET_SEGMENTS = 20;
const JET_SIDES = 9;

function jetGeometry() {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    'position',
    new THREE.Float32BufferAttribute(
      new Float32Array((JET_SEGMENTS + 1) * JET_SIDES * 3),
      3
    ).setUsage(THREE.DynamicDrawUsage)
  );
  const indices = [];
  for (let i = 0; i < JET_SEGMENTS; i++) {
    for (let side = 0; side < JET_SIDES; side++) {
      const a = i * JET_SIDES + side,
        b = i * JET_SIDES + ((side + 1) % JET_SIDES);
      indices.push(a, b, a + JET_SIDES, b, b + JET_SIDES, a + JET_SIDES);
    }
  }
  geometry.setIndex(indices);
  return geometry;
}

export function createStream() {
  const group = new THREE.Group();
  const jetMaterial = new THREE.MeshPhysicalMaterial({
    color: 0xf0f2f4,
    clearcoat: 1,
    roughness: 0.12,
    metalness: 0,
    transparent: true,
    opacity: 0.65,
    depthWrite: false,
    envMapIntensity: 1.2,
    side: THREE.DoubleSide
  });
  const dripMaterial = new THREE.MeshPhysicalMaterial({
    color: 0x8c4719,
    clearcoat: 1,
    roughness: 0.13,
    transparent: true,
    opacity: 0.88,
    depthWrite: false
  });
  const stream = mesh(jetGeometry(), jetMaterial);
  const steel = new THREE.MeshStandardMaterial({
    color: 0x646967,
    metalness: 0.88,
    roughness: 0.34,
    envMapIntensity: 0.85
  });
  const spout = mesh(gooseneckGeometry(), steel);
  const lip = mesh(new THREE.TorusGeometry(0.04, 0.007, 8, 24), steel);
  const nozzleDirection = new THREE.Vector3(0.15, -0.13, 0.06).normalize();
  lip.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), nozzleDirection);
  lip.position.set(...POUR_ORIGIN);
  spout.add(lip);

  const drops = new THREE.InstancedMesh(new THREE.SphereGeometry(0.025, 8, 6), dripMaterial, 12);
  const drainThreads = new THREE.InstancedMesh(
    new THREE.CylinderGeometry(0.009, 0.012, 1, 7),
    dripMaterial.clone(),
    3
  );
  drainThreads.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  drainThreads.frustumCulled = false;
  stream.frustumCulled = false;
  drops.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  drops.frustumCulled = false;
  stream.renderOrder = 15;
  drops.renderOrder = drainThreads.renderOrder = 15;
  group.add(spout, stream, drops, drainThreads);
  return {
    group,
    spout,
    stream,
    drops,
    drainThreads,
    dummy: new THREE.Object3D(),
    center: new THREE.Vector3(),
    tangent: new THREE.Vector3(),
    normal: new THREE.Vector3(),
    binormal: new THREE.Vector3()
  };
}

export function updateStream(visual, state, { surfaceY, surfaceRadius, liquidY }, dripper) {
  const { spout, stream, drops, drainThreads, dummy, center, tangent, normal, binormal } = visual;
  const amount = clamp(state.stream ?? 0);
  const t = state.t ?? 0;
  spout.visible = stream.visible = amount > 0.005;
  if (stream.visible) {
    // Pours remain continuous and land inside the selected dripper's bed.
    const spread = Math.min(0.26, surfaceRadius * 0.62);
    const targetX = Math.sin(t * 0.38) * spread,
      targetZ = Math.cos(t * 0.38) * spread * 0.73;
    const [startX, startY, startZ] = POUR_ORIGIN;
    const deltaY = surfaceY - startY;
    const attribute = stream.geometry.attributes.position;
    for (let i = 0; i <= JET_SEGMENTS; i++) {
      const f = i / JET_SEGMENTS;
      center.set(
        startX * (1 - f) + targetX * f,
        startY + deltaY * (f * 0.25 + f * f * 0.75),
        startZ * (1 - f) + targetZ * f
      );
      tangent.set(targetX - startX, deltaY * (0.25 + 1.5 * f), targetZ - startZ).normalize();
      normal.set(1, 0, 0).cross(tangent).normalize();
      binormal.crossVectors(tangent, normal).normalize();
      const fallMeters = Math.max(0, (startY - center.y) * SCENE_UNIT_METERS);
      const radius = (0.014 + 0.01 * amount) * jetRadiusScale(fallMeters);
      for (let side = 0; side < JET_SIDES; side++) {
        const angle = (side / JET_SIDES) * TAU;
        const c = Math.cos(angle) * radius,
          s = Math.sin(angle) * radius;
        attribute.setXYZ(
          i * JET_SIDES + side,
          center.x + normal.x * c + binormal.x * s,
          center.y + normal.y * c + binormal.y * s,
          center.z + normal.z * c + binormal.z * s
        );
      }
    }
    attribute.needsUpdate = true;
    stream.geometry.computeVertexNormals();
  }

  const drain = Math.max(0, state.drain ?? 0);
  // Faster drainage blends into continuous threads so packet cycles do not
  // alias at accelerated replay speeds. The actual rate remains in the solver.
  const continuous = clamp((drain - 2.5) / 1.5);
  drops.visible = drain > 0.006 && continuous < 0.99;
  drops.material.opacity = 0.88 * (1 - continuous);
  if (drops.visible) {
    const count = Math.max(1, Math.min(12, Math.ceil(drain * 4)));
    drops.count = count;
    for (let i = 0; i < count; i++) {
      const angle = ((i % dripper.outlets) * TAU) / dripper.outlets;
      // Each visible packet retains its phase even when the active count changes.
      const phase = ((state.drainDropProgress ?? 0) + i * 0.381966) % 1;
      dummy.position.set(
        Math.cos(angle) * dripper.outletRadius,
        dripper.drainY - (dripper.drainY - liquidY) * phase * phase,
        Math.sin(angle) * dripper.outletRadius
      );
      dummy.rotation.set(0, 0, 0);
      const s = 0.55 + Math.min(1, drain * 0.3);
      dummy.scale.set(s, s * (1.05 + phase * 0.9), s);
      dummy.updateMatrix();
      drops.setMatrixAt(i, dummy.matrix);
    }
    drops.instanceMatrix.needsUpdate = true;
  }

  drainThreads.visible = continuous > 0.01;
  drainThreads.material.opacity = 0.8 * continuous;
  if (drainThreads.visible) {
    drainThreads.count = dripper.outlets;
    const height = Math.max(0.001, dripper.drainY - liquidY);
    const width = clamp(Math.sqrt(drain / dripper.outlets / 2), 0.65, 2.2);
    for (let index = 0; index < dripper.outlets; index++) {
      const angle = (index * TAU) / dripper.outlets;
      dummy.position.set(
        Math.cos(angle) * dripper.outletRadius,
        dripper.drainY - height / 2,
        Math.sin(angle) * dripper.outletRadius
      );
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(width, height, width);
      dummy.updateMatrix();
      drainThreads.setMatrixAt(index, dummy.matrix);
    }
    drainThreads.instanceMatrix.needsUpdate = true;
  }
}
