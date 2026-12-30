import * as THREE from 'three';
import { cameraPose, easeCameraPose, frameCamera, sceneFraming } from './camera';
import { createCoffee, updateCoffee } from './coffee-visuals';
import { createStream, updateStream } from './pour-stream';
import { createVessel } from './vessels';
import { serverFootY } from './vessel-shapes';
import { createVesselTextures } from './vessel-materials';
import { visualEquipment } from '../equipment-visuals';
import type { RenderState, SceneViewport } from '../types';
import type { VisualProfile } from '../equipment-visuals';

const BACKGROUND = 0x0e0e0e;
const DRY_PAPER = new THREE.Color(0xece7db);
const WET_PAPER = new THREE.Color(0xa99885);

function disposeObjects(root: THREE.Object3D, excludeTextures = new Set<THREE.Texture>()) {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  const textures = new Set<THREE.Texture>();
  root.traverse((object) => {
    if (object instanceof THREE.InstancedMesh) object.dispose();
    if (!(object instanceof THREE.Mesh)) return;
    if (object.geometry) geometries.add(object.geometry);
    if (!object.material) return;
    for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
      materials.add(material);

      for (const property of Object.values(material)) {
        if (property instanceof THREE.Texture && !excludeTextures.has(property))
          textures.add(property);
      }
    }
  });
  for (const geometry of geometries) geometry.dispose();
  for (const material of materials) material.dispose();
  for (const texture of textures) texture.dispose();
}

// Build softbox reflections from simple area cards: no external HDR or
// extra light/shadow passes. The separate stage gradient isn't a light source.
function createStudioEnvironment(renderer: THREE.WebGLRenderer) {
  const studio = new THREE.Scene();
  studio.background = new THREE.Color(0x191919);

  const cards: {
    width: number;
    height: number;
    intensity: number;
    position: [number, number, number];
    roll: number;
    targetY?: number;
  }[] = [
    { width: 2.85, height: 5.2, intensity: 4.4, position: [-4, 3.3, 4], roll: -0.12 },
    { width: 0.85, height: 4.5, intensity: 3.3, position: [4, 2.4, -2], roll: 0.12 },
    { width: 4.3, height: 3.2, intensity: 1.92, position: [0, 6, -1.5], roll: 0 },
    { width: 3.8, height: 1.5, intensity: 0.72, position: [3, 1.1, 5], roll: 0 },
    // A low strip box reveals the curved glass edge against the charcoal stage.
    {
      width: 1.1,
      height: 2.8,
      intensity: 3.35,
      position: [-3.4, 1.0, 1.3],
      roll: 0.08,
      targetY: 0.7
    },
    // Narrow, lower camera-side reflection for the server's handle and heel.
    {
      width: 0.67,
      height: 3.1,
      intensity: 2.4,
      position: [3.5, 1.08, 2.1],
      roll: -0.04,
      targetY: 0.78
    }
  ];

  for (const { width, height, intensity, position, roll, targetY = 1.55 } of cards) {
    const card = new THREE.Mesh(
      new THREE.PlaneGeometry(width, height),
      new THREE.MeshBasicMaterial({
        color: new THREE.Color().setScalar(intensity),
        toneMapped: false
      })
    );
    card.position.set(...position);
    card.lookAt(0, targetY, 0);
    card.rotateZ(roll);
    studio.add(card);
  }

  const pmrem = new THREE.PMREMGenerator(renderer);
  const environment = pmrem.fromScene(studio, 0.034);
  disposeObjects(studio);
  pmrem.dispose();

  return environment;
}

/**
 * Own the WebGL resources for one studio canvas. The caller supplies playback
 * state and destroys the scene when LiveView removes the hook.
 */
