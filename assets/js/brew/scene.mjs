import * as THREE from 'three';
import { cameraPose, frameCamera } from './camera.mjs';
import { visualEquipment } from './equipment-visuals.mjs';
import {
  createVessel,
  createCoffee,
  createStream,
  updateCoffee,
  updateStream
} from './vessels.mjs';

const BACKGROUND = 0x0e0e0e;
const DRY_PAPER = new THREE.Color(0xe5e3e0);
const WET_PAPER = new THREE.Color(0x9d9182);

function disposeObjects(root, excludeTextures = new Set()) {
  const geometries = new Set(),
    materials = new Set(),
    textures = new Set();
  root.traverse((object) => {
    if (object.isInstancedMesh) object.dispose();
    if (object.geometry) geometries.add(object.geometry);
    if (!object.material) return;
    for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
      materials.add(material);
      for (const property of Object.values(material)) {
        if (property?.isTexture && !excludeTextures.has(property)) textures.add(property);
      }
    }
  });
  for (const geometry of geometries) geometry.dispose();
  for (const material of materials) material.dispose();
  for (const texture of textures) texture.dispose();
}

// Build softbox reflections from simple area cards: no external HDR or
// extra light/shadow passes. The separate stage gradient isn't a light source.
function createStudioEnvironment(renderer) {
  const studio = new THREE.Scene();
  studio.background = new THREE.Color(0x191919);
  const cards = [
    { width: 2.6, height: 5.5, intensity: 4.7, position: [-4, 3.1, 4], roll: -0.12 },
    { width: 1.7, height: 4.3, intensity: 2.7, position: [4, 2.9, -2], roll: 0.18 },
    { width: 3.8, height: 3.4, intensity: 1.85, position: [0, 6, -1.5], roll: 0 },
    { width: 4.5, height: 3.0, intensity: 0.66, position: [3, 1, 5], roll: 0 }
  ];
  for (const { width, height, intensity, position, roll } of cards) {
    const card = new THREE.Mesh(
      new THREE.PlaneGeometry(width, height),
      new THREE.MeshBasicMaterial({
        color: new THREE.Color().setScalar(intensity),
        toneMapped: false
      })
    );
    card.position.set(...position);
    card.lookAt(0, 1.55, 0);
    card.rotateZ(roll);
    studio.add(card);
  }
  const pmrem = new THREE.PMREMGenerator(renderer);
  const environment = pmrem.fromScene(studio, 0.065);
  disposeObjects(studio);
  pmrem.dispose();
  return environment;
}

/**
 * Own the WebGL resources for one studio canvas. The caller supplies playback
 * state and destroys the scene when LiveView removes the hook.
 */
