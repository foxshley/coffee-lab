import * as THREE from 'three';
import { baseProfile, dripperShell, filterWall, moldedHandle, serverShell } from './vessel-shapes';
import { TAU, mesh, lathe, disk } from './mesh-primitives';
import { glassMaterial, vesselMaterial, grainTexture, shadeCeramicBase } from './vessel-materials';
import { radiusAt } from '../equipment-visuals';
import type { DripperProfile, ServerProfile, VisualProfile } from '../equipment-visuals';

interface VesselOptions {
  transmission?: boolean;
  paperMap?: THREE.Texture;
}

// Assemble the selected brewer, filter and collection vessel. Liquid and
// pour motion are independent scene objects.
function serverHandle(server: ServerProfile, material: THREE.Material, transmission: boolean) {
  const porcelain = server.material === 'glazed';
  const top = 1.23;
  const bottom = 0.36;
  const handleMaterial = porcelain
    ? material
    : glassMaterial('clear', transmission, 0.095, 'collector');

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

function brewerHandle(dripper: DripperProfile, material: THREE.Material) {
  const top = dripper.rimY - 0.22;
  const bottom = dripper.rimY - 0.75;
  const weldedRadius = (height: number) =>
    radiusAt(dripper.contour, height) + dripper.thickness * 0.42;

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

function beakerTicks(server: ServerProfile) {
  const positions = [];
  const normals = [];
  // Decorative etched graduations, not an exposed measurement scale.
  for (let i = 0; i < 7; i++) {
    const y = 0.33 + 0.132 * i;
    const width = i % 2 === 0 ? 0.12 : 0.075;
    const radius = radiusAt(server.contour, y + 0.048) + 0.038;
    const point = (x: number, height: number) => [x, height, Math.sqrt(radius * radius - x * x)];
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

export function createVessel(
  { dripper, server, pleats }: VisualProfile,
  { transmission = false, paperMap }: VesselOptions = {}
) {
  const group = new THREE.Group();
  const collectorMaterial = vesselMaterial(server.material, transmission, 'collector');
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
  const ceramicBase =
    dripper.material === 'glazed' && brewerMaterial instanceof THREE.MeshStandardMaterial;
  const baseMaterial = ceramicBase
    ? brewerMaterial.clone()
    : dripper.material === 'clear'
      ? brewerMaterial
      : new THREE.MeshStandardMaterial({ color: 0x242525, roughness: 0.58, metalness: 0 });
  const base = lathe(baseProfile(dripper), baseMaterial, 72);
  if (ceramicBase && baseMaterial instanceof THREE.MeshStandardMaterial) {
    shadeCeramicBase(base.geometry, dripper);
    baseMaterial.vertexColors = true;
  }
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
