import commonWgsl from './common.wgsl?raw';
import fluidWgsl from './fluid.wgsl?raw';
import renderWgsl from './render.wgsl?raw';
import particlesRenderWgsl from './particles_render.wgsl?raw';
import postWgsl from './post.wgsl?raw';
import { BathSound } from './sound';
import { drawWireframeScene } from './wireframe';

const NX = 128;
const NY = 48;
const NZ = 64;
const GRID_TOTAL = NX * NY * NZ; // 393,216
const SNX = 256;
const SNZ = 128;
const SURF_TOTAL = SNX * SNZ; // 32,768
const CAUSTIC_W = 512;
const CAUSTIC_H = 256;
const PNX = 128;
const PNZ = 128;
const PUDDLE_TOTAL = PNX * PNZ; // 16,384
const TUBE_FLUID_N = 512;
const TUBE_PTS_N = 128;
const TUBE_OUTER_R = 0.042;
const MAX_BOMBS = 16;
const P_COUNT = 131072;

const TUB_HALF_SEG = 0.56;
const TUB_OUTER_R = 0.543;
const TUB_INNER_R = 0.485;
const TUB_FLOOR_Y = 0.058;
const TUB_TOP_Y = 0.72;
const TUB_BOWL_FILLET = 0.25;
const TUB_WALL_R = 0.029;
const RIM_OVERFLOW_Y = 0.678;
const FULL_WATER_Y = 0.585;
const START_WATER_Y = 0.22; // Shallow start -> clearly needs water from the tap!
const EMPTY_WATER_Y = TUB_FLOOR_Y + 0.014;
const FILL_RATE = 0.062;       // Gentle, unhurried tap fill speed (m/s)
const LITERS_PER_METER = 420;  // ~215 L for a full deep soaking bath
const LITERS_STORAGE_KEY = 'codevember-30-liters';
const DRAIN_POS: Vec3 = [-0.62, TUB_FLOOR_Y + 0.012, 0.0];
const TAP_VALVE_POS: Vec3 = [0.84, 1.08, 0.0];

type Vec3 = [number, number, number];
type Quat = [number, number, number, number]; // xyzw

function randomUnitQuat(): Quat {
  // Uniform Shoemake random unit quaternion across SO(3)
  const u1 = Math.random();
  const u2 = Math.random() * Math.PI * 2;
  const u3 = Math.random() * Math.PI * 2;
  const s1 = Math.sqrt(1 - u1);
  const s2 = Math.sqrt(u1);
  return [
    s1 * Math.sin(u2),
    s1 * Math.cos(u2),
    s2 * Math.sin(u3),
    s2 * Math.cos(u3),
  ];
}

function integrateQuat(q: Quat, w: Vec3, dt: number) {
  const [qx, qy, qz, qw] = q;
  const [wx, wy, wz] = w;
  const halfDt = 0.5 * dt;
  const nx = qx + halfDt * ( wx * qw + wy * qz - wz * qy);
  const ny = qy + halfDt * (-wx * qz + wy * qw + wz * qx);
  const nz = qz + halfDt * ( wx * qy - wy * qx + wz * qw);
  const nw = qw + halfDt * (-wx * qx - wy * qy - wz * qz);
  const len = Math.hypot(nx, ny, nz, nw) || 1;
  q[0] = nx / len;
  q[1] = ny / len;
  q[2] = nz / len;
  q[3] = nw / len;
}

interface BombRecipe {
  label: string;
  colorA: Vec3;   // Main pressed-powder body RGB
  colorB: Vec3;   // Upper ribbon stripe RGB
  colorC: Vec3;   // Lower ribbon stripe RGB
  radius: number;
  fizzRate: number;
  dropBg: string; // Gradient matching this bath bomb on the Drop button
  dropInk: string;
}

const RECIPES: BombRecipe[] = [
  {
    label: 'Coral Reef · Aqua, Coral & Cream',
    colorA: [0.08, 0.72, 0.76],
    colorB: [0.99, 0.42, 0.38],
    colorC: [0.99, 0.95, 0.84],
    radius: 0.069,
    fizzRate: 1.18,
    dropBg: 'linear-gradient(148deg, #10a8b3 0%, #f56359 62%, #f2d99d 100%)',
    dropInk: '#ffffff',
  },
  {
    label: 'Iris Cloud · Periwinkle, Orchid & Ice',
    colorA: [0.46, 0.52, 0.92],
    colorB: [0.92, 0.46, 0.84],
    colorC: [0.66, 0.90, 0.98],
    radius: 0.069,
    fizzRate: 1.12,
    dropBg: 'linear-gradient(148deg, #6273e6 0%, #de67c9 56%, #7fd4f5 100%)',
    dropInk: '#ffffff',
  },
  {
    label: 'Peony Sorbet · Rosewater, Ivory & Plum',
    colorA: [0.95, 0.60, 0.72],
    colorB: [0.99, 0.96, 0.93],
    colorC: [0.76, 0.24, 0.48],
    radius: 0.068,
    fizzRate: 1.05,
    dropBg: 'linear-gradient(148deg, #e87da3 0%, #c23d7a 62%, #f4dce5 100%)',
    dropInk: '#ffffff',
  },
  {
    label: 'Yuzu Fizz · Apricot, Lemon & Milk',
    colorA: [0.99, 0.62, 0.28],
    colorB: [0.99, 0.91, 0.36],
    colorC: [0.99, 0.96, 0.90],
    radius: 0.068,
    fizzRate: 1.15,
    dropBg: 'linear-gradient(148deg, #f28324 0%, #f5c831 64%, #fae8b8 100%)',
    dropInk: '#1c1c1c',
  },
  {
    label: 'Eucalyptus Dew · Sage, Mint & Seafoam',
    colorA: [0.34, 0.72, 0.60],
    colorB: [0.92, 0.97, 0.92],
    colorC: [0.56, 0.88, 0.66],
    radius: 0.068,
    fizzRate: 0.96,
    dropBg: 'linear-gradient(148deg, #3ba382 0%, #72cc97 64%, #d9f2e1 100%)',
    dropInk: '#ffffff',
  },
  {
    label: 'Midnight Tide · Cobalt, Amethyst & Magenta',
    colorA: [0.16, 0.28, 0.76],
    colorB: [0.66, 0.36, 0.92],
    colorC: [0.96, 0.34, 0.64],
    radius: 0.069,
    fizzRate: 1.10,
    dropBg: 'linear-gradient(148deg, #2744be 0%, #9b4ee4 54%, #ef4f9c 100%)',
    dropInk: '#ffffff',
  },
  {
    label: 'Cloud Foam · Whipped White Bubble Bath',
    colorA: [0.98, 0.99, 1.00],
    colorB: [0.82, 0.92, 0.99],
    colorC: [0.99, 0.95, 0.88],
    radius: 0.069,
    fizzRate: -1.30, // Negative fizzRate signals billowing 3D Cloud Foam bomb to GPU!
    dropBg: 'linear-gradient(148deg, #ffffff 0%, #dceefa 58%, #f8efdf 100%)',
    dropInk: '#1c1c1c',
  },
];

interface ActiveBomb {
  pos: Vec3;
  vel: Vec3;
  radius: number;
  initRadius: number;
  recipe: BombRecipe;
  spin: number;
  spinVel: number;
  quat: Quat;
  angVel: Vec3;
  splashed: boolean;
  wanderAngle: number;
  onFloor: boolean;
}

const params = new URLSearchParams(location.search);
if (params.has('clean')) {
  document.documentElement.classList.add('clean');
}

const canvas = document.getElementById('c') as HTMLCanvasElement;
const wireCanvas = document.getElementById('wire') as HTMLCanvasElement;
const wireCtx = wireCanvas.getContext('2d');
const loadLabelSpan = document.querySelector<HTMLElement>('.loading-label span');
const fallbackEl = document.getElementById('fallback') as HTMLDivElement;
const bombLabel = document.getElementById('bomb-label') as HTMLDivElement;
const bombStripEl = document.getElementById('bomb-strip') as HTMLDivElement;
const bombViewportEl = document.getElementById('bomb-viewport') as HTMLDivElement;
const bombPrevBtn = document.getElementById('bomb-prev') as HTMLButtonElement;
const bombNextBtn = document.getElementById('bomb-next') as HTMLButtonElement;
const drainBtn = document.getElementById('btn-drain') as HTMLButtonElement;
const fillBtn = document.getElementById('btn-fill') as HTMLButtonElement;
const tipFillEl = document.getElementById('tip-fill') as HTMLButtonElement;
const tipDrainEl = document.getElementById('tip-drain') as HTMLButtonElement;
const soundBtn = document.getElementById('btn-sound') as HTMLButtonElement;
const freshBtn = document.getElementById('btn-fresh') as HTMLButtonElement;
const settingsBtn = document.getElementById('btn-settings') as HTMLButtonElement;
const settingsPop = document.getElementById('settings-pop') as HTMLDivElement;
const dropBtn = document.getElementById('btn-drop') as HTMLButtonElement;
const viewBtn = document.getElementById('btn-view') as HTMLButtonElement;
const waterMeterEl = document.getElementById('water-meter') as HTMLDivElement;
const waterLitersEl = document.getElementById('water-liters') as HTMLSpanElement;

const sound = new BathSound();

function sub(a: Vec3, b: Vec3): Vec3 { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
function dot(a: Vec3, b: Vec3): number { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
function cross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}
function norm(a: Vec3): Vec3 {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
}

function sdPillXZ(x: number, z: number, halfSeg: number, r: number): number {
  const qx = Math.max(Math.abs(x) - halfSeg, 0);
  return Math.hypot(qx, z) - r;
}

function sdOuterTubCPU(x: number, y: number, z: number): number {
  const dXZ = sdPillXZ(x, z, TUB_HALF_SEG, TUB_OUTER_R);
  const k = TUB_BOWL_FILLET + TUB_WALL_R;
  const dWall = dXZ + k;
  const dBot = k - y;
  let d = Math.hypot(Math.max(dWall, 0), Math.max(dBot, 0)) + Math.min(Math.max(dWall, dBot), 0) - k;
  d = Math.max(d, -y);
  d = Math.max(d, y - TUB_TOP_Y);
  return d;
}

function clampToPillXZ(x: number, z: number, margin: number): [number, number] {
  const maxR = Math.max(0.05, TUB_INNER_R - margin);
  const cx = Math.max(-TUB_HALF_SEG, Math.min(TUB_HALF_SEG, x));
  const dx = x - cx;
  const dz = z;
  const dist = Math.hypot(dx, dz);
  if (dist > maxR) {
    return [cx + (dx / dist) * maxR, (dz / dist) * maxR];
  }
  return [x, z];
}

function pushOutsideTubXZ(x: number, z: number, margin: number): [number, number] {
  const minR = TUB_OUTER_R + margin;
  const cx = Math.max(-TUB_HALF_SEG, Math.min(TUB_HALF_SEG, x));
  let dx = x - cx;
  let dz = z;
  let dist = Math.hypot(dx, dz);
  if (dist < minR) {
    if (dist < 0.001) { dx = 0; dz = 1; dist = 1; }
    return [cx + (dx / dist) * minR, (dz / dist) * minR];
  }
  return [x, z];
}

// Build silky-smooth 128-point 3D centerline for the spiral drain tube:
// Emerges strictly from UNDERNEATH the curved lower-left base of the tub (-0.98, 0.042, 0)
// so zero tubing ever pokes up into the water basin, coils through 2 smooth spiral loops, then sweeps off-screen!
function buildDrainTubeGeo(): Float32Array {
  const pts: Vec3[] = [];
  const yFloor = TUBE_OUTER_R;

  // 1. Short under-base exit stem strictly outside the inner basin (-0.96 -> -1.24) (i = 0..7)
  for (let i = 0; i <= 7; i++) {
    const t = i / 7;
    pts.push([-0.96 - 0.28 * t, yFloor, 0.0]);
  }

  // 2. Two full buttery-smooth sculptural spiral loops resting on the floor (i = 8..115, 108 segments!)
  const coilR = 0.165;
  for (let i = 1; i <= 108; i++) {
    const t = i / 108;
    const x = -1.24 - 0.94 * t;
    // Exact C1/C2 smoothstep phase easing -> zero kink on entry & exit + two full circular loops!
    const sEase = t * t * (3.0 - 2.0 * t);
    const theta = Math.PI * 4.0 * sEase;
    const y = yFloor + coilR * (1.0 - Math.cos(theta));
    const z = coilR * Math.sin(theta);
    pts.push([x, y, z]);
  }

  // 3. Smooth floor-hugging exit tail sweeping cleanly off the left edge of the screen (i = 116..127)
  // Keep tail compact (~2.4m past loops) so ~55% of the 512-cell 1D fluid buffer resolves the visible spiral loops!
  for (let i = 1; i <= 12; i++) {
    const u = i / 12;
    const x = -2.18 - 2.40 * u;
    const z = 0.52 * u * u;
    pts.push([x, yFloor, z]);
  }

  // Compute exact cumulative arc-length s in [0, 1] for constant-speed colored liquid flow!
  const cumLen = new Float32Array(TUBE_PTS_N);
  let total = 0;
  for (let i = 1; i < TUBE_PTS_N; i++) {
    const dx = pts[i][0] - pts[i - 1][0];
    const dy = pts[i][1] - pts[i - 1][1];
    const dz = pts[i][2] - pts[i - 1][2];
    total += Math.hypot(dx, dy, dz);
    cumLen[i] = total;
  }

  const out = new Float32Array(TUBE_PTS_N * 4);
  for (let i = 0; i < TUBE_PTS_N; i++) {
    out[i * 4 + 0] = pts[i][0];
    out[i * 4 + 1] = pts[i][1];
    out[i * 4 + 2] = pts[i][2];
    out[i * 4 + 3] = total > 0 ? cumLen[i] / total : 0;
  }
  return out;
}

function buildViewProj(
  camPos: Vec3, right: Vec3, up: Vec3, fwd: Vec3,
  aspect: number, fovTan: number, near: number, far: number, out: Float32Array
) {
  const tx = -dot(right, camPos);
  const ty = -dot(up, camPos);
  const tz = -dot(fwd, camPos);
  const sx = 1 / (aspect * fovTan);
  const sy = 1 / fovTan;
  const a = far / (far - near);
  const b = -(far * near) / (far - near);

  out[0] = sx * right[0];  out[1] = sy * up[0];  out[2] = a * fwd[0];  out[3] = fwd[0];
  out[4] = sx * right[1];  out[5] = sy * up[1];  out[6] = a * fwd[1];  out[7] = fwd[1];
  out[8] = sx * right[2];  out[9] = sy * up[2];  out[10] = a * fwd[2]; out[11] = fwd[2];
  out[12] = sx * tx;       out[13] = sy * ty;    out[14] = a * tz + b; out[15] = tz;
}

// Prebuild 128-point drain tube centerline once -> shared between instant Canvas 2D wireframe & GPU uniform!
const tubeGeoData = buildDrainTubeGeo();
const nextFrame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));

function sizeWireCanvas(): { cssW: number; cssH: number; dpr: number } {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const cssW = Math.max(1, window.innerWidth);
  const cssH = Math.max(1, window.innerHeight);
  const pw = Math.floor(cssW * dpr);
  const ph = Math.floor(cssH * dpr);
  if (wireCanvas.width !== pw || wireCanvas.height !== ph) {
    wireCanvas.width = pw;
    wireCanvas.height = ph;
  }
  return { cssW, cssH, dpr };
}

function drawBootWireframe() {
  if (!wireCtx || wireCanvas.hidden) return;
  const { cssW, cssH, dpr } = sizeWireCanvas();
  const aspect = cssW / Math.max(1, cssH);
  const fovTan = Math.tan((34 * Math.PI) / 360);
  const portraitMul = aspect >= 0.92 ? 1.0 : Math.min(1.66, Math.pow(0.92 / Math.max(0.38, aspect), 0.78));
  const vParam = params.get('view');
  const bootYaw = vParam === 'side' || vParam === 'top' ? 0.0 : 0.46;
  const bootPitch = vParam === 'side' ? 0.11 : vParam === 'top' ? 1.47 : 0.43;
  const bootDist = (vParam === 'side' ? 5.15 : vParam === 'top' ? 5.20 : 5.95) * portraitMul;
  const target: Vec3 = [0.04, 0.28, 0.0];
  const cp = Math.cos(bootPitch);
  const camPos: Vec3 = [
    target[0] + Math.sin(bootYaw) * cp * bootDist,
    target[1] + Math.sin(bootPitch) * bootDist,
    target[2] + Math.cos(bootYaw) * cp * bootDist,
  ];
  const camFwd = norm(sub(target, camPos));
  const camRight = norm(cross(camFwd, [0, 1, 0]));
  const camUp = cross(camRight, camFwd);
  const bootWater = params.has('overflow') ? 0.64
    : params.has('foam') ? 0.625
    : (params.has('party') || params.has('demo') || params.has('drain') || params.has('carve')) ? FULL_WATER_Y
    : START_WATER_Y;
  drawWireframeScene(wireCtx, cssW, cssH, dpr, {
    camPos, camFwd, camRight, camUp, fovTan, aspect,
    waterY: bootWater,
    tapSmooth: 0,
    drainSmooth: 0,
    duckPos: [0.32, bootWater - 0.02, 0.10],
    duckYaw: -0.68,
    duckPitch: 0,
    duckRoll: 0,
    tubePts: tubeGeoData,
    bombs: [],
    timeSec: 0,
  });
}

