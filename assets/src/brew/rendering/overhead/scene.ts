import { dripperFillLevels, radiusAt, visualEquipment } from '../equipment-visuals';
import type { RenderState, SceneViewport } from '../types';

type OverheadGeometry = ReturnType<typeof overheadGeometry>;

const TAU = Math.PI * 2;
const clamp = (value: number, min = 0, max = 1) => Math.max(min, Math.min(max, value));

// Fixed grain positions make the drawing repeatable when seeking or pausing.
const random = (seed: number) => {
  const number = Math.sin(seed * 127.1 + 37.91) * 43758.5453;
  return number - Math.floor(number);
};
const GRAINS = Array.from({ length: 360 }, (_, index) => {
  const angle = random(index + 2) * TAU;
  const radius = Math.sqrt(random(index + 191));

  return {
    x: Math.cos(angle) * radius,
    y: Math.sin(angle) * radius,
    size: 0.004 + random(index + 301) * 0.009
  };
});

export function overheadLayout(
  width: number,
  top: number,
  bottom: number,
  rimRadius: number,
  hasHandle?: boolean
) {
  const handle = hasHandle ? rimRadius * 0.55 : 0;
  const availableHeight = Math.max(1, bottom - top);
  const scale = Math.min(
    (width * 0.82) / (2 * rimRadius + handle),
    (availableHeight * 0.85) / (2 * rimRadius),
    250
  );

  return {
    x: width / 2 - (handle * scale) / 2,
    y: top + availableHeight / 2,
    scale
  };
}

export function overheadGeometry(state: RenderState) {
  const profile = visualEquipment(state.equipment);
  const { dripper, server } = profile;
  const dose =
    typeof state.coffeeG === 'number' && Number.isFinite(state.coffeeG) && state.coffeeG > 0
      ? state.coffeeG
      : 6;
  const fill = dripperFillLevels(profile, {
    coffeeG: dose,
    retainedFraction: clamp(state.retainedFraction ?? 0),
    bloom: clamp(state.bloom ?? 0),
    pooledG: Math.max(0, state.pooledG ?? 0),
    surfaceClearG: state.surfaceClearG ?? 0.25
  });
  const innerRadius = radiusAt(dripper.contour, dripper.rimY);

  return {
    profile,
    innerRadius,
    rimRadius: innerRadius + dripper.thickness,
    bedRadius: Math.max(0.015, fill.bedRadius),
    surfaceRadius: Math.max(0.015, fill.surfaceRadius),
    wet: fill.wet,
    displayCapped: fill.displayCapped || (state.drainedG ?? 0) > server.capacityMl
  };
}

function circle(context: CanvasRenderingContext2D, x: number, y: number, radius: number) {
  context.beginPath();
  context.arc(x, y, Math.max(radius, 0), 0, TAU);
}

function fillCircle(
  context: CanvasRenderingContext2D,
  radius: number,
  color: string | CanvasGradient,
  x = 0,
  y = 0
) {
  circle(context, x, y, radius);
  context.fillStyle = color;
  context.fill();
}

function ring(
  context: CanvasRenderingContext2D,
  radius: number,
  color: string | CanvasGradient,
  width: number,
  x = 0,
  y = 0
) {
  circle(context, x, y, radius);
  context.strokeStyle = color;
  context.lineWidth = width;
  context.stroke();
}

