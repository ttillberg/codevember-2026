import * as THREE from 'three';
import { clamp } from './rng';
import {
  createLocalHeatGrid,
  DEFAULT_INITIAL_MELT,
  depositLocalHeat,
  evaluatePopsicleVertex,
  FROST_CLEAR_MELT,
  getMeltBounds,
  getStructuralMelt,
  mapPopsicleVNorm,
  MeltFieldState,
  POPSICLE,
  prepareProfileFrame,
  prepareProfileRow,
  resetLocalHeatGrid,
} from './shape';
import { getSharedNoise3DTexture } from './noise3d';
import { createMacroStudioEnv, disposeSeedTextureCache } from './textures';
import {
  createFruitAssembly,
  createToppingDebugStage,
  FruitAssembly,
  RASPBERRY_LIGHT_UNIFORMS,
  ToppingDebugFilter,
  ToppingDebugMode,
  ToppingDebugStage,
} from './fruits';
import { createPopsicleIceSystem, PopsicleIceSystem } from './popsicleIce';
import {
  createWaterDropSystem,
  DEFAULT_DROP_DEBUG,
  DropDebugParams,
  DropMode,
  MAX_BOTTOM_DROPS,
  WaterDropSystem,
} from './waterDrops';
import { createLiquidFilmSystem, LiquidFilmSystem } from './liquidFilm';
import { getCustomizeIcons } from './customizeIcons';
import {
  BaseKind,
  DEFAULT_RECIPE,
  FLAVOR_LIST,
  FlavorId,
  normalizeRecipe,
  POPSICLE_PRESETS,
  PopsiclePreset,
  PopsicleRecipe,
  recipesMatch,
  TOPPING_LIST,
  ToppingId,
} from './recipe';

// === URL QUERY FLAGS ===
const params = new URLSearchParams(window.location.search);
if (params.has('clean')) document.documentElement.classList.add('clean');

const rawSeed = Number(params.get('seed'));
let currentSeed = Number.isFinite(rawSeed) && rawSeed >= 1 ? Math.floor(rawSeed) : 1;
const rawMelt = params.has('melt') ? Number(params.get('melt')) : DEFAULT_INITIAL_MELT;
const initialMelt = clamp(Number.isFinite(rawMelt) ? rawMelt : DEFAULT_INITIAL_MELT, 0, 1.0);
let paused = params.has('paused');
type FallFocusMode = 'pause' | 'slow' | 'off';

const SETTINGS_STORAGE_KEY = 'codevember-03-melt-settings-v2';
const LEGACY_SETTINGS_STORAGE_KEY = 'codevember-03-melt-settings-v1';

const DEFAULT_SIM_PARAMS = {
  speed: 1.0,
  turntable: 0.0,
  frost: 0.8,
  bubbles: 0.55,
} as const;
const DEFAULT_DROP_MODE: DropMode = 'off';
const DEFAULT_FALL_MODE: FallFocusMode = 'off';

interface PersistedSettings {
  speed: number;
  turntable: number;
  frost: number;
  bubbles: number;
  drops: DropMode;
  onFall: FallFocusMode;
  dropDebug: DropDebugParams;
}

function readFinite(val: unknown, fallback: number, min: number, max: number): number {
  return typeof val === 'number' && Number.isFinite(val) ? clamp(val, min, max) : fallback;
}

function loadPersistedSettings(): Partial<PersistedSettings> | null {
  try {
    let raw = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
    let fromLegacy = false;
    if (!raw) {
      raw = window.localStorage.getItem(LEGACY_SETTINGS_STORAGE_KEY);
      fromLegacy = Boolean(raw);
    }
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object') return null;

    const out: Partial<PersistedSettings> = {
      speed: readFinite(parsed.speed, DEFAULT_SIM_PARAMS.speed, 0.2, 6.0),
      turntable: fromLegacy
        ? DEFAULT_SIM_PARAMS.turntable
        : readFinite(parsed.turntable, DEFAULT_SIM_PARAMS.turntable, 0, 1.0),
      frost: readFinite(parsed.frost, DEFAULT_SIM_PARAMS.frost, 0.1, 1.0),
      bubbles: readFinite(parsed.bubbles, DEFAULT_SIM_PARAMS.bubbles, 0, 1.0),
    };
    if (parsed.drops === 'minimal' || parsed.drops === 'full' || parsed.drops === 'off') {
      out.drops = parsed.drops;
    }
    if (parsed.onFall === 'pause' || parsed.onFall === 'slow' || parsed.onFall === 'off') {
      out.onFall = parsed.onFall;
    }
    const dd = parsed.dropDebug as Record<string, unknown> | undefined;
    if (dd && typeof dd === 'object') {
      out.dropDebug = {
        sag: readFinite(dd.sag, DEFAULT_DROP_DEBUG.sag, 0, 1.6),
        stretch: readFinite(dd.stretch, DEFAULT_DROP_DEBUG.stretch, 0.85, 1.8),
        edgeBlur: readFinite(dd.edgeBlur, DEFAULT_DROP_DEBUG.edgeBlur, 0, 1.5),
        shadow: readFinite(dd.shadow, DEFAULT_DROP_DEBUG.shadow, 0, 1.5),
        shadowBlur: readFinite(dd.shadowBlur, DEFAULT_DROP_DEBUG.shadowBlur, 0.2, 2.0),
        rimDark: readFinite(dd.rimDark, DEFAULT_DROP_DEBUG.rimDark, 0, 1.5),
        size: readFinite(dd.size, DEFAULT_DROP_DEBUG.size, 0.5, 1.8),
        bottomPool: readFinite(dd.bottomPool, DEFAULT_DROP_DEBUG.bottomPool, 0, 2.0),
        dripRate: readFinite(dd.dripRate, DEFAULT_DROP_DEBUG.dripRate, 0, 2.0),
        bottomDrops: Math.round(readFinite(dd.bottomDrops, DEFAULT_DROP_DEBUG.bottomDrops, 0, MAX_BOTTOM_DROPS)),
      };
    }
    return out;
  } catch {
    return null;
  }
}

const storedSettings = loadPersistedSettings();

const rawDropParam = params.get('drops');
let currentDropMode: DropMode =
  rawDropParam === 'full' || rawDropParam === 'off' || rawDropParam === 'minimal'
    ? rawDropParam
    : (storedSettings?.drops ?? DEFAULT_DROP_MODE);

const rawFallParam = params.get('fall');
let currentFallMode: FallFocusMode =
  rawFallParam === 'pause' || rawFallParam === 'slow' || rawFallParam === 'off'
    ? rawFallParam
    : (storedSettings?.onFall ?? DEFAULT_FALL_MODE);
/** Smoothly eased blend [0..1] when a detached fruit is falling through frame */
let fallFocusBlend = 0;

// Detect mobile / touch devices to keep 60fps smooth on mobile GPUs without sacrificing crispness
const isMobile =
  (typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches) ||
  /Mobi|Android|iPhone|iPad|iPod/i.test(navigator.userAgent);

function targetPixelRatio(): number {
  return Math.min(window.devicePixelRatio || 1, isMobile ? 1.15 : 2);
}

const _cachedViewport = {
  w: Math.max(1, window.innerWidth),
  h: Math.max(1, window.innerHeight),
};

function refreshViewportCache(): { w: number; h: number } {
  _cachedViewport.w = Math.max(1, window.innerWidth);
  _cachedViewport.h = Math.max(1, window.innerHeight);
  return _cachedViewport;
}

function safeViewportSize(): { w: number; h: number } {
  return _cachedViewport;
}

// === RENDERER ===
const canvas = document.getElementById('c') as HTMLCanvasElement;
const renderer = new THREE.WebGLRenderer({
  canvas,
  // All 3D scenes render to offscreen targets and composite via fullscreen Pass 7, so default-backbuffer MSAA is wasted tile bandwidth!
  antialias: false,
  powerPreference: 'high-performance',
  alpha: false,
});
const initVP = safeViewportSize();
renderer.setPixelRatio(targetPixelRatio());
renderer.setSize(initVP.w, initVP.h);
// Keep intermediate HDR targets linear; perform single photographic film curve in final display pass!
renderer.toneMapping = THREE.NoToneMapping;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.autoClear = false;

let contextLost = false;
let renderDirty = true;
let bubblesRtHasContent = true;
canvas.addEventListener('webglcontextlost', (e) => {
  e.preventDefault();
  contextLost = true;
});
canvas.addEventListener('webglcontextrestored', () => {
  contextLost = false;
  if (studioEnv) {
    studioEnv.dispose();
    studioEnv = null;
    ensureStudioEnv();
  }
  rebuildRenderTargets();
  updatePresetPeekShift();
  renderDirty = true;
});

// === MACRO STUDIO CAMERA (~90mm telephoto portrait framing with subtle underside perspective) ===
const camera = new THREE.PerspectiveCamera(27, initVP.w / initVP.h, 0.1, 30);
const DESKTOP_CAM_POS = new THREE.Vector3(0, -1.56, 7.09);
const DESKTOP_TARGET = new THREE.Vector3(0, -0.22, 0);
// On portrait mobile screens, bring the popsicle slightly closer (~9% larger) and higher above the persistent dock!
const MOBILE_CAM_POS = new THREE.Vector3(0, -1.58, 6.52);
const MOBILE_TARGET = new THREE.Vector3(0, -0.35, 0);
const BASE_CAM_POS = new THREE.Vector3();
const BASE_TARGET = new THREE.Vector3();
let lastMobileFraming = false;

function syncBaseFraming(vp: { w: number; h: number }): boolean {
  const portraitMobile = vp.w <= 860 && vp.h > vp.w;
  BASE_CAM_POS.copy(portraitMobile ? MOBILE_CAM_POS : DESKTOP_CAM_POS);
  BASE_TARGET.copy(portraitMobile ? MOBILE_TARGET : DESKTOP_TARGET);
  return portraitMobile;
}

lastMobileFraming = syncBaseFraming(initVP);
camera.position.copy(BASE_CAM_POS);
camera.lookAt(BASE_TARGET);

// Subtle cinematic telephoto dolly-back as the popsicle melts + gentle mouse-follow parallax tilt
const MELT_ZOOM_OUT_MAX = 1.15;
const POINTER_TILT_MAX_YAW = 0.20; // ~11.5° gentle horizontal look-around following pointer
const POINTER_TILT_MAX_PITCH = 0.095; // ~5.5° gentle vertical tilt following pointer
let appliedMeltZoom = 0;
let initialBootDone = false;
let turntableAngle = 0;
let tiltTargetX = 0;
let tiltTargetY = 0;
let tiltYaw = 0;
let tiltPitch = 0;
const cameraBaseOffset = new THREE.Vector3().subVectors(BASE_CAM_POS, BASE_TARGET);
const _camTiltOffset = new THREE.Vector3();

function evalMeltZoomOffset(melt: number): number {
  const t = clamp((melt - 0.05) / 0.72, 0, 1);
  return t * t * (3 - 2 * t) * MELT_ZOOM_OUT_MAX;
}

function updateCameraFromBase(forceRender = false) {
  const baseDist = cameraBaseOffset.length();
  if (baseDist < 1e-4) return;
  const scale = clamp((baseDist + appliedMeltZoom) / baseDist, 0.45, 2.2);
  const bx = cameraBaseOffset.x * scale;
  const by = cameraBaseOffset.y * scale;
  const bz = cameraBaseOffset.z * scale;

  // Gentle vertical pitch around X, then horizontal yaw (turntable + pointer tilt) around Y
  const cosP = Math.cos(tiltPitch);
  const sinP = Math.sin(tiltPitch);
  const py = by * cosP + bz * sinP;
  const pz = -by * sinP + bz * cosP;

  const yaw = turntableAngle + tiltYaw;
  const cosY = Math.cos(yaw);
  const sinY = Math.sin(yaw);
  _camTiltOffset.set(bx * cosY + pz * sinY, py, -bx * sinY + pz * cosY);

  camera.position.copy(BASE_TARGET).add(_camTiltOffset);
  camera.lookAt(BASE_TARGET);
  camera.updateMatrixWorld();
  if (forceRender) renderDirty = true;
}

function applyMeltCameraZoom(dt: number, immediate = false) {
  const targetZoom = evalMeltZoomOffset(meltState.melt);
  const diff = targetZoom - appliedMeltZoom;
  if (Math.abs(diff) < 1e-4) {
    appliedMeltZoom = targetZoom;
    if (immediate) updateCameraFromBase(true);
    return;
  }
  const stepZoom = immediate ? diff : diff * (1 - Math.exp(-dt * 3.8));
  appliedMeltZoom += stepZoom;
  updateCameraFromBase(true);
}

function applyPointerCameraTilt(dt: number) {
  const targetYaw = tiltTargetX * POINTER_TILT_MAX_YAW;
  const targetPitch = tiltTargetY * POINTER_TILT_MAX_PITCH;
  const dy = targetYaw - tiltYaw;
  const dp = targetPitch - tiltPitch;
  if (Math.abs(dy) < 1e-4 && Math.abs(dp) < 1e-4) {
    tiltYaw = targetYaw;
    tiltPitch = targetPitch;
    return;
  }
  const alpha = 1 - Math.exp(-Math.min(0.05, dt) * 5.2);
  tiltYaw += dy * alpha;
  tiltPitch += dp * alpha;
  updateCameraFromBase(true);
}

// === STUDIO MACRO LIGHTING & ENVIRONMENT (built async during wireframe loading unless paused!) ===
let studioEnv: THREE.Texture | null = null;
function ensureStudioEnv(): THREE.Texture {
  if (!studioEnv) {
    studioEnv = createMacroStudioEnv(renderer);
    solidScene.environment = studioEnv;
    surfaceScene.environment = studioEnv;
  }
  return studioEnv;
}

function buildStudioLights(): THREE.Group {
  const lightGroup = new THREE.Group();

  // Warm backlit softbox transmission fill
  const hemi = new THREE.HemisphereLight(0xfff4eb, 0xd8b6ab, 0.95);
  lightGroup.add(hemi);

  // Key front-left grazing studio strip (sculpts blueberry calyxes & wet strawberry cut flesh)
  const keyL = new THREE.DirectionalLight(0xfff9f3, 1.45);
  keyL.position.set(-2.6, 2.2, 3.2);
  lightGroup.add(keyL);

  // Soft right rim strip
  const keyR = new THREE.DirectionalLight(0xfff3ec, 1.15);
  keyR.position.set(2.8, 1.4, 2.4);
  lightGroup.add(keyR);

  // Strong rear studio lightbox (-Z)
  const backLight = new THREE.DirectionalLight(0xfff6ea, 2.4);
  backLight.position.set(0.0, 0.4, -4.0);
  lightGroup.add(backLight);

  return lightGroup;
}

// === FULLSCREEN QUAD HELPERS ===
const fsCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
const fsQuadGeo = new THREE.PlaneGeometry(2, 2);

/** Backlit Macro Studio Lightbox Backdrop (linear HDR!) */
const backdropUniforms = {
  uHaloCenter: { value: new THREE.Vector2(0.5, 0.54) },
  uAspect: { value: initVP.w / initVP.h },
};