export function createScene(
  canvas: HTMLCanvasElement,
  viewport: () => SceneViewport = () => ({ top: 0, bottom: canvas.clientHeight })
) {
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
  scene.environmentIntensity = 0.94;

  scene.add(new THREE.HemisphereLight(0xf8f8fa, 0x343434, 0.44));

  const key = new THREE.DirectionalLight(0xffffff, 1.02);
  key.position.set(-4, 6, 3);
  scene.add(key);

  const fill = new THREE.DirectionalLight(0xf7f7f7, 0.52);
  fill.position.set(3, 4, -3);
  scene.add(fill);

  // Screen-space lighting design: independent of the PBR light cards and
  // camera angle. A broad graphite center fades to near-black edges.
  const stage = document.createElement('canvas');
  stage.width = stage.height = 512;

  const stageContext = stage.getContext('2d');
  if (!stageContext) throw new Error('Canvas 2D unavailable');
  const stageGradient = stageContext.createRadialGradient(235, 224, 0, 235, 224, 345);
  stageGradient.addColorStop(0, '#3b3b3b');
  stageGradient.addColorStop(0.2, '#303030');
  stageGradient.addColorStop(0.48, '#242424');
  stageGradient.addColorStop(0.76, '#151515');
  stageGradient.addColorStop(1, '#0d0d0d');
  stageContext.fillStyle = stageGradient;
  stageContext.fillRect(0, 0, 512, 512);

  const stageTexture = new THREE.CanvasTexture(stage);
  stageTexture.colorSpace = THREE.SRGBColorSpace;
  scene.background = stageTexture;

  // A tight contact patch under the heel and a wider cast shadow share one
  // transparent draw call. The effect does not require a shadow map.
  const shadowCanvas = document.createElement('canvas');
  shadowCanvas.width = shadowCanvas.height = 128;

  const context = shadowCanvas.getContext('2d');
  if (!context) throw new Error('Canvas 2D unavailable');
  const penumbra = context.createRadialGradient(71, 61, 2, 71, 61, 56);
  penumbra.addColorStop(0, 'rgba(0,0,0,.54)');
  penumbra.addColorStop(0.49, 'rgba(0,0,0,.34)');
  penumbra.addColorStop(0.79, 'rgba(0,0,0,.085)');
  penumbra.addColorStop(1, 'rgba(0,0,0,0)');
  context.fillStyle = penumbra;
  context.fillRect(0, 0, 128, 128);

  const contact = context.createRadialGradient(60, 67, 2, 60, 67, 28);
  contact.addColorStop(0, 'rgba(0,0,0,.68)');
  contact.addColorStop(0.78, 'rgba(0,0,0,.52)');
  contact.addColorStop(1, 'rgba(0,0,0,0)');
  context.fillStyle = contact;
  context.fillRect(0, 0, 128, 128);

  const shadowTexture = new THREE.CanvasTexture(shadowCanvas);
  const shadow = new THREE.Mesh(
    new THREE.PlaneGeometry(1, 1),
    new THREE.MeshBasicMaterial({
      map: shadowTexture,
      depthWrite: false,
      // Blend in the opaque pass, before glass transmission. Rendering a
      // transparent shadow after refractive glass would paint the contact
      // patch across the vessel rather than refracting the surface beneath it.
      blending: THREE.CustomBlending,
      blendSrc: THREE.SrcAlphaFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
      blendSrcAlpha: THREE.OneFactor,
      blendDstAlpha: THREE.OneMinusSrcAlphaFactor
    })
  );
  shadow.rotation.x = -Math.PI / 2;
  shadow.renderOrder = -1;
  shadow.position.set(0.08, 0.052, -0.06);
  scene.add(shadow);

  const surfaceTextures = createVesselTextures();
  const retainedTextures = new Set(Object.values(surfaceTextures));
  const stream = createStream();
  scene.add(stream.group);

  let vessel: ReturnType<typeof createVessel> | null = null;
  let coffee: ReturnType<typeof createCoffee> | null = null;
  let profileKey: string | null = null;

  function switchEquipment(profile: VisualProfile, transmission: boolean) {
    const nextKey = `${profile.dripper.id}:${profile.server.id}:${profile.pleats}:${transmission}`;
    if (nextKey === profileKey) return;
    const nextVessel = createVessel(profile, { transmission, paperMap: surfaceTextures.paper });
    let nextCoffee;

    try {
      nextCoffee = createCoffee(profile, surfaceTextures.coffee);
    } catch (error) {
      disposeObjects(nextVessel, retainedTextures);
      throw error;
    }

    if (vessel && coffee) {
      scene.remove(vessel, coffee.group);
      disposeObjects(vessel, retainedTextures);
      disposeObjects(coffee.group, retainedTextures);
    }

    vessel = nextVessel;
    coffee = nextCoffee;
    profileKey = nextKey;

    const foot = profile.server.contour[0][1];
    shadow.scale.set(4.8 * foot, 4.05 * foot, 1);
    shadow.position.y = serverFootY(profile.server) - 0.003;
    scene.add(vessel, coffee.group);
    canvas.dataset.dripperProfile = profile.dripper.id;
    canvas.dataset.serverProfile = profile.server.id;
  }

  let disposed = false;

  function dispose() {
    if (disposed) return;
    disposed = true;
    disposeObjects(scene, new Set([environment.texture, shadowTexture, ...retainedTextures]));
    for (const texture of retainedTextures) texture.dispose();
    shadowTexture.dispose();
    stageTexture.dispose();
    environment.dispose();
    renderer.dispose();
    delete canvas.dataset.dripperProfile;
    delete canvas.dataset.serverProfile;
  }

  let lastWidth = 0;
  let lastHeight = 0;

  let smoothedPose: ReturnType<typeof cameraPose> | null = null;
  let lastTime: number | null = null;
  let safeFraming: ReturnType<typeof sceneFraming> | null = null;
  let appliedOffset: { x: number; y: number } | null = null;

  function draw(state: RenderState) {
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

    const now = performance.now();
    const elapsed = lastTime === null ? 0 : (now - lastTime) / 1000;
    lastTime = now;
    smoothedPose = easeCameraPose(smoothedPose, cameraPose(state), elapsed);

    const blend = 1 - Math.exp(-Math.min(0.1, elapsed) * 4.8);
    const wanted = sceneFraming(
      width,
      height,
      viewport(),
      !state.idle && state.cameraMode === 'auto'
    );

    // Ease changes in available screen space just as we ease camera poses.
    // The camera still sees the full viewport; the subject occupies the free region.
    safeFraming = safeFraming
      ? {
          offsetX: safeFraming.offsetX + (wanted.offsetX - safeFraming.offsetX) * blend,
          offsetY: safeFraming.offsetY + (wanted.offsetY - safeFraming.offsetY) * blend,
          distanceScale:
            safeFraming.distanceScale + (wanted.distanceScale - safeFraming.distanceScale) * blend
        }
      : wanted;

    const pose = [...smoothedPose] as ReturnType<typeof cameraPose>;
    pose[2] *= safeFraming.distanceScale;
    const framing = frameCamera(pose, width / height);
    if (
      resized ||
      !appliedOffset ||
      Math.abs(appliedOffset.x - safeFraming.offsetX) > 0.35 ||
      Math.abs(appliedOffset.y - safeFraming.offsetY) > 0.35
    ) {
      appliedOffset = { x: safeFraming.offsetX, y: safeFraming.offsetY };
      camera.setViewOffset(width, height, appliedOffset.x, appliedOffset.y, width, height);
    }
    camera.position.set(framing.x, framing.y, framing.z);
    camera.lookAt(0, framing.targetY, 0);

    if (Math.abs(framing.fov - camera.fov) > 0.01) {
      camera.fov = framing.fov;
      camera.updateProjectionMatrix();
    }

    if (!vessel || !coffee) throw new Error('Missing equipment geometry');
    const paper = vessel.userData.paperMaterial as THREE.MeshStandardMaterial;
    const absorption = Math.max(0, Math.min(1, state.retainedFraction ?? 0));
    paper.color.copy(DRY_PAPER).lerp(WET_PAPER, 0.48 * absorption);

    const liquid = updateCoffee(coffee, state);
    updateStream(stream, state, liquid, profile.dripper);
    renderer.render(scene, camera);

    return liquid.displayCapped;
  }

  function resetClock() {
    lastTime = null;
  }

  return { draw, dispose, resetClock, backend: 'webgl' };
}