function drawRim(
  context: CanvasRenderingContext2D,
  { profile, innerRadius, rimRadius }: OverheadGeometry
) {
  const { dripper, pleats } = profile;
  // A flat, illustrative overhead drawing rather than another 3D scene.
  if (dripper.handle) {
    context.beginPath();
    context.moveTo(innerRadius * 0.84, -innerRadius * 0.29);
    context.bezierCurveTo(
      rimRadius * 1.57,
      -innerRadius * 0.48,
      rimRadius * 1.57,
      innerRadius * 0.48,
      innerRadius * 0.84,
      innerRadius * 0.29
    );
    context.strokeStyle = '#d6d3ce';
    context.lineWidth = innerRadius * 0.145;
    context.lineCap = 'round';
    context.stroke();
  }

  const rim = context.createRadialGradient(-rimRadius * 0.25, -rimRadius * 0.3, 0, 0, 0, rimRadius);
  rim.addColorStop(0, '#f3f0eb');
  rim.addColorStop(0.86, dripper.material === 'smoke' ? '#85888a' : '#bfc1bf');
  rim.addColorStop(0.94, '#f2efea');
  rim.addColorStop(1, '#8f9292');

  context.save();
  context.shadowColor = '#0008';
  context.shadowBlur = 18;
  context.shadowOffsetY = 12;

  if (dripper.flutes) {
    context.beginPath();
    const segments = dripper.flutes * 8;

    for (let i = 0; i <= segments; i++) {
      const theta = (i / segments) * TAU;
      const radius = rimRadius * (1 + 0.022 * Math.cos(theta * (dripper.flutes ?? 0)));
      const x = radius * Math.cos(theta);
      const y = radius * Math.sin(theta);
      if (i === 0) context.moveTo(x, y);
      else context.lineTo(x, y);
    }

    context.closePath();
    context.fillStyle = rim;
    context.fill();
  } else {
    fillCircle(context, rimRadius, rim);
  }

  context.restore();

  const paper = context.createRadialGradient(0, 0, 0, 0, 0, innerRadius);
  paper.addColorStop(0, '#a89781');
  paper.addColorStop(0.57, '#d1c8b8');
  paper.addColorStop(0.92, '#eeeae2');
  paper.addColorStop(1, '#c7bfb3');
  fillCircle(context, innerRadius * 0.985, paper);
  ring(context, innerRadius * 0.98, '#6f675f70', 0.007);

  // The filter folds follow the selected paper family, not the water solver.
  context.beginPath();

  const lines = pleats || dripper.flutes || 12;

  for (let i = 0; i < lines; i++) {
    const theta = (i / lines) * TAU;
    context.moveTo(Math.cos(theta) * innerRadius * 0.19, Math.sin(theta) * innerRadius * 0.19);
    context.lineTo(Math.cos(theta) * innerRadius * 0.95, Math.sin(theta) * innerRadius * 0.95);
  }

  context.lineWidth = pleats ? 0.014 : 0.006;
  context.strokeStyle = pleats ? '#7d706144' : '#82766820';
  context.stroke();
}

function drawBed(
  context: CanvasRenderingContext2D,
  geometry: OverheadGeometry,
  state: RenderState
) {
  const { bedRadius, surfaceRadius, wet } = geometry;
  const retained = clamp(state.retainedFraction ?? 0);
  const bloom = clamp(state.bloom ?? 0);
  const stream = clamp(state.stream ?? 0);
  const ripple = clamp(state.ripple ?? 0);
  const swirl = clamp(state.swirl ?? 0);
  const time = state.t ?? 0;

  // Bed and pool radii come from the same illustrative fill geometry as 3D.
  const bed = context.createRadialGradient(-bedRadius * 0.25, -bedRadius * 0.3, 0, 0, 0, bedRadius);
  bed.addColorStop(0, retained > 0.12 ? '#492d1c' : '#614025');
  bed.addColorStop(1, retained > 0.12 ? '#29180f' : '#352113');
  fillCircle(context, bedRadius, bed);
  context.save();
  circle(context, 0, 0, bedRadius);
  context.clip();

  context.beginPath();

  for (const grain of GRAINS) {
    const x = grain.x * bedRadius;
    const y = grain.y * bedRadius;
    const radius = grain.size * bedRadius;
    context.moveTo(x + radius, y);
    context.arc(x, y, radius, 0, TAU);
  }

  context.fillStyle = retained > 0.12 ? '#93694a77' : '#9b6c4599';
  context.fill();
  context.restore();

  if (wet) {
    const liquid = context.createRadialGradient(
      -surfaceRadius * 0.32,
      -surfaceRadius * 0.38,
      0,
      0,
      0,
      surfaceRadius
    );
    liquid.addColorStop(0, '#a36a3b88');
    liquid.addColorStop(0.65, '#50301caa');
    liquid.addColorStop(1, '#331d15e6');
    fillCircle(context, surfaceRadius, liquid);
    ring(context, surfaceRadius, '#d5a77a66', 0.008);
  }

  // The model supplies wetting, agitation and flow. These visual marks are
  // illustrative, not measured bubble counts or a prediction of extraction.
  if (bloom > 0.015) {
    const radius = wet ? surfaceRadius : bedRadius;
    context.beginPath();

    for (let i = 0; i < 30; i++) {
      const grain = GRAINS[i];
      const size = (0.009 + grain.size) * radius * bloom;
      const x = grain.x * radius * 0.93;
      const y = grain.y * radius * 0.93;
      context.moveTo(x + size, y);
      context.arc(x, y, Math.max(0.001, size), 0, TAU);
    }

    context.fillStyle = '#d0a675b0';
    context.fill();
  }

  if (wet && ripple > 0.012) {
    for (let i = 0; i < 3; i++) {
      const progress = (time * 0.16 + i / 3) % 1;
      const opacity = (1 - progress) * ripple * 0.62;
      ring(
        context,
        surfaceRadius * (0.04 + progress * 0.92),
        'rgba(248,211,168,' + opacity + ')',
        0.009
      );
    }
  }

  if (wet && swirl > 0.02) {
    context.beginPath();
    const theta = time * 0.52;
    context.arc(0, 0, surfaceRadius * 0.7, theta, theta + Math.PI * 1.25);
    context.strokeStyle = 'rgba(242,203,155,' + swirl * 0.55 + ')';
    context.lineWidth = 0.012;
    context.stroke();
  }

  if (stream > 0.012) {
    // A central flow marker represents active inflow. Pour trajectory is unknown.
    fillCircle(context, 0.018 + stream * 0.024, '#f3ebe2c9');
    ring(context, 0.045 + stream * 0.028, '#f4ddb899', 0.008);
  }
}