const backdropMat = new THREE.ShaderMaterial({
  depthTest: false,
  depthWrite: false,
  uniforms: backdropUniforms,
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = vec4(position.xy, 0.0, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    precision highp float;
    uniform vec2 uHaloCenter;
    uniform float uAspect;
    varying vec2 vUv;

    void main() {
      // Aspect-corrected oval studio lightbox halo sitting directly behind & wrapping the popsicle!
      vec2 d = vUv - uHaloCenter;
      d.x *= uAspect * 1.24;
      d.y *= 0.88;
      float r = length(d);

      // Luminous warm creamy-ivory studio lightbox peak right behind the translucent ice (linear HDR!)
      vec3 centerGlow = vec3(1.62, 1.44, 1.22);
      // Warm peach-cream halo aura visibly hugging the popsicle silhouette
      vec3 haloWarm = vec3(0.96, 0.82, 0.70);
      // Warm muted taupe-blush studio sweep toward edges & corners (matches reference photo!)
      vec3 edgeTaupe = vec3(0.41, 0.31, 0.28);
      vec3 cornerDeep = vec3(0.30, 0.22, 0.20);

      float coreMask = exp(-r * r * 5.8);
      float haloMask = exp(-r * r * 2.15);
      float vig = smoothstep(0.48, 1.32, r);

      vec3 col = mix(edgeTaupe, haloWarm, haloMask);
      col = mix(col, centerGlow, coreMask);
      col = mix(col, cornerDeep, vig * 0.72);

      // Alpha = 0.0 tags studio backdrop air (solids write 1.0, ice writes 0.25 / 0.55 near fruit contact)
      gl_FragColor = vec4(col, 0.0);
    }
  `,
});
const backdropScene = new THREE.Scene();
backdropScene.add(new THREE.Mesh(fsQuadGeo, backdropMat));

/** Fast 9-tap separable Gaussian blur shader for multi-mip optical frost */
const blurUniforms = {
  uTex: { value: null as THREE.Texture | null },
  uDir: { value: new THREE.Vector2(1, 0) },
  uTexelSize: { value: new THREE.Vector2(1 / 640, 1 / 360) },
};
const blurMat = new THREE.ShaderMaterial({
  depthTest: false,
  depthWrite: false,
  uniforms: blurUniforms,
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = vec4(position.xy, 0.0, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    precision highp float;
    uniform sampler2D uTex;
    uniform vec2 uDir;
    uniform vec2 uTexelSize;
    varying vec2 vUv;

    void main() {
      vec2 stepUv = uDir * uTexelSize;
      vec4 sum = texture2D(uTex, vUv) * 0.227027;
      sum += texture2D(uTex, clamp(vUv + stepUv * 1.3846, vec2(0.002), vec2(0.998))) * 0.316216;
      sum += texture2D(uTex, clamp(vUv - stepUv * 1.3846, vec2(0.002), vec2(0.998))) * 0.316216;
      sum += texture2D(uTex, clamp(vUv + stepUv * 3.2307, vec2(0.002), vec2(0.998))) * 0.070270;
      sum += texture2D(uTex, clamp(vUv - stepUv * 3.2307, vec2(0.002), vec2(0.998))) * 0.070270;
      gl_FragColor = sum;
    }
  `,
});
const blurScene = new THREE.Scene();
blurScene.add(new THREE.Mesh(fsQuadGeo, blurMat));

/** Depth-only prepass material so separate water drops clip accurately against live ice & exposed fruits (including DoubleSide ribbons) */
const depthOnlyMat = new THREE.MeshBasicMaterial({
  colorWrite: false,
  depthWrite: true,
  depthTest: true,
  side: THREE.DoubleSide,
});

/** Final photographic display pass: warm AgX-inspired highlight rolloff + NEST-style wireframe loading reveal */
const displayUniforms = {
  uTex: { value: null as THREE.Texture | null },
  uWireTex: { value: null as THREE.Texture | null },
  uReveal: { value: 0 },
  uBg: { value: new THREE.Vector3(213, 197, 188).divideScalar(255) }, // #d5c5bc page backdrop
  uInk: { value: new THREE.Vector3(28, 28, 28).divideScalar(255) }, // #1c1c1c title ink
  uTime: { value: 0 },
  uMaskOnly: { value: 0 },
};
const displayMat = new THREE.ShaderMaterial({
  depthTest: false,
  depthWrite: false,
  uniforms: displayUniforms,
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = vec4(position.xy, 0.0, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    precision highp float;
    uniform sampler2D uTex;
    uniform sampler2D uWireTex;
    uniform float uReveal;
    uniform vec3 uBg;
    uniform vec3 uInk;
    uniform float uTime;
    uniform float uMaskOnly;
    varying vec2 vUv;

    // Clean ACES-fitted filmic curve preserving warm coral-reds and silky highlight desaturation!
    vec3 acesFilmic(vec3 x) {
      const float a = 2.51;
      const float b = 0.03;
      const float c = 2.43;
      const float d = 0.59;
      const float e = 0.14;
      return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
    }

    float hash12(vec2 p) {
      vec3 p3 = fract(vec3(p.xyx) * 0.1031);
      p3 += dot(p3, p3.yzx + 33.33);
      return fract((p3.x + p3.y) * p3.z);
    }

    void main() {
      if (uReveal <= 0.0001 && uMaskOnly <= 0.5) {
        vec3 drawing = mix(uBg, uInk, texture2D(uWireTex, vUv).a * 0.38);
        gl_FragColor = vec4(drawing, 1.0);
        return;
      }

      vec4 tex = texture2D(uTex, vUv);
      if (uMaskOnly > 0.5) {
        float m = smoothstep(0.015, 0.22, tex.a);
        gl_FragColor = vec4(vec3(m), 1.0);
        return;
      }
      vec3 hdr = tex.rgb;

      // Photographic exposure calibration
      hdr *= 1.08;

      // Filmic tone-mapping
      vec3 col = acesFilmic(hdr);

      // Gentle photographic micro-contrast S-curve
      col = mix(col, col * col * (3.0 - 2.0 * col), 0.14);

      // Linear -> sRGB encoding
      col = pow(max(col, vec3(0.0)), vec3(1.0 / 2.2));

      // Ultra-subtle macro studio sensor grain (eliminates gradient banding on soft studio halo)
      float grain = (hash12(gl_FragCoord.xy + fract(uTime) * 37.0) - 0.5) * 0.011;
      col = clamp(col + grain, 0.0, 1.0);

      if (uReveal < 1.0) {
        vec3 drawing = mix(uBg, uInk, texture2D(uWireTex, vUv).a * 0.38);
        col = mix(drawing, col, uReveal);
      }

      gl_FragColor = vec4(col, 1.0);
    }
  `,
});
const displayScene = new THREE.Scene();
displayScene.add(new THREE.Mesh(fsQuadGeo, displayMat));

// === RENDER TARGETS ===
function makeRT(
  w: number,
  h: number,
  withDepth: boolean,
  linear = true,
  type: THREE.TextureDataType = THREE.HalfFloatType,
): THREE.WebGLRenderTarget {
  return new THREE.WebGLRenderTarget(Math.max(2, w), Math.max(2, h), {
    type,
    format: THREE.RGBAFormat,
    minFilter: linear ? THREE.LinearFilter : THREE.NearestFilter,
    magFilter: linear ? THREE.LinearFilter : THREE.NearestFilter,
    depthBuffer: withDepth,
    stencilBuffer: false,
  });
}

let rtWidth = 2;
let rtHeight = 2;
let backIceZRT: THREE.WebGLRenderTarget;
let interiorZRT: THREE.WebGLRenderTarget;
let bgRT: THREE.WebGLRenderTarget;
let bubblesRT: THREE.WebGLRenderTarget;
let blurTemp1RT: THREE.WebGLRenderTarget;
let bgBlur1RT: THREE.WebGLRenderTarget;
let blurTemp2RT: THREE.WebGLRenderTarget;
let bgBlur2RT: THREE.WebGLRenderTarget;
let blurTemp3RT: THREE.WebGLRenderTarget;
let bgBlur3RT: THREE.WebGLRenderTarget;
let postIceRT: THREE.WebGLRenderTarget;
let dropFieldRT: THREE.WebGLRenderTarget;
let compositeRT: THREE.WebGLRenderTarget;
// Multisampled target for the NEST-style hidden-line wireframe drawing during boot; freed once revealed!
let wireRT: THREE.WebGLRenderTarget | null = null;
let wireFreed = false;

function rebuildRenderTargets() {
  const dpr = renderer.getPixelRatio();
  const vp = safeViewportSize();
  rtWidth = Math.max(2, Math.floor(vp.w * dpr));
  rtHeight = Math.max(2, Math.floor(vp.h * dpr));
  const b1W = isMobile ? Math.max(2, Math.floor(rtWidth * 0.36)) : Math.max(2, rtWidth >> 1);
  const b1H = isMobile ? Math.max(2, Math.floor(rtHeight * 0.36)) : Math.max(2, rtHeight >> 1);
  const b2W = isMobile ? Math.max(2, Math.floor(rtWidth * 0.18)) : Math.max(2, rtWidth >> 2);
  const b2H = isMobile ? Math.max(2, Math.floor(rtHeight * 0.18)) : Math.max(2, rtHeight >> 2);
  const b3W = isMobile ? Math.max(2, Math.floor(rtWidth * 0.09)) : Math.max(2, rtWidth >> 3);
  const b3H = isMobile ? Math.max(2, Math.floor(rtHeight * 0.09)) : Math.max(2, rtHeight >> 3);
  const zW = isMobile ? Math.max(2, Math.floor(rtWidth * 0.38)) : Math.max(2, rtWidth >> 1);
  const zH = isMobile ? Math.max(2, Math.floor(rtHeight * 0.38)) : Math.max(2, rtHeight >> 1);
  // Keep interiorZRT and bubblesRT identically sized on mobile so hardware depth blit (interiorZRT -> bubblesRT)
  // always succeeds in Pass 3b instead of re-rendering solidScene a 4th time every frame!
  const intZW = isMobile ? Math.max(2, Math.floor(rtWidth * 0.65)) : rtWidth;
  const intZH = isMobile ? Math.max(2, Math.floor(rtHeight * 0.65)) : rtHeight;
  const bubW = intZW;
  const bubH = intZH;

  backIceZRT?.dispose();
  interiorZRT?.dispose();
  bgRT?.dispose();
  bubblesRT?.dispose();
  blurTemp1RT?.dispose();
  bgBlur1RT?.dispose();
  blurTemp2RT?.dispose();
  bgBlur2RT?.dispose();
  blurTemp3RT?.dispose();
  bgBlur3RT?.dispose();
  postIceRT?.dispose();
  dropFieldRT?.dispose();
  compositeRT?.dispose();
  wireRT?.dispose();

  // NearestFilter on camera-depth targets guarantees far clear sentinel (100.0) NEVER interpolates across edges!
  // Full-res interiorZRT eliminates 2x2 stair-stepped depth mismatches along shallow topping silhouettes!
  backIceZRT = makeRT(zW, zH, true, false);
  interiorZRT = makeRT(intZW, intZH, true, false);
  bgRT = makeRT(rtWidth, rtHeight, true, true);
  bubblesRT = makeRT(bubW, bubH, true, true, isMobile ? THREE.UnsignedByteType : THREE.HalfFloatType);
  blurTemp1RT = makeRT(b1W, b1H, false, true);
  bgBlur1RT = makeRT(b1W, b1H, false, true);
  blurTemp2RT = makeRT(b2W, b2H, false, true);
  bgBlur2RT = makeRT(b2W, b2H, false, true);
  blurTemp3RT = makeRT(b3W, b3H, false, true);
  bgBlur3RT = makeRT(b3W, b3H, false, true);
  postIceRT = makeRT(rtWidth, rtHeight, true, true);
  dropFieldRT = makeRT(rtWidth, rtHeight, true, true);
  compositeRT = makeRT(rtWidth, rtHeight, true, true);
  if (!wireFreed) {
    wireRT = new THREE.WebGLRenderTarget(rtWidth, rtHeight, {
      samples: renderer.capabilities.isWebGL2 ? (isMobile ? 2 : 4) : 0,
      depthBuffer: true,
      stencilBuffer: false,
    });
    displayUniforms.uWireTex.value = wireRT.texture;
  } else {
    wireRT = null;
    displayUniforms.uWireTex.value = null;
  }

  backdropUniforms.uAspect.value = rtWidth / rtHeight;
  bubblesRtHasContent = true;
}

rebuildRenderTargets();

// === SUB-SCENES FOR CLEAN LAYER SEPARATION ===
const solidScene = new THREE.Scene();
const solidLights = buildStudioLights();
solidScene.add(solidLights);
// Dedicated warm grazing side-back key light synchronized with raspberry side-translucency direction
const sideKeyLight = new THREE.DirectionalLight(0xfff1e4, 1.35);
sideKeyLight.position.set(-3.5, 0.9, -1.6);
solidScene.add(sideKeyLight);

const backZScene = new THREE.Scene();
const bubblesScene = new THREE.Scene();
const iceScene = new THREE.Scene();
const surfaceScene = new THREE.Scene();
surfaceScene.add(buildStudioLights());
const dropsScene = new THREE.Scene();

// === SIMULATION & GENERATIVE POPSICLE STATE ===
let fruitAssembly: FruitAssembly | null = null;
let iceSystem: PopsicleIceSystem | null = null;
let waterDrops: WaterDropSystem | null = null;
let liquidFilm: LiquidFilmSystem | null = null;
let toppingDebugStage: ToppingDebugStage | null = null;

// === LOCAL-DEV TOPPING DEBUG STAGE STATE ===
const rawToppingsParam = params.get('toppings');
let toppingDebugMode: ToppingDebugMode =
  rawToppingsParam === 'outside' || rawToppingsParam === 'both' || rawToppingsParam === 'inside'
    ? rawToppingsParam
    : params.has('toppings')
      ? 'both'
      : 'off';
const rawToppingFilter = params.get('topping');
let toppingDebugFilter: ToppingDebugFilter =
  rawToppingFilter && TOPPING_LIST.some((t) => t.id === rawToppingFilter)
    ? (rawToppingFilter as ToppingId)
    : 'all';
let floatAirRaspberry = params.has('air_raspberry');
let toppingDebugLightDeg = -112;
let toppingDebugSpin = false;
let savedNormalRecipe: PopsicleRecipe | null = null;

const rawTurntableParam = params.has('turntable') ? Number(params.get('turntable')) : NaN;
const simParams = {
  speed: storedSettings?.speed ?? DEFAULT_SIM_PARAMS.speed,
  turntable: Number.isFinite(rawTurntableParam)
    ? clamp(rawTurntableParam, 0, 1.0)
    : (storedSettings?.turntable ?? DEFAULT_SIM_PARAMS.turntable),
  frost: storedSettings?.frost ?? DEFAULT_SIM_PARAMS.frost,
  bubbles: storedSettings?.bubbles ?? DEFAULT_SIM_PARAMS.bubbles,
};

const dropDebug: DropDebugParams = {
  ...DEFAULT_DROP_DEBUG,
  ...(storedSettings?.dropDebug ?? {}),
};

function serializeSettings(): PersistedSettings {
  return {
    speed: Number(simParams.speed.toFixed(2)),
    turntable: Number(simParams.turntable.toFixed(2)),
    frost: Number(simParams.frost.toFixed(2)),
    bubbles: Number(simParams.bubbles.toFixed(2)),
    drops: currentDropMode,
    onFall: currentFallMode,
    dropDebug: {
      sag: Number(dropDebug.sag.toFixed(2)),
      stretch: Number(dropDebug.stretch.toFixed(2)),
      edgeBlur: Number(dropDebug.edgeBlur.toFixed(2)),
      shadow: Number(dropDebug.shadow.toFixed(2)),
      shadowBlur: Number(dropDebug.shadowBlur.toFixed(2)),
      rimDark: Number(dropDebug.rimDark.toFixed(2)),
      size: Number(dropDebug.size.toFixed(2)),
      bottomPool: Number(dropDebug.bottomPool.toFixed(2)),
      bottomDrops: Math.round(dropDebug.bottomDrops),
      dripRate: Number(dropDebug.dripRate.toFixed(2)),
    },
  };
}

function savePersistedSettings() {
  try {
    window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(serializeSettings()));
  } catch {
    // Ignore storage errors (private mode / quota / disabled storage)
  }
}

const meltState: MeltFieldState = {
  melt: initialMelt,
  time: 0,
  seedOffset: currentSeed * 13.7,
  heatGrid: createLocalHeatGrid(),
  pointerHeat: 0,
  pointerX: 0,
  pointerY: 0,
  pointerZ: POPSICLE.halfDepth,
  bottomPool: dropDebug.bottomPool,
  bottomLobes: [1, 1, 1, 1],
  pendantPull: [0, 0, 0, 0],
};

let currentRecipe: PopsicleRecipe = {
  base: DEFAULT_RECIPE.base,
  flavors: [...DEFAULT_RECIPE.flavors],
  toppings: [...DEFAULT_RECIPE.toppings],
};

let pointerActive = false;
let pointerPressed = false;
let meltDragPointerId: number | null = null;
let activeGrabPointerId: number | null = null;
const activeTouchIds = new Set<number>();
let prevFrostU: number | null = null;
let prevFrostV: number | null = null;
let pointerHitU: number | null = null;
let pointerHitV: number | null = null;
let stationaryFrostAccum = 0;
let pendingPointerMove = false;
let pendingPointerX = 0;
let pendingPointerY = 0;
let lastPointerType = 'mouse';

const CUSTOMIZE_PREVIEW_MELT = 0.105;

function syncSystemsToMelt(targetMelt: number, resetTransient = false) {
  releaseActiveGrab();
  meltState.melt = clamp(Number.isFinite(targetMelt) ? targetMelt : DEFAULT_INITIAL_MELT, 0, 1.0);
  fallFocusBlend = 0;
  if (resetTransient || meltState.melt <= DEFAULT_INITIAL_MELT + 0.005) {
    if (meltState.heatGrid) resetLocalHeatGrid(meltState.heatGrid);
    meltState.pointerHeat = 0;
    meltState.bottomLobes = [1, 1, 1, 1];
    meltState.pendantPull = [0, 0, 0, 0];
    fruitAssembly?.reset();
    waterDrops?.reset();
  }
  if (iceSystem && fruitAssembly && waterDrops && liquidFilm) {
    liquidFilm.syncRimeToMelt(meltState.melt);
    waterDrops.clearFrostDrops();
    iceSystem.update(meltState, simParams.bubbles, true);
    fruitAssembly.update(meltState, 0, liquidFilm.stickWetness);
    waterDrops.update(meltState, iceSystem, liquidFilm, 0, simParams.speed);
  }
  applyMeltCameraZoom(0, true);
  renderDirty = true;
}

function buildPopsicle(seed: number, startMelt = initialMelt) {
  if (activeGrabPointerId !== null) {
    releaseActiveGrab();
  }
  if (seed !== currentSeed) {
    if (toppingDebugStage) {
      solidScene.remove(toppingDebugStage.group);
      toppingDebugStage.dispose();
      toppingDebugStage = null;
    }
    // Free cached CanvasTextures belonging to the previous seed so VRAM never grows across `New mix`!
    disposeSeedTextureCache();
  }
  currentSeed = seed;

  if (fruitAssembly) {
    solidScene.remove(fruitAssembly.group);
    surfaceScene.remove(fruitAssembly.surfaceGroup);
    fruitAssembly.dispose();
  }
  if (iceSystem) {
    iceScene.remove(iceSystem.iceMesh);
    backZScene.remove(iceSystem.backZMesh);
    bubblesScene.remove(iceSystem.bubblesMesh);
    iceSystem.dispose();
  }
  if (waterDrops) {
    dropsScene.remove(waterDrops.pendantGroup);
    waterDrops.dispose();
  }
  if (liquidFilm) {
    liquidFilm.dispose();
  }

  meltState.melt = clamp(startMelt, 0, 1.0);
  meltState.time = 0;
  meltState.seedOffset = seed * 13.7;
  if (meltState.heatGrid) resetLocalHeatGrid(meltState.heatGrid);
  meltState.pointerHeat = 0;
  meltState.bottomPool = dropDebug.bottomPool;
  meltState.bottomLobes = [1, 1, 1, 1];
  meltState.pendantPull = [0, 0, 0, 0];
  fallFocusBlend = 0;

  ensureStudioEnv();
  fruitAssembly = createFruitAssembly(seed, currentRecipe);
  solidScene.add(fruitAssembly.group);
  surfaceScene.add(fruitAssembly.surfaceGroup);

  iceSystem = createPopsicleIceSystem(seed, isMobile, currentRecipe);
  iceScene.add(iceSystem.iceMesh);
  backZScene.add(iceSystem.backZMesh);
  bubblesScene.add(iceSystem.bubblesMesh);

  liquidFilm = createLiquidFilmSystem(seed);
  if (Math.abs(meltState.melt - DEFAULT_INITIAL_MELT) > 0.001) {
    liquidFilm.syncRimeToMelt(meltState.melt);
  }
  iceSystem.uniforms.uFilmTex.value = liquidFilm.texture;
  iceSystem.uniforms.uRimeTex.value = liquidFilm.rimeTexture;
  iceSystem.uniforms.uChocTex.value = liquidFilm.chocTexture;

  waterDrops = createWaterDropSystem(seed, currentDropMode, currentRecipe, isMobile);
  waterDrops.setDebugParams(dropDebug);
  dropsScene.add(waterDrops.pendantGroup);

  // Sync initial geometry & droplet anchors at frame 0!
  iceSystem.uniforms.uFrost.value = simParams.frost;
  iceSystem.update(meltState, simParams.bubbles, true);
  fruitAssembly.update(meltState, 0, liquidFilm.stickWetness);
  waterDrops.update(meltState, iceSystem, liquidFilm, 0, simParams.speed);
  if (paused || !initialBootDone) {
    applyMeltCameraZoom(0, true);
    initialBootDone = true;
  }
  syncCustomizeUI();
  if (toppingDebugMode !== 'off' || floatAirRaspberry) {
    applyToppingDebugVisibility();
  }
  renderDirty = true;
}

function applyRecipe(nextRaw: PopsicleRecipe, forceRefreezeIfMelted = true) {
  const prevBase = currentRecipe.base;
  const prevFlavorsKey = currentRecipe.flavors.join(',');
  const prevToppingsKey = currentRecipe.toppings.join(',');
  const next = normalizeRecipe(nextRaw);
  currentRecipe = next;

  const baseChanged = next.base !== prevBase;
  const flavorsChanged = next.flavors.join(',') !== prevFlavorsKey;
  const toppingsChanged = next.toppings.join(',') !== prevToppingsKey;

  // Reset to a fresh unmelted popsicle whenever switching base (Milk <-> Water) or tastes,
  // or if the popsicle is already mostly melted away.
  if (forceRefreezeIfMelted && (baseChanged || flavorsChanged || meltState.melt > 0.78)) {
    const startMelt = activePopover !== null ? CUSTOMIZE_PREVIEW_MELT : DEFAULT_INITIAL_MELT;
    buildPopsicle(currentSeed, startMelt);
    return;
  }

  if (baseChanged || toppingsChanged) {
    if (activeGrabPointerId !== null) {
      releaseActiveGrab();
    }
    if (fruitAssembly) {
      solidScene.remove(fruitAssembly.group);
      surfaceScene.remove(fruitAssembly.surfaceGroup);
      fruitAssembly.dispose();
    }
    fruitAssembly = createFruitAssembly(currentSeed, currentRecipe);
    solidScene.add(fruitAssembly.group);
    surfaceScene.add(fruitAssembly.surfaceGroup);
    if (liquidFilm) {
      if (!currentRecipe.toppings.includes('chocolate')) {
        liquidFilm.clearChocolate();
      }
      fruitAssembly.update(meltState, 0, liquidFilm.stickWetness);
    }
  } else {
    fruitAssembly?.setRecipeColors(currentRecipe);
  }

  iceSystem?.setRecipe(currentRecipe);
  waterDrops?.setRecipe(currentRecipe);
  if (iceSystem) iceSystem.update(meltState, simParams.bubbles);
  syncCustomizeUI();
  renderDirty = true;
}

function resetMelt() {
  releaseActiveGrab();
  meltState.melt = DEFAULT_INITIAL_MELT;
  meltState.time = 0;
  if (meltState.heatGrid) resetLocalHeatGrid(meltState.heatGrid);
  meltState.pointerHeat = 0;
  meltState.bottomPool = dropDebug.bottomPool;
  meltState.bottomLobes = [1, 1, 1, 1];
  meltState.pendantPull = [0, 0, 0, 0];
  fallFocusBlend = 0;
  fruitAssembly?.reset();
  liquidFilm?.reset();
  waterDrops?.reset();
  if (iceSystem && fruitAssembly && waterDrops && liquidFilm) {
    iceSystem.update(meltState, simParams.bubbles, true);
    fruitAssembly.update(meltState, 0, liquidFilm.stickWetness);
    waterDrops.update(meltState, iceSystem, liquidFilm, 0, simParams.speed);
  }
  applyMeltCameraZoom(0, true);
  renderDirty = true;
}

// === POINTER-ACCELERATED MELT & LOOSE-FRUIT GRAB INTERACTION ===
const raycaster = new THREE.Raycaster();
const pointerNdc = new THREE.Vector2();
const zPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
const hitPoint = new THREE.Vector3();

function syncPointerCursor() {
  const gs = fruitAssembly?.getGrabState();
  if (gs && gs.grabbedIndex >= 0) {
    canvas.style.cursor = 'grabbing';
  } else if (gs && gs.hoveredIndex >= 0) {
    canvas.style.cursor = 'grab';
  } else {
    canvas.style.cursor = '';
  }
}

function updatePointerRay(clientX: number, clientY: number) {
  const vp = safeViewportSize();
  pointerNdc.x = (clientX / vp.w) * 2 - 1;
  pointerNdc.y = -(clientY / vp.h) * 2 + 1;
  raycaster.setFromCamera(pointerNdc, camera);
}

const _camPlaneNorm = new THREE.Vector3(0, 0, 1);
const _camPlaneRight = new THREE.Vector3(1, 0, 0);
const MELT_SAFE_MARGIN_SIDE = 0.34;
const MELT_SAFE_MARGIN_TOP = 0.34;

function syncCamPointerPlane() {
  _camPlaneNorm.set(camera.position.x - BASE_TARGET.x, 0, camera.position.z - BASE_TARGET.z);
  if (_camPlaneNorm.lengthSq() > 1e-6) {
    _camPlaneNorm.normalize();
  } else {
    _camPlaneNorm.set(0, 0, 1);
  }
  _camPlaneRight.set(_camPlaneNorm.z, 0, -_camPlaneNorm.x);
  zPlane.set(_camPlaneNorm, 0);
}

/**
 * Generous safe melt halo around the left, right, and top of the live ice cream
 * (with no extra padding below the bottom edge around the stick).
 */
function isPointerInMeltSafeZone(outHit?: THREE.Vector3): boolean {
  if (reveal < 0.85 || toppingDebugMode === 'outside') return false;
  const { yBot, yTop, iceGone } = getMeltBounds(meltState.melt);
  if (iceGone) return false;
  syncCamPointerPlane();
  const target = outHit ?? hitPoint;
  if (!raycaster.ray.intersectPlane(zPlane, target)) return false;

  const sm = getStructuralMelt(meltState.melt);
  const liveHalfW = POPSICLE.halfWidthBottom * (1.0 - sm * 0.42);
  const liveHalfD = POPSICLE.halfDepth * (1.0 - sm * 0.42);
  const apparentHalfW = Math.hypot(_camPlaneRight.x * liveHalfW, _camPlaneRight.z * liveHalfD);
  const horizSpan = Math.abs(target.x * _camPlaneRight.x + target.z * _camPlaneRight.z);

  return (
    horizSpan <= apparentHalfW + MELT_SAFE_MARGIN_SIDE &&
    target.y >= yBot - 0.015 &&
    target.y <= yTop + MELT_SAFE_MARGIN_TOP
  );
}

function updatePointerWorld(clientX: number, clientY: number) {
  updatePointerRay(clientX, clientY);

  if (activeGrabPointerId !== null && fruitAssembly) {
    fruitAssembly.moveGrab(raycaster, meltState);
    pointerActive = false;
    tiltTargetX = 0;
    tiltTargetY = 0;
    syncPointerCursor();
    return;
  }

  // While wireframe loader or outside-ice debug stage is showing, skip melting
  if (reveal < 0.85 || toppingDebugMode === 'outside') {
    pointerActive = false;
    prevFrostU = null;
    prevFrostV = null;
    if (!pointerPressed && activeTouchIds.size === 0) {
      syncPointerCursor();
    }
    return;
  }

  // Cheap O(1) plane-bounds check skips the 3,700-triangle ice raycast when hovering the backdrop!
  const inSafeZone = isPointerInMeltSafeZone(hitPoint);
  const iceHits =
    inSafeZone && iceSystem && iceSystem.iceMesh.visible
      ? raycaster.intersectObject(iceSystem.iceMesh, false)
      : [];
  const iceHitDist = iceHits.length > 0 ? iceHits[0].distance : Infinity;

  // Only show hover grab when NOT holding/melting and pointing directly at an exposed almost-released/falling berry!
  let hoveringGrabbable = false;
  if (fruitAssembly && !pointerPressed && meltDragPointerId === null) {
    const hoverIdx = fruitAssembly.pickGrabbableFruit(raycaster, iceHitDist);
    fruitAssembly.setHoveredFruit(hoverIdx);
    hoveringGrabbable = hoverIdx >= 0;
  } else if (fruitAssembly) {
    fruitAssembly.setHoveredFruit(-1);
  }

  if (!pointerPressed && activeTouchIds.size === 0) {
    syncPointerCursor();
  }

  // Direct 3D surface raycast on live melting ice: melts freezer hoarfrost right under the pointer
  if (iceHits.length > 0 && iceHits[0].uv) {
    pointerHitU = iceHits[0].uv.x;
    pointerHitV = iceHits[0].uv.y;
  } else {
    pointerHitU = null;
    pointerHitV = null;
  }

  if (iceSystem && liquidFilm && waterDrops && !hoveringGrabbable && liquidFilm.avgRime > 0.002) {
    if (pointerHitU !== null && pointerHitV !== null) {
      const u = pointerHitU;
      const v = pointerHitV;
      const seamWrap = prevFrostU !== null && Math.abs(u - prevFrostU) > 0.35;
      const u0 = prevFrostU !== null && !seamWrap ? prevFrostU : u;
      const v0 = prevFrostV !== null && !seamWrap ? prevFrostV : v;
      const brushRadius = pointerPressed ? 0.082 : 0.056;
      const brushStrength = pointerPressed ? 1.0 : 0.94;
      const samples = liquidFilm.meltFrostSegment(u0, v0, u, v, brushStrength, brushRadius);
      if (samples.length > 0) {
        for (let i = 0; i < samples.length; i++) {
          const s = samples[i];
          waterDrops.spawnFrostMeltDrops(s.u, s.v, s.melted, liquidFilm);
        }
        // If paused, refresh drop buffers immediately so newly beaded droplets appear right away!
        if (paused) {
          waterDrops.update(meltState, iceSystem, liquidFilm, 0, simParams.speed);
        }
        renderDirty = true;
      }
      prevFrostU = u;
      prevFrostV = v;
    } else {
      prevFrostU = null;
      prevFrostV = null;
    }
  } else {
    prevFrostU = null;
    prevFrostV = null;
  }

  if (iceHits.length > 0) {
    // Use exact 3D surface hit so pointer carving, wet sheen & syrup weep lock onto the exact cursor point!
    meltState.pointerX = iceHits[0].point.x;
    meltState.pointerY = iceHits[0].point.y;
    meltState.pointerZ = iceHits[0].point.z;
    pointerActive = true;
    tiltTargetX = 0;
    tiltTargetY = 0;
  } else if (inSafeZone) {
    meltState.pointerX = hitPoint.x;
    meltState.pointerY = hitPoint.y;
    meltState.pointerZ = _camPlaneNorm.z * POPSICLE.halfDepth;
    pointerActive = true;
    tiltTargetX = 0;
    tiltTargetY = 0;
  } else {
    pointerActive = false;
    // Only tilt the view gently when moving a mouse/pen pointer OUTSIDE the ice cream (never while hovering or melting!)
    if (lastPointerType !== 'touch' && !pointerPressed) {
      updatePointerTiltTarget(clientX, clientY);
    } else {
      tiltTargetX = 0;
      tiltTargetY = 0;
    }
  }
}

function depositHeatSpot(x: number, y: number, dose: number, z?: number) {
  depositLocalHeat(meltState, x, y, dose, z ?? POPSICLE.halfDepth);
}

function releaseActiveGrab() {
  if (activeGrabPointerId !== null) {
    try {
      canvas.releasePointerCapture(activeGrabPointerId);
    } catch {
      // Ignore if pointer capture already released
    }
    activeGrabPointerId = null;
  }
  fruitAssembly?.endGrab();
  syncPointerCursor();
  renderDirty = true;
}

function clearTransientInput() {
  if (activeGrabPointerId !== null) {
    releaseActiveGrab();
  }
  activeTouchIds.clear();
  meltDragPointerId = null;
  pointerPressed = false;
  pointerActive = false;
  tiltTargetX = 0;
  tiltTargetY = 0;
  prevFrostU = null;
  prevFrostV = null;
  pointerHitU = null;
  pointerHitV = null;
  pendingPointerMove = false;
  fruitAssembly?.setHoveredFruit(-1);
  syncPointerCursor();
}

function updatePointerTiltTarget(clientX: number, clientY: number) {
  const vp = safeViewportSize();
  tiltTargetX = clamp((clientX / Math.max(1, vp.w)) * 2 - 1, -1, 1);
  tiltTargetY = clamp(-(clientY / Math.max(1, vp.h)) * 2 + 1, -1, 1);
}

// Coalesce high-frequency pointermove events (240–1000Hz mice) to once per animation frame!
canvas.addEventListener('pointermove', (e) => {
  lastPointerType = e.pointerType;
  if (activeGrabPointerId !== null && e.pointerId !== activeGrabPointerId) return;
  if (meltDragPointerId !== null && e.pointerId !== meltDragPointerId) return;
  pendingPointerX = e.clientX;
  pendingPointerY = e.clientY;
  pendingPointerMove = true;
});

// Pure melt & loose-berry grab interaction (no drag-to-rotate; pointer subtly tilts only when outside the ice cream!)
canvas.addEventListener(
  'pointerdown',
  (e) => {
    lastPointerType = e.pointerType;
    if (e.pointerType === 'touch') {
      activeTouchIds.add(e.pointerId);
      if (activeGrabPointerId !== null) return;
      // Never steal focus to pick up a berry while already holding/melting!
      if (meltDragPointerId === null && !pointerPressed) {
        updatePointerRay(e.clientX, e.clientY);
        if (fruitAssembly) {
          const iceHitDist =
            iceSystem && iceSystem.iceMesh.visible
              ? (raycaster.intersectObject(iceSystem.iceMesh, false)[0]?.distance ?? Infinity)
              : Infinity;
          const hitIdx = fruitAssembly.pickGrabbableFruit(raycaster, iceHitDist);
          if (hitIdx >= 0 && fruitAssembly.beginGrab(hitIdx, raycaster, camera)) {
            activeGrabPointerId = e.pointerId;
            try {
              canvas.setPointerCapture(e.pointerId);
            } catch {
              // Safe fallback if synthetic pointer event has no native pointerId
            }
            pointerPressed = false;
            pointerActive = false;
            prevFrostU = null;
            prevFrostV = null;
            syncPointerCursor();
            renderDirty = true;
            return;
          }
        }
      }
      pointerPressed = true;
      if (meltDragPointerId === null) meltDragPointerId = e.pointerId;
      pendingPointerX = e.clientX;
      pendingPointerY = e.clientY;
      prevFrostU = null;
      prevFrostV = null;
      updatePointerWorld(e.clientX, e.clientY);
      renderDirty = true;
      return;
    }

    if (e.button === 0) {
      if (activeGrabPointerId !== null) return;
      tiltTargetX = 0;
      tiltTargetY = 0;
      updatePointerRay(e.clientX, e.clientY);
      if (fruitAssembly && meltDragPointerId === null && !pointerPressed) {
        const iceHitDist =
          iceSystem && iceSystem.iceMesh.visible
            ? (raycaster.intersectObject(iceSystem.iceMesh, false)[0]?.distance ?? Infinity)
            : Infinity;
        const hitIdx = fruitAssembly.pickGrabbableFruit(raycaster, iceHitDist);
        if (hitIdx >= 0 && fruitAssembly.beginGrab(hitIdx, raycaster, camera)) {
          activeGrabPointerId = e.pointerId;
          try {
            canvas.setPointerCapture(e.pointerId);
          } catch {
            // Safe fallback if synthetic pointer event has no native pointerId
          }
          pointerPressed = false;
          pointerActive = false;
          prevFrostU = null;
          prevFrostV = null;
          syncPointerCursor();
          renderDirty = true;
          return;
        }
      }

      // Left-click / drag warms & melts cleanly without ever rotating the camera!
      meltDragPointerId = e.pointerId;
      pointerPressed = true;
      pendingPointerX = e.clientX;
      pendingPointerY = e.clientY;
      prevFrostU = null;
      prevFrostV = null;
      updatePointerWorld(e.clientX, e.clientY);
      syncPointerCursor();
      renderDirty = true;
    }
  },
  { capture: true },
);

window.addEventListener('pointerup', (e) => {
  if (e.pointerType === 'touch') {
    activeTouchIds.delete(e.pointerId);
  }
  if (activeGrabPointerId !== null && (e.pointerId === activeGrabPointerId || e.pointerId === 0)) {
    releaseActiveGrab();
  }
  if (meltDragPointerId !== null && (e.pointerId === meltDragPointerId || e.pointerId === 0)) {
    meltDragPointerId = null;
  }
  if (e.pointerType === 'touch') {
    if (activeTouchIds.size === 0) {
      pointerPressed = false;
      pointerActive = false;
    }
  } else {
    pointerPressed = false;
  }
  prevFrostU = null;
  prevFrostV = null;
  pointerHitU = null;
  pointerHitV = null;
  syncPointerCursor();
});

window.addEventListener('pointercancel', clearTransientInput);
window.addEventListener('blur', clearTransientInput);

canvas.addEventListener('pointerleave', () => {
  tiltTargetX = 0;
  tiltTargetY = 0;
  if (activeGrabPointerId !== null || meltDragPointerId !== null) return;
  pointerActive = false;
  pointerPressed = false;
  prevFrostU = null;
  prevFrostV = null;
  pointerHitU = null;
  pointerHitV = null;
  pendingPointerMove = false;
  fruitAssembly?.setHoveredFruit(-1);
  syncPointerCursor();
});

canvas.addEventListener('contextmenu', (e) => e.preventDefault());

// === UNIFIED BOTTOM DOCK: PRESETS | Ingredient (cube) · Tastes (textured circles) · Toppings (3D berries/bits) ===
const presetDock = document.getElementById('preset-dock') as HTMLElement;

const ASSET_BASE = import.meta.env.BASE_URL ?? '/';
const presetButtons = new Map<string, HTMLButtonElement>();

// Responsive preset strip with left/right arrows (shows 3 on mobile, 5/7 on tablet, all 9 on desktop)
const presetStrip = document.createElement('div');
presetStrip.className = 'preset-strip';

function createPresetArrowButton(dir: -1 | 1): HTMLButtonElement {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = `preset-arrow ${dir < 0 ? 'preset-arrow-prev' : 'preset-arrow-next'}`;
  btn.setAttribute('aria-label', dir < 0 ? 'Previous flavors' : 'Next flavors');
  const svgNS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(svgNS, 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('width', '14');
  svg.setAttribute('height', '14');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(svgNS, 'path');
  path.setAttribute('d', dir < 0 ? 'M10 3.25L5.25 8L10 12.75' : 'M6 3.25L10.75 8L6 12.75');
  path.setAttribute('stroke', 'currentColor');
  path.setAttribute('stroke-width', '1.9');
  path.setAttribute('stroke-linecap', 'round');
  path.setAttribute('stroke-linejoin', 'round');
  svg.appendChild(path);
  btn.appendChild(svg);
  return btn;
}

const presetPrevBtn = createPresetArrowButton(-1);
const presetNextBtn = createPresetArrowButton(1);
const presetViewport = document.createElement('div');
presetViewport.className = 'preset-viewport';
const presetTrack = document.createElement('div');
presetTrack.className = 'preset-track';
presetViewport.appendChild(presetTrack);
presetStrip.append(presetPrevBtn, presetViewport, presetNextBtn);
presetDock.appendChild(presetStrip);

let visiblePresetCount = POPSICLE_PRESETS.length;
let presetCarouselOffset = 0;
let suppressPresetClickUntil = 0;

function computeVisiblePresetCount(vw: number): number {
  if (vw <= 600) return 3;
  if (vw <= 740) return 5;
  if (vw <= 860) return 7;
  return POPSICLE_PRESETS.length;
}

function getActivePresetIndex(): number {
  for (let i = 0; i < POPSICLE_PRESETS.length; i++) {
    if (recipesMatch(currentRecipe, POPSICLE_PRESETS[i].recipe)) return i;
  }
  return -1;
}

function renderPresetCarousel() {
  const total = POPSICLE_PRESETS.length;
  const maxOffset = Math.max(0, total - visiblePresetCount);
  presetCarouselOffset = clamp(presetCarouselOffset, 0, maxOffset);
  const paginated = visiblePresetCount < total;

  presetStrip.classList.toggle('is-paginated', paginated);
  presetStrip.style.setProperty('--preset-visible', String(visiblePresetCount));
  presetStrip.style.setProperty('--preset-offset', String(presetCarouselOffset));

  presetPrevBtn.disabled = !paginated || presetCarouselOffset <= 0;
  presetNextBtn.disabled = !paginated || presetCarouselOffset >= maxOffset;

  for (let i = 0; i < total; i++) {
    const btn = presetButtons.get(POPSICLE_PRESETS[i].id);
    if (!btn) continue;
    const inView = !paginated || (i >= presetCarouselOffset && i < presetCarouselOffset + visiblePresetCount);
    btn.classList.toggle('is-offscreen', !inView);
  }
}

function ensurePresetIndexVisible(index: number) {
  if (index < 0) return;
  const total = POPSICLE_PRESETS.length;
  if (visiblePresetCount >= total) {
    presetCarouselOffset = 0;
    renderPresetCarousel();
    return;
  }
  if (index < presetCarouselOffset || index >= presetCarouselOffset + visiblePresetCount) {
    const maxOffset = Math.max(0, total - visiblePresetCount);
    // Align cleanly to page boundary on mobile/tablet so the first 3 stay [0,1,2] when index 0 is selected
    presetCarouselOffset = clamp(
      Math.floor(index / visiblePresetCount) * visiblePresetCount,
      0,
      maxOffset,
    );
  }
  renderPresetCarousel();
}

function shiftPresetCarousel(dir: -1 | 1) {
  const total = POPSICLE_PRESETS.length;
  const maxOffset = Math.max(0, total - visiblePresetCount);
  if (maxOffset <= 0) return;
  presetCarouselOffset = clamp(presetCarouselOffset + dir * visiblePresetCount, 0, maxOffset);
  renderPresetCarousel();
  if (!dockHovered && activePopover === null) expandPresetDock(2200);
}

function syncResponsivePresetLayout() {
  const nextVisible = computeVisiblePresetCount(window.innerWidth);
  const changed = nextVisible !== visiblePresetCount;
  visiblePresetCount = nextVisible;
  if (changed) {
    const activeIdx = getActivePresetIndex();
    if (activeIdx >= 0) {
      ensurePresetIndexVisible(activeIdx);
    } else {
      renderPresetCarousel();
    }
  } else {
    renderPresetCarousel();
  }
}

presetPrevBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  shiftPresetCarousel(-1);
});
presetNextBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  shiftPresetCarousel(1);
});

// Touch / pointer horizontal swipe on the preset strip when paginated
let stripSwipe: { id: number; startX: number; startY: number; handled: boolean } | null = null;
presetViewport.addEventListener('pointerdown', (e) => {
  if (!e.isPrimary || visiblePresetCount >= POPSICLE_PRESETS.length) return;
  stripSwipe = { id: e.pointerId, startX: e.clientX, startY: e.clientY, handled: false };
});
presetViewport.addEventListener('pointermove', (e) => {
  if (!stripSwipe || e.pointerId !== stripSwipe.id || stripSwipe.handled) return;
  const dx = e.clientX - stripSwipe.startX;
  const dy = e.clientY - stripSwipe.startY;
  if (Math.abs(dx) >= 26 && Math.abs(dx) > Math.abs(dy) * 1.2) {
    stripSwipe.handled = true;
    suppressPresetClickUntil = performance.now() + 320;
    shiftPresetCarousel(dx < 0 ? 1 : -1);
  }
});
const clearStripSwipe = (e: PointerEvent) => {
  if (stripSwipe && e.pointerId === stripSwipe.id) stripSwipe = null;
};
presetViewport.addEventListener('pointerup', clearStripSwipe);
presetViewport.addEventListener('pointercancel', clearStripSwipe);

for (let i = 0; i < POPSICLE_PRESETS.length; i++) {
  const preset = POPSICLE_PRESETS[i];
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'preset-btn';
  btn.dataset.preset = preset.id;
  btn.dataset.label = preset.name;
  btn.title = `${preset.name} (${i + 1})`;
  btn.setAttribute('aria-label', preset.name);
  btn.setAttribute('aria-pressed', 'false');
  const img = document.createElement('img');
  img.src = `${ASSET_BASE}presets/${preset.id}.webp`;
  img.alt = '';
  img.width = 80;
  img.height = 112;
  img.draggable = false;
  img.decoding = 'async';
  btn.appendChild(img);
  btn.addEventListener('click', (e) => {
    if (performance.now() < suppressPresetClickUntil) {
      e.preventDefault();
      return;
    }
    // On touch/peeking state, tapping the active popsicle expands the full bar; tapping another switches immediately!
    if (presetDock.classList.contains('is-peeking') && recipesMatch(currentRecipe, preset.recipe)) {
      e.preventDefault();
      expandPresetDock(2800);
      return;
    }
    applyPreset(preset);
    if (!dockHovered && activePopover === null) expandPresetDock(1800);
  });
  btn.addEventListener('focus', () => {
    ensurePresetIndexVisible(i);
  });
  presetTrack.appendChild(btn);
  presetButtons.set(preset.id, btn);
}

syncResponsivePresetLayout();

// Etched glass vertical separator dividing PRESETS | Recipe slots
const presetSep = document.createElement('span');
presetSep.className = 'preset-sep';
presetSep.setAttribute('aria-hidden', 'true');
presetDock.appendChild(presetSep);

type PopoverKind = 'base' | 'taste' | 'toppings';
let activePopover: PopoverKind | null = null;

const recipeSlotsEl = document.createElement('div');
recipeSlotsEl.className = 'recipe-slots';
presetDock.appendChild(recipeSlotsEl);

function createRecipeSlot(kind: PopoverKind, defaultLabel: string, ariaTitle: string) {
  const wrap = document.createElement('div');
  wrap.className = 'recipe-slot-wrap';

  const btn = document.createElement('button');
  btn.id = `btn-slot-${kind}`;
  btn.type = 'button';
  btn.className = `recipe-slot-btn recipe-slot-${kind}`;
  btn.dataset.slot = kind;
  btn.dataset.label = defaultLabel;
  btn.setAttribute('aria-label', defaultLabel);
  btn.setAttribute('aria-expanded', 'false');
  btn.setAttribute('aria-haspopup', 'dialog');

  const visual = document.createElement('span');
  visual.className = `slot-visual slot-${kind === 'taste' ? 'tastes' : kind}`;
  btn.appendChild(visual);

  const popover = document.createElement('div');
  popover.className = 'dock-popover';
  popover.dataset.popover = kind;
  popover.setAttribute('role', 'dialog');
  popover.setAttribute('aria-label', ariaTitle);
  popover.hidden = true;

  const grid = document.createElement('div');
  grid.className = `pop-grid pop-grid-${kind}`;
  popover.appendChild(grid);

  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (presetDock.classList.contains('is-peeking')) {
      setPresetDockPeeking(false);
    }
    setActivePopover(activePopover === kind ? null : kind);
  });

  wrap.appendChild(btn);
  // Portal frameless stacks directly to document.body so dock transforms / mobile scroll NEVER clip them!
  document.body.appendChild(popover);
  recipeSlotsEl.appendChild(wrap);
  return { wrap, btn, visual, popover, grid, closeTimer: null as number | null };
}

const slotBase = createRecipeSlot('base', 'Ingredient', 'Main Ingredient');
const slotTaste = createRecipeSlot('taste', 'Tastes', 'Tastes');
const slotToppings = createRecipeSlot('toppings', 'Toppings', 'Toppings');
const popoversByKind: Record<
  PopoverKind,
  { btn: HTMLButtonElement; popover: HTMLDivElement; closeTimer: number | null }
> = {
  base: slotBase,
  taste: slotTaste,
  toppings: slotToppings,
};

interface StackItemMotion {
  rowFromBottom: number;
  stackX: number;
  stackRot: number;
  riseFrom: number;
  riseRot: number;
  fallDist: number;
  fallDrift: number;
  fallRot: number;
  staggerInMs: number;
  staggerOutMs: number;
  floatDur: number;
  floatDelay: number;
}

function createStackItemButton(
  label: string,
  motion: StackItemMotion,
): { btn: HTMLButtonElement; img: HTMLImageElement } {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'pop-item';
  btn.dataset.tip = label;
  btn.setAttribute('aria-label', label);
  btn.setAttribute('aria-pressed', 'false');

  btn.style.setProperty('--stack-x', `${motion.stackX.toFixed(1)}px`);
  btn.style.setProperty('--stack-rot', `${motion.stackRot.toFixed(1)}deg`);
  btn.style.setProperty('--rise-from', `${motion.riseFrom.toFixed(0)}px`);
  btn.style.setProperty('--rise-rot', `${motion.riseRot.toFixed(1)}deg`);
  btn.style.setProperty('--fall-dist', `${motion.fallDist.toFixed(0)}px`);
  btn.style.setProperty('--fall-drift', `${motion.fallDrift.toFixed(1)}px`);
  btn.style.setProperty('--fall-rot', `${motion.fallRot.toFixed(1)}deg`);
  btn.style.setProperty('--stagger-in', `${motion.staggerInMs.toFixed(0)}ms`);
  btn.style.setProperty('--stagger-out', `${motion.staggerOutMs.toFixed(0)}ms`);
  btn.style.setProperty('--float-dur', `${motion.floatDur.toFixed(2)}s`);
  btn.style.setProperty('--float-delay', `${motion.floatDelay.toFixed(2)}s`);

  const floatWrap = document.createElement('span');
  floatWrap.className = 'pop-item-float';
  const img = document.createElement('img');
  img.alt = '';
  img.draggable = false;
  floatWrap.appendChild(img);
  btn.appendChild(floatWrap);
  return { btn, img };
}

// 1. Main Ingredient vertical stack (2 big 3D cubes: Water & Concentrated Milk)
const baseButtons = new Map<BaseKind, HTMLButtonElement>();
const baseImages = new Map<BaseKind, HTMLImageElement>();
const BASE_OPTIONS: Array<{ id: BaseKind; label: string }> = [
  { id: 'water', label: 'Water' },
  { id: 'coconut', label: 'Concentrated Milk' },
];
for (let i = 0; i < BASE_OPTIONS.length; i++) {
  const opt = BASE_OPTIONS[i];
  const rowFromBottom = BASE_OPTIONS.length - 1 - i;
  const side = i % 2 === 0 ? -1 : 1;
  const { btn, img } = createStackItemButton(opt.label, {
    rowFromBottom,
    stackX: side * 3,
    stackRot: side * -3,
    riseFrom: 70 + rowFromBottom * 62,
    riseRot: side * -12,
    fallDist: 160 + rowFromBottom * 85,
    fallDrift: side * 12,
    fallRot: side * 18,
    staggerInMs: rowFromBottom * 55,
    staggerOutMs: rowFromBottom * 38,
    floatDur: 3.4 + i * 0.45,
    floatDelay: -0.6 - i * 1.1,
  });
  btn.dataset.base = opt.id;
  btn.addEventListener('click', () => {
    if (opt.id !== currentRecipe.base) {
      applyRecipe({ ...currentRecipe, base: opt.id });
    }
  });
  slotBase.grid.appendChild(btn);
  baseButtons.set(opt.id, btn);
  baseImages.set(opt.id, img);
}

// 2. Tastes frameless 2-column vertical stack (10 big circular textured orbs adapting to Water vs Milk!)
const flavorButtons = new Map<FlavorId, HTMLButtonElement>();
const flavorImages = new Map<FlavorId, HTMLImageElement>();
const TASTE_COLS = 2;
const TASTE_ROWS = Math.ceil(FLAVOR_LIST.length / TASTE_COLS);
for (let i = 0; i < FLAVOR_LIST.length; i++) {
  const flv = FLAVOR_LIST[i];
  const col = i % TASTE_COLS;
  const row = Math.floor(i / TASTE_COLS);
  const rowFromBottom = TASTE_ROWS - 1 - row;
  const side = col === 0 ? -1 : 1;
  const { btn, img } = createStackItemButton(flv.label, {
    rowFromBottom,
    stackX: (row % 2 === 0 ? 1 : -1) * 2.5,
    stackRot: 0,
    riseFrom: 65 + rowFromBottom * 54,
    riseRot: side * -10,
    fallDist: 150 + rowFromBottom * 66,
    fallDrift: side * (8 + (row % 3) * 4),
    fallRot: side * (12 + (row % 3) * 6),
    staggerInMs: rowFromBottom * 34 + col * 18,
    staggerOutMs: rowFromBottom * 24 + col * 14,
    floatDur: 3.1 + ((i * 37) % 10) * 0.11,
    floatDelay: -((i * 53) % 30) * 0.1,
  });
  btn.dataset.flavor = flv.id;
  btn.dataset.col = String(col);
  btn.addEventListener('click', () => {
    const cur = [...currentRecipe.flavors];
    const idx = cur.indexOf(flv.id);
    if (idx >= 0) {
      if (currentRecipe.base === 'coconut' || cur.length > 1) {
        cur.splice(idx, 1);
      }
    } else {
      if (cur.length >= 2) cur.shift();
      cur.push(flv.id);
    }
    applyRecipe({ ...currentRecipe, flavors: cur });
  });
  slotTaste.grid.appendChild(btn);
  flavorButtons.set(flv.id, btn);
  flavorImages.set(flv.id, img);
}

// 3. Toppings frameless tall vertical berry stack (7 big 3D berries/toppings rising & falling with gravity!)
const toppingButtons = new Map<ToppingId, HTMLButtonElement>();
const toppingImages = new Map<ToppingId, HTMLImageElement>();
const TOPPING_STACK_X = [-4, 5, -3, 4, -5, 3, -2];
const TOPPING_STACK_ROT = [-5, 6, -4, 5, -6, 4, -3];
for (let i = 0; i < TOPPING_LIST.length; i++) {
  const top = TOPPING_LIST[i];
  const rowFromBottom = TOPPING_LIST.length - 1 - i;
  const side = i % 2 === 0 ? -1 : 1;
  const { btn, img } = createStackItemButton(top.label, {
    rowFromBottom,
    stackX: TOPPING_STACK_X[i % TOPPING_STACK_X.length],
    stackRot: TOPPING_STACK_ROT[i % TOPPING_STACK_ROT.length],
    riseFrom: 75 + rowFromBottom * 58,
    riseRot: side * 18,
    fallDist: 230 + rowFromBottom * 82,
    fallDrift: side * (11 + (i % 3) * 6),
    fallRot: side * (24 + (i % 4) * 9),
    staggerInMs: rowFromBottom * 34,
    staggerOutMs: rowFromBottom * 18,
    floatDur: 3.0 + ((i * 41) % 11) * 0.11,
    floatDelay: -((i * 61) % 32) * 0.1,
  });
  btn.dataset.topping = top.id;
  btn.addEventListener('click', () => {
    const cur = [...currentRecipe.toppings];
    const idx = cur.indexOf(top.id);
    if (idx >= 0) cur.splice(idx, 1);
    else cur.push(top.id);
    applyRecipe({ ...currentRecipe, toppings: cur });
  });
  slotToppings.grid.appendChild(btn);
  toppingButtons.set(top.id, btn);
  toppingImages.set(top.id, img);
}

let dockHideTimer: number | null = null;
let dockHovered = false;
let customizeIcons: ReturnType<typeof getCustomizeIcons> | null = null;

function ensureCustomizeIcons() {
  if (customizeIcons) return customizeIcons;
  customizeIcons = getCustomizeIcons(renderer, ensureStudioEnv());
  baseImages.get('water')!.src = customizeIcons.bases.water;
  baseImages.get('coconut')!.src = customizeIcons.bases.coconut;
  for (const [id, img] of toppingImages) {
    img.src = customizeIcons.toppings[id];
  }
  syncTasteIconTextures();
  renderRecipeSlots();
  return customizeIcons;
}

function syncTasteIconTextures() {
  if (!customizeIcons) return;
  const set = customizeIcons.flavors[currentRecipe.base];
  for (const [id, img] of flavorImages) {
    img.src = set[id];
  }
}

function renderRecipeSlots() {
  if (!customizeIcons) return;

  // Slot 1: Main Ingredient (active 3D Water or Milk cube)
  slotBase.visual.dataset.count = '1';
  slotBase.visual.innerHTML = '';
  const baseImg = document.createElement('img');
  baseImg.className = 'slot-thumb';
  baseImg.src = customizeIcons.bases[currentRecipe.base];
  baseImg.alt = '';
  baseImg.draggable = false;
  slotBase.visual.appendChild(baseImg);
  slotBase.btn.dataset.label = currentRecipe.base === 'water' ? 'Water' : 'Milk';

  // Slot 2: Tastes (0, 1, or 2 textured circles matching active Water/Milk base!)
  const flvSet = customizeIcons.flavors[currentRecipe.base];
  const flvList = currentRecipe.flavors;
  slotTaste.visual.innerHTML = '';
  if (flvList.length === 0) {
    slotTaste.visual.dataset.count = '0';
    const empty = document.createElement('span');
    empty.className = currentRecipe.base === 'coconut' ? 'slot-empty-milk' : 'slot-empty-ring';
    if (currentRecipe.base !== 'coconut') empty.textContent = '+';
    slotTaste.visual.appendChild(empty);
    slotTaste.btn.dataset.label = currentRecipe.base === 'coconut' ? 'Pure Milk' : 'Tastes';
  } else {
    slotTaste.visual.dataset.count = String(Math.min(2, flvList.length));
    for (let i = 0; i < Math.min(2, flvList.length); i++) {
      const img = document.createElement('img');
      img.className = 'slot-thumb';
      img.src = flvSet[flvList[i]];
      img.alt = '';
      img.draggable = false;
      slotTaste.visual.appendChild(img);
    }
    const labels = flvList.map((id) => FLAVOR_LIST.find((f) => f.id === id)?.label ?? id);
    slotTaste.btn.dataset.label = labels.join(' + ');
  }

  // Slot 3: Toppings (graceful 0 / 1 / 2 / 3 / 4+ multi-item cluster!)
  const topList = currentRecipe.toppings;
  slotToppings.visual.innerHTML = '';
  if (topList.length === 0) {
    slotToppings.visual.dataset.count = '0';
    const empty = document.createElement('span');
    empty.className = 'slot-empty-ring';
    empty.textContent = '+';
    slotToppings.visual.appendChild(empty);
    slotToppings.btn.dataset.label = 'Toppings';
  } else {
    const shown = Math.min(4, topList.length);
    slotToppings.visual.dataset.count = String(shown);
    for (let i = 0; i < shown; i++) {
      const img = document.createElement('img');
      img.className = 'slot-thumb';
      img.src = customizeIcons.toppings[topList[i]];
      img.alt = '';
      img.draggable = false;
      slotToppings.visual.appendChild(img);
    }
    if (topList.length > 4) {
      const badge = document.createElement('span');
      badge.className = 'slot-more-badge';
      badge.textContent = `+${topList.length - 4}`;
      slotToppings.visual.appendChild(badge);
    }
    const labels = topList.map((id) => TOPPING_LIST.find((t) => t.id === id)?.label ?? id);
    slotToppings.btn.dataset.label = labels.length <= 2 ? labels.join(' + ') : `${labels.length} Toppings`;
  }
}

function positionPopover(kind: PopoverKind) {
  const entry = popoversByKind[kind];
  const pop = entry.popover;
  if (pop.hidden) return;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const dockRect = presetDock.getBoundingClientRect();
  const btnRect = entry.btn.getBoundingClientRect();
  const popW = pop.offsetWidth;
  const bottomPx = Math.max(72, Math.round(vh - dockRect.top + 14));
  const desiredLeft = btnRect.left + btnRect.width * 0.5 - popW * 0.5;
  const clampedLeft = Math.max(10, Math.min(vw - popW - 10, Math.round(desiredLeft)));
  pop.style.bottom = `${bottomPx}px`;
  pop.style.left = `${clampedLeft}px`;
}

function positionActivePopover() {
  if (activePopover !== null) positionPopover(activePopover);
}

const POPOVER_FALL_DURATION_MS = 620;

function openPopoverEntry(kind: PopoverKind) {
  const entry = popoversByKind[kind];
  const pop = entry.popover;
  if (entry.closeTimer !== null) {
    window.clearTimeout(entry.closeTimer);
    entry.closeTimer = null;
  }
  const alreadyOpen = !pop.hidden && pop.classList.contains('is-open') && !pop.classList.contains('is-closing');
  if (alreadyOpen) {
    positionPopover(kind);
    return;
  }
  pop.classList.remove('is-closing', 'is-open');
  pop.hidden = false;
  positionPopover(kind);
  // Force layout reflow so the spring-up keyframes replay crisply even if re-opened mid-fall
  void pop.offsetWidth;
  pop.classList.add('is-open');
}

function closePopoverEntry(kind: PopoverKind) {
  const entry = popoversByKind[kind];
  const pop = entry.popover;
  if (pop.hidden || pop.classList.contains('is-closing')) return;
  if (entry.closeTimer !== null) {
    window.clearTimeout(entry.closeTimer);
    entry.closeTimer = null;
  }
  pop.classList.remove('is-open');
  void pop.offsetWidth;
  pop.classList.add('is-closing');
  entry.closeTimer = window.setTimeout(() => {
    entry.closeTimer = null;
    pop.classList.remove('is-closing');
    pop.hidden = true;
  }, POPOVER_FALL_DURATION_MS);
}

function setActivePopover(next: PopoverKind | null) {
  const wasOpen = activePopover !== null;
  activePopover = next;
  const isOpen = activePopover !== null;
  if (isOpen) {
    ensureCustomizeIcons();
    clearPresetDockTimer();
    setPresetDockPeeking(false);
    // Lightly defrost fresh popsicle only if still deeply frosted so colors & toppings read clearly while customizing
    if (!wasOpen && meltState.melt < CUSTOMIZE_PREVIEW_MELT) {
      syncSystemsToMelt(CUSTOMIZE_PREVIEW_MELT, true);
    }
  }
  presetDock.classList.toggle('has-popover', isOpen);
  for (const kind of ['base', 'taste', 'toppings'] as const) {
    const entry = popoversByKind[kind];
    const openHere = activePopover === kind;
    entry.btn.setAttribute('aria-expanded', String(openHere));
    if (openHere) {
      openPopoverEntry(kind);
    } else {
      closePopoverEntry(kind);
    }
  }
  if (isOpen) {
    requestAnimationFrame(positionActivePopover);
  }
  if (!isOpen && !dockHovered && !paused) {
    schedulePresetDockHide(1100);
  }
}

window.addEventListener(
  'resize',
  () => {
    syncResponsivePresetLayout();
    positionActivePopover();
  },
  { passive: true },
);
presetDock.addEventListener('scroll', positionActivePopover, { passive: true });

function setCustomizeOpen(open: boolean) {
  setActivePopover(open ? (activePopover ?? 'taste') : null);
}

function updatePresetPeekShift() {
  const activeBtn = presetDock.querySelector<HTMLButtonElement>('.preset-btn[aria-pressed="true"]');
  if (!activeBtn || presetDock.clientWidth <= 0) {
    presetDock.style.setProperty('--peek-shift', '0px');
    return;
  }
  const dockRect = presetDock.getBoundingClientRect();
  const btnRect = activeBtn.getBoundingClientRect();
  const btnCenter = btnRect.left - dockRect.left + btnRect.width * 0.5;
  const dockCenter = dockRect.width * 0.5;
  presetDock.style.setProperty('--peek-shift', `${(dockCenter - btnCenter).toFixed(1)}px`);
}

function clearPresetDockTimer() {
  if (dockHideTimer !== null) {
    window.clearTimeout(dockHideTimer);
    dockHideTimer = null;
  }
}

const mobileDockMQ = window.matchMedia('(max-width: 860px), (hover: none) and (pointer: coarse)');
function shouldKeepPresetDockVisible(): boolean {
  return mobileDockMQ.matches;
}

function setPresetDockPeeking(peeking: boolean) {
  clearPresetDockTimer();
  if (peeking && activePopover === null && !shouldKeepPresetDockVisible()) {
    updatePresetPeekShift();
    presetDock.classList.add('is-peeking');
  } else {
    presetDock.classList.remove('is-peeking');
  }
}

function schedulePresetDockHide(delayMs = 1150) {
  if (paused || dockHovered || activePopover !== null || shouldKeepPresetDockVisible()) return;
  clearPresetDockTimer();
  dockHideTimer = window.setTimeout(() => {
    dockHideTimer = null;
    if (!dockHovered && activePopover === null && !shouldKeepPresetDockVisible() && !presetDock.matches(':focus-within')) {
      setPresetDockPeeking(true);
    }
  }, delayMs);
}

mobileDockMQ.addEventListener('change', () => {
  if (shouldKeepPresetDockVisible()) {
    setPresetDockPeeking(false);
  } else if (!dockHovered && activePopover === null && !paused) {
    schedulePresetDockHide(1100);
  }
});

function expandPresetDock(autoHideMs?: number) {
  setPresetDockPeeking(false);
  if (autoHideMs !== undefined && activePopover === null) {
    schedulePresetDockHide(autoHideMs);
  }
}

presetDock.addEventListener('pointerenter', () => {
  dockHovered = true;
  clearPresetDockTimer();
  setPresetDockPeeking(false);
});

presetDock.addEventListener('pointerleave', () => {
  dockHovered = false;
  schedulePresetDockHide(1100);
});

presetDock.addEventListener('focusin', () => {
  clearPresetDockTimer();
  setPresetDockPeeking(false);
});

presetDock.addEventListener('focusout', () => {
  schedulePresetDockHide(1100);
});

// Tapping the canvas collapses an expanded desktop dock right away (unless a popover is open)
canvas.addEventListener(
  'pointerdown',
  () => {
    if (!dockHovered && !paused && activePopover === null && !presetDock.classList.contains('is-peeking')) {
      setPresetDockPeeking(true);
    }
  },
  { passive: true },
);

// Clicking/tapping anywhere outside the dock & popovers (without dragging to orbit!) closes the active popover!
let custOutsideTap: { id: number; x: number; y: number } | null = null;
window.addEventListener(
  'pointerdown',
  (e) => {
    if (activePopover === null || !e.isPrimary) {
      custOutsideTap = null;
      return;
    }
    const target = e.target instanceof Element ? e.target : null;
    if (target?.closest('#preset-dock, .dock-popover, .plate a')) {
      custOutsideTap = null;
      return;
    }
    custOutsideTap = { id: e.pointerId, x: e.clientX, y: e.clientY };
  },
  { passive: true },
);
window.addEventListener(
  'pointerup',
  (e) => {
    if (!custOutsideTap || e.pointerId !== custOutsideTap.id) return;
    const dist = Math.hypot(e.clientX - custOutsideTap.x, e.clientY - custOutsideTap.y);
    custOutsideTap = null;
    if (dist < 8 && activePopover !== null) {
      setActivePopover(null);
    }
  },
  { passive: true },
);
window.addEventListener(
  'pointercancel',
  () => {
    custOutsideTap = null;
  },
  { passive: true },
);

function applyPreset(preset: PopsiclePreset) {
  const isSamePreset = recipesMatch(currentRecipe, preset.recipe);
  if (activePopover !== null) {
    setActivePopover(null);
  }
  currentRecipe = normalizeRecipe(preset.recipe);
  // Always start a fresh melt cycle
  const nextSeed = isSamePreset ? currentSeed + 1 : preset.seed;
  buildPopsicle(nextSeed, DEFAULT_INITIAL_MELT);
}

function syncPresetUI() {
  let activeIdx = -1;
  for (let i = 0; i < POPSICLE_PRESETS.length; i++) {
    const preset = POPSICLE_PRESETS[i];
    const btn = presetButtons.get(preset.id);
    if (!btn) continue;
    const active = recipesMatch(currentRecipe, preset.recipe);
    if (active) activeIdx = i;
    btn.setAttribute('aria-pressed', String(active));
    btn.title = active
      ? `${preset.name} — click for new mix (${i + 1})`
      : `${preset.name} (${i + 1})`;
  }
  if (activeIdx >= 0) {
    ensurePresetIndexVisible(activeIdx);
  } else {
    renderPresetCarousel();
  }
  updatePresetPeekShift();
}

function syncCustomizeUI() {
  for (const [id, btn] of baseButtons) {
    btn.setAttribute('aria-pressed', String(id === currentRecipe.base));
  }
  for (const [id, btn] of flavorButtons) {
    btn.setAttribute('aria-pressed', String(currentRecipe.flavors.includes(id)));
  }
  for (const [id, btn] of toppingButtons) {
    btn.setAttribute('aria-pressed', String(currentRecipe.toppings.includes(id)));
  }
  syncTasteIconTextures();
  renderRecipeSlots();
  syncPresetUI();
}

function ensureToppingDebugStage(): ToppingDebugStage {
  if (!toppingDebugStage) {
    toppingDebugStage = createToppingDebugStage(currentSeed);
    solidScene.add(toppingDebugStage.group);
  }
  return toppingDebugStage;
}

function applyToppingDebugVisibility() {
  const activeStage = toppingDebugMode !== 'off' || floatAirRaspberry;
  if (activeStage) {
    ensureToppingDebugStage().setLayout(toppingDebugMode, toppingDebugFilter, floatAirRaspberry);
  } else if (toppingDebugStage) {
    toppingDebugStage.setLayout('off', toppingDebugFilter, false);
  }

  const hidePopsicle = toppingDebugMode === 'outside';
  if (fruitAssembly) fruitAssembly.group.visible = !hidePopsicle;
  if (iceSystem) {
    iceSystem.iceMesh.visible = !hidePopsicle;
    iceSystem.backZMesh.visible = !hidePopsicle;
  }
  if (waterDrops) waterDrops.pendantGroup.visible = !hidePopsicle;
}

function applyToppingDebugState(syncRecipe = true) {
  if (syncRecipe) {
    if (toppingDebugMode === 'both' || toppingDebugMode === 'inside') {
      if (!savedNormalRecipe) {
        savedNormalRecipe = {
          base: currentRecipe.base,
          flavors: [...currentRecipe.flavors],
          toppings: [...currentRecipe.toppings],
        };
      }
      const nextToppings: ToppingId[] =
        toppingDebugFilter === 'all' ? TOPPING_LIST.map((t) => t.id) : [toppingDebugFilter];
      const nextFlavors: FlavorId[] =
        toppingDebugFilter === 'raspberry'
          ? ['raspberry']
          : toppingDebugFilter === 'blueberry'
            ? ['blueberry']
            : toppingDebugFilter === 'shaved-lemon'
              ? ['lemon']
              : currentRecipe.flavors.length > 0
                ? currentRecipe.flavors
                : ['strawberry'];
      applyRecipe({ base: currentRecipe.base, flavors: nextFlavors, toppings: nextToppings }, false);
    } else if (toppingDebugMode === 'off' && savedNormalRecipe) {
      const restore = savedNormalRecipe;
      savedNormalRecipe = null;
      applyRecipe(restore, false);
    }
  }
  applyToppingDebugVisibility();
  renderDirty = true;
}

function applyDropDebug(partial: Partial<DropDebugParams>, forceRepack = false, persist = true) {
  Object.assign(dropDebug, partial);
  if (partial.bottomPool !== undefined) {
    meltState.bottomPool = dropDebug.bottomPool;
  }
  waterDrops?.setDebugParams(partial);
  if (waterDrops) {
    Object.assign(dropDebug, waterDrops.getDebugParams());
  }
  if ((forceRepack || partial.bottomDrops !== undefined) && iceSystem && waterDrops && liquidFilm) {
    if (partial.bottomPool !== undefined) {
      iceSystem.update(meltState, simParams.bubbles, true);
    }
    waterDrops.update(meltState, iceSystem, liquidFilm, 0, simParams.speed);
  }
  if (persist) {
    savePersistedSettings();
  }
  renderDirty = true;
}

window.addEventListener('keydown', (e) => {
  // Never hijack browser shortcuts (Cmd/Ctrl/Alt+R/N/C/etc.)
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const target = e.target;
  if (
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement ||
    (target instanceof HTMLElement && target.isContentEditable)
  ) {
    return;
  }
  if (e.key === 'Escape') {
    if (activePopover !== null) setActivePopover(null);
    return;
  }
  if (e.code === 'Space') {
    if (target instanceof HTMLElement && target.closest('button, summary, a')) return;
    e.preventDefault();
    paused = !paused;
    renderDirty = true;
  } else if (!revealing) {
    return;
  } else if (e.key === 'r' || e.key === 'R') {
    resetMelt();
  } else if (e.key === 'n' || e.key === 'N') {
    buildPopsicle(currentSeed + 1, DEFAULT_INITIAL_MELT);
  } else if (e.key === 'c' || e.key === 'C') {
    setCustomizeOpen(activePopover === null);
  } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
    e.preventDefault();
    const total = POPSICLE_PRESETS.length;
    const curIdx = getActivePresetIndex();
    const dir = e.key === 'ArrowRight' ? 1 : -1;
    const nextIdx =
      curIdx >= 0
        ? (curIdx + dir + total) % total
        : dir > 0
          ? 0
          : total - 1;
    const preset = POPSICLE_PRESETS[nextIdx];
    if (preset) {
      applyPreset(preset);
      expandPresetDock(1800);
    }
  } else if (e.key >= '1' && e.key <= '9') {
    const preset = POPSICLE_PRESETS[Number(e.key) - 1];
    if (preset) {
      applyPreset(preset);
      expandPresetDock(1800);
    }
  }
});

// === MULTI-PASS OPTICAL RENDER FUNCTION ===
const clearColorDark = new THREE.Color(0x000000);
// Far positive view-space depth sentinel (100.0 > 50.0) for camera-relative slab thickness across 360° orbit
const clearDepthVal = new THREE.Color(100, 0, 0);
const _centerProj = new THREE.Vector3();
const _fallDilation = { meltScale: 1, fluidScale: 1, fruitScale: 1 };

let blitEnabled = renderer.capabilities.isWebGL2;
let blitVerified = false;

/**
 * Fast WebGL2 hardware framebuffer blit (color and/or depth) between same-size RTs.
 * Replaces 5 redundant `solidScene` / `iceScene` passes per frame (~35-45% GPU frame speedup)
 * with automatic runtime verification & seamless fallback if any driver rejects the blit.
 */
function tryBlitRT(srcRT: THREE.WebGLRenderTarget, dstRT: THREE.WebGLRenderTarget, mask: number): boolean {
  if (!blitEnabled || srcRT.width !== dstRT.width || srcRT.height !== dstRT.height) return false;
  const gl = renderer.getContext() as WebGL2RenderingContext;
  // Ensure dstRT's framebuffer is allocated before looking up its WebGLFramebuffer handle
  renderer.setRenderTarget(dstRT);
  const srcFbo = (renderer.properties.get(srcRT) as { __webglFramebuffer?: WebGLFramebuffer } | undefined)?.__webglFramebuffer;
  const dstFbo = (renderer.properties.get(dstRT) as { __webglFramebuffer?: WebGLFramebuffer } | undefined)?.__webglFramebuffer;
  if (!srcFbo || !dstFbo) return false;

  const w = srcRT.width;
  const h = srcRT.height;
  gl.bindFramebuffer(gl.READ_FRAMEBUFFER, srcFbo);
  gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, dstFbo);
  gl.disable(gl.SCISSOR_TEST);
  gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, mask, gl.NEAREST);
  gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
  gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, dstFbo);

  if (!blitVerified) {
    blitVerified = true;
    if (gl.getError() !== gl.NO_ERROR) {
      blitEnabled = false;
      return false;
    }
  }
  return true;
}

function renderSeparableBlur(
  srcTex: THREE.Texture,
  tempRT: THREE.WebGLRenderTarget,
  dstRT: THREE.WebGLRenderTarget,
  spread: number,
) {
  blurUniforms.uTexelSize.value.set(spread / dstRT.width, spread / dstRT.height);

  // Horizontal pass
  blurUniforms.uTex.value = srcTex;
  blurUniforms.uDir.value.set(1, 0);
  renderer.setRenderTarget(tempRT);
  renderer.clear(true, false, false);
  renderer.render(blurScene, fsCam);

  // Vertical pass
  blurUniforms.uTex.value = tempRT.texture;
  blurUniforms.uDir.value.set(0, 1);
  renderer.setRenderTarget(dstRT);
  renderer.clear(true, false, false);
  renderer.render(blurScene, fsCam);
}

// === NEST-STYLE WIREFRAME LOADING DRAWING & SMOOTH REVEAL ===
const REVEAL_DURATION = isMobile ? 1.0 : 1.45; // seconds (smoothstep crossfade from wireframe drawing into photorealistic picture)
const holdLoader = params.has('loader');
let reveal = 0;
let revealing = false;

interface WireLoader {
  draw(cam: THREE.Camera): void;
  dispose(): void;
}

/**
 * Lightweight architectural wireframe drawing of the fluted popsicle + wooden stick,
 * rendered with hidden-line depth occlusion (matching Day 24 NEST) in <1ms on frame 0
 * while procedural textures and WebGL2 optical pipelines warm up off-frame!
 */
function createWireLoader(seed: number, startMelt: number): WireLoader {
  const segU = 40;
  const segV = 26;
  const stride = segU + 1;
  const vCount = stride * (segV + 1);
  const posArr = new Float32Array(vCount * 3);
  const triIdx: number[] = [];
  const linePos: number[] = [];

  const wireState: MeltFieldState = {
    melt: clamp(startMelt, 0, 1.0),
    time: 0,
    seedOffset: seed * 13.7,
    pointerHeat: 0,
    pointerX: 0,
    pointerY: 0,
    bottomPool: dropDebug.bottomPool,
    bottomLobes: [1, 1, 1, 1],
    pendantPull: [0, 0, 0, 0],
  };

  const frame = prepareProfileFrame(wireState);
  const tmp = { x: 0, y: 0, z: 0 };
  for (let iv = 0; iv <= segV; iv++) {
    const vNorm = mapPopsicleVNorm(iv / segV);
    const row = prepareProfileRow(vNorm, frame);
    for (let iu = 0; iu <= segU; iu++) {
      const theta = iu === segU ? 0 : (iu / segU) * Math.PI * 2;
      evaluatePopsicleVertex(Math.sin(theta), Math.cos(theta), frame, row, wireState, tmp);
      const idx = iv * stride + iu;
      posArr[idx * 3] = tmp.x;
      posArr[idx * 3 + 1] = tmp.y;
      posArr[idx * 3 + 2] = tmp.z;
    }
  }

  // Occlusion triangles + clean quad contour segments (latitude rings & sculpted vertical flute ribs — zero diagonal clutter!)
  for (let iv = 0; iv < segV; iv++) {
    for (let iu = 0; iu < segU; iu++) {
      const a = iv * stride + iu;
      const b = a + 1;
      const c = a + stride;
      const d = c + 1;
      triIdx.push(a, b, d, a, d, c);
      // Horizontal latitude edge (includes iv === 0 bottom seam so vertical meridians close cleanly!)
      linePos.push(
        posArr[a * 3], posArr[a * 3 + 1], posArr[a * 3 + 2],
        posArr[b * 3], posArr[b * 3 + 1], posArr[b * 3 + 2],
      );
      // Vertical meridian edge
      linePos.push(
        posArr[a * 3], posArr[a * 3 + 1], posArr[a * 3 + 2],
        posArr[c * 3], posArr[c * 3 + 1], posArr[c * 3 + 2],
      );
    }
  }

  const occludeIceGeo = new THREE.BufferGeometry();
  occludeIceGeo.setAttribute('position', new THREE.BufferAttribute(posArr, 3));
  occludeIceGeo.setIndex(triIdx);

  const iceLinesGeo = new THREE.BufferGeometry();
  iceLinesGeo.setAttribute('position', new THREE.Float32BufferAttribute(linePos, 3));

  // Clean beveled birch stick silhouette for occlusion + outline
  const hw = POPSICLE.stickWidth * 0.5;
  const topY = POPSICLE.stickTopY;
  const botY = POPSICLE.stickBottomY;
  const stickShape = new THREE.Shape();
  stickShape.absarc(0, botY + hw, hw, Math.PI, Math.PI * 2, false);
  stickShape.lineTo(hw, topY - hw);
  stickShape.absarc(0, topY - hw, hw, 0, Math.PI, false);
  stickShape.closePath();
  const stickDepth = POPSICLE.stickDepth * 0.62;
  const occludeStickGeo = new THREE.ExtrudeGeometry(stickShape, {
    depth: stickDepth,
    bevelEnabled: true,
    bevelThickness: POPSICLE.stickBevelThickness,
    bevelSize: POPSICLE.stickBevelSize,
    bevelSegments: 2,
    curveSegments: 14,
  });
  occludeStickGeo.translate(0, 0, -stickDepth * 0.5);
  const stickEdgesGeo = new THREE.EdgesGeometry(occludeStickGeo, 24);

  // Hidden-line occlusion pass (pushes solid surfaces a hair back in depth so front ink lines never z-fight!)
  const hideMat = new THREE.MeshBasicMaterial({
    colorWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
  });
  const lineMat = new THREE.LineBasicMaterial({ color: 0xffffff });
  const stickXrayMat = new THREE.LineBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0.68,
    depthWrite: false,
  });

  const occludeScene = new THREE.Scene();
  occludeScene.add(new THREE.Mesh(occludeIceGeo, hideMat), new THREE.Mesh(occludeStickGeo, hideMat));

  const lineScene = new THREE.Scene();
  lineScene.add(new THREE.LineSegments(iceLinesGeo, lineMat), new THREE.LineSegments(stickEdgesGeo, lineMat));

  // Second pass reveals the embedded upper birch stick cleanly THROUGH the translucent popsicle wireframe
  // while still self-occluding the stick's own back edges cleanly from any 360° orbit angle!
  const stickOccludeScene = new THREE.Scene();
  stickOccludeScene.add(new THREE.Mesh(occludeStickGeo, hideMat));

  const stickXrayScene = new THREE.Scene();
  stickXrayScene.add(new THREE.LineSegments(stickEdgesGeo, stickXrayMat));

  return {
    draw(cam: THREE.Camera) {
      if (!wireRT) return;
      renderer.setRenderTarget(wireRT);
      renderer.setClearColor(clearColorDark, 0);
      renderer.clear(true, true, false);
      renderer.render(occludeScene, cam);
      renderer.render(lineScene, cam);
      // Clear depth only so the embedded stick renders softly through the ice grid without erasing front lines
      renderer.clear(false, true, false);
      renderer.render(stickOccludeScene, cam);
      renderer.render(stickXrayScene, cam);
    },
    dispose() {
      occludeIceGeo.dispose();
      iceLinesGeo.dispose();
      occludeStickGeo.dispose();
      stickEdgesGeo.dispose();
      hideMat.dispose();
      lineMat.dispose();
      stickXrayMat.dispose();
    },
  };
}

let wireLoader: WireLoader | null = createWireLoader(currentSeed, initialMelt);

function endWire() {
  if (wireFreed) return;
  wireFreed = true;
  wireLoader?.dispose();
  wireLoader = null;
  wireRT?.dispose();
  wireRT = null;
  displayUniforms.uWireTex.value = null;
}

function renderPicturePasses() {
  if (contextLost || !fruitAssembly || !iceSystem || !waterDrops) return;
  const gl = renderer.getContext();

  // Keep studio key lights & rear lightbox locked to the viewer's azimuth so 360° turntable stays evenly backlit!
  const camAzimuth = Math.atan2(camera.position.x - BASE_TARGET.x, camera.position.z - BASE_TARGET.z);
  solidLights.rotation.y = camAzimuth;

  // Synchronize grazing side-back key light & raspberry side-translucency direction!
  // In Topping Debug View, anchor in world space at `toppingDebugLightDeg` so orbiting sweeps around the side beam;
  // in normal popsicle view, lock at -112° relative to the camera so exposed raspberries always catch dramatic side light!
  const sideAz =
    toppingDebugMode !== 'off' || floatAirRaspberry
      ? (toppingDebugLightDeg * Math.PI) / 180
      : camAzimuth + (-112 * Math.PI) / 180;
  RASPBERRY_LIGHT_UNIFORMS.uSideLightDir.value.set(Math.sin(sideAz), 0.24, Math.cos(sideAz)).normalize();
  sideKeyLight.position.copy(RASPBERRY_LIGHT_UNIFORMS.uSideLightDir.value).multiplyScalar(4.0);
  sideKeyLight.intensity = toppingDebugMode !== 'off' ? 1.75 : 1.25;

  // Sync camera.matrixWorldInverse after turntable/setCamera lookAt() before projecting the studio halo!
  camera.updateMatrixWorld();

  // Project popsicle center into screen UV so studio lightbox halo tracks subtly when orbiting!
  _centerProj.set(0, 0.08, 0).project(camera);
  backdropUniforms.uHaloCenter.value.set(_centerProj.x * 0.5 + 0.5, _centerProj.y * 0.5 + 0.5);

  // Fast direct studio render when inspecting toppings strictly outside the ice!
  if (toppingDebugMode === 'outside') {
    renderer.setRenderTarget(compositeRT);
    renderer.setClearColor(clearColorDark, 1);
    renderer.clear(true, true, false);
    renderer.render(backdropScene, fsCam);
    renderer.render(solidScene, camera);
    return;
  }

  const hasIce = iceSystem.iceMesh.visible;
  const isOpaqueMilk = iceSystem.uniforms.uOpacity.value >= 0.98;

  if (hasIce) {
    // --- PASS 1: Back-Face Ice Camera Depth (measures exact optical slab thickness from any 3D angle!) ---
    renderer.setRenderTarget(backIceZRT);
    renderer.setClearColor(clearDepthVal, 1);
    renderer.clear(true, true, false);
    renderer.render(backZScene, camera);

    // --- PASS 2: Solid Interior Fruits & Wood Stick Camera Depth (measures exact front-layer ice thickness!) ---
    renderer.setRenderTarget(interiorZRT);
    renderer.setClearColor(clearDepthVal, 1);
    renderer.clear(true, true, false);
    solidScene.overrideMaterial = iceSystem.solidWorldZMat;
    renderer.render(solidScene, camera);
    solidScene.overrideMaterial = null;
  }

  // --- PASS 3: Interior Scene behind front ice surface (Lightbox + Solid Fruits) ---
  renderer.setRenderTarget(bgRT);
  renderer.setClearColor(clearColorDark, 1);
  renderer.clear(true, true, false);
  renderer.render(backdropScene, fsCam);
  renderer.render(solidScene, camera);

  // --- PASS 3b: Dedicated Crisp Internal Air Micro-Bubbles (skip completely when hidden / coconut / melted!) ---
  if (hasIce && iceSystem.bubblesMesh.visible) {
    renderer.setRenderTarget(bubblesRT);
    renderer.setClearColor(clearColorDark, 0);
    // Blit depth from interiorZRT (matches bubblesRT size on BOTH desktop & mobile!) to avoid re-rendering solidScene!
    if (tryBlitRT(interiorZRT, bubblesRT, gl.DEPTH_BUFFER_BIT) || tryBlitRT(bgRT, bubblesRT, gl.DEPTH_BUFFER_BIT)) {
      renderer.clear(true, false, false);
    } else {
      renderer.clear(true, true, false);
      solidScene.overrideMaterial = depthOnlyMat;
      renderer.render(solidScene, camera);
      solidScene.overrideMaterial = null;
    }
    renderer.render(bubblesScene, camera);
    bubblesRtHasContent = true;
  } else if (bubblesRtHasContent) {
    renderer.setRenderTarget(bubblesRT);
    renderer.setClearColor(clearColorDark, 0);
    renderer.clear(true, false, false);
    bubblesRtHasContent = false;
  }

  // --- PASS 4: Multi-Mip Separable Optical Frost Blur Pyramid (skip blur2 & blur3 on opaque milk; skip all when iceGone!) ---
  if (hasIce) {
    renderSeparableBlur(bgRT.texture, blurTemp1RT, bgBlur1RT, 1.45);
    if (!isOpaqueMilk) {
      renderSeparableBlur(bgBlur1RT.texture, blurTemp2RT, bgBlur2RT, 2.25);
      renderSeparableBlur(bgBlur2RT.texture, blurTemp3RT, bgBlur3RT, 2.85);
    }
  }

  // --- PASS 5: Post-Ice Scene (Blit Lightbox + Solids color & depth from bgRT -> render Hero Optical Ice!) ---
  if (!tryBlitRT(bgRT, postIceRT, gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)) {
    renderer.setRenderTarget(postIceRT);
    renderer.clear(true, true, false);
    renderer.render(backdropScene, fsCam);
    renderer.render(solidScene, camera);
  }
  if (hasIce) {
    iceSystem.uniforms.uBgTex.value = bgRT.texture;
    iceSystem.uniforms.uBgBlur1.value = bgBlur1RT.texture;
    iceSystem.uniforms.uBgBlur2.value = bgBlur2RT.texture;
    iceSystem.uniforms.uBgBlur3.value = bgBlur3RT.texture;
    iceSystem.uniforms.uBubblesTex.value = bubblesRT.texture;
    iceSystem.uniforms.uInteriorZ.value = interiorZRT.texture;
    iceSystem.uniforms.uBackIceZ.value = backIceZRT.texture;
    iceSystem.uniforms.uResolution.value.set(rtWidth, rtHeight);
    renderer.render(iceScene, camera);
  }
  // Superficial toppings (e.g. Tajín spice coating) render crisp right on top of the live ice with hardware depth test!
  if (fruitAssembly.surfaceGroup.children.length > 0) {
    renderer.render(surfaceScene, camera);
  }

  // --- PASS 6: Separate Water Drops (Additive Metaball Liquid Field + Optical Resolve + 3D Pendant Drops!) ---
  waterDrops.uniforms.uSceneTex.value = postIceRT.texture;
  waterDrops.uniforms.uDropFieldTex.value = dropFieldRT.texture;
  waterDrops.uniforms.uResolution.value.set(rtWidth, rtHeight);

  // 6a. Accumulate smooth additive liquid metaball potential field (skip entire pass when zero surface splats!)
  if (waterDrops.hasDropField()) {
    renderer.setRenderTarget(dropFieldRT);
    renderer.setClearColor(clearColorDark, 0);
    if (tryBlitRT(postIceRT, dropFieldRT, gl.DEPTH_BUFFER_BIT)) {
      renderer.clear(true, false, false);
    } else {
      renderer.clear(true, true, false);
      solidScene.overrideMaterial = depthOnlyMat;
      if (hasIce) iceScene.overrideMaterial = depthOnlyMat;
      renderer.render(solidScene, camera);
      if (hasIce) renderer.render(iceScene, camera);
      solidScene.overrideMaterial = null;
      if (hasIce) iceScene.overrideMaterial = null;
    }
    renderer.render(waterDrops.fieldScene, camera);
  }

  // 6b. Resolve merged liquid droplets + berry-ice capillary seam optically over postIceRT!
  // When ice is completely gone and there are no surface drop splats, fast-blit postIceRT directly into compositeRT!
  const needsDropResolve = hasIce || waterDrops.hasDropField();
  let compositeHasDepth = false;
  if (needsDropResolve) {
    renderer.setRenderTarget(compositeRT);
    renderer.clear(true, false, false);
    renderer.render(waterDrops.resolveScene, fsCam);
  } else if (tryBlitRT(postIceRT, compositeRT, gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)) {
    compositeHasDepth = true;
  } else {
    renderer.setRenderTarget(compositeRT);
    renderer.clear(true, false, false);
    renderer.render(waterDrops.resolveScene, fsCam);
  }

  // 6c. Reuse postIceRT depth buffer + render 3D Rayleigh-Plateau bottom pendants & stick flow streams (skip when dry!)
  if (waterDrops.hasVisiblePendants()) {
    if (!compositeHasDepth && !tryBlitRT(postIceRT, compositeRT, gl.DEPTH_BUFFER_BIT)) {
      renderer.clear(false, true, false);
      solidScene.overrideMaterial = depthOnlyMat;
      if (hasIce) iceScene.overrideMaterial = depthOnlyMat;
      renderer.render(solidScene, camera);
      if (hasIce) renderer.render(iceScene, camera);
      solidScene.overrideMaterial = null;
      if (hasIce) iceScene.overrideMaterial = null;
    }
    renderer.render(dropsScene, camera);
  }
}

function renderFrame() {
  if (contextLost) return;
  const smoothReveal = reveal >= 1 ? 1 : reveal <= 0 ? 0 : THREE.MathUtils.smoothstep(reveal, 0, 1);

  if (smoothReveal < 1 && wireLoader && wireRT) {
    camera.updateMatrixWorld();
    wireLoader.draw(camera);
  }
  if (smoothReveal > 0 && fruitAssembly && iceSystem && waterDrops) {
    renderPicturePasses();
  }

  // --- PASS 7: Final Photographic Tone-Mapping + Smooth Wireframe-to-Picture Reveal ---
  displayUniforms.uTex.value = compositeRT.texture;
  displayUniforms.uReveal.value = smoothReveal;
  displayUniforms.uTime.value = meltState.time;
  renderer.setRenderTarget(null);
  renderer.clear(true, false, false);
  renderer.render(displayScene, fsCam);
  renderDirty = false;
}

function computeFallDilation(dt: number, falling: boolean): { meltScale: number; fluidScale: number; fruitScale: number } {
  const target = currentFallMode !== 'off' && falling ? 1.0 : 0.0;
  // Fast engage (~45ms) the moment a fruit detaches; velvety smooth resume (~220ms) once it exits frame!
  const k = target > fallFocusBlend ? 22.0 : 4.8;
  fallFocusBlend += (target - fallFocusBlend) * (1.0 - Math.exp(-dt * k));
  if (fallFocusBlend < 0.001) fallFocusBlend = 0;

  if (currentFallMode === 'pause') {
    _fallDilation.meltScale = 1.0 - fallFocusBlend;
    _fallDilation.fluidScale = 1.0 - fallFocusBlend * 0.86;
    _fallDilation.fruitScale = 1.0 - fallFocusBlend * 0.16;
    return _fallDilation;
  }
  if (currentFallMode === 'slow') {
    _fallDilation.meltScale = 1.0 - fallFocusBlend * 0.92;
    _fallDilation.fluidScale = 1.0 - fallFocusBlend * 0.78;
    _fallDilation.fruitScale = 1.0 - fallFocusBlend * 0.52;
    return _fallDilation;
  }
  _fallDilation.meltScale = 1;
  _fallDilation.fluidScale = 1;
  _fallDilation.fruitScale = 1;
  return _fallDilation;
}

function advanceAmbientMelt(dtMelt: number, pointerGlobalBoost: number) {
  if (dtMelt <= 0 || !liquidFilm) return;
  const baseMeltRate = 0.0028;
  const dMelt = dtMelt * baseMeltRate * simParams.speed * pointerGlobalBoost;

  if (meltState.melt < FROST_CLEAR_MELT) {
    if (liquidFilm.avgRime > 0.002) {
      // Phase 1: ONLY clear freezer hoarfrost — hold melt strictly frozen (zero melting, zero drips)!
      meltState.melt = DEFAULT_INITIAL_MELT;
    } else {
      // All frost is 100% gone -> begin active melting smoothly from FROST_CLEAR_MELT!
      meltState.melt = FROST_CLEAR_MELT;
    }
  } else {
    // Active melting (wet gloss & silhouette softening -> then drip dynamics!)
    meltState.melt = clamp(meltState.melt + dMelt, 0, 1.0);
  }
}

// === ANIMATION LOOP ===
let lastTime = performance.now();

function tick(now: number) {
  requestAnimationFrame(tick);

  const rawDt = Math.min(0.05, Math.max(0, (now - lastTime) * 0.001));
  lastTime = now;

  // Flush at most one coalesced pointer raycast per display frame
  if (pendingPointerMove) {
    pendingPointerMove = false;
    updatePointerWorld(pendingPointerX, pendingPointerY);
  }

  // Pause ambient melting while Customize studio is open so the popsicle stays fresh & lightly frosted while editing!
  const dt = paused || activePopover !== null ? 0 : rawDt;

  // Advance smooth NEST-style crossfade from wireframe drawing into the warmed photorealistic popsicle!
  if (revealing && reveal < 1) {
    reveal = Math.min(1, reveal + rawDt / REVEAL_DURATION);
    renderDirty = true;
    if (reveal >= 1) {
      endWire();
    }
  }

  // Smooth live pointer heat ramp (pause warming before reveal finishes)
  const warmingActive = reveal >= 0.85 && pointerActive;
  const targetHeat = warmingActive ? (pointerPressed ? 1.0 : 0.62) : 0.0;
  meltState.pointerHeat += (targetHeat - meltState.pointerHeat) * Math.min(1, rawDt * 10.0);

  if (dt > 0 && toppingDebugStage && toppingDebugStage.group.visible && toppingDebugSpin) {
    toppingDebugStage.update(dt, true);
    renderDirty = true;
  }

  if (dt > 0 && reveal >= 0.85 && toppingDebugMode !== 'outside' && fruitAssembly && iceSystem && waterDrops && liquidFilm) {
    const { meltScale, fluidScale, fruitScale } = computeFallDilation(dt, fruitAssembly.hasFallingFruitInView());
    const dtMelt = dt * meltScale;
    const dtFluid = dt * fluidScale;
    const dtFruit = dt * fruitScale;

    meltState.time += dtFluid;

    // Emphasize LOCAL melt right where the pointer sits with a calm, tactile overall melt pace!
    if (dtMelt > 0) {
      const pointerGlobalBoost = warmingActive ? (pointerPressed ? 4.8 : 1.85) : 1.0;
      advanceAmbientMelt(dtMelt, pointerGlobalBoost);

      if (warmingActive) {
        // Throttled (~10Hz) permanent frost-thaw right under the cursor (liquidFilm.update handles smooth continuous wetting!)
        stationaryFrostAccum += dtMelt;
        if (stationaryFrostAccum >= 0.09 && pointerHitU !== null && pointerHitV !== null) {
          stationaryFrostAccum = 0;
          if (liquidFilm.avgRime > 0.001) {
            const r = pointerPressed ? 0.092 : 0.068;
            const samples = liquidFilm.meltFrostSegment(
              pointerHitU,
              pointerHitV,
              pointerHitU,
              pointerHitV,
              pointerPressed ? 0.72 : 0.38,
              r,
              true,
            );
            for (let i = 0; i < samples.length; i++) {
              const s = samples[i];
              waterDrops.spawnFrostMeltDrops(s.u, s.v, s.melted, liquidFilm);
            }
          }
        }
        // Deposit progressive localized ice-carving warmth once frost has cleared and melting starts!
        if (meltState.melt >= FROST_CLEAR_MELT) {
          const localDose = dtMelt * (pointerPressed ? 0.46 : 0.17) * simParams.speed;
          depositHeatSpot(meltState.pointerX, meltState.pointerY, localDose, meltState.pointerZ);
        }
      } else {
        stationaryFrostAccum = 0;
      }
    }

    // Update 2D viscous liquid glaze PDE, live melting geometry, solid fruits/wet stick, and surface/pendant drops!
    liquidFilm.update(meltState, dtFluid, simParams.speed);
    iceSystem.update(meltState, simParams.bubbles);
    fruitAssembly.update(meltState, dtFruit, liquidFilm.stickWetness, liquidFilm);
    waterDrops.update(meltState, iceSystem, liquidFilm, dtFluid, simParams.speed);
    renderDirty = true;

    // Superslow museum-grade 360° studio turntable (if enabled in settings)
    if (simParams.turntable > 0.001 && activeGrabPointerId === null) {
      turntableAngle += dt * simParams.turntable * 0.2;
      updateCameraFromBase(true);
      if (pointerPressed && !pendingPointerMove) {
        updatePointerWorld(pendingPointerX, pendingPointerY);
      }
    }
  }

  if (dt > 0) {
    applyMeltCameraZoom(dt, false);
  }
  applyPointerCameraTilt(rawDt);

  // Always drive grabbed fruit spring & soft flex in real time (even during Pause or Slow-Mo!)
  if (fruitAssembly && activeGrabPointerId !== null) {
    fruitAssembly.updateGrab(rawDt, meltState);
    renderDirty = true;
  }

  // Skip all 11 GPU render passes when paused & completely idle (0% idle GPU!)
  if (renderDirty) {
    renderFrame();
  }
}

// === RESIZE HANDLER ===
window.addEventListener('resize', () => {
  const vp = refreshViewportCache();
  const nextMobileFraming = syncBaseFraming(vp);
  if (nextMobileFraming !== lastMobileFraming) {
    lastMobileFraming = nextMobileFraming;
    cameraBaseOffset.subVectors(BASE_CAM_POS, BASE_TARGET);
    appliedMeltZoom = 0;
    applyMeltCameraZoom(0, true);
  }
  camera.aspect = vp.w / vp.h;
  camera.updateProjectionMatrix();
  renderer.setPixelRatio(targetPixelRatio());
  renderer.setSize(vp.w, vp.h);
  rebuildRenderTargets();
  updatePresetPeekShift();
  renderDirty = true;
});

// === STAGGERED ASYNC LOADING & BOOT (NEST-style zero-jank wireframe -> picture reveal) ===
const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

async function warmCompileAndTextures() {
  // Bind live render-target textures up front so shaders compile against non-null samplers
  blurUniforms.uTex.value = bgRT.texture;
  displayUniforms.uTex.value = compositeRT.texture;
  if (iceSystem) {
    iceSystem.uniforms.uBgTex.value = bgRT.texture;
    iceSystem.uniforms.uBgBlur1.value = bgBlur1RT.texture;
    iceSystem.uniforms.uBgBlur2.value = bgBlur2RT.texture;
    iceSystem.uniforms.uBgBlur3.value = bgBlur3RT.texture;
    iceSystem.uniforms.uBubblesTex.value = bubblesRT.texture;
    iceSystem.uniforms.uInteriorZ.value = interiorZRT.texture;
    iceSystem.uniforms.uBackIceZ.value = backIceZRT.texture;
    iceSystem.uniforms.uResolution.value.set(rtWidth, rtHeight);
  }
  if (waterDrops) {
    waterDrops.uniforms.uSceneTex.value = postIceRT.texture;
    waterDrops.uniforms.uDropFieldTex.value = dropFieldRT.texture;
    waterDrops.uniforms.uResolution.value.set(rtWidth, rtHeight);
  }

  const prevRT = renderer.getRenderTarget();
  const compileJobs: Promise<unknown>[] = [];
  const queueCompile = (sceneObj: THREE.Object3D, cam: THREE.Camera, rt: THREE.WebGLRenderTarget | null) => {
    renderer.setRenderTarget(rt);
    compileJobs.push(renderer.compileAsync(sceneObj, cam));
  };

  // Compile every shader against the exact render target format it draws into (off-thread via KHR_parallel_shader_compile)
  queueCompile(backZScene, camera, backIceZRT);
  queueCompile(backdropScene, fsCam, bgRT);
  queueCompile(solidScene, camera, bgRT);
  queueCompile(bubblesScene, camera, bubblesRT);
  queueCompile(blurScene, fsCam, blurTemp1RT);
  queueCompile(iceScene, camera, postIceRT);
  if (waterDrops) {
    queueCompile(waterDrops.fieldScene, camera, dropFieldRT);
    queueCompile(waterDrops.resolveScene, fsCam, compositeRT);
  }
  queueCompile(dropsScene, camera, compositeRT);
  queueCompile(displayScene, fsCam, null);
  renderer.setRenderTarget(prevRT);
  await Promise.all(compileJobs);

  // Batch procedural 2D & 3D texture uploads (6 per frame) so mobile boot finishes fast without stalling the wireframe!
  const textures = new Set<THREE.Texture>();
  const addUploadTex = (t: unknown) => {
    if (t instanceof THREE.Texture && !(t as { isRenderTargetTexture?: boolean }).isRenderTargetTexture) {
      textures.add(t);
    }
  };
  addUploadTex(studioEnv);
  if (liquidFilm) {
    addUploadTex(liquidFilm.texture);
    addUploadTex(liquidFilm.rimeTexture);
  }
  const collectSceneTextures = (root: THREE.Object3D) => {
    root.traverse((o) => {
      const m = (o as THREE.Mesh).material;
      if (!m) return;
      for (const mat of Array.isArray(m) ? m : [m]) {
        for (const v of Object.values(mat)) {
          addUploadTex(v);
        }
        const uniforms = (mat as THREE.ShaderMaterial).uniforms;
        if (uniforms) {
          for (const u of Object.values(uniforms)) {
            if (u) addUploadTex(u.value);
          }
        }
      }
    });
  };
  collectSceneTextures(solidScene);
  collectSceneTextures(iceScene);
  collectSceneTextures(dropsScene);
  let uploaded = 0;
  for (const t of textures) {
    renderer.initTexture(t);
    uploaded++;
    if (uploaded % 6 === 0) await nextFrame();
  }

  // Prime all offscreen picture passes once unseen into compositeRT so Metal/ANGLE finishes pipeline state before reveal!
  await nextFrame();
  renderPicturePasses();
}

async function bootAsync() {
  // Let the browser paint 1 live wireframe frame immediately so the page stands on the drawing, never blank!
  renderDirty = true;
  await nextFrame();

  // ?loader: stay on the wireframe drawing for inspection
  if (holdLoader) return;

  try {
    // Spread heavy procedural CPU work (studio env, 3D noise, procedural fruit/wood textures, ice & drops) across frames
    ensureStudioEnv();
    getSharedNoise3DTexture();
    await nextFrame();

    buildPopsicle(currentSeed, initialMelt);
    await nextFrame();

    await warmCompileAndTextures();
  } catch {
    if (!fruitAssembly || !iceSystem || !waterDrops) {
      buildPopsicle(currentSeed, initialMelt);
    }
  }

  revealing = true;
  ensureCustomizeIcons();
  document.body.classList.remove('loading');
  updatePresetPeekShift();
  schedulePresetDockHide(2600);
  renderDirty = true;
}

if (paused && !holdLoader) {
  // Deterministic paused boot (headless verification & preset icon prerendering): ready on frame 0!
  buildPopsicle(currentSeed, initialMelt);
  ensureCustomizeIcons();
  if (toppingDebugMode !== 'off' || floatAirRaspberry) {
    applyToppingDebugState(true);
  }
  reveal = 1;
  revealing = true;
  endWire();
  document.body.classList.remove('loading');
  renderFrame();
} else {
  // Interactive boot: instant wireframe drawing + staggered GPU warm-up + smooth 1.6s reveal!
  applyMeltCameraZoom(0, true);
  renderFrame();
  void bootAsync().then(() => {
    if (toppingDebugMode !== 'off' || floatAirRaspberry) {
      applyToppingDebugState(true);
    }
  });
}

// Expose deterministic inspection API for Playwright verification captures
(window as unknown as Record<string, unknown>).__day03 = {
  setMelt(m: number) {
    syncSystemsToMelt(m);
    renderFrame();
  },
  step(seconds: number) {
    const steps = Math.max(1, Math.ceil(seconds / 0.033));
    const dt = seconds / steps;
    for (let i = 0; i < steps; i++) {
      if (iceSystem && fruitAssembly && waterDrops && liquidFilm) {
        const { meltScale, fluidScale, fruitScale } = computeFallDilation(dt, fruitAssembly.hasFallingFruitInView());
        meltState.time += dt * fluidScale;
        advanceAmbientMelt(dt * meltScale, 1.0);
        liquidFilm.update(meltState, dt * fluidScale, simParams.speed);
        iceSystem.update(meltState, simParams.bubbles);
        fruitAssembly.update(meltState, dt * fruitScale, liquidFilm.stickWetness, liquidFilm);
        waterDrops.update(meltState, iceSystem, liquidFilm, dt * fluidScale, simParams.speed);
        applyMeltCameraZoom(dt, false);
      }
    }
    renderFrame();
  },
  warmAt(x: number, y: number, dose: number) {
    depositHeatSpot(x, y, dose);
    meltState.pointerX = x;
    meltState.pointerY = y;
    meltState.pointerHeat = 1.0;
    if (iceSystem && fruitAssembly && waterDrops && liquidFilm) {
      liquidFilm.update(meltState, 0.033, simParams.speed);
      iceSystem.update(meltState, simParams.bubbles, true);
      fruitAssembly.update(meltState, 0.033, liquidFilm.stickWetness, liquidFilm);
      waterDrops.update(meltState, iceSystem, liquidFilm, 0.033, simParams.speed);
    }
    renderFrame();
  },
  setSeed(s: number) {
    buildPopsicle(s, DEFAULT_INITIAL_MELT);
    renderFrame();
  },
  setRecipe(partial: Partial<PopsicleRecipe>) {
    applyRecipe(
      {
        base: partial.base ?? currentRecipe.base,
        flavors: partial.flavors ?? currentRecipe.flavors,
        toppings: partial.toppings ?? currentRecipe.toppings,
      },
      false,
    );
    renderFrame();
  },
  getRecipe() {
    return {
      base: currentRecipe.base,
      flavors: [...currentRecipe.flavors],
      toppings: [...currentRecipe.toppings],
    };
  },
  applyPreset(id: string) {
    const preset = POPSICLE_PRESETS.find((p) => p.id === id);
    if (!preset) return false;
    currentRecipe = normalizeRecipe(preset.recipe);
    buildPopsicle(preset.seed, DEFAULT_INITIAL_MELT);
    renderFrame();
    return true;
  },
  getPresets() {
    return POPSICLE_PRESETS.map((p) => ({ id: p.id, name: p.name, seed: p.seed, recipe: p.recipe }));
  },
  setMaskMode(on: boolean) {
    displayUniforms.uMaskOnly.value = on ? 1.0 : 0.0;
    renderFrame();
  },
  setDropMode(mode: DropMode) {
    currentDropMode = mode;
    waterDrops?.setMode(mode);
    if (iceSystem && waterDrops && liquidFilm) {
      waterDrops.update(meltState, iceSystem, liquidFilm, 0, simParams.speed);
    }
    renderFrame();
  },
  setFallMode(mode: FallFocusMode) {
    currentFallMode = mode;
    if (mode === 'off') fallFocusBlend = 0;
  },
  setDropDebug(partial: Partial<DropDebugParams>) {
    applyDropDebug(partial, partial.bottomPool !== undefined || partial.bottomDrops !== undefined, false);
    renderFrame();
  },
  getDropDebug() {
    return { ...dropDebug };
  },
  setCamera(x: number, y: number, z: number) {
    tiltTargetX = 0;
    tiltTargetY = 0;
    tiltYaw = 0;
    tiltPitch = 0;
    turntableAngle = 0;
    camera.position.set(x, y, z);
    cameraBaseOffset.subVectors(camera.position, BASE_TARGET);
    appliedMeltZoom = 0;
    camera.lookAt(BASE_TARGET);
    camera.updateMatrixWorld();
    renderFrame();
  },
  getCamera() {
    return [camera.position.x, camera.position.y, camera.position.z];
  },
  getGrabbableFruits() {
    if (!fruitAssembly) return [];
    const vp = safeViewportSize();
    const proj = new THREE.Vector3();
    return fruitAssembly.fruits
      .map((f, index) => {
        proj.copy(f.mesh.position).project(camera);
        return {
          index,
          kind: f.kind,
          exposure: f.exposure,
          detached: f.detached,
          grabbed: f.grabbed,
          visible: f.mesh.visible,
          x: (proj.x * 0.5 + 0.5) * vp.w,
          y: (-proj.y * 0.5 + 0.5) * vp.h,
          world: [f.mesh.position.x, f.mesh.position.y, f.mesh.position.z],
        };
      })
      .filter((item) => item.visible && (item.detached || item.exposure >= 0.72));
  },
  setToppingDebug(opts: {
    mode?: ToppingDebugMode;
    filter?: ToppingDebugFilter;
    airRaspberry?: boolean;
    lightDeg?: number;
    transBoost?: number;
    spin?: boolean;
    openPanel?: boolean;
  }) {
    if (opts.mode !== undefined) toppingDebugMode = opts.mode;
    if (opts.filter !== undefined) toppingDebugFilter = opts.filter;
    if (opts.airRaspberry !== undefined) floatAirRaspberry = opts.airRaspberry;
    if (opts.lightDeg !== undefined) toppingDebugLightDeg = opts.lightDeg;
    if (opts.transBoost !== undefined) RASPBERRY_LIGHT_UNIFORMS.uTransBoost.value = opts.transBoost;
    if (opts.spin !== undefined) toppingDebugSpin = opts.spin;
    applyToppingDebugState(true);
    renderFrame();
  },
  setDockPeeking(on: boolean) {
    setPresetDockPeeking(on);
  },
  setCustomizeOpen(on: boolean) {
    setCustomizeOpen(on);
  },
  getState() {
    return {
      melt: meltState.melt,
      time: meltState.time,
      seed: currentSeed,
      avgRime: liquidFilm?.avgRime ?? 0,
      stickWetness: liquidFilm?.stickWetness ?? 0,
      falling: fruitAssembly?.hasFallingFruitInView() ?? false,
      fallFocusBlend,
      blitEnabled,
      reveal,
      wireFreed,
      loading: document.body.classList.contains('loading'),
      grab: fruitAssembly?.getGrabState() ?? null,
    };
  },
};

window.addEventListener('day03-texture-dirty', () => {
  renderDirty = true;
});

requestAnimationFrame(tick);
