import * as THREE from 'three';
import { SCENE_UNIT_METERS } from '../equipment-visuals';
import { TAU, clamp, mesh } from './mesh-primitives';
import { gooseneckGeometry, POUR_ORIGIN } from './vessel-shapes';
import { jetRadiusScale } from '../../simulation/water-motion';
import type { DripperProfile } from '../equipment-visuals';
import type { LiquidVisual } from './coffee-visuals';
import type { RenderState } from '../types';

type StreamVisual = ReturnType<typeof createStream>;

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

function updateInflow(
  visual: StreamVisual,
  state: RenderState,
  { surfaceY, surfaceRadius }: LiquidVisual
) {
  const { spout, stream, center, tangent, normal, binormal } = visual;
  const amount = clamp(state.stream ?? 0);
  const time = state.t ?? 0;
  spout.visible = stream.visible = amount > 0.005;

  if (stream.visible) {
    // Pours remain continuous and land inside the selected dripper's bed.
    const spread = Math.min(0.26, surfaceRadius * 0.62);
    const targetX = Math.sin(time * 0.38) * spread,
      targetZ = Math.cos(time * 0.38) * spread * 0.73;
    const [startX, startY, startZ] = POUR_ORIGIN;
    const deltaY = surfaceY - startY;
    const attribute = stream.geometry.attributes.position;

    for (let i = 0; i <= JET_SEGMENTS; i++) {
      const progress = i / JET_SEGMENTS;
      center.set(
        startX * (1 - progress) + targetX * progress,
        startY + deltaY * (progress * 0.25 + progress * progress * 0.75),
        startZ * (1 - progress) + targetZ * progress
      );
      tangent.set(targetX - startX, deltaY * (0.25 + 1.5 * progress), targetZ - startZ).normalize();
      normal.set(1, 0, 0).cross(tangent).normalize();
      binormal.crossVectors(tangent, normal).normalize();

      const fallMeters = Math.max(0, (startY - center.y) * SCENE_UNIT_METERS);
      const radius = (0.014 + 0.01 * amount) * jetRadiusScale(fallMeters);

      for (let side = 0; side < JET_SIDES; side++) {
        const angle = (side / JET_SIDES) * TAU;
        const cosine = Math.cos(angle) * radius;
        const sine = Math.sin(angle) * radius;
        attribute.setXYZ(
          i * JET_SIDES + side,
          center.x + normal.x * cosine + binormal.x * sine,
          center.y + normal.y * cosine + binormal.y * sine,
          center.z + normal.z * cosine + binormal.z * sine
        );
      }
    }

    attribute.needsUpdate = true;
    stream.geometry.computeVertexNormals();
  }
}

function updateDrainage(
  visual: StreamVisual,
  state: RenderState,
  liquidY: number,
  dripper: DripperProfile
) {
  const { drops, drainThreads, dummy } = visual;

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

      const scale = 0.55 + Math.min(1, drain * 0.3);
      dummy.scale.set(scale, scale * (1.05 + phase * 0.9), scale);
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

/** Apply inflow and drainage independently using the current replay sample. */
export function updateStream(
  visual: StreamVisual,
  state: RenderState,
  fill: LiquidVisual,
  dripper: DripperProfile
) {
  updateInflow(visual, state, fill);
  updateDrainage(visual, state, fill.liquidY, dripper);
}
