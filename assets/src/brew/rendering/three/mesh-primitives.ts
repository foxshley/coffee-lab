import * as THREE from 'three';

export const TAU = Math.PI * 2;
export const clamp = (value: number, min = 0, max = 1) => Math.max(min, Math.min(max, value));

// Repeatable pseudo-random values keep textures and particles consistent when seeking.
export function seededRandom(seed: number) {
  const value = Math.sin(seed * 127.1 + 37.91) * 43758.5453;
  return value - Math.floor(value);
}

export const mesh = <G extends THREE.BufferGeometry, M extends THREE.Material>(
  geometry: G,
  material: M
) => new THREE.Mesh(geometry, material);
export const lathe = <M extends THREE.Material>(
  profile: readonly (readonly [number, number])[],
  material: M,
  segments = 64
) =>
  mesh(
    new THREE.LatheGeometry(
      profile.map(([r, y]) => new THREE.Vector2(r, y)),
      segments
    ),
    material
  );

export function ring<M extends THREE.Material>(
  radius: number,
  y: number,
  thickness: number,
  material: M,
  segments = 64
) {
  const object = mesh(new THREE.TorusGeometry(radius, thickness, 7, segments), material);
  object.rotation.x = Math.PI / 2;
  object.position.y = y;

  return object;
}

export function disk<M extends THREE.Material>(
  radius: number,
  y: number,
  material: M,
  segments = 64
) {
  const object = mesh(new THREE.CircleGeometry(radius, segments), material);
  object.rotation.x = -Math.PI / 2;
  object.position.y = y;

  return object;
}