export function createScene(canvas) {
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: false,
    powerPreference: 'low-power'
  });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.transmissionResolutionScale = 0.55;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(BACKGROUND);
  // The dark backdrop is art-directed, independent of the product light cards.
  const camera = new THREE.PerspectiveCamera(36, 1, 0.1, 50);

  const environment = createStudioEnvironment(renderer);
  scene.environment = environment.texture;
  scene.environmentIntensity = 0.92;

  scene.add(new THREE.HemisphereLight(0xf7f7f7, 0x343434, 0.37));
  const key = new THREE.DirectionalLight(0xffffff, 1.1);
  key.position.set(-4, 6, 3);
  scene.add(key);
  const fill = new THREE.DirectionalLight(0xf7f7f7, 0.66);
  fill.position.set(3, 4, -3);
  scene.add(fill);

  // Screen-space lighting design: independent of the PBR light cards and
  // camera angle. A broad graphite center fades to near-black edges.
  const stage = document.createElement('canvas');
  stage.width = stage.height = 512;
  const stageContext = stage.getContext('2d');
  const stageGradient = stageContext.createRadialGradient(256, 241, 0, 256, 241, 310);
  stageGradient.addColorStop(0, '#363636');
  stageGradient.addColorStop(0.24, '#282828');
  stageGradient.addColorStop(0.58, '#181818');
  stageGradient.addColorStop(0.93, '#0e0e0e');
  stageGradient.addColorStop(1, '#0a0a0a');
  stageContext.fillStyle = stageGradient;
  stageContext.fillRect(0, 0, 512, 512);
  const stageTexture = new THREE.CanvasTexture(stage);
  stageTexture.colorSpace = THREE.SRGBColorSpace;
  scene.background = stageTexture;

  // Inexpensive contact shadow and graded penumbra, independent of GPU tiers.
  const shadowCanvas = document.createElement('canvas');
  shadowCanvas.width = shadowCanvas.height = 128;
  const context = shadowCanvas.getContext('2d');
  const gradient = context.createRadialGradient(64, 64, 5, 64, 64, 64);
  gradient.addColorStop(0, 'rgba(0,0,0,.67)');
  gradient.addColorStop(0.3, 'rgba(0,0,0,.48)');
  gradient.addColorStop(0.62, 'rgba(0,0,0,.15)');
  gradient.addColorStop(1, 'rgba(0,0,0,0)');
  context.fillStyle = gradient;
  context.fillRect(0, 0, 128, 128);
  const shadowTexture = new THREE.CanvasTexture(shadowCanvas);
  const shadow = new THREE.Mesh(
    new THREE.PlaneGeometry(3.5, 2.7),
    new THREE.MeshBasicMaterial({ map: shadowTexture, transparent: true, depthWrite: false })
  );
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.set(0.1, 0.005, 0);
  scene.add(shadow);

  const stream = createStream();
  scene.add(stream.group);

  let vessel = null,
    coffee = null,
    profileKey = null;
  function switchEquipment(profile, transmission) {
    const nextKey = `${profile.dripper.id}:${profile.server.id}:${profile.pleats}:${transmission}`;
    if (nextKey === profileKey) return;
    const nextVessel = createVessel(profile, { transmission });
    let nextCoffee;
    try {
      nextCoffee = createCoffee(profile);
    } catch (error) {
      disposeObjects(nextVessel);
      throw error;
    }
    if (vessel) {
      scene.remove(vessel, coffee.group);
      disposeObjects(vessel);
      disposeObjects(coffee.group);
    }
    vessel = nextVessel;
    coffee = nextCoffee;
    profileKey = nextKey;
    scene.add(vessel, coffee.group);
    canvas.dataset.dripperProfile = profile.dripper.id;
    canvas.dataset.serverProfile = profile.server.id;
  }

  let disposed = false;
  function dispose() {
    if (disposed) return;
    disposed = true;
    disposeObjects(scene, new Set([environment.texture, shadowTexture]));
    shadowTexture.dispose();
    stageTexture.dispose();
    environment.dispose();
    renderer.dispose();
    delete canvas.dataset.dripperProfile;
    delete canvas.dataset.serverProfile;
  }

  let lastWidth = 0,
    lastHeight = 0,
    smoothed = null,
    lastTime = 0,
    aimOffset = null;
  function draw(state) {
    if (disposed) return;
    const { width, height } = canvas.getBoundingClientRect();
    if (!width || !height) return;
    const resized = width !== lastWidth || height !== lastHeight;
    if (resized) {
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, width < 600 ? 1.15 : 1.5));
      renderer.setSize(width, height, false);
      camera.aspect = width / height;
      lastWidth = width;
      lastHeight = height;
    }
    const profile = visualEquipment(state.equipment);
    // Desktop shares one lower-resolution transmission buffer across glass.
    // Mobile keeps the cheaper Fresnel-based dielectric approximation.
    switchEquipment(profile, width >= 800);
    const wanted = frameCamera(cameraPose(state), width / height);
    const now = performance.now();
    const blend = !lastTime ? 1 : 1 - Math.exp(-Math.min(0.1, (now - lastTime) / 1000) * 5);
    lastTime = now;
    // A relaxed hero framing in Auto idle; brewing cues retain their established
    // framing, and the offset eases with the camera rather than popping.
    const idleHero = state.idle && state.cameraMode === 'auto';
    const wantedOffset = idleHero ? (width < 600 ? 0.064 : 0.07) : width < 600 ? 0.13 : 0.12;
    const nextOffset =
      aimOffset === null ? wantedOffset : aimOffset + (wantedOffset - aimOffset) * blend;
    if (resized || aimOffset === null || Math.abs(nextOffset - aimOffset) > 0.00002) {
      aimOffset = nextOffset;
      camera.setViewOffset(width, height, 0, height * aimOffset, width, height);
    }
    if (!smoothed) smoothed = { ...wanted };
    for (const key of Object.keys(wanted)) smoothed[key] += (wanted[key] - smoothed[key]) * blend;
    camera.position.set(smoothed.x, smoothed.y, smoothed.z);
    camera.lookAt(0, smoothed.targetY, 0);
    if (Math.abs(smoothed.fov - camera.fov) > 0.01) {
      camera.fov = smoothed.fov;
      camera.updateProjectionMatrix();
    }
    const paper = vessel.userData.paperMaterial;
    const absorption = Math.max(0, Math.min(1, state.retainedFraction ?? 0));
    paper.color.copy(DRY_PAPER).lerp(WET_PAPER, 0.48 * absorption);
    const liquid = updateCoffee(coffee, state);
    updateStream(stream, state, liquid, profile.dripper);
    renderer.render(scene, camera);
  }
  return { draw, dispose, backend: 'webgl' };
}