export function createOverheadScene(canvas: HTMLCanvasElement, viewport: () => SceneViewport) {
  const canvasContext = canvas.getContext('2d');
  if (!canvasContext) throw new Error('Canvas 2D unavailable');
  const context = canvasContext;

  let lastWidth = 0;
  let lastHeight = 0;
  let lastRatio = 0;
  const backing = document.createElement('canvas');
  const backingContext = backing.getContext('2d');
  let rimKey: string | null = null;
  let rimExtent = 0;

  function cacheRim(geometry: OverheadGeometry, scale: number, ratio: number) {
    if (!backingContext) return false;
    const { dripper, pleats } = geometry.profile;
    const key = [dripper.id, pleats, scale, ratio].join(':');
    if (key === rimKey) return true;

    // Cache the static vessel and its shadow at the display scale. Only the
    // coffee and liquid need to be repainted during a pour.
    rimExtent = geometry.rimRadius * 1.75;

    const pixels = Math.ceil(2 * rimExtent * scale * ratio);
    backing.width = backing.height = Math.max(1, pixels);
    backingContext.setTransform(
      pixels / (2 * rimExtent),
      0,
      0,
      pixels / (2 * rimExtent),
      pixels / 2,
      pixels / 2
    );
    drawRim(backingContext, geometry);
    rimKey = key;

    return true;
  }

  function draw(state: RenderState) {
    const { width, height } = canvas.getBoundingClientRect();
    if (!width || !height) return false;

    const ratio = Math.min(window.devicePixelRatio || 1, 1.25);

    if (width !== lastWidth || height !== lastHeight || ratio !== lastRatio) {
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      lastWidth = width;
      lastHeight = height;
      lastRatio = ratio;
    }

    const geometry = overheadGeometry(state);
    const { top, bottom, left = 0, right = width } = viewport();
    const layout = overheadLayout(
      Math.max(1, right - left),
      top,
      bottom,
      geometry.rimRadius,
      geometry.profile.dripper.handle
    );
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, width, height);
    context.save();
    context.translate(layout.x + left, layout.y);
    context.scale(layout.scale, layout.scale);

    if (cacheRim(geometry, layout.scale, ratio)) {
      context.drawImage(backing, -rimExtent, -rimExtent, rimExtent * 2, rimExtent * 2);
    } else {
      drawRim(context, geometry);
    }

    drawBed(context, geometry, state);
    context.restore();
    canvas.dataset.dripperProfile = geometry.profile.dripper.id;

    return geometry.displayCapped;
  }

  function dispose() {
    context.clearRect(0, 0, canvas.width, canvas.height);
    canvas.width = canvas.height = 1;
    backing.width = backing.height = 1;
    rimKey = null;
    delete canvas.dataset.dripperProfile;
  }

  return { draw, dispose, resetClock() {}, backend: 'canvas2d' };
}
