import * as THREE from 'three';
import { TAU, seededRandom } from './mesh-primitives';
import { radiusAt } from '../equipment-visuals';
import type { DripperProfile, VesselMaterial } from '../equipment-visuals';

type GlassFinish = 'brewer' | 'collector';

// Thin-walled desktop dielectric. On phones, approximate grazing-angle
// reflections without reading a separate transmission buffer per frame.
export function glassMaterial(
  kind: VesselMaterial = 'clear',
  transmission = false,
  thickness = 0.045,
  finish: GlassFinish = 'brewer'
) {
  const smoke = kind === 'smoke';
  const collector = finish === 'collector';
  const material = new THREE.MeshPhysicalMaterial({
    color: smoke ? 0xb6b8bd : 0xffffff,
    metalness: 0,
    roughness: smoke ? 0.14 : collector ? 0.073 : 0.059,
    ior: 1.46,
    specularIntensity: 1,
    envMapIntensity: collector ? 1.65 : 1.5,
    transparent: !transmission,
    depthWrite: false,
    ...(transmission
      ? {
          transmission: collector ? 0.95 : 0.96,
          thickness,
          attenuationColor: smoke ? 0xaaa9ae : 0xebf3ef,
          attenuationDistance: smoke ? 0.38 : 5.0
        }
      : {})
  });
  if (transmission) {
    if (!collector) return material;

    // Clear pressed glass has a brighter grazing silhouette than its
    // transmitted centre. Approximate the broad room reflection missing
    // from the small procedural studio without adding another render pass.
    material.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <opaque_fragment>',
        `float edge = pow(1.0 - clamp(abs(dot(normal, normalize(vViewPosition))), 0.0, 1.0), 2.3);
outgoingLight += vec3(0.065) * edge;
#include <opaque_fragment>`
      );
    };
    material.customProgramCacheKey = () => 'coffee-transmissive-collector';

    return material;
  }

  material.onBeforeCompile = (shader) => {
    // Keep grazing-angle reflections without a separate color-buffer pass.
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <opaque_fragment>',
      `float edge = pow(1.0 - clamp(abs(dot(normal, normalize(vViewPosition))), 0.0, 1.0), 2.3);
float reflection = smoothstep(0.018, 0.19, max(max(totalSpecular.r, totalSpecular.g), totalSpecular.b));
diffuseColor.a = clamp(${smoke ? '0.16' : '0.055'} + 0.52 * edge + 0.78 * reflection, 0.0, 0.92);
outgoingLight += vec3(${collector ? '0.13' : '0.11'}) * edge;
#include <opaque_fragment>`
    );
  };
  material.customProgramCacheKey = () =>
    `coffee-thin-dielectric-${smoke ? 'smoke' : 'clear'}-${finish}`;

  return material;
}

export function vesselMaterial(
  kind: VesselMaterial,
  transmission: boolean,
  finish: GlassFinish = 'brewer'
) {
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
  return glassMaterial(kind, transmission, 0.045, finish);
}

/**
 * The integrated ceramic flange sits beneath a broad cone. Bake the soft
 * occlusion gradient into this static mesh instead of enabling shadow maps.
 * Vertex colours modulate the white glaze, preserving its normal highlights.
 */
export function shadeCeramicBase(geometry: THREE.BufferGeometry, profile: DripperProfile) {
  const positions = geometry.attributes.position;
  const colors = new Float32Array(positions.count * 3);
  const stem = radiusAt(profile.contour, profile.floorY);
  const penumbra = profile.baseRadius * 0.31;

  for (let vertex = 0; vertex < positions.count; vertex++) {
    const radius = Math.hypot(positions.getX(vertex), positions.getZ(vertex));
    const distance = Math.max(0, radius - stem);
    const shade = 0.82 - 0.37 * Math.exp(-((distance / penumbra) ** 2));
    colors.set([shade, shade, shade], vertex * 3);
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
}

// Procedural cellulose fibers and microtexture: no licensed external assets.
export function grainTexture(kind: 'paper' | 'coffee') {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;

  const context = canvas.getContext('2d');
  if (!context) throw new Error('Canvas 2D unavailable');
  const image = context.createImageData(size, size);
  const paper = kind === 'paper';

  for (let i = 0; i < size * size; i++) {
    const v = seededRandom(i + 1);
    const shade = paper ? 208 + 38 * v : 24 + 57 * v;
    image.data.set([shade, paper ? shade : shade * 0.59, paper ? shade : shade * 0.38, 255], i * 4);
  }

  context.putImageData(image, 0, 0);

  if (paper) {
    context.lineWidth = 0.6;

    for (let i = 0; i < 540; i++) {
      const x = seededRandom(i + 1031) * size,
        y = seededRandom(i + 301) * size;
      const length = 1 + seededRandom(i + 201) * 5,
        theta = seededRandom(i + 667) * TAU;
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