// Render the architectural blueprint immediately on frame 0 before WebGPU initializes or compiles!
drawBootWireframe();
window.addEventListener('resize', drawBootWireframe);

async function init() {
  const failNoGpu = () => {
    window.removeEventListener('resize', drawBootWireframe);
    document.body.classList.remove('loading');
    wireCanvas.hidden = true;
    fallbackEl.hidden = false;
  };
  if (!navigator.gpu) { failNoGpu(); return; }
  const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
  if (!adapter) { failNoGpu(); return; }
  const device = await adapter.requestDevice();
  const ctx = canvas.getContext('webgpu');
  if (!ctx) { failNoGpu(); return; }

  const format = navigator.gpu.getPreferredCanvasFormat();
  const DPR_OPTIONS = [1, 1.5, 2] as const;
  type DprOption = (typeof DPR_OPTIONS)[number];
  const nativeDpr = window.devicePixelRatio || 1;
  let dprMode: DprOption = nativeDpr >= 1.75 ? 2 : nativeDpr >= 1.25 ? 1.5 : 1;
  let dpr = Math.min(2, dprMode);
  let dprToastTimer: number | null = null;
  let depthTex: GPUTexture | null = null;
  let depthView: GPUTextureView | null = null;

  // Pre-baked world-space caustics texture + half-res volumetric water/steam MRT targets
  const causticTex = device.createTexture({
    size: [CAUSTIC_W, CAUSTIC_H],
    format: 'rgba8unorm',
    usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING,
  });
  const causticView = causticTex.createView();
  const linearSamp = device.createSampler({ magFilter: 'linear', minFilter: 'linear' });

  const renderTexBGL = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: GPUShaderStage.FRAGMENT, sampler: { type: 'filtering' } },
      { binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
      { binding: 2, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
      { binding: 3, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
      { binding: 4, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
    ],
  });

  const postSrcBGL = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: GPUShaderStage.FRAGMENT, sampler: { type: 'filtering' } },
      { binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
    ],
  });

  const postBloomBGL = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
      { binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
    ],
  });

  let volScatterTex: GPUTexture | null = null;
  let volScatterView: GPUTextureView | null = null;
  let volTransTex: GPUTexture | null = null;
  let volTransView: GPUTextureView | null = null;
  let volSteamTex: GPUTexture | null = null;
  let volSteamView: GPUTextureView | null = null;
  let renderTexBG: GPUBindGroup | null = null;

  let hdrTex: GPUTexture | null = null;
  let hdrView: GPUTextureView | null = null;
  let bloomATex: GPUTexture | null = null;
  let bloomAView: GPUTextureView | null = null;
  let bloomBTex: GPUTexture | null = null;
  let bloomBView: GPUTextureView | null = null;
  let bloomCTex: GPUTexture | null = null;
  let bloomCView: GPUTextureView | null = null;
  let bloomDTex: GPUTexture | null = null;
  let bloomDView: GPUTextureView | null = null;
  let hdrSrcBG: GPUBindGroup | null = null;
  let bloomASrcBG: GPUBindGroup | null = null;
  let bloomBSrcBG: GPUBindGroup | null = null;
  let bloomCSrcBG: GPUBindGroup | null = null;
  let bloomDSrcBG: GPUBindGroup | null = null;
  let compositeBloomBG: GPUBindGroup | null = null;

  const dprBtns = Array.from(document.querySelectorAll<HTMLButtonElement>('.dpr-btn[data-dpr]'));

  function resize() {
    dpr = Math.min(2, dprMode);
    const w = Math.max(1, Math.floor(window.innerWidth * dpr));
    const h = Math.max(1, Math.floor(window.innerHeight * dpr));
    if (canvas.width === w && canvas.height === h && depthTex && renderTexBG && hdrTex) return;
    canvas.width = w;
    canvas.height = h;
    ctx!.configure({ device, format, alphaMode: 'opaque' });
    depthTex?.destroy();
    depthTex = device.createTexture({
      size: [w, h],
      format: 'depth32float',
      usage: GPUTextureUsage.RENDER_ATTACHMENT,
    });
    depthView = depthTex.createView();

    const rtUsage = GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING;
    const volW = Math.max(1, Math.ceil(w * 0.5));
    const volH = Math.max(1, Math.ceil(h * 0.5));
    volScatterTex?.destroy();
    volTransTex?.destroy();
    volSteamTex?.destroy();
    volScatterTex = device.createTexture({ size: [volW, volH], format: 'rgba16float', usage: rtUsage });
    volTransTex = device.createTexture({ size: [volW, volH], format: 'rgba16float', usage: rtUsage });
    volSteamTex = device.createTexture({ size: [volW, volH], format: 'rgba16float', usage: rtUsage });
    volScatterView = volScatterTex.createView();
    volTransView = volTransTex.createView();
    volSteamView = volSteamTex.createView();
    renderTexBG = device.createBindGroup({
      layout: renderTexBGL,
      entries: [
        { binding: 0, resource: linearSamp },
        { binding: 1, resource: causticView },
        { binding: 2, resource: volScatterView },
        { binding: 3, resource: volTransView },
        { binding: 4, resource: volSteamView },
      ],
    });

    // Linear HDR framebuffer + two-tier quarter/eighth-resolution bloom pyramid
    hdrTex?.destroy();
    bloomATex?.destroy();
    bloomBTex?.destroy();
    bloomCTex?.destroy();
    bloomDTex?.destroy();
    hdrTex = device.createTexture({ size: [w, h], format: 'rgba16float', usage: rtUsage });
    hdrView = hdrTex.createView();
    const b1W = Math.max(1, Math.ceil(w * 0.25));
    const b1H = Math.max(1, Math.ceil(h * 0.25));
    const b2W = Math.max(1, Math.ceil(b1W * 0.5));
    const b2H = Math.max(1, Math.ceil(b1H * 0.5));
    bloomATex = device.createTexture({ size: [b1W, b1H], format: 'rgba16float', usage: rtUsage });
    bloomBTex = device.createTexture({ size: [b1W, b1H], format: 'rgba16float', usage: rtUsage });
    bloomCTex = device.createTexture({ size: [b2W, b2H], format: 'rgba16float', usage: rtUsage });
    bloomDTex = device.createTexture({ size: [b2W, b2H], format: 'rgba16float', usage: rtUsage });
    bloomAView = bloomATex.createView();
    bloomBView = bloomBTex.createView();
    bloomCView = bloomCTex.createView();
    bloomDView = bloomDTex.createView();

    const makeSrcBG = (view: GPUTextureView) => device.createBindGroup({
      layout: postSrcBGL,
      entries: [
        { binding: 0, resource: linearSamp },
        { binding: 1, resource: view },
      ],
    });
    hdrSrcBG = makeSrcBG(hdrView);
    bloomASrcBG = makeSrcBG(bloomAView);
    bloomBSrcBG = makeSrcBG(bloomBView);
    bloomCSrcBG = makeSrcBG(bloomCView);
    bloomDSrcBG = makeSrcBG(bloomDView);
    compositeBloomBG = device.createBindGroup({
      layout: postBloomBGL,
      entries: [
        { binding: 0, resource: bloomAView },
        { binding: 1, resource: bloomCView },
      ],
    });
  }
  resize();
  window.addEventListener('resize', resize);

  function syncDprButtons() {
    for (const btn of dprBtns) {
      const active = Number(btn.dataset.dpr) === dprMode;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', String(active));
    }
  }
  syncDprButtons();

  function setDprMode(next: number, flashToast = false) {
    const clamped: DprOption = next >= 1.75 ? 2 : next >= 1.25 ? 1.5 : 1;
    dprMode = clamped;
    syncDprButtons();
    resize();
    if (flashToast) {
      bombLabel.textContent = `DPR · ${dprMode}×`;
      if (dprToastTimer !== null) window.clearTimeout(dprToastTimer);
      dprToastTimer = window.setTimeout(() => {
        dprToastTimer = null;
        bombLabel.textContent = RECIPES[selectedBombIdx].label;
      }, 1100);
    }
  }

  function setSettingsOpen(open: boolean) {
    settingsPop.hidden = !open;
    settingsBtn.classList.toggle('open', open);
    settingsBtn.setAttribute('aria-expanded', String(open));
  }

  settingsBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    setSettingsOpen(settingsPop.hidden);
  });
  settingsPop.addEventListener('click', (e) => e.stopPropagation());
  for (const btn of dprBtns) {
    btn.addEventListener('click', () => {
      setDprMode(Number(btn.dataset.dpr));
    });
  }
  window.addEventListener('pointerdown', (e) => {
    if (!settingsPop.hidden && !settingsPop.contains(e.target as Node) && !settingsBtn.contains(e.target as Node)) {
      setSettingsOpen(false);
    }
  });

  // --- GPU Buffers (~35 MB total!) ---
  const velSize = GRID_TOTAL * 16;
  const scalarSize = GRID_TOTAL * 4;
  const waveSize = NX * NZ * 8;
  const surfSize = SURF_TOTAL * 16;     // 512 KB
  const puddleSize = PUDDLE_TOTAL * 16; // 256 KB

  const velA = device.createBuffer({ size: velSize, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
  const velB = device.createBuffer({ size: velSize, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
  const dyeA = device.createBuffer({ size: velSize, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
  const dyeB = device.createBuffer({ size: velSize, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
  const surfDyeA = device.createBuffer({ size: surfSize, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
  const surfDyeB = device.createBuffer({ size: surfSize, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
  const puddleA = device.createBuffer({ size: puddleSize, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
  const puddleB = device.createBuffer({ size: puddleSize, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
  const tubeFluidA = device.createBuffer({ size: TUBE_FLUID_N * 16, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
  const tubeFluidB = device.createBuffer({ size: TUBE_FLUID_N * 16, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
  const tubeGeoBuf = device.createBuffer({ size: TUBE_PTS_N * 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  device.queue.writeBuffer(tubeGeoBuf, 0, tubeGeoData.buffer);
  const divBuf = device.createBuffer({ size: scalarSize, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
  const pressA = device.createBuffer({ size: scalarSize, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
  const pressB = device.createBuffer({ size: scalarSize, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
  const waveA = device.createBuffer({ size: waveSize, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
  const waveB = device.createBuffer({ size: waveSize, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
  const bombsBuf = device.createBuffer({ size: MAX_BOMBS * 80, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
  const particleBuf = device.createBuffer({ size: P_COUNT * 32, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
  const countersBuf = device.createBuffer({ size: 16, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });

  const simUniformBuf = device.createBuffer({ size: 96, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const renderUniformBuf = device.createBuffer({ size: 208, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const partRenderUniformBuf = device.createBuffer({ size: 112, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });

  // --- Shaders ---
  const fluidMod = device.createShaderModule({ code: `${commonWgsl}\n${fluidWgsl}` });
  const renderMod = device.createShaderModule({ code: `${commonWgsl}\n${renderWgsl}` });
  const partRenderMod = device.createShaderModule({ code: `${commonWgsl}\n${particlesRenderWgsl}` });
  const postMod = device.createShaderModule({ code: postWgsl });

  // --- Explicit Render Bind Group Layouts (6 storage + 2 uniform buffers) ---
  const renderBGL = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
      { binding: 1, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'read-only-storage' } },
      { binding: 2, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'read-only-storage' } },
      { binding: 3, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'read-only-storage' } },
      { binding: 4, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'read-only-storage' } },
      { binding: 5, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'read-only-storage' } },
      { binding: 6, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'read-only-storage' } },
      { binding: 7, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
    ],
  });

  const partRenderBGL = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: GPUShaderStage.VERTEX, buffer: { type: 'uniform' } },
      { binding: 1, visibility: GPUShaderStage.VERTEX, buffer: { type: 'read-only-storage' } },
    ],
  });

  // --- Async WebGPU Pipeline Compilation (keeps the millimeter-paper wireframe responsive while compiling!) ---
  const setLoadStage = (txt: string) => { if (loadLabelSpan) loadLabelSpan.textContent = txt; };
  setLoadStage('20%');
  await nextFrame();

  const [
    stepVelPipe, divPipe, jacobiPipe, projPipe, dyePipe, surfDyePipe,
    wavePipe, causticPipe, puddlePipe, drainTubePipe, spawnPartPipe, updPartPipe,
  ] = await Promise.all([
    device.createComputePipelineAsync({ layout: 'auto', compute: { module: fluidMod, entryPoint: 'step_velocity' } }),
    device.createComputePipelineAsync({ layout: 'auto', compute: { module: fluidMod, entryPoint: 'compute_divergence' } }),
    device.createComputePipelineAsync({ layout: 'auto', compute: { module: fluidMod, entryPoint: 'jacobi_pressure' } }),
    device.createComputePipelineAsync({ layout: 'auto', compute: { module: fluidMod, entryPoint: 'project_velocity' } }),
    device.createComputePipelineAsync({ layout: 'auto', compute: { module: fluidMod, entryPoint: 'advect_dye' } }),
    device.createComputePipelineAsync({ layout: 'auto', compute: { module: fluidMod, entryPoint: 'advect_surf_dye' } }),
    device.createComputePipelineAsync({ layout: 'auto', compute: { module: fluidMod, entryPoint: 'step_waves' } }),
    device.createComputePipelineAsync({ layout: 'auto', compute: { module: fluidMod, entryPoint: 'bake_caustics' } }),
    device.createComputePipelineAsync({ layout: 'auto', compute: { module: fluidMod, entryPoint: 'step_puddle' } }),
    device.createComputePipelineAsync({ layout: 'auto', compute: { module: fluidMod, entryPoint: 'step_drain_tube' } }),
    device.createComputePipelineAsync({ layout: 'auto', compute: { module: fluidMod, entryPoint: 'spawn_particles' } }),
    device.createComputePipelineAsync({ layout: 'auto', compute: { module: fluidMod, entryPoint: 'update_particles' } }),
  ]);

  setLoadStage('55%');
  await nextFrame();

  const postSingleLayout = device.createPipelineLayout({ bindGroupLayouts: [postSrcBGL] });
  const makeBloomPipeAsync = (entryPoint: string) => device.createRenderPipelineAsync({
    layout: postSingleLayout,
    vertex: { module: postMod, entryPoint: 'vs_post' },
    fragment: { module: postMod, entryPoint, targets: [{ format: 'rgba16float' }] },
    primitive: { topology: 'triangle-list' },
  });

  const [
    volPipe, renderPipe, partRenderPipe,
    bloomExtractPipe, bloomDownPipe, bloomBlurHPipe, bloomBlurVPipe, compositePipe,
  ] = await Promise.all([
    device.createRenderPipelineAsync({
      layout: device.createPipelineLayout({ bindGroupLayouts: [renderBGL] }),
      vertex: { module: renderMod, entryPoint: 'vs_main' },
      fragment: {
        module: renderMod,
        entryPoint: 'vol_fs',
        targets: [
          { format: 'rgba16float' },
          { format: 'rgba16float' },
          { format: 'rgba16float' },
        ],
      },
      primitive: { topology: 'triangle-list' },
    }),
    device.createRenderPipelineAsync({
      layout: device.createPipelineLayout({ bindGroupLayouts: [renderBGL, renderTexBGL] }),
      vertex: { module: renderMod, entryPoint: 'vs_main' },
      fragment: { module: renderMod, entryPoint: 'fs_main', targets: [{ format: 'rgba16float' }] },
      primitive: { topology: 'triangle-list' },
      depthStencil: { format: 'depth32float', depthWriteEnabled: true, depthCompare: 'always' },
    }),
    device.createRenderPipelineAsync({
      layout: device.createPipelineLayout({ bindGroupLayouts: [partRenderBGL] }),
      vertex: { module: partRenderMod, entryPoint: 'vs_particle' },
      fragment: {
        module: partRenderMod,
        entryPoint: 'fs_particle',
        targets: [{
          format: 'rgba16float',
          blend: {
            color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha', operation: 'add' },
            alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
          },
        }],
      },
      primitive: { topology: 'triangle-list' },
      depthStencil: { format: 'depth32float', depthWriteEnabled: false, depthCompare: 'less' },
    }),
    makeBloomPipeAsync('fs_bloom_extract'),
    makeBloomPipeAsync('fs_downsample'),
    makeBloomPipeAsync('fs_blur_h'),
    makeBloomPipeAsync('fs_blur_v'),
    device.createRenderPipelineAsync({
      layout: device.createPipelineLayout({ bindGroupLayouts: [postSrcBGL, postBloomBGL] }),
      vertex: { module: postMod, entryPoint: 'vs_post' },
      fragment: { module: postMod, entryPoint: 'fs_composite', targets: [{ format }] },
      primitive: { topology: 'triangle-list' },
    }),
  ]);

  setLoadStage('95%');

  // Prebuild compact per-kernel ping-pong bind groups
  const stepVelBGs = [0, 1].map((vp) => device.createBindGroup({
    layout: stepVelPipe.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: simUniformBuf } },
      { binding: 1, resource: { buffer: vp ? velB : velA } },
      { binding: 2, resource: { buffer: vp ? velA : velB } },
      { binding: 10, resource: { buffer: bombsBuf } },
    ],
  }));

  const divBGs = [0, 1].map((vp) => device.createBindGroup({
    layout: divPipe.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: simUniformBuf } },
      { binding: 1, resource: { buffer: vp ? velB : velA } },
      { binding: 5, resource: { buffer: divBuf } },
    ],
  }));

  const jacobiBGs = [0, 1, 2, 3].map((k) => {
    const vp = k & 1;
    const pp = (k >> 1) & 1;
    return device.createBindGroup({
      layout: jacobiPipe.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: simUniformBuf } },
        { binding: 1, resource: { buffer: vp ? velB : velA } },
        { binding: 5, resource: { buffer: divBuf } },
        { binding: 6, resource: { buffer: pp ? pressB : pressA } },
        { binding: 7, resource: { buffer: pp ? pressA : pressB } },
      ],
    });
  });

  const projBGs = [0, 1, 2, 3].map((k) => {
    const vp = k & 1;
    const pp = (k >> 1) & 1;
    return device.createBindGroup({
      layout: projPipe.getBindGroupLayout(0),
      entries: [
        { binding: 1, resource: { buffer: vp ? velB : velA } },
        { binding: 2, resource: { buffer: vp ? velA : velB } },
        { binding: 6, resource: { buffer: pp ? pressB : pressA } },
      ],
    });
  });

  const dyeBGs = [0, 1, 2, 3].map((k) => {
    const vp = k & 1;
    const dp = (k >> 1) & 1;
    return device.createBindGroup({
      layout: dyePipe.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: simUniformBuf } },
        { binding: 1, resource: { buffer: vp ? velB : velA } },
        { binding: 3, resource: { buffer: dp ? dyeB : dyeA } },
        { binding: 4, resource: { buffer: dp ? dyeA : dyeB } },
        { binding: 10, resource: { buffer: bombsBuf } },
      ],
    });
  });

  const surfDyeBGs = [0, 1, 2, 3].map((k) => {
    const vp = k & 1;
    const sp = (k >> 1) & 1;
    return device.createBindGroup({
      layout: surfDyePipe.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: simUniformBuf } },
        { binding: 1, resource: { buffer: vp ? velB : velA } },
        { binding: 10, resource: { buffer: bombsBuf } },
        { binding: 13, resource: { buffer: sp ? surfDyeB : surfDyeA } },
        { binding: 14, resource: { buffer: sp ? surfDyeA : surfDyeB } },
      ],
    });
  });

  const waveBGs = [0, 1].map((wp) => device.createBindGroup({
    layout: wavePipe.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: simUniformBuf } },
      { binding: 8, resource: { buffer: wp ? waveB : waveA } },
      { binding: 9, resource: { buffer: wp ? waveA : waveB } },
      { binding: 10, resource: { buffer: bombsBuf } },
    ],
  }));

  const causticBGs = [0, 1, 2, 3].map((k) => {
    const wp = k & 1;
    const sp = (k >> 1) & 1;
    return device.createBindGroup({
      layout: causticPipe.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: simUniformBuf } },
        { binding: 8, resource: { buffer: wp ? waveB : waveA } },
        { binding: 13, resource: { buffer: sp ? surfDyeB : surfDyeA } },
        { binding: 19, resource: causticView },
      ],
    });
  });

  const puddleBGs = Array.from({ length: 16 }, (_, k) => {
    const pp = k & 1;
    const sp = (k >> 1) & 1;
    const wp = (k >> 2) & 1;
    const dp = (k >> 3) & 1;
    return device.createBindGroup({
      layout: puddlePipe.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: simUniformBuf } },
        { binding: 3, resource: { buffer: dp ? dyeB : dyeA } },
        { binding: 8, resource: { buffer: wp ? waveB : waveA } },
        { binding: 10, resource: { buffer: bombsBuf } },
        { binding: 13, resource: { buffer: sp ? surfDyeB : surfDyeA } },
        { binding: 15, resource: { buffer: pp ? puddleB : puddleA } },
        { binding: 16, resource: { buffer: pp ? puddleA : puddleB } },
      ],
    });
  });

  const drainTubeBGs = Array.from({ length: 8 }, (_, k) => {
    const tp = k & 1;
    const dp = (k >> 1) & 1;
    const sp = (k >> 2) & 1;
    return device.createBindGroup({
      layout: drainTubePipe.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: simUniformBuf } },
        { binding: 3, resource: { buffer: dp ? dyeB : dyeA } },
        { binding: 13, resource: { buffer: sp ? surfDyeB : surfDyeA } },
        { binding: 17, resource: { buffer: tp ? tubeFluidB : tubeFluidA } },
        { binding: 18, resource: { buffer: tp ? tubeFluidA : tubeFluidB } },
      ],
    });
  });

  const spawnPartBG = device.createBindGroup({
    layout: spawnPartPipe.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: simUniformBuf } },
      { binding: 10, resource: { buffer: bombsBuf } },
      { binding: 11, resource: { buffer: particleBuf } },
      { binding: 12, resource: { buffer: countersBuf } },
    ],
  });

  const updPartBGs = [0, 1].map((vp) => device.createBindGroup({
    layout: updPartPipe.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: simUniformBuf } },
      { binding: 1, resource: { buffer: vp ? velB : velA } },
      { binding: 11, resource: { buffer: particleBuf } },
    ],
  }));

  const renderBGs = Array.from({ length: 32 }, (_, k) => device.createBindGroup({
    layout: renderBGL,
    entries: [
      { binding: 0, resource: { buffer: renderUniformBuf } },
      { binding: 1, resource: { buffer: (k & 1) ? dyeB : dyeA } },
      { binding: 2, resource: { buffer: (k & 2) ? waveB : waveA } },
      { binding: 3, resource: { buffer: bombsBuf } },
      { binding: 4, resource: { buffer: (k & 4) ? surfDyeB : surfDyeA } },
      { binding: 5, resource: { buffer: (k & 8) ? puddleB : puddleA } },
      { binding: 6, resource: { buffer: (k & 16) ? tubeFluidB : tubeFluidA } },
      { binding: 7, resource: { buffer: tubeGeoBuf } },
    ],
  }));

  const partRenderBG = device.createBindGroup({
    layout: partRenderBGL,
    entries: [
      { binding: 0, resource: { buffer: partRenderUniformBuf } },
      { binding: 1, resource: { buffer: particleBuf } },
    ],
  });

  // --- Bath & Interactive State ---
  let velPing = 0;
  let dyePing = 0;
  let surfPing = 0;
  let pressPing = 0;
  let wavePing = 0;
  let puddlePing = 0;
  let tubePing = 0;
  let frame = 0;

  let baseWaterLevel = START_WATER_Y;
  let effectiveWaterY = START_WATER_Y;
  let fillOn = false;
  let tapSmooth = 0.0;
  let drainOn = false;
  let drainSmooth = 0.0;
  let selectedBombIdx = 0;
  let foamActive = false;
  let overflowFoamActive = false;
  const bombs: ActiveBomb[] = [];

  // Persistent lifetime water usage counter (liters saved in localStorage)
  let totalLiters = 0;
  try {
    const saved = Number(localStorage.getItem(LITERS_STORAGE_KEY));
    if (Number.isFinite(saved) && saved > 0) totalLiters = saved;
  } catch { /* ignore restricted storage */ }
  let shownLiters = -1;
  let lastSavedLiters = totalLiters;

  function renderWaterMeter() {
    const whole = Math.floor(totalLiters);
    if (whole !== shownLiters) {
      shownLiters = whole;
      const verb = whole > 1000 ? 'wasted' : 'used';
      waterLitersEl.textContent = `${whole.toLocaleString('en-US')} L ${verb}`;
    }
  }
  function persistLiters() {
    if (Math.abs(totalLiters - lastSavedLiters) < 0.05) return;
    lastSavedLiters = totalLiters;
    try {
      localStorage.setItem(LITERS_STORAGE_KEY, totalLiters.toFixed(1));
    } catch { /* ignore restricted storage */ }
  }
  renderWaterMeter();
  window.addEventListener('beforeunload', persistLiters);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') persistLiters();
  });

  // Onboarding tooltips: show on normal initial load, dismiss individually once tried!
  const hasDemoParam = params.has('clean') || params.has('party') || params.has('demo')
    || params.has('drain') || params.has('overflow') || params.has('foam') || params.has('carve') || params.has('fill');
  let tipFillDismissed = hasDemoParam && !params.has('tips');
  let tipDrainDismissed = hasDemoParam && !params.has('tips');
  if (tipFillDismissed) tipFillEl.classList.add('dismissed');
  if (tipDrainDismissed) tipDrainEl.classList.add('dismissed');

  // Floating rubber duckie state (starts low in the shallow initial bath!)
  const duckPos: Vec3 = [0.32, START_WATER_Y - 0.02, 0.10];
  const duckVel: Vec3 = [0, 0, 0];
  let duckYaw = -0.68;
  let duckYawVel = 0;
  let duckPitch = 0;
  let duckRoll = 0;
  let duckSquish = 0;
  let duckWander = 1.2;

  // Overflow & slosh state
  let globalOverflow = 0.0;
  let sloshEnergy = 0.0;
  let sloshSpill = 0.0;
  let sloshDirX = 0.0;
  let sloshDirZ = 1.0;
  let lastSpillSoundAt = 0;

  // Splash event passed to GPU for 1 frame when a bomb plops in
  let pendingSplash: { pos: Vec3; rad: number } | null = null;

  // Camera presets: Perspective (3/4 hero), Side (architectural elevation), Top (overhead flat-lay)
  const CAMERA_VIEWS = [
    { id: 'perspective', label: 'Perspective', yaw: 0.46, pitch: 0.43, dist: 5.95 },
    { id: 'side',        label: 'Side',        yaw: 0.0,  pitch: 0.11, dist: 5.15 },
    { id: 'top',         label: 'Top',         yaw: 0.0,  pitch: 1.47, dist: 5.20 },
  ] as const;
  let viewIdx = 0;

  // Camera (calm zoomed-out architectural framing -> crisp composition & silky GPU performance!)
  const camTarget: Vec3 = [0.04, 0.28, 0.0];
  let yaw: number = CAMERA_VIEWS[0].yaw;
  let pitch: number = CAMERA_VIEWS[0].pitch;
  let dist: number = CAMERA_VIEWS[0].dist;
  let targetYaw: number = yaw;
  let targetPitch: number = pitch;
  let targetDist: number = dist;

  function setCameraView(idx: number, snap = false) {
    viewIdx = ((idx % CAMERA_VIEWS.length) + CAMERA_VIEWS.length) % CAMERA_VIEWS.length;
    const v = CAMERA_VIEWS[viewIdx];
    let dy = v.yaw - targetYaw;
    while (dy > Math.PI) dy -= Math.PI * 2;
    while (dy < -Math.PI) dy += Math.PI * 2;
    targetYaw += dy;
    targetPitch = v.pitch;
    targetDist = v.dist;
    if (snap) {
      yaw = targetYaw;
      pitch = targetPitch;
      dist = targetDist;
    }
    viewBtn.dataset.view = v.id;
    viewBtn.title = `Switch camera view: ${v.label} (V)`;
    viewBtn.setAttribute('aria-label', `Switch camera view: ${v.label}`);
  }

  // Interaction state: turntable outside bath, water interaction inside bath, tap on tube, drain chain pull, plus floor bombs!
  let mode: 'none' | 'tub' | 'orbit' | 'carry' | 'tap' | 'drain' = 'none';
  let drainPullApplied = false;
  let activePointerId = -1;
  let downClientX = 0;
  let downClientY = 0;
  let lastClientX = 0;
  let lastClientY = 0;
  let hasDragged = false;
  let handPos: Vec3 = [0, 0.4, 0];
  let handVel: Vec3 = [0, 0, 0];
  let handActive = false;

  // Picked-up spilled floor bomb carry state
  let carriedBomb: ActiveBomb | null = null;
  let carryTargetPos: Vec3 = [0, 0.84, 0];
  let carryVel: Vec3 = [0, 0, 0];

  // Pointer-held selected 3D bath bomb preview (hovers smoothly above water when hovering over bath!)
  let pointerInsideCanvas = false;
  let hoverClientX = 0;
  let hoverClientY = 0;
  let heldShow = false;
  let heldScale = 0;
  const heldPos: Vec3 = [0, 0.86, 0];
  const heldTargetPos: Vec3 = [0, 0.86, 0];
  const heldQuat: Quat = randomUnitQuat();

  const touches = new Map<number, { x: number; y: number }>();
  let prevPinchDist = 0;
  let prevPinchMidX = 0;
  let prevPinchMidY = 0;

  const simF32 = new Float32Array(24);
  const renderF32 = new Float32Array(52);
  const partRenderF32 = new Float32Array(28);
  const bombsF32 = new Float32Array(MAX_BOMBS * 20);
  const viewProj = new Float32Array(16);

  function getPortraitDistMul(): number {
    const aspect = canvas.width / Math.max(1, canvas.height);
    if (aspect >= 0.92) return 1.0;
    return Math.min(1.66, Math.pow(0.92 / Math.max(0.38, aspect), 0.78));
  }

  function computeCamBasis() {
    const cp = Math.cos(pitch);
    const viewDist = dist * getPortraitDistMul();
    const camPos: Vec3 = [
      camTarget[0] + Math.sin(yaw) * cp * viewDist,
      camTarget[1] + Math.sin(pitch) * viewDist,
      camTarget[2] + Math.cos(yaw) * cp * viewDist,
    ];
    const camFwd = norm(sub(camTarget, camPos));
    const camRight = norm(cross(camFwd, [0, 1, 0]));
    const camUp = cross(camRight, camFwd);
    return { camPos, camFwd, camRight, camUp };
  }

  function clientToRay(clientX: number, clientY: number): { ro: Vec3; rd: Vec3 } {
    const rect = canvas.getBoundingClientRect();
    const nx = ((clientX - rect.left) / rect.width) * 2 - 1;
    const ny = 1 - ((clientY - rect.top) / rect.height) * 2;
    const fovTan = Math.tan((34 * Math.PI) / 360);
    const aspect = canvas.width / Math.max(1, canvas.height);
    const { camPos, camFwd, camRight, camUp } = computeCamBasis();
    const rd = norm([
      camFwd[0] + camRight[0] * (nx * aspect * fovTan) + camUp[0] * (ny * fovTan),
      camFwd[1] + camRight[1] * (nx * aspect * fovTan) + camUp[1] * (ny * fovTan),
      camFwd[2] + camRight[2] * (nx * aspect * fovTan) + camUp[2] * (ny * fovTan),
    ]);
    return { ro: camPos, rd };
  }

  function dismissFillTip() {
    if (!tipFillDismissed) {
      tipFillDismissed = true;
      tipFillEl.classList.add('dismissed');
    }
  }

  function dismissDrainTip() {
    if (!tipDrainDismissed) {
      tipDrainDismissed = true;
      tipDrainEl.classList.add('dismissed');
    }
  }

  function setDrain(on: boolean) {
    // Only open drain if there is water to drain (or allow closing anytime)
    drainOn = on && baseWaterLevel > EMPTY_WATER_Y + 0.008;
    drainBtn.classList.toggle('active', drainOn);
    if (drainOn) dismissDrainTip();
  }

  function setFill(on: boolean) {
    fillOn = on;
    fillBtn.classList.toggle('active', fillOn);
    if (fillOn) dismissFillTip();
  }

  // Project a 3D world point to CSS viewport coordinates (matches GPU raymarcher exactly!)
  function projectWorldToClient(
    worldPos: Vec3,
    camPos: Vec3,
    camFwd: Vec3,
    camRight: Vec3,
    camUp: Vec3,
    fovTan: number,
    aspect: number,
    rect: DOMRect
  ): [number, number] | null {
    const d = sub(worldPos, camPos);
    const z = dot(d, camFwd);
    if (z <= 0.1) return null;
    const nx = dot(d, camRight) / (z * aspect * fovTan);
    const ny = dot(d, camUp) / (z * fovTan);
    if (nx < -1.1 || nx > 1.1 || ny < -1.1 || ny > 1.1) return null;
    return [
      rect.left + (nx * 0.5 + 0.5) * rect.width,
      rect.top + (0.5 - ny * 0.5) * rect.height,
    ];
  }

  // Ray-vs-sphere hit test on the 3D inline tap valve mounted on the transparent supply tube!
  function hitTestTap(clientX: number, clientY: number): boolean {
    const { ro, rd } = clientToRay(clientX, clientY);
    const ang = tapSmooth * Math.PI * 0.5;
    const centers: [Vec3, number][] = [
      [TAP_VALVE_POS, 0.135],
      [[TAP_VALVE_POS[0] + Math.cos(ang) * 0.095, TAP_VALVE_POS[1] - Math.sin(ang) * 0.095, TAP_VALVE_POS[2] + 0.088], 0.12],
    ];
    for (const [center, rad] of centers) {
      const oc = sub(center, ro);
      const t = dot(oc, rd);
      if (t <= 0 || t > 26) continue;
      const dx = oc[0] - rd[0] * t;
      const dy = oc[1] - rd[1] * t;
      const dz = oc[2] - rd[2] * t;
      if (Math.hypot(dx, dy, dz) < rad) return true;
    }
    return false;
  }

  // Exact 3D anchor of the stainless-steel pull-ring hanging outside the front-left bathtub border!
  function getDrainPullRingPos(): Vec3 {
    return [-1.092, 0.571 - drainSmooth * 0.10, 0.174];
  }

  // Ray-vs-sphere hit test on the stainless-steel rim pull-ring, rim clip & beaded chain!
  function hitTestDrainChain(clientX: number, clientY: number): boolean {
    const { ro, rd } = clientToRay(clientX, clientY);
    const ringPos = getDrainPullRingPos();
    const plugX = DRAIN_POS[0] - 0.055 * drainSmooth;
    const plugY = TUB_FLOOR_Y + 0.025 + 0.095 * drainSmooth;
    const plugZ = DRAIN_POS[2] + 0.018 * drainSmooth;
    const pCtrl: Vec3 = [
      -0.920 + 0.045 * drainSmooth,
      0.255 + 0.190 * drainSmooth,
      0.108 - 0.013 * drainSmooth,
    ];
    const pInTop: Vec3 = [-1.008, 0.692, 0.145];
    const centers: [Vec3, number][] = [
      [ringPos, 0.095],
      [[-1.088, 0.675, 0.172], 0.085],
      [[-1.049, 0.728, 0.159], 0.085],
      [pInTop, 0.075],
    ];
    for (let i = 1; i <= 4; i++) {
      const t = i / 5;
      const omt = 1 - t;
      centers.push([[
        omt * omt * plugX + 2 * omt * t * pCtrl[0] + t * t * pInTop[0],
        omt * omt * plugY + 2 * omt * t * pCtrl[1] + t * t * pInTop[1],
        omt * omt * plugZ + 2 * omt * t * pCtrl[2] + t * t * pInTop[2],
      ], 0.068]);
    }
    for (const [center, rad] of centers) {
      const oc = sub(center, ro);
      const t = dot(oc, rd);
      if (t <= 0 || t > 26) continue;
      const dx = oc[0] - rd[0] * t;
      const dy = oc[1] - rd[1] * t;
      const dz = oc[2] - rd[2] * t;
      if (Math.hypot(dx, dy, dz) < rad) return true;
    }
    return false;
  }

  // Ray-vs-sphere hit test on the 3D drain plug inside the bath (or its chain)!
  function hitTestDrain(clientX: number, clientY: number): boolean {
    if (hitTestDrainChain(clientX, clientY)) return true;
    const { ro, rd } = clientToRay(clientX, clientY);
    const center: Vec3 = [DRAIN_POS[0] - 0.055 * drainSmooth, TUB_FLOOR_Y + 0.018 + drainSmooth * 0.095, DRAIN_POS[2] + 0.018 * drainSmooth];
    const oc = sub(center, ro);
    const t = dot(oc, rd);
    if (t <= 0 || t > 26) return false;
    const dx = oc[0] - rd[0] * t;
    const dy = oc[1] - rd[1] * t;
    const dz = oc[2] - rd[2] * t;
    return Math.hypot(dx, dy, dz) < 0.11;
  }

  // Ray-vs-sphere hit test on the floating rubber duckie -> click to make it bob & squeak!
  function hitTestDuck(clientX: number, clientY: number): boolean {
    const { ro, rd } = clientToRay(clientX, clientY);
    const center: Vec3 = [duckPos[0], duckPos[1] + 0.03, duckPos[2]];
    const oc = sub(center, ro);
    const t = dot(oc, rd);
    if (t <= 0 || t > 26) return false;
    const dx = oc[0] - rd[0] * t;
    const dy = oc[1] - rd[1] * t;
    const dz = oc[2] - rd[2] * t;
    return Math.hypot(dx, dy, dz) < 0.095;
  }

  // Ray-vs-sphere hit test on any spilled bath bomb sitting on the studio floor -> pick up & drop!
  function hitTestFloorBomb(clientX: number, clientY: number): ActiveBomb | null {
    const { ro, rd } = clientToRay(clientX, clientY);
    let best: ActiveBomb | null = null;
    let bestT = 1e9;
    for (let i = 0; i < bombs.length; i++) {
      const b = bombs[i];
      if (!b.onFloor || b.radius <= 0.005) continue;
      const oc = sub(b.pos, ro);
      const t = dot(oc, rd);
      if (t <= 0 || t > bestT) continue;
      const dx = oc[0] - rd[0] * t;
      const dy = oc[1] - rd[1] * t;
      const dz = oc[2] - rd[2] * t;
      const grabR = Math.max(0.115, b.radius * 1.65);
      if (Math.hypot(dx, dy, dz) < grabR) {
        bestT = t;
        best = b;
      }
    }
    return best;
  }

  function projectToPlaneY(clientX: number, clientY: number, planeY: number): Vec3 | null {
    const { ro, rd } = clientToRay(clientX, clientY);
    if (rd[1] >= -0.025) return null;
    const t = (planeY - ro[1]) / rd[1];
    if (t <= 0 || t > 26) return null;
    return [ro[0] + rd[0] * t, planeY, ro[2] + rd[2] * t];
  }

  // Exact 3D bathtub & water-surface hit test so clicking ANY part of the bath interacts with water,
  // and ONLY dragging outside the bath spins the turntable!
  function hitTestBath(clientX: number, clientY: number): { inBath: boolean; waterPos: Vec3 } {
    const { ro, rd } = clientToRay(clientX, clientY);
    const planeY = Math.max(0.20, effectiveWaterY);

    // 1. Intersect water plane y = planeY
    let waterHit = false;
    let wx = 0;
    let wz = 0;
    if (Math.abs(rd[1]) > 0.015) {
      const t = (planeY - ro[1]) / rd[1];
      if (t > 0 && t < 26) {
        wx = ro[0] + rd[0] * t;
        wz = ro[2] + rd[2] * t;
        if (sdPillXZ(wx, wz, TUB_HALF_SEG, TUB_OUTER_R + 0.02) < 0) {
          waterHit = true;
        }
      }
    }

    // 2. Raymarch against the full 3D rounded pill bathtub outer volume
    let tubHit = waterHit;
    let tubHitPos: Vec3 = [wx, planeY, wz];
    if (!tubHit) {
      // Quick AABB check for [-1.18..1.18, 0..0.75, -0.62..0.62]
      let tMin = 0.05;
      let tMax = 26.0;
      const bMin: Vec3 = [-1.18, 0.0, -0.62];
      const bMax: Vec3 = [1.18, 0.75, 0.62];
      let boxOk = true;
      for (let a = 0; a < 3; a++) {
        if (Math.abs(rd[a]) < 1e-6) {
          if (ro[a] < bMin[a] || ro[a] > bMax[a]) { boxOk = false; break; }
        } else {
          let t0 = (bMin[a] - ro[a]) / rd[a];
          let t1 = (bMax[a] - ro[a]) / rd[a];
          if (t0 > t1) { const tmp = t0; t0 = t1; t1 = tmp; }
          tMin = Math.max(tMin, t0);
          tMax = Math.min(tMax, t1);
          if (tMin > tMax) { boxOk = false; break; }
        }
      }
      if (boxOk) {
        let t = tMin;
        for (let i = 0; i < 28; i++) {
          if (t > tMax) break;
          const px = ro[0] + rd[0] * t;
          const py = ro[1] + rd[1] * t;
          const pz = ro[2] + rd[2] * t;
          const d = sdOuterTubCPU(px, py, pz);
          if (d < 0.015) {
            tubHit = true;
            tubHitPos = [px, planeY, pz];
            break;
          }
          t += Math.max(d * 0.85, 0.012);
        }
      }
    }

    const [cx, cz] = clampToPillXZ(waterHit ? wx : tubHitPos[0], waterHit ? wz : tubHitPos[2], 0.03);
    return { inBath: tubHit, waterPos: [cx, planeY, cz] };
  }

  function projectToWaterClamped(clientX: number, clientY: number): Vec3 {
    const { ro, rd } = clientToRay(clientX, clientY);
    const planeY = Math.max(0.18, effectiveWaterY);
    if (rd[1] < -0.025) {
      const t = (planeY - ro[1]) / rd[1];
      if (t > 0 && t < 26) {
        const hx = ro[0] + rd[0] * t;
        const hz = ro[2] + rd[2] * t;
        const [cx, cz] = clampToPillXZ(hx, hz, 0.03);
        return [cx, planeY, cz];
      }
    }
    return [handPos[0], planeY, handPos[2]];
  }

  function tossBomb(recipeIdx: number, x?: number, z?: number, startY?: number, startQuat?: Quat) {
    const recipe = RECIPES[recipeIdx % RECIPES.length];
    if (recipe.fizzRate < 0) foamActive = true;
    const rx = x !== undefined ? x : (Math.random() - 0.5) * 1.15;
    const rz = z !== undefined ? z : (Math.random() - 0.5) * 0.54;
    const [cx, cz] = clampToPillXZ(rx, rz, recipe.radius + 0.04);

    // Reserve 1 GPU slot (MAX_BOMBS - 1) so the pointer-held preview bomb always fits cleanly!
    if (bombs.length >= MAX_BOMBS - 1) {
      bombs.shift();
    }
    bombs.push({
      pos: [cx, startY !== undefined ? startY : Math.max(effectiveWaterY + 0.34, 0.86), cz],
      vel: [startY !== undefined ? 0 : (Math.random() - 0.5) * 0.25, -0.35, startY !== undefined ? 0 : (Math.random() - 0.5) * 0.25],
      radius: recipe.radius,
      initRadius: recipe.radius,
      recipe,
      spin: Math.random(),
      spinVel: (Math.random() > 0.5 ? 1 : -1) * (0.35 + Math.random() * 0.45),
      quat: startQuat ? [...startQuat] : randomUnitQuat(),
      angVel: [
        (Math.random() - 0.5) * 2.2,
        (Math.random() - 0.5) * 2.8,
        (Math.random() - 0.5) * 2.2,
      ],
      splashed: false,
      wanderAngle: Math.random() * Math.PI * 2,
      onFloor: false,
    });
  }

  function flushEmptyFluidBuffers() {
    foamActive = false;
    const enc = device.createCommandEncoder();
    enc.clearBuffer(velA);
    enc.clearBuffer(velB);
    enc.clearBuffer(dyeA);
    enc.clearBuffer(dyeB);
    enc.clearBuffer(surfDyeA);
    enc.clearBuffer(surfDyeB);
    enc.clearBuffer(divBuf);
    enc.clearBuffer(pressA);
    enc.clearBuffer(pressB);
    enc.clearBuffer(waveA);
    enc.clearBuffer(waveB);
    device.queue.submit([enc.finish()]);
  }

  function clearBath() {
    bombs.length = 0;
    foamActive = false;
    overflowFoamActive = false;
    baseWaterLevel = 0.56;
    effectiveWaterY = 0.56;
    setDrain(false);
    setFill(false);
    globalOverflow = 0;
    sloshEnergy = 0;
    sloshSpill = 0;
    carriedBomb = null;
    if (mode === 'carry') mode = 'none';
    duckPos[0] = 0.32; duckPos[1] = 0.50; duckPos[2] = 0.10;
    duckVel[0] = 0; duckVel[1] = 0; duckVel[2] = 0;
    duckYaw = -0.68; duckYawVel = 0; duckSquish = 0;

    const enc = device.createCommandEncoder();
    enc.clearBuffer(velA);
    enc.clearBuffer(velB);
    enc.clearBuffer(dyeA);
    enc.clearBuffer(dyeB);
    enc.clearBuffer(surfDyeA);
    enc.clearBuffer(surfDyeB);
    enc.clearBuffer(puddleA);
    enc.clearBuffer(puddleB);
    enc.clearBuffer(tubeFluidA);
    enc.clearBuffer(tubeFluidB);
    enc.clearBuffer(divBuf);
    enc.clearBuffer(pressA);
    enc.clearBuffer(pressB);
    enc.clearBuffer(waveA);
    enc.clearBuffer(waveB);
    enc.clearBuffer(particleBuf);
    device.queue.submit([enc.finish()]);
  }

  // --- Responsive Bath-Bomb Pagination Carousel (all 7 on desktop; arrows & swipe on mobile) ---
  const bombBtns = Array.from(document.querySelectorAll<HTMLButtonElement>('.bomb-btn[data-bomb]'));
  let visibleBombCount = RECIPES.length;
  let bombCarouselOffset = 0;
  let suppressBombClickUntil = 0;

  function computeVisibleBombCount(vw: number): number {
    if (vw <= 420) return 3;
    if (vw <= 540) return 4;
    if (vw <= 680) return 5;
    return RECIPES.length;
  }

  function renderBombCarousel() {
    const total = RECIPES.length;
    const maxOffset = Math.max(0, total - visibleBombCount);
    bombCarouselOffset = Math.max(0, Math.min(maxOffset, bombCarouselOffset));
    const paginated = visibleBombCount < total;

    bombStripEl.classList.toggle('is-paginated', paginated);
    bombStripEl.style.setProperty('--bomb-visible', String(visibleBombCount));
    bombStripEl.style.setProperty('--bomb-offset', String(bombCarouselOffset));

    bombPrevBtn.disabled = !paginated || bombCarouselOffset <= 0;
    bombNextBtn.disabled = !paginated || bombCarouselOffset >= maxOffset;

    for (let i = 0; i < bombBtns.length; i++) {
      const inView = !paginated || (i >= bombCarouselOffset && i < bombCarouselOffset + visibleBombCount);
      bombBtns[i].classList.toggle('is-offscreen', !inView);
    }
  }

  function ensureBombIndexVisible(index: number) {
    const total = RECIPES.length;
    if (visibleBombCount >= total) {
      bombCarouselOffset = 0;
      renderBombCarousel();
      return;
    }
    if (index < bombCarouselOffset || index >= bombCarouselOffset + visibleBombCount) {
      const maxOffset = Math.max(0, total - visibleBombCount);
      bombCarouselOffset = Math.max(
        0,
        Math.min(maxOffset, Math.floor(index / visibleBombCount) * visibleBombCount),
      );
    }
    renderBombCarousel();
  }

  function shiftBombCarousel(dir: -1 | 1) {
    const total = RECIPES.length;
    const maxOffset = Math.max(0, total - visibleBombCount);
    if (maxOffset <= 0) return;
    bombCarouselOffset = Math.max(0, Math.min(maxOffset, bombCarouselOffset + dir * visibleBombCount));
    renderBombCarousel();
  }

  function syncResponsiveBombLayout() {
    const nextVisible = computeVisibleBombCount(window.innerWidth);
    const changed = nextVisible !== visibleBombCount;
    visibleBombCount = nextVisible;
    if (changed) {
      ensureBombIndexVisible(selectedBombIdx);
    } else {
      renderBombCarousel();
    }
  }

  bombPrevBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    shiftBombCarousel(-1);
  });
  bombNextBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    shiftBombCarousel(1);
  });

  // Touch / pointer horizontal swipe on the bath bomb strip when paginated
  let stripSwipe: { id: number; startX: number; startY: number; handled: boolean } | null = null;
  bombViewportEl.addEventListener('pointerdown', (e) => {
    if (!e.isPrimary || visibleBombCount >= RECIPES.length) return;
    stripSwipe = { id: e.pointerId, startX: e.clientX, startY: e.clientY, handled: false };
  });
  bombViewportEl.addEventListener('pointermove', (e) => {
    if (!stripSwipe || e.pointerId !== stripSwipe.id || stripSwipe.handled) return;
    const dx = e.clientX - stripSwipe.startX;
    const dy = e.clientY - stripSwipe.startY;
    if (Math.abs(dx) >= 24 && Math.abs(dx) > Math.abs(dy) * 1.2) {
      stripSwipe.handled = true;
      suppressBombClickUntil = performance.now() + 320;
      shiftBombCarousel(dx < 0 ? 1 : -1);
    }
  });
  const clearStripSwipe = (e: PointerEvent) => {
    if (stripSwipe && e.pointerId === stripSwipe.id) stripSwipe = null;
  };
  bombViewportEl.addEventListener('pointerup', clearStripSwipe);
  bombViewportEl.addEventListener('pointercancel', clearStripSwipe);

  syncResponsiveBombLayout();
  window.addEventListener('resize', syncResponsiveBombLayout);

  function applyDropButtonTheme(idx: number) {
    const recipe = RECIPES[idx];
    dropBtn.style.setProperty('--drop-bg', recipe.dropBg);
    dropBtn.style.setProperty('--drop-ink', recipe.dropInk);
    dropBtn.style.setProperty(
      '--drop-shadow',
      recipe.dropInk === '#ffffff' ? 'drop-shadow(0 1px 1.5px rgba(0, 0, 0, 0.28))' : 'none',
    );
  }

  function selectBomb(idx: number) {
    selectedBombIdx = Math.max(0, Math.min(RECIPES.length - 1, idx));
    bombLabel.textContent = RECIPES[selectedBombIdx].label;
    bombBtns.forEach((btn) => {
      btn.classList.toggle('active', Number(btn.dataset.bomb) === selectedBombIdx);
    });
    applyDropButtonTheme(selectedBombIdx);
    ensureBombIndexVisible(selectedBombIdx);
  }
  applyDropButtonTheme(selectedBombIdx);

  // --- UI Event Wiring ---
  bombBtns.forEach((btn) => {
    btn.addEventListener('click', (e) => {
      if (performance.now() < suppressBombClickUntil) {
        e.preventDefault();
        return;
      }
      sound.unlock();
      const idx = Number(btn.dataset.bomb);
      if (idx === selectedBombIdx) {
        tossBomb(idx);
      } else {
        selectBomb(idx);
      }
    });
  });

  dropBtn.addEventListener('click', () => {
    sound.unlock();
    tossBomb(selectedBombIdx);
  });

  drainBtn.addEventListener('click', () => {
    sound.unlock();
    setDrain(!drainOn);
    sound.triggerSplash(0.32);
  });

  fillBtn.addEventListener('click', () => {
    sound.unlock();
    setFill(!fillOn);
  });

  tipFillEl.addEventListener('click', () => {
    sound.unlock();
    setFill(true);
    sound.triggerSplash(0.18);
  });

  tipDrainEl.addEventListener('click', () => {
    sound.unlock();
    setDrain(true);
    sound.triggerSplash(0.32);
  });

  // Gently reveal onboarding tooltips after initial layout & 3D projection lock in
  setTimeout(() => {
    if (!tipFillDismissed) tipFillEl.classList.add('visible');
    if (!tipDrainDismissed) tipDrainEl.classList.add('visible');
  }, 450);

  soundBtn.addEventListener('click', () => {
    sound.unlock();
    sound.setMuted(!sound.isMuted);
    soundBtn.classList.toggle('muted', sound.isMuted);
  });

  freshBtn.addEventListener('click', () => {
    sound.unlock();
    clearBath();
  });

  viewBtn.addEventListener('click', () => {
    sound.unlock();
    setCameraView(viewIdx + 1);
  });

  canvas.addEventListener('contextmenu', (e) => e.preventDefault());

  canvas.addEventListener('pointerdown', (e) => {
    sound.unlock();
    canvas.setPointerCapture(e.pointerId);
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (touches.size === 2) {
      // Two-finger pinch zoom (and turntable if outside)
      const pts = Array.from(touches.values());
      const mx = (pts[0].x + pts[1].x) * 0.5;
      const my = (pts[0].y + pts[1].y) * 0.5;
      mode = 'orbit';
      handActive = false;
      prevPinchDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      prevPinchMidX = mx;
      prevPinchMidY = my;
      canvas.className = 'orbiting';
      return;
    }

    activePointerId = e.pointerId;
    downClientX = lastClientX = e.clientX;
    downClientY = lastClientY = e.clientY;
    hoverClientX = e.clientX;
    hoverClientY = e.clientY;
    hasDragged = false;

    // 1. Check if clicking the 3D inline tap valve mounted on the transparent supply tube!
    if (hitTestTap(e.clientX, e.clientY)) {
      mode = 'tap';
      canvas.className = 'over-bath';
      return;
    }

    // 1b. Check if grabbing/pulling the stainless-steel drain plug chain or rim pull-ring!
    if (hitTestDrainChain(e.clientX, e.clientY)) {
      mode = 'drain';
      drainPullApplied = false;
      canvas.className = 'over-bath';
      return;
    }

    // 2. Check if picking up a spilled bath bomb from the studio floor!
    const floorBomb = hitTestFloorBomb(e.clientX, e.clientY);
    if (floorBomb) {
      mode = 'carry';
      carriedBomb = floorBomb;
      carryVel = [0, 0, 0];
      const carryY = Math.max(TUB_TOP_Y + 0.14, 0.86);
      const proj = projectToPlaneY(e.clientX, e.clientY, carryY);
      carryTargetPos = proj ? [Math.max(-2.1, Math.min(2.1, proj[0])), carryY, Math.max(-1.45, Math.min(1.45, proj[2]))] : [floorBomb.pos[0], carryY, floorBomb.pos[2]];
      canvas.className = 'orbiting';
      return;
    }

    const hit = hitTestBath(e.clientX, e.clientY);
    if (hit.inBath || hitTestDrain(e.clientX, e.clientY) || hitTestDuck(e.clientX, e.clientY)) {
      // Inside the bath -> ONLY interact with water (or click duck / drain valve / drop held bomb)! Never turntable!
      mode = 'tub';
      handPos = [...hit.waterPos];
      handVel = [0, 0, 0];
      handActive = false;
      canvas.className = 'over-bath';
    } else {
      // Outside the bath -> ONLY turntable orbit!
      mode = 'orbit';
      canvas.className = 'orbiting';
    }
  });

  canvas.addEventListener('pointerleave', () => {
    pointerInsideCanvas = false;
  });

  canvas.addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'touch') {
      pointerInsideCanvas = true;
      hoverClientX = e.clientX;
      hoverClientY = e.clientY;
    }

    if (touches.has(e.pointerId)) {
      touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    }
    if (touches.size === 2) {
      const pts = Array.from(touches.values());
      const d = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      const mx = (pts[0].x + pts[1].x) * 0.5;
      const my = (pts[0].y + pts[1].y) * 0.5;
      targetYaw -= (mx - prevPinchMidX) * 0.007;
      targetPitch = Math.max(0.08, Math.min(1.49, targetPitch + (my - prevPinchMidY) * 0.007));
      if (prevPinchDist > 10) {
        targetDist = Math.max(2.2, Math.min(8.5, targetDist * (prevPinchDist / Math.max(10, d))));
      }
      prevPinchDist = d;
      prevPinchMidX = mx;
      prevPinchMidY = my;
      return;
    }

    // Hover cursor feedback: pointer on tap valve, drain pull-chain or inside bath, grab on floor bomb or outside bath
    if (mode === 'none') {
      if (hitTestTap(e.clientX, e.clientY) || hitTestDrainChain(e.clientX, e.clientY)) {
        canvas.className = 'over-bath';
        return;
      }
      const overFloorBomb = hitTestFloorBomb(e.clientX, e.clientY) !== null;
      if (overFloorBomb) {
        canvas.className = ''; // grab cursor to indicate pick-up!
      } else {
        const hover = hitTestBath(e.clientX, e.clientY);
        canvas.classList.toggle('over-bath', hover.inBath);
      }
      return;
    }

    if (e.pointerId !== activePointerId) return;

    const totalDrag = Math.hypot(e.clientX - downClientX, e.clientY - downClientY);
    if (totalDrag > 7) hasDragged = true;

    if (mode === 'carry' && carriedBomb) {
      const carryY = Math.max(TUB_TOP_Y + 0.14, 0.86);
      const proj = projectToPlaneY(e.clientX, e.clientY, carryY);
      if (proj) {
        const nx = Math.max(-2.1, Math.min(2.1, proj[0]));
        const nz = Math.max(-1.45, Math.min(1.45, proj[2]));
        carryVel = [
          Math.max(-2.8, Math.min(2.8, (nx - carryTargetPos[0]) * 18)),
          0,
          Math.max(-2.8, Math.min(2.8, (nz - carryTargetPos[2]) * 18)),
        ];
        carryTargetPos = [nx, carryY, nz];
      }
      return;
    }

    if (mode === 'drain') {
      // Physically pull the outer rim ring downward (or lift inner chain upward) to yank the plug open!
      const dy = e.clientY - downClientY;
      if (!drainPullApplied && Math.abs(dy) > 16) {
        drainPullApplied = true;
        const nextOpen = dy > 0 ? true : !drainOn;
        if (nextOpen !== drainOn) {
          setDrain(nextOpen);
          sound.triggerSplash(0.32);
        }
      }
      return;
    }

    if (mode === 'orbit') {
      const dx = e.clientX - lastClientX;
      const dy = e.clientY - lastClientY;
      targetYaw -= dx * 0.0065;
      targetPitch = Math.max(0.08, Math.min(1.49, targetPitch + dy * 0.0065));
      lastClientX = e.clientX;
      lastClientY = e.clientY;
    } else if (mode === 'tub' && hasDragged) {
      canvas.className = 'swirling';
      const [cx, , cz] = projectToWaterClamped(e.clientX, e.clientY);
      const vx = (cx - handPos[0]) * 30;
      const vz = (cz - handPos[2]) * 30;
      handVel = [Math.max(-3.6, Math.min(3.6, vx)), -0.20, Math.max(-3.6, Math.min(3.6, vz))];
      handPos = [cx, Math.max(0.12, effectiveWaterY - 0.06), cz];
      handActive = true;
    }
  });

  function endPointer(e: PointerEvent) {
    touches.delete(e.pointerId);
    if (e.pointerType === 'touch') {
      pointerInsideCanvas = false;
    }
    if (e.pointerId === activePointerId) {
      if (mode === 'tap') {
        if (!hasDragged) {
          setFill(!fillOn);
          sound.triggerSplash(0.18);
        }
      } else if (mode === 'drain') {
        if (!drainPullApplied) {
          setDrain(!drainOn);
          sound.triggerSplash(0.32);
        }
      } else if (mode === 'carry' && carriedBomb) {
        const b = carriedBomb;
        carriedBomb = null;
        if (!hasDragged) {
          // Quick click on a spilled floor bomb -> playful parabolic lob right back into the bath!
          const [tx, tz] = clampToPillXZ((Math.random() - 0.5) * 0.8, (Math.random() - 0.5) * 0.36, b.radius + 0.06);
          const flightT = 0.42;
          b.onFloor = false;
          b.splashed = false;
          b.pos[1] = Math.max(b.pos[1], b.radius + 0.02);
          b.vel[0] = (tx - b.pos[0]) / flightT;
          b.vel[2] = (tz - b.pos[2]) / flightT;
          b.vel[1] = (effectiveWaterY + 0.12 - b.pos[1] + 0.5 * 3.6 * flightT * flightT) / flightT + 0.9;
        } else {
          // Released after carrying -> drop straight down into tub if over bath, else drop onto studio floor!
          const overTub = sdPillXZ(b.pos[0], b.pos[2], TUB_HALF_SEG, TUB_INNER_R - 0.02) < 0;
          b.onFloor = !overTub;
          b.splashed = false;
          b.vel[0] = carryVel[0] * 0.45;
          b.vel[1] = -0.35;
          b.vel[2] = carryVel[2] * 0.45;
        }
      } else if (mode === 'tub' && !hasDragged) {
        // Short click/tap inside the bath -> click duck to squeak, click drain valve to toggle, else drop held bomb!
        if (hitTestDuck(e.clientX, e.clientY)) {
          sound.triggerSqueak();
          duckSquish = 0.45;
          duckVel[1] -= 0.18;
          duckYawVel += (Math.random() > 0.5 ? 1 : -1) * 0.45;
          pendingSplash = { pos: [duckPos[0], effectiveWaterY, duckPos[2]], rad: 0.055 };
        } else if (hitTestDrain(e.clientX, e.clientY)) {
          setDrain(!drainOn);
          sound.triggerSplash(0.32);
        } else if (heldShow && heldScale > 0.35) {
          // Drop seamlessly straight from the pointer-held 3D bath bomb's exact position & angle!
          tossBomb(selectedBombIdx, heldPos[0], heldPos[2], heldPos[1], heldQuat);
          heldScale = 0;
          const nextQ = randomUnitQuat();
          heldQuat[0] = nextQ[0]; heldQuat[1] = nextQ[1]; heldQuat[2] = nextQ[2]; heldQuat[3] = nextQ[3];
        } else {
          const hit = hitTestBath(e.clientX, e.clientY);
          if (hit.inBath) {
            tossBomb(selectedBombIdx, hit.waterPos[0], hit.waterPos[2]);
          }
        }
      }
      mode = 'none';
      handActive = false;
      handVel = [0, 0, 0];
      activePointerId = -1;
      const overFloorBomb = hitTestFloorBomb(e.clientX, e.clientY) !== null;
      const hover = hitTestBath(e.clientX, e.clientY);
      canvas.className = (!overFloorBomb && hover.inBath) ? 'over-bath' : '';
    }
  }
  canvas.addEventListener('pointerup', endPointer);
  canvas.addEventListener('pointercancel', endPointer);

  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    targetDist = Math.max(2.2, Math.min(8.5, targetDist * (1 + e.deltaY * 0.001)));
  }, { passive: false });

  // Architectural wireframe loader reveal & live W-key blueprint mode (inspired by 12 Feather)
  let drawing = params.has('drawing');
  let reveal = 0;
  let revealStartMs = 0;
  let revealing = false;
  let firstReveal = true;
  const holdLoading = params.has('loading');

  function setDrawing(on: boolean) {
    drawing = on;
    document.body.classList.toggle('drawing', on);
    if (revealing && !firstReveal) {
      reveal = on ? 0 : 1;
      wireCanvas.hidden = !on;
      wireCanvas.style.opacity = on ? '1' : '0';
    }
  }
  if (drawing) {
    document.body.classList.add('drawing');
  }

  window.addEventListener('keydown', (e) => {
    if (e.key >= '1' && e.key <= '7') {
      sound.unlock();
      const idx = Number(e.key) - 1;
      selectBomb(idx);
      tossBomb(idx);
    } else if (e.key === ' ') {
      e.preventDefault();
      sound.unlock();
      tossBomb(selectedBombIdx);
    } else if (e.key === 'Escape' && !settingsPop.hidden) {
      setSettingsOpen(false);
    } else if (e.key === '=') {
      const idx = DPR_OPTIONS.indexOf(dprMode);
      setDprMode(DPR_OPTIONS[(idx + 1) % DPR_OPTIONS.length], true);
    } else if (e.key === 'w' || e.key === 'W') {
      setDrawing(!drawing);
    } else if (e.key === 'd' || e.key === 'D') {
      sound.unlock();
      setDrain(!drainOn);
      sound.triggerSplash(0.32);
    } else if (e.key === 'f' || e.key === 'F') {
      sound.unlock();
      setFill(!fillOn);
    } else if (e.key === 'v' || e.key === 'V') {
      sound.unlock();
      setCameraView(viewIdx + 1);
    } else if (e.key === 'r' || e.key === 'R') {
      sound.unlock();
      clearBath();
    } else if (e.key === 'm' || e.key === 'M') {
      sound.unlock();
      sound.setMuted(!sound.isMuted);
      soundBtn.classList.toggle('muted', sound.isMuted);
    } else if (e.key === 'ArrowLeft') targetYaw += 0.32;
    else if (e.key === 'ArrowRight') targetYaw -= 0.32;
    else if (e.key === 'ArrowUp') targetPitch = Math.min(1.49, targetPitch + 0.18);
    else if (e.key === 'ArrowDown') targetPitch = Math.max(0.08, targetPitch - 0.18);
  });

  // Helper API for testing/captures
  (window as unknown as Record<string, unknown>).bath = {
    toss: (idx = 0, x?: number, z?: number) => tossBomb(idx, x, z),
    setDrain: (on: boolean) => setDrain(on),
    setFill: (on: boolean) => setFill(on),
    setDpr: (n: 1 | 1.5 | 2) => setDprMode(n),
    setDrawing: (on: boolean) => setDrawing(on),
    setView: (idx: number, snap = false) => setCameraView(idx, snap),
    setCamera: (y: number, p: number, d: number) => { yaw = targetYaw = y; pitch = targetPitch = p; dist = targetDist = d; },
    slosh: (dx = 0.2, dz = 1.0, strength = 1.8) => {
      const l = Math.hypot(dx, dz) || 1;
      sloshDirX = dx / l;
      sloshDirZ = dz / l;
      sloshEnergy = Math.min(2.5, sloshEnergy + strength);
    },
    fresh: () => clearBath(),
  };

  // Start calm with shallow water (START_WATER_Y) & NO auto bath bomb — inviting you to turn the tap or pull the plug!
  // Optional demo/capture modes (?party, ?demo, ?drain, ?overflow, ?foam, ?carve, ?fill) populate scenes automatically.
  if (params.has('fill')) {
    setFill(true);
  }
  if (params.has('party') || params.has('demo')) {
    baseWaterLevel = FULL_WATER_Y;
    effectiveWaterY = FULL_WATER_Y;
    duckPos[1] = FULL_WATER_Y - 0.04;
    tossBomb(0, -0.22, 0.08);
    setTimeout(() => tossBomb(1, 0.25, -0.14), 350);
    setTimeout(() => tossBomb(5, -0.45, -0.12), 750);
  }
  if (params.has('drain')) {
    baseWaterLevel = FULL_WATER_Y;
    effectiveWaterY = FULL_WATER_Y;
    duckPos[1] = FULL_WATER_Y - 0.04;
    tossBomb(0, -0.22, 0.08);
    setTimeout(() => tossBomb(5, -0.52, 0.04), 180);
    setTimeout(() => tossBomb(3, -0.26, -0.08), 520);
    setTimeout(() => setDrain(true), 1600);
  }
  if (params.has('overflow')) {
    baseWaterLevel = 0.64;
    effectiveWaterY = 0.64;
    duckPos[1] = 0.60;
    tossBomb(0, -0.22, 0.08);
    setTimeout(() => tossBomb(1, 0.22, 0.12), 180);
    setTimeout(() => tossBomb(2, -0.46, -0.10), 360);
    setTimeout(() => tossBomb(3, 0.02, 0.24), 540);
    setTimeout(() => tossBomb(4, -0.12, -0.22), 720);
    setTimeout(() => tossBomb(5, 0.36, -0.16), 900);
    setTimeout(() => { sloshDirX = 0.25; sloshDirZ = 0.96; sloshEnergy = 2.2; }, 1100);
    setTimeout(() => { sloshDirX = -0.55; sloshDirZ = 0.83; sloshEnergy = 2.0; }, 1900);
  }
  if (params.has('foam')) {
    baseWaterLevel = 0.625;
    effectiveWaterY = 0.625;
    duckPos[1] = 0.60;
    tossBomb(0, -0.22, 0.08);
    setTimeout(() => tossBomb(5, -0.35, -0.10), 200);
    setTimeout(() => tossBomb(6, 0.14, 0.04), 380);
    setTimeout(() => tossBomb(6, -0.20, 0.16), 700);
    setTimeout(() => tossBomb(6, 0.42, 0.14), 1050);
  }
  if (params.has('carve')) {
    baseWaterLevel = FULL_WATER_Y;
    effectiveWaterY = FULL_WATER_Y;
    duckPos[1] = FULL_WATER_Y - 0.04;
    tossBomb(0, -0.45, 0.06);
    bombs[0].pos = [-0.45, 0.56, 0.06];
    bombs[0].splashed = true;
    tossBomb(1, 0.0, 0.04);
    bombs[1].pos = [0.0, 0.56, 0.04];
    bombs[1].radius = 0.048;
    bombs[1].splashed = true;
    tossBomb(5, 0.42, 0.02);
    bombs[2].pos = [0.42, 0.56, 0.02];
    bombs[2].radius = 0.032;
    bombs[2].splashed = true;
  }
  const viewParam = params.get('view');
  if (viewParam === 'side') {
    setCameraView(1, true);
  } else if (viewParam === 'top') {
    setCameraView(2, true);
  }

  let lastTime = performance.now();

  function stepFrame(now: number) {
    const dt = Math.min(0.025, Math.max(0.005, (now - lastTime) * 0.001));
    lastTime = now;
    const timeSec = now * 0.001;
    frame++;

    // Smooth camera damping
    const damp = 1 - Math.exp(-11 * dt);
    yaw += (targetYaw - yaw) * damp;
    pitch += (targetPitch - pitch) * damp;
    dist += (targetDist - dist) * damp;

    // Manual Fill (tap) & Drain (plug) controls — NO auto-fill!
    // Leaving Fill running past the rim naturally overflows onto the floor; Drain stops automatically once empty!
    drainSmooth += ((drainOn ? 1 : 0) - drainSmooth) * Math.min(1, 7.5 * dt);
    tapSmooth += ((fillOn ? 1 : 0) - tapSmooth) * Math.min(1, 7.0 * dt);

    if (tapSmooth > 0.005) {
      const addH = tapSmooth * FILL_RATE * dt;
      baseWaterLevel += addH;
      totalLiters += addH * LITERS_PER_METER;
      renderWaterMeter();
      if (totalLiters - lastSavedLiters >= 2) persistLiters();
    } else if (totalLiters !== lastSavedLiters) {
      persistLiters();
    }
    waterMeterEl.classList.toggle('flowing', tapSmooth > 0.05);
    if (drainOn) {
      baseWaterLevel -= drainSmooth * 0.145 * dt;
      if (baseWaterLevel <= EMPTY_WATER_Y) {
        baseWaterLevel = EMPTY_WATER_Y;
        setDrain(false);
        // Cleanly clear all fluid/foam/velocity/pressure/wave ping-pong buffers so refilling starts crystal fresh!
        flushEmptyFluidBuffers();
      }
    }
    if (baseWaterLevel < EMPTY_WATER_Y) {
      baseWaterLevel = EMPTY_WATER_Y;
    }

    // Count bombs currently inside the tub (water level stays steady — bombs never shift water height!)
    let bombsInTub = 0;
    for (let i = 0; i < bombs.length; i++) {
      const b = bombs[i];
      if (!b.onFloor && b.pos[1] - b.radius < baseWaterLevel + 0.08) {
        bombsInTub++;
      }
    }

    // Slosh momentum from fast hand dragging inside the water
    if (handActive) {
      const hSpd = Math.hypot(handVel[0], handVel[2]);
      if (hSpd > 0.65) {
        sloshEnergy = Math.min(2.6, sloshEnergy + (hSpd - 0.65) * 1.45 * dt);
        const nx = handVel[0] / hSpd;
        const nz = handVel[2] / hSpd;
        const steer = Math.min(1, 9.0 * dt);
        sloshDirX = sloshDirX * (1 - steer) + nx * steer;
        sloshDirZ = sloshDirZ * (1 - steer) + nz * steer;
        const dl = Math.hypot(sloshDirX, sloshDirZ) || 1;
        sloshDirX /= dl;
        sloshDirZ /= dl;
      }
    }
    sloshEnergy *= Math.exp(-2.0 * dt);

    // Compute overflow from tap overfill AND vigorous water sloshing!
    const rawLevel = baseWaterLevel;
    const dispExcess = Math.max(0, rawLevel - RIM_OVERFLOW_Y);
    const targetGlobalOverflow = Math.min(1.0, dispExcess * 24.0);
    globalOverflow += (targetGlobalOverflow - globalOverflow) * Math.min(1, 9.0 * dt);

    const sloshCrest = sloshEnergy * 0.095;
    const sloshExcess = Math.max(0, Math.min(TUB_TOP_Y, rawLevel) + sloshCrest - RIM_OVERFLOW_Y);
    const targetSloshSpill = Math.min(1.0, sloshExcess * 13.0);
    sloshSpill += (targetSloshSpill - sloshSpill) * Math.min(1, 11.0 * dt);

    // Spilled water physically leaves the tub over the rim — never let baseWaterLevel pile impossibly above the rim!
    if (dispExcess > 0.0005) {
      baseWaterLevel = Math.max(TUB_FLOOR_Y + 0.05, baseWaterLevel - dispExcess * 3.4 * dt);
    }
    if (baseWaterLevel > RIM_OVERFLOW_Y + 0.028) {
      baseWaterLevel = RIM_OVERFLOW_Y + 0.028;
    }
    if (sloshSpill > 0.05) {
      baseWaterLevel = Math.max(TUB_FLOOR_Y + 0.05, baseWaterLevel - sloshSpill * 0.022 * dt);
      if (timeSec - lastSpillSoundAt > 0.35 && sloshSpill > 0.25) {
        lastSpillSoundAt = timeSec;
        sound.triggerSplash(Math.min(0.65, sloshSpill * 0.55));
      }
    }

    effectiveWaterY = Math.min(TUB_TOP_Y - 0.020, baseWaterLevel);

    // --- Update Active Bath Bombs (carried pickup, tub buoyancy, slosh hop-over onto floor, floor bounce & roll!) ---
    const waterFillRatio = Math.max(0, Math.min(1, (effectiveWaterY - EMPTY_WATER_Y) / Math.max(0.01, FULL_WATER_Y - EMPTY_WATER_Y)));
    let fizzActivity = 0;
    for (let i = bombs.length - 1; i >= 0; i--) {
      const b = bombs[i];

      if (b === carriedBomb) {
        // Smoothly follow pointer up in the air while being carried from the floor!
        const follow = 1 - Math.exp(-22 * dt);
        b.pos[0] += (carryTargetPos[0] - b.pos[0]) * follow;
        b.pos[1] += (carryTargetPos[1] - b.pos[1]) * follow;
        b.pos[2] += (carryTargetPos[2] - b.pos[2]) * follow;
        b.vel[0] = 0; b.vel[1] = 0; b.vel[2] = 0;
        integrateQuat(b.quat, [0.4, 1.1, -0.3], dt);
        continue;
      }

      if (b.onFloor) {
        // Bomb hopped over the rim onto the studio floor!
        b.vel[1] -= 4.8 * dt;
        b.pos[0] += b.vel[0] * dt;
        b.pos[1] += b.vel[1] * dt;
        b.pos[2] += b.vel[2] * dt;

        // Bounce cleanly on studio floor y = 0
        if (b.pos[1] < b.radius) {
          b.pos[1] = b.radius;
          if (b.vel[1] < -0.25) {
            b.vel[1] = -b.vel[1] * 0.32;
          } else {
            b.vel[1] = 0;
          }
          // Gentle rolling friction on floor + true 3D rolling torque!
          b.vel[0] *= Math.exp(-3.2 * dt);
          b.vel[2] *= Math.exp(-3.2 * dt);
          const invR = 1 / Math.max(b.radius, 0.02);
          b.angVel[0] = b.vel[2] * invR;
          b.angVel[1] *= Math.exp(-3.0 * dt);
          b.angVel[2] = -b.vel[0] * invR;
          const spd = Math.hypot(b.vel[0], b.vel[2]);
          b.spin = (b.spin + spd * 0.8 * dt) % 1;
        }
        integrateQuat(b.quat, b.angVel, dt);

        // Keep outside outer jelly tub wall & within studio bounds
        const [ox, oz] = pushOutsideTubXZ(b.pos[0], b.pos[2], b.radius + 0.02);
        if (ox !== b.pos[0] || oz !== b.pos[2]) {
          b.pos[0] = ox;
          b.pos[2] = oz;
          b.vel[0] *= 0.4;
          b.vel[2] *= 0.4;
        }
        b.pos[0] = Math.max(-2.1, Math.min(2.1, b.pos[0]));
        b.pos[2] = Math.max(-1.45, Math.min(1.45, b.pos[2]));

        // Slowly shrinks if resting in wet overflow puddles
        b.radius -= 0.0005 * Math.abs(b.recipe.fizzRate) * dt;
        if (b.radius <= 0.006) {
          bombs.splice(i, 1);
        }
        continue;
      }

      const insideTubXZ = sdPillXZ(b.pos[0], b.pos[2], TUB_HALF_SEG, TUB_INNER_R) < 0;
      const hasStandingWater = effectiveWaterY > EMPTY_WATER_Y + 0.014;
      const submerged = insideTubXZ && hasStandingWater && (b.pos[1] - b.radius < effectiveWaterY);

      if (!submerged) {
        b.vel[1] -= 3.6 * dt;
        // Gently damp dry bombs resting on an empty tub floor so they sit peacefully until water arrives!
        if (insideTubXZ && !hasStandingWater && b.pos[1] <= TUB_FLOOR_Y + b.radius + 0.01) {
          b.vel[0] *= Math.exp(-5.0 * dt);
          b.vel[2] *= Math.exp(-5.0 * dt);
          b.angVel[0] *= Math.exp(-5.0 * dt);
          b.angVel[1] *= Math.exp(-5.0 * dt);
          b.angVel[2] *= Math.exp(-5.0 * dt);
          b.splashed = false;
        }
        integrateQuat(b.quat, b.angVel, dt);
      } else {
        if (!b.splashed) {
          b.splashed = true;
          pendingSplash = { pos: [b.pos[0], effectiveWaterY, b.pos[2]], rad: b.radius * 1.45 };
          sound.triggerSplash(Math.min(1, Math.abs(b.vel[1]) * 0.6 + 0.5), waterFillRatio);
        }

        const targetY = Math.max(TUB_FLOOR_Y + b.radius, effectiveWaterY - b.radius * 0.28);
        const depthErr = targetY - b.pos[1];
        b.vel[1] += depthErr * 16.0 * dt;
        b.vel[1] *= Math.exp(-4.5 * dt);

        const fRate = Math.abs(b.recipe.fizzRate);
        b.wanderAngle += (Math.sin(timeSec * 1.7 + i * 2.3) * 1.8) * dt;
        const fizzJet = 0.24 * fRate;
        const circX = -b.pos[2] * 0.32 - (tapSmooth > 0.1 && b.pos[0] > 0.3 ? 0.32 * tapSmooth : 0);
        const circZ = b.pos[0] * 0.12;
        b.vel[0] += (Math.cos(b.wanderAngle) * fizzJet + circX) * dt;
        b.vel[2] += (Math.sin(b.wanderAngle) * fizzJet + circZ) * dt;

        if (drainSmooth > 0.1) {
          const dx = -0.62 - b.pos[0];
          const dz = 0.0 - b.pos[2];
          const d = Math.hypot(dx, dz) + 0.05;
          b.vel[0] += (dx / d) * 0.36 * drainSmooth * dt;
          b.vel[2] += (dz / d) * 0.36 * drainSmooth * dt;
        }

        // Responsive hand push inside the water!
        if (handActive) {
          const dx = b.pos[0] - handPos[0];
          const dz = b.pos[2] - handPos[2];
          const d = Math.hypot(dx, dz);
          if (d < 0.32) {
            const f = (1 - d / 0.32) * 3.4;
            b.vel[0] += handVel[0] * f * dt;
            b.vel[2] += handVel[2] * f * dt;
          }
        }

        b.vel[0] *= Math.exp(-1.85 * dt);
        b.vel[2] *= Math.exp(-1.85 * dt);

        b.spin = (b.spin + b.spinVel * 0.25 * dt) % 1;
        if (b.spin < 0) b.spin += 1;
        // Natural gentle 3D rolling & buoyant tumbling so different stripes roll into the water organically (no fast top-spin!)
        b.angVel[0] += (Math.sin(timeSec * 1.1 + i * 3.1) * 0.85 - b.vel[2] * 2.2) * dt;
        b.angVel[1] += (b.spinVel * 0.35 - b.angVel[1]) * 1.4 * dt;
        b.angVel[2] += (Math.cos(timeSec * 0.95 + i * 2.7) * 0.85 + b.vel[0] * 2.2) * dt;
        b.angVel[0] *= Math.exp(-1.4 * dt);
        b.angVel[2] *= Math.exp(-1.4 * dt);
        integrateQuat(b.quat, b.angVel, dt);
        b.radius -= 0.0033 * fRate * dt;
        fizzActivity += fRate * (b.radius / b.initRadius);
      }

      b.pos[0] += b.vel[0] * dt;
      b.pos[1] += b.vel[1] * dt;
      b.pos[2] += b.vel[2] * dt;

      const minY = TUB_FLOOR_Y + b.radius * 0.92;
      if (insideTubXZ && b.pos[1] < minY) {
        const impactSpd = -b.vel[1];
        b.pos[1] = minY;
        if (!hasStandingWater) {
          // Dry stainless-steel tub impact: lively bounce + metallic hollow tub reverb!
          if (impactSpd > 0.22) {
            sound.triggerDryTubDrop(Math.min(1, impactSpd * 0.48));
          }
          b.vel[1] = impactSpd > 0.24 ? impactSpd * 0.36 : 0;
        } else {
          // Very shallow water: faint water-damped steel-floor tap if the bomb reaches the bottom with speed
          if (waterFillRatio < 0.20 && impactSpd > 0.42) {
            sound.triggerDryTubDrop(Math.min(0.42, impactSpd * 0.18));
          }
          b.vel[1] = Math.abs(b.vel[1]) * 0.25;
        }
      }

      if (b.pos[1] < TUB_TOP_Y + b.radius && (insideTubXZ || b.splashed)) {
        const [cx, cz] = clampToPillXZ(b.pos[0], b.pos[2], b.radius + 0.025);
        if (cx !== b.pos[0] || cz !== b.pos[2]) {
          // Check if this bomb gets sloshed or crowded right over the overflowing rim onto the floor!
          const bSpd = Math.hypot(b.vel[0], b.vel[2]);
          const canPopOver =
            (sloshSpill > 0.28 && bSpd > 0.95 && effectiveWaterY > 0.56) ||
            (bombsInTub >= 6 && globalOverflow > 0.22 && b.pos[1] > RIM_OVERFLOW_Y - 0.08);
          if (canPopOver) {
            const spineX = Math.max(-TUB_HALF_SEG, Math.min(TUB_HALF_SEG, b.pos[0]));
            const odx = b.pos[0] - spineX;
            const odz = b.pos[2];
            const ol = Math.hypot(odx, odz) || 1;
            const nx = odx / ol;
            const nz = odz / ol;
            b.onFloor = true;
            b.pos[0] = spineX + nx * (TUB_OUTER_R + b.radius * 0.6);
            b.pos[1] = TUB_TOP_Y + b.radius * 0.5;
            b.pos[2] = nz * (TUB_OUTER_R + b.radius * 0.6);
            b.vel[0] = nx * (0.75 + Math.random() * 0.45);
            b.vel[1] = 0.65 + Math.random() * 0.35;
            b.vel[2] = nz * (0.75 + Math.random() * 0.45);
            bombsInTub--;
          } else {
            b.vel[0] *= -0.45;
            b.vel[2] *= -0.45;
            b.pos[0] = cx;
            b.pos[2] = cz;
          }
        }
      }

      if (b.radius <= 0.005) {
        bombs.splice(i, 1);
      }
    }

    // Soft bomb-to-bomb repulsion
    for (let i = 0; i < bombs.length; i++) {
      for (let j = i + 1; j < bombs.length; j++) {
        const a = bombs[i];
        const b = bombs[j];
        if (a.onFloor !== b.onFloor) continue;
        const dx = b.pos[0] - a.pos[0];
        const dy = b.pos[1] - a.pos[1];
        const dz = b.pos[2] - a.pos[2];
        const d = Math.hypot(dx, dy, dz) || 0.001;
        const minD = a.radius + b.radius + 0.01;
        if (d < minD) {
          const push = (minD - d) * 0.5;
          const nx = dx / d, ny = dy / d, nz = dz / d;
          a.pos[0] -= nx * push; a.pos[1] -= ny * push * 0.3; a.pos[2] -= nz * push;
          b.pos[0] += nx * push; b.pos[1] += ny * push * 0.3; b.pos[2] += nz * push;
        }
      }
    }

    // --- Update Floating Yellow Rubber Duckie (buoyancy, playful wave bobbing, hand push, bomb bounce!) ---
    {
      const duckMinY = TUB_FLOOR_Y + 0.044;
      const duckFloatY = Math.max(duckMinY, effectiveWaterY + 0.018);
      const isFloating = effectiveWaterY > TUB_FLOOR_Y + 0.048;

      if (isFloating) {
        const errY = duckFloatY - duckPos[1];
        duckVel[1] += (errY * 22.0 + Math.sin(timeSec * 3.1) * 0.08) * dt;
        duckVel[1] *= Math.exp(-4.8 * dt);

        // Gentle spa drift + playful wandering
        duckWander += Math.sin(timeSec * 0.9) * 0.8 * dt;
        const circX = -duckPos[2] * 0.24 - (tapSmooth > 0.1 && duckPos[0] > 0.35 ? 0.28 * tapSmooth : 0);
        const circZ = duckPos[0] * 0.10;
        duckVel[0] += (Math.cos(duckWander) * 0.06 + circX) * dt;
        duckVel[2] += (Math.sin(duckWander) * 0.06 + circZ) * dt;

        // Gentle pull toward open drain vortex
        if (drainSmooth > 0.1) {
          const dx = DRAIN_POS[0] - duckPos[0];
          const dz = DRAIN_POS[2] - duckPos[2];
          const d = Math.hypot(dx, dz) + 0.06;
          duckVel[0] += (dx / d) * 0.24 * drainSmooth * dt;
          duckVel[2] += (dz / d) * 0.24 * drainSmooth * dt;
        }

        // Responsive push & spin when user swirls their hand nearby!
        if (handActive) {
          const dx = duckPos[0] - handPos[0];
          const dz = duckPos[2] - handPos[2];
          const d = Math.hypot(dx, dz);
          if (d < 0.34) {
            const f = (1 - d / 0.34) * 3.0;
            duckVel[0] += handVel[0] * f * dt;
            duckVel[2] += handVel[2] * f * dt;
            duckYawVel += (dx * handVel[2] - dz * handVel[0]) * 4.5 * dt;
          }
        }

        duckVel[0] *= Math.exp(-2.1 * dt);
        duckVel[2] *= Math.exp(-2.1 * dt);

        // Gently turn duck to face its drift direction + lively yaw wobble
        const hSpd = Math.hypot(duckVel[0], duckVel[2]);
        if (hSpd > 0.04) {
          const targetAngle = Math.atan2(duckVel[0], duckVel[2]);
          let diff = targetAngle - duckYaw;
          while (diff > Math.PI) diff -= Math.PI * 2;
          while (diff < -Math.PI) diff += Math.PI * 2;
          duckYawVel += diff * 1.4 * dt;
        }
        duckYawVel *= Math.exp(-2.6 * dt);
        duckYaw += duckYawVel * dt;

        // Cute buoyant rocking pitch & roll from velocity & wave bobbing!
        const cy = Math.cos(duckYaw);
        const sy = Math.sin(duckYaw);
        const fwdSpd = duckVel[0] * sy + duckVel[2] * cy;
        const sideSpd = duckVel[0] * cy - duckVel[2] * sy;
        const targetPitch = Math.max(-0.28, Math.min(0.28, -fwdSpd * 0.38 + Math.sin(timeSec * 2.6) * 0.06));
        const targetRoll = Math.max(-0.28, Math.min(0.28, sideSpd * 0.38 + Math.cos(timeSec * 2.1) * 0.06));
        duckPitch += (targetPitch - duckPitch) * Math.min(1, 6.0 * dt);
        duckRoll += (targetRoll - duckRoll) * Math.min(1, 6.0 * dt);
      } else {
        // Resting upright on empty tub floor waiting for auto-refill!
        duckVel[1] -= 3.5 * dt;
        duckVel[0] *= Math.exp(-6.0 * dt);
        duckVel[2] *= Math.exp(-6.0 * dt);
        duckPitch *= Math.exp(-5.0 * dt);
        duckRoll *= Math.exp(-5.0 * dt);
      }

      duckPos[0] += duckVel[0] * dt;
      duckPos[1] += duckVel[1] * dt;
      duckPos[2] += duckVel[2] * dt;
      if (duckPos[1] < duckMinY) {
        duckPos[1] = duckMinY;
        duckVel[1] = Math.max(0, duckVel[1]);
      }

      // Keep duck safely bouncing off curved pill walls
      const [dcx, dcz] = clampToPillXZ(duckPos[0], duckPos[2], 0.11);
      if (dcx !== duckPos[0] || dcz !== duckPos[2]) {
        duckVel[0] *= -0.5;
        duckVel[2] *= -0.5;
        duckPos[0] = dcx;
        duckPos[2] = dcz;
      }

      // Soft playful collision between bath bombs and rubber duckie!
      for (let i = 0; i < bombs.length; i++) {
        const b = bombs[i];
        if (b.onFloor) continue;
        const dx = b.pos[0] - duckPos[0];
        const dz = b.pos[2] - duckPos[2];
        const d = Math.hypot(dx, dz) || 0.001;
        const minD = b.radius + 0.075;
        if (d < minD && Math.abs(b.pos[1] - duckPos[1]) < 0.12) {
          const push = (minD - d) * 0.55;
          const nx = dx / d;
          const nz = dz / d;
          b.pos[0] += nx * push; b.pos[2] += nz * push;
          duckPos[0] -= nx * push * 0.45; duckPos[2] -= nz * push * 0.45;
          b.vel[0] += nx * 0.25; b.vel[2] += nz * 0.25;
          duckVel[0] -= nx * 0.15; duckVel[2] -= nz * 0.15;
        }
      }

      duckSquish *= Math.exp(-7.5 * dt);
    }

    // Update pointer-held selected 3D bath bomb preview (hovers cleanly over bath ready to drop!)
    heldShow = false;
    if (pointerInsideCanvas && mode === 'none' && !carriedBomb) {
      const overTap = hitTestTap(hoverClientX, hoverClientY);
      const overFloor = hitTestFloorBomb(hoverClientX, hoverClientY) !== null;
      const overDuck = hitTestDuck(hoverClientX, hoverClientY);
      const overDrain = hitTestDrain(hoverClientX, hoverClientY);
      const hoverBath = hitTestBath(hoverClientX, hoverClientY);
      if (hoverBath.inBath && !overTap && !overFloor && !overDuck && !overDrain) {
        const hoverY = Math.max(TUB_TOP_Y + 0.14, 0.86);
        const proj = projectToPlaneY(hoverClientX, hoverClientY, hoverY);
        const rx = proj ? proj[0] : hoverBath.waterPos[0];
        const rz = proj ? proj[2] : hoverBath.waterPos[2];
        const [cx, cz] = clampToPillXZ(rx, rz, RECIPES[selectedBombIdx].radius + 0.05);
        heldTargetPos[0] = cx;
        heldTargetPos[1] = hoverY + Math.sin(timeSec * 3.4) * 0.012;
        heldTargetPos[2] = cz;
        if (heldScale < 0.02) {
          heldPos[0] = heldTargetPos[0];
          heldPos[1] = heldTargetPos[1];
          heldPos[2] = heldTargetPos[2];
        }
        heldShow = true;
      }
    }
    heldScale += ((heldShow ? 1 : 0) - heldScale) * Math.min(1, 16 * dt);
    const hFollow = 1 - Math.exp(-24 * dt);
    heldPos[0] += (heldTargetPos[0] - heldPos[0]) * hFollow;
    heldPos[1] += (heldTargetPos[1] - heldPos[1]) * hFollow;
    heldPos[2] += (heldTargetPos[2] - heldPos[2]) * hFollow;
    integrateQuat(heldQuat, [0.35, 0.95, 0.2], dt);

    // Upload active bombs buffer (80 bytes = 20 floats per bomb)
    // Simulation uses bombs.length only; Render appends pointer-held preview bomb in slot bombs.length!
    bombsF32.fill(0);
    const simBombCount = Math.min(bombs.length, MAX_BOMBS - 1);
    for (let i = 0; i < simBombCount; i++) {
      const b = bombs[i];
      const o = i * 20;
      bombsF32[o + 0] = b.pos[0]; bombsF32[o + 1] = b.pos[1]; bombsF32[o + 2] = b.pos[2]; bombsF32[o + 3] = b.radius;
      bombsF32[o + 4] = b.recipe.colorA[0]; bombsF32[o + 5] = b.recipe.colorA[1]; bombsF32[o + 6] = b.recipe.colorA[2]; bombsF32[o + 7] = b.initRadius;
      bombsF32[o + 8] = b.recipe.colorB[0]; bombsF32[o + 9] = b.recipe.colorB[1]; bombsF32[o + 10] = b.recipe.colorB[2]; bombsF32[o + 11] = b.recipe.fizzRate;
      bombsF32[o + 12] = b.recipe.colorC[0]; bombsF32[o + 13] = b.recipe.colorC[1]; bombsF32[o + 14] = b.recipe.colorC[2]; bombsF32[o + 15] = b.spin;
      bombsF32[o + 16] = b.quat[0]; bombsF32[o + 17] = b.quat[1]; bombsF32[o + 18] = b.quat[2]; bombsF32[o + 19] = b.quat[3];
    }
    let renderBombCount = simBombCount;
    if (heldScale > 0.04 && renderBombCount < MAX_BOMBS) {
      const hr = RECIPES[selectedBombIdx];
      const o = renderBombCount * 20;
      const rad = hr.radius * heldScale;
      bombsF32[o + 0] = heldPos[0]; bombsF32[o + 1] = heldPos[1]; bombsF32[o + 2] = heldPos[2]; bombsF32[o + 3] = rad;
      bombsF32[o + 4] = hr.colorA[0]; bombsF32[o + 5] = hr.colorA[1]; bombsF32[o + 6] = hr.colorA[2]; bombsF32[o + 7] = rad;
      bombsF32[o + 8] = hr.colorB[0]; bombsF32[o + 9] = hr.colorB[1]; bombsF32[o + 10] = hr.colorB[2]; bombsF32[o + 11] = hr.fizzRate;
      bombsF32[o + 12] = hr.colorC[0]; bombsF32[o + 13] = hr.colorC[1]; bombsF32[o + 14] = hr.colorC[2]; bombsF32[o + 15] = 0;
      bombsF32[o + 16] = heldQuat[0]; bombsF32[o + 17] = heldQuat[1]; bombsF32[o + 18] = heldQuat[2]; bombsF32[o + 19] = heldQuat[3];
      renderBombCount++;
    }
    device.queue.writeBuffer(bombsBuf, 0, bombsF32);

    // Update cozy spa soundscape (ElevenLabs fill loop pitched by water level + swish loop + plops + fizz + drain)
    const swishSpd = handActive ? Math.hypot(handVel[0], handVel[2]) : 0;
    const fillRatio = (effectiveWaterY - EMPTY_WATER_Y) / Math.max(0.01, FULL_WATER_Y - EMPTY_WATER_Y);
    sound.update(tapSmooth * 0.85, drainSmooth * (effectiveWaterY > EMPTY_WATER_Y + 0.01 ? 0.9 : 0.1), fizzActivity, swishSpd, fillRatio);

    // Camera matrices
    const { camPos, camFwd, camRight, camUp } = computeCamBasis();
    const fovTan = Math.tan((34 * Math.PI) / 360);
    const aspect = canvas.width / Math.max(1, canvas.height);
    buildViewProj(camPos, camRight, camUp, camFwd, aspect, fovTan, 0.08, 30.0, viewProj);

    // Track 3D-projected onboarding tooltips & filling liters counter cleanly onto the tap valve & drain plug!
    const needTapMeter = tapSmooth > 0.02;
    if (!tipFillDismissed || !tipDrainDismissed || needTapMeter) {
      const rect = canvas.getBoundingClientRect();
      if (needTapMeter) {
        const tapMeterAnchor: Vec3 = [TAP_VALVE_POS[0] - 0.075, TAP_VALVE_POS[1] + 0.005, TAP_VALVE_POS[2] + 0.02];
        const ptMeter = projectWorldToClient(tapMeterAnchor, camPos, camFwd, camRight, camUp, fovTan, aspect, rect);
        if (ptMeter) {
          waterMeterEl.classList.remove('offscreen');
          const minX = Math.min(rect.width - 14, 118);
          const cx = Math.max(minX, Math.min(rect.width - 14, ptMeter[0]));
          const cy = Math.max(58, Math.min(rect.height - 116, ptMeter[1]));
          waterMeterEl.style.setProperty('--x', `${cx.toFixed(1)}px`);
          waterMeterEl.style.setProperty('--y', `${cy.toFixed(1)}px`);
        } else {
          waterMeterEl.classList.add('offscreen');
        }
      }
      if (!tipFillDismissed) {
        const tapRightAnchor: Vec3 = [TAP_VALVE_POS[0] + 0.13, TAP_VALVE_POS[1], TAP_VALVE_POS[2] + 0.09];
        const ptRight = projectWorldToClient(tapRightAnchor, camPos, camFwd, camRight, camUp, fovTan, aspect, rect);
        const fitsRight = ptRight !== null && ptRight[0] + 150 <= rect.width - 10;
        if (fitsRight && ptRight) {
          tipFillEl.classList.remove('offscreen', 'tip-left');
          tipFillEl.classList.add('tip-right');
          const cx = Math.max(12, Math.min(rect.width - 152, ptRight[0]));
          const cy = Math.max(58, Math.min(rect.height - 120, ptRight[1]));
          tipFillEl.style.setProperty('--x', `${cx.toFixed(1)}px`);
          tipFillEl.style.setProperty('--y', `${cy.toFixed(1)}px`);
        } else {
          const tapLeftAnchor: Vec3 = [TAP_VALVE_POS[0] - 0.06, TAP_VALVE_POS[1], TAP_VALVE_POS[2] + 0.06];
          const ptLeft = projectWorldToClient(tapLeftAnchor, camPos, camFwd, camRight, camUp, fovTan, aspect, rect) ?? ptRight;
          if (ptLeft) {
            tipFillEl.classList.remove('offscreen', 'tip-right');
            tipFillEl.classList.add('tip-left');
            const minX = Math.min(rect.width - 14, 146);
            const cx = Math.max(minX, Math.min(rect.width - 14, ptLeft[0]));
            const cy = Math.max(118, Math.min(rect.height - 130, ptLeft[1]));
            tipFillEl.style.setProperty('--x', `${cx.toFixed(1)}px`);
            tipFillEl.style.setProperty('--y', `${cy.toFixed(1)}px`);
          } else {
            tipFillEl.classList.add('offscreen');
          }
        }
      }
      if (!tipDrainDismissed) {
        const drainAnchor: Vec3 = getDrainPullRingPos();
        const pt = projectWorldToClient(drainAnchor, camPos, camFwd, camRight, camUp, fovTan, aspect, rect);
        if (pt) {
          tipDrainEl.classList.remove('offscreen');
          const nearLeft = pt[0] < 84;
          tipDrainEl.classList.toggle('tip-down-right', nearLeft);
          tipDrainEl.classList.toggle('tip-down', !nearLeft);
          const cx = nearLeft
            ? Math.max(12, Math.min(rect.width - 148, pt[0]))
            : Math.max(78, Math.min(rect.width - 78, pt[0]));
          const cy = Math.max(76, Math.min(rect.height - 148, pt[1]));
          tipDrainEl.style.setProperty('--x', `${cx.toFixed(1)}px`);
          tipDrainEl.style.setProperty('--y', `${cy.toFixed(1)}px`);
        } else {
          tipDrainEl.classList.add('offscreen');
        }
      }
    }

    // Fill SimUniforms (96B) — ONLY real physics bombs (never the pointer-held preview!)
    simF32[0] = effectiveWaterY; simF32[1] = tapSmooth; simF32[2] = drainSmooth; simF32[3] = dt;
    simF32[4] = timeSec; simF32[5] = frame; simF32[6] = 0.55; simF32[7] = simBombCount;
    simF32[8] = handPos[0]; simF32[9] = handPos[1]; simF32[10] = handPos[2]; simF32[11] = handActive ? 1 : 0;
    simF32[12] = handVel[0]; simF32[13] = handVel[1]; simF32[14] = handVel[2]; simF32[15] = pendingSplash ? 1 : 0;
    simF32[16] = pendingSplash ? pendingSplash.pos[0] : 0;
    simF32[17] = pendingSplash ? pendingSplash.pos[1] : 0;
    simF32[18] = pendingSplash ? pendingSplash.pos[2] : 0;
    simF32[19] = pendingSplash ? pendingSplash.rad : 0.1;
    simF32[20] = globalOverflow; simF32[21] = sloshDirX; simF32[22] = sloshDirZ; simF32[23] = sloshSpill;
    pendingSplash = null;
    device.queue.writeBuffer(simUniformBuf, 0, simF32);

    // Track whether any bomb is outside the tub bounds or foam can overflow over the rim
    if (foamActive && effectiveWaterY > 0.44) overflowFoamActive = true;
    let hasFloorBomb = false;
    for (let i = 0; i < bombs.length; i++) {
      const b = bombs[i];
      if (b.onFloor || Math.abs(b.pos[0]) > 1.12 || Math.abs(b.pos[2]) > 0.56) {
        hasFloorBomb = true;
        break;
      }
    }
    const sceneFlags = (foamActive ? 1 : 0) | (hasFloorBomb ? 2 : 0) | (overflowFoamActive ? 4 : 0);

    // Fill RenderUniforms (208B)
    renderF32.set(viewProj, 0);
    renderF32[16] = camPos[0]; renderF32[17] = camPos[1]; renderF32[18] = camPos[2]; renderF32[19] = fovTan;
    renderF32[20] = camRight[0]; renderF32[21] = camRight[1]; renderF32[22] = camRight[2]; renderF32[23] = aspect;
    renderF32[24] = camUp[0]; renderF32[25] = camUp[1]; renderF32[26] = camUp[2]; renderF32[27] = timeSec;
    renderF32[28] = camFwd[0]; renderF32[29] = camFwd[1]; renderF32[30] = camFwd[2]; renderF32[31] = effectiveWaterY;
    renderF32[32] = tapSmooth; renderF32[33] = drainSmooth; renderF32[34] = renderBombCount; renderF32[35] = frame;
    renderF32[36] = canvas.width; renderF32[37] = canvas.height; renderF32[38] = 1 / canvas.width; renderF32[39] = 1 / canvas.height;
    renderF32[40] = Math.max(globalOverflow, sloshSpill); renderF32[41] = sloshDirX; renderF32[42] = sloshDirZ; renderF32[43] = sloshEnergy;
    renderF32[44] = duckPos[0]; renderF32[45] = duckPos[1]; renderF32[46] = duckPos[2]; renderF32[47] = duckYaw;
    renderF32[48] = duckPitch; renderF32[49] = duckRoll; renderF32[50] = duckSquish; renderF32[51] = sceneFlags;
    device.queue.writeBuffer(renderUniformBuf, 0, renderF32);

    // Fill PartRenderUniforms (112B)
    partRenderF32.set(viewProj, 0);
    partRenderF32[16] = camPos[0]; partRenderF32[17] = camPos[1]; partRenderF32[18] = camPos[2]; partRenderF32[19] = timeSec;
    partRenderF32[20] = camRight[0]; partRenderF32[21] = camRight[1]; partRenderF32[22] = camRight[2]; partRenderF32[23] = effectiveWaterY;
    partRenderF32[24] = camUp[0]; partRenderF32[25] = camUp[1]; partRenderF32[26] = camUp[2]; partRenderF32[27] = 0;
    device.queue.writeBuffer(partRenderUniformBuf, 0, partRenderF32);

    // --- GPU Compute & Render Pass ---
    const enc = device.createCommandEncoder();
    const cp = enc.beginComputePass();

    // 1. Velocity Advection + Forces
    cp.setPipeline(stepVelPipe);
    cp.setBindGroup(0, stepVelBGs[velPing]);
    cp.dispatchWorkgroups(NX / 4, NY / 4, NZ / 4);
    velPing ^= 1;

    // 2. Divergence
    cp.setPipeline(divPipe);
    cp.setBindGroup(0, divBGs[velPing]);
    cp.dispatchWorkgroups(NX / 4, NY / 4, NZ / 4);

    // 3. 14 Jacobi Pressure Iterations
    cp.setPipeline(jacobiPipe);
    for (let j = 0; j < 14; j++) {
      cp.setBindGroup(0, jacobiBGs[velPing | (pressPing << 1)]);
      cp.dispatchWorkgroups(NX / 4, NY / 4, NZ / 4);
      pressPing ^= 1;
    }

    // 4. Project Velocity
    cp.setPipeline(projPipe);
    cp.setBindGroup(0, projBGs[velPing | (pressPing << 1)]);
    cp.dispatchWorkgroups(NX / 4, NY / 4, NZ / 4);
    velPing ^= 1;

    // 5. Advect 3D Dye + High-Res 256x128 Surface Marbling
    cp.setPipeline(dyePipe);
    cp.setBindGroup(0, dyeBGs[velPing | (dyePing << 1)]);
    cp.dispatchWorkgroups(NX / 4, NY / 4, NZ / 4);
    dyePing ^= 1;

    cp.setPipeline(surfDyePipe);
    cp.setBindGroup(0, surfDyeBGs[velPing | (surfPing << 1)]);
    cp.dispatchWorkgroups(SNX / 8, SNZ / 8);
    surfPing ^= 1;

    // 6. 2D Surface Waves (2 substeps)
    cp.setPipeline(wavePipe);
    for (let w = 0; w < 2; w++) {
      cp.setBindGroup(0, waveBGs[wavePing]);
      cp.dispatchWorkgroups(NX / 8, NZ / 8);
      wavePing ^= 1;
    }

    // 6a. Pre-bake 512x256 World-Space Chromatic Water Caustics + Foam Floor Shadow Map
    cp.setPipeline(causticPipe);
    cp.setBindGroup(0, causticBGs[(wavePing & 1) | ((surfPing & 1) << 1)]);
    cp.dispatchWorkgroups(CAUSTIC_W / 8, CAUSTIC_H / 8);

    // 6b. 2D Studio Floor Puddle Overflow Simulation (2 crisp spreading substeps)
    cp.setPipeline(puddlePipe);
    for (let p = 0; p < 2; p++) {
      cp.setBindGroup(0, puddleBGs[(puddlePing & 1) | ((surfPing & 1) << 1) | ((wavePing & 1) << 2) | ((dyePing & 1) << 3)]);
      cp.dispatchWorkgroups(PNX / 8, PNZ / 8);
      puddlePing ^= 1;
    }

    // 6c. 1D Colored Liquid Advection along the Clear Spiral Drain Tube!
    cp.setPipeline(drainTubePipe);
    cp.setBindGroup(0, drainTubeBGs[(tubePing & 1) | ((dyePing & 1) << 1) | ((surfPing & 1) << 2)]);
    cp.dispatchWorkgroups(TUBE_FLUID_N / 64);
    tubePing ^= 1;

    // 7. Spawn Micro-Splash, Overflow Rim Droplets & Pinpoint Fizz Specks
    cp.setPipeline(spawnPartPipe);
    cp.setBindGroup(0, spawnPartBG);
    cp.dispatchWorkgroups(8);

    // 8. Advect 131K Particles
    cp.setPipeline(updPartPipe);
    cp.setBindGroup(0, updPartBGs[velPing]);
    cp.dispatchWorkgroups(P_COUNT / 128);

    cp.end();

    const renderBG = renderBGs[(dyePing & 1) | ((wavePing & 1) << 1) | ((surfPing & 1) << 2) | ((puddlePing & 1) << 3) | ((tubePing & 1) << 4)];

    // --- Half-Resolution Volumetric Water Dye & Warm Steam Pass (0.5x width x 0.5x height) ---
    const vp = enc.beginRenderPass({
      colorAttachments: [
        { view: volScatterView!, loadOp: 'clear', storeOp: 'store', clearValue: { r: 0, g: 0, b: 0, a: 100 } },
        { view: volTransView!, loadOp: 'clear', storeOp: 'store', clearValue: { r: 1, g: 1, b: 1, a: 0 } },
        { view: volSteamView!, loadOp: 'clear', storeOp: 'store', clearValue: { r: 0, g: 0, b: 0, a: 1 } },
      ],
    });
    vp.setPipeline(volPipe);
    vp.setBindGroup(0, renderBG);
    vp.draw(3);
    vp.end();

    // --- Full-Resolution Linear HDR Scene + Particles Pass ---
    const rp = enc.beginRenderPass({
      colorAttachments: [{
        view: hdrView!,
        loadOp: 'clear',
        storeOp: 'store',
        clearValue: { r: 0.45, g: 0.65, b: 0.72, a: 1 },
      }],
      depthStencilAttachment: {
        view: depthView!,
        depthClearValue: 1.0,
        depthLoadOp: 'clear',
        depthStoreOp: 'store',
      },
    });

    rp.setPipeline(renderPipe);
    rp.setBindGroup(0, renderBG);
    rp.setBindGroup(1, renderTexBG!);
    rp.draw(3);

    rp.setPipeline(partRenderPipe);
    rp.setBindGroup(0, partRenderBG);
    rp.draw(6, P_COUNT);

    rp.end();

    // --- Two-Tier Quarter/Eighth-Res Optical Bloom Pyramid ---
    const runBloomPass = (targetView: GPUTextureView, pipe: GPURenderPipeline, srcBG: GPUBindGroup) => {
      const bp = enc.beginRenderPass({
        colorAttachments: [{
          view: targetView,
          loadOp: 'clear',
          storeOp: 'store',
          clearValue: { r: 0, g: 0, b: 0, a: 1 },
        }],
      });
      bp.setPipeline(pipe);
      bp.setBindGroup(0, srcBG);
      bp.draw(3);
      bp.end();
    };
    runBloomPass(bloomAView!, bloomExtractPipe, hdrSrcBG!);
    runBloomPass(bloomBView!, bloomBlurHPipe, bloomASrcBG!);
    runBloomPass(bloomAView!, bloomBlurVPipe, bloomBSrcBG!);
    runBloomPass(bloomCView!, bloomDownPipe, bloomASrcBG!);
    runBloomPass(bloomDView!, bloomBlurHPipe, bloomCSrcBG!);
    runBloomPass(bloomCView!, bloomBlurVPipe, bloomDSrcBG!);

    // --- Final ACES Filmic Tonemap & Bloom Composite to Swapchain ---
    const colorView = ctx!.getCurrentTexture().createView();
    const cpOut = enc.beginRenderPass({
      colorAttachments: [{
        view: colorView,
        loadOp: 'clear',
        storeOp: 'store',
        clearValue: { r: 0.918, g: 0.898, b: 0.863, a: 1 },
      }],
    });
    cpOut.setPipeline(compositePipe);
    cpOut.setBindGroup(0, hdrSrcBG!);
    cpOut.setBindGroup(1, compositeBloomBG!);
    cpOut.draw(3);
    cpOut.end();

    device.queue.submit([enc.finish()]);

    // Smoothly dissolve architectural wireframe into the live WebGPU bath on first reveal (or render live in W mode)
    if (revealing && firstReveal && !drawing && !holdLoading) {
      reveal = Math.min(1, (now - revealStartMs) / 1100);
      const ease = reveal * reveal * (3 - 2 * reveal);
      wireCanvas.style.opacity = String(Math.max(0, 1 - ease));
      if (reveal >= 1) {
        firstReveal = false;
        wireCanvas.hidden = true;
      }
    }
    if (wireCtx && !wireCanvas.hidden && (drawing || holdLoading || reveal < 1)) {
      const { cssW, cssH, dpr: wDpr } = sizeWireCanvas();
      drawWireframeScene(wireCtx, cssW, cssH, wDpr, {
        camPos, camFwd, camRight, camUp, fovTan, aspect,
        waterY: effectiveWaterY,
        tapSmooth,
        drainSmooth,
        duckPos,
        duckYaw,
        duckPitch,
        duckRoll,
        tubePts: tubeGeoData,
        bombs,
        timeSec,
      });
    }
  }

  function tick(now: number) {
    requestAnimationFrame(tick);
    stepFrame(now);
  }

  // Render 1 full hidden GPU frame while the wireframe covers the canvas so the reveal has zero stall or blank flash!
  window.removeEventListener('resize', drawBootWireframe);
  stepFrame(performance.now());
  await device.queue.onSubmittedWorkDone();
  setLoadStage('100%');

  if (!holdLoading) {
    document.body.classList.remove('loading');
    revealing = true;
    revealStartMs = performance.now();
    if (drawing) {
      firstReveal = false;
      reveal = 0;
      wireCanvas.hidden = false;
      wireCanvas.style.opacity = '1';
    } else if (params.has('clean')) {
      firstReveal = false;
      reveal = 1;
      wireCanvas.hidden = true;
      wireCanvas.style.opacity = '0';
    }
  }

  lastTime = performance.now();
  requestAnimationFrame(tick);
}

init();
