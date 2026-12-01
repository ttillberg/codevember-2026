// Live HMR Asset Registry & Factory for the Day 16 3D Preview Editor.
// Every procedural generator, GLB loader, and shader module in Day 16 is imported here so that
// `preview.ts` can treat this module as a single Vite HMR boundary: editing ANY shader or asset
// generator hot-swaps the active specimen in place without reloading the page or losing camera state.
import * as THREE from 'three';
import { shellVertex, shellFragment, mossLighting } from './shaders';
import { Fungi, type FungusKind, type Cluster } from './fungi';
import { SPECIES } from './fungarium';
import { loadModels } from './models';
import { buildPreviewTrunk, trunkFoot, type Trunk } from './trees';
import { Foliage, type FoliageLod } from './foliage';
import { buildOakLods, createOakMaterial } from './oak';
import { buildPineLods, createPineMaterial } from './pine';
import { buildPreviewFern } from './ferns';
import { buildPreviewFloorKind, type FloorKind } from './floor';
import { buildFronds } from './fronds';
import { Props } from './props';
import { buildPreviewBoulder } from './boulders';
import { buildRock, deadAt, pillowAt, domeAt } from './rock';
import { squirrelGeometry, makeSquirrelMesh, evalBones, boundSpeedSurge, boundElevation, type AnimMode } from './squirrels';
import { evalClimbMorphs, CLIMB_STRIDE, type ClimbMorphAtlas, type ClimbEvalOut } from './squirrelClimb';
import { buildPreviewAnts } from './ants';
import { dressSurface, SPECIES as MOSS_SPECIES, type WorldHooks } from './world';
import { makeDewMaterial, buildDew } from './dew';
import { fbm3, mulberry32 } from './noise';

// Keep a reference to Props so edits to props.ts bubble cleanly into this HMR boundary too.
void Props;

export type AssetCategory = 'Mushrooms' | 'Trees' | 'Greens' | 'Rocks' | 'Animals';

export const CATEGORY_ORDER: AssetCategory[] = ['Mushrooms', 'Trees', 'Greens', 'Rocks', 'Animals'];

export type ControlDef =
  | { kind: 'select'; key: string; label: string; options: { value: string; label: string }[]; default: string; rebuild?: boolean }
  | { kind: 'range'; key: string; label: string; min: number; max: number; step: number; default: number; labels?: string[]; rebuild?: boolean }
  | { kind: 'toggle'; key: string; label: string; default: boolean; rebuild?: boolean };

export interface AssetDefinition {
  id: string;
  name: string;
  subtitle: string;
  category: AssetCategory;
  sourceFile: string;
  defaultSeed: number;
  /** Default camera elevation/distance hint; bounding box still auto-frames accurately. */
  defaultPreset?: 'threeQuarter' | 'below' | 'front' | 'top';
  controls: ControlDef[];
  build: (ctx: BuildContext) => BuiltSpecimen;
}

export interface BuildContext {
  seed: number;
  params: Record<string, string | number | boolean>;
  share: (m: THREE.ShaderMaterial) => void;
  hooks: WorldHooks;
  dewMaterial: THREE.ShaderMaterial;
  lightDir: THREE.Vector3;
  camera: THREE.PerspectiveCamera;
  /** Call when async geometry (GLB) finishes loading so the viewport can refresh framing/shadows. */
  onAsyncReady: () => void;
}

export interface BuiltSpecimen {
  root: THREE.Object3D;
  /** Optional explicit bounding box (in world/local space) for crisp framing. */
  bounds?: THREE.Box3;
  /** Called every animation frame with simulation dt (respecting wind/speed & pause) and elapsed sim time. */
  update?: (dt: number, simTime: number, rawDt: number) => void;
  /** Called when a non-rebuild control changes live. */
  onParamChange?: (params: Record<string, string | number | boolean>) => void;
  /** Optional shadow-pass visibility toggle (e.g. hide fine fronds or fur shells during shadow map pass). */
  forShadow?: (on: boolean) => void;
  /** Optional hint to hide the ground plinth (e.g. squirrel climbing a vertical bark post). */
  hidePlinth?: () => boolean;
  /** Dispose all GPU resources owned by this specimen (never disposes shared studio materials). */
  dispose: () => void;
}

export type BackdropMode = 'forest' | 'dusk' | 'backlight' | 'studio';

export const SHARED_UNIFORM_KEYS = [
  'uCavityAO', 'uLightDir', 'uLightDirC', 'uRimDir', 'uRim', 'uHemi', 'uTone',
  'uExposure', 'toneMappingExposure', 'uShadowMap', 'uShadowMatrix', 'uShadowOn',
  'uDepthOnly', 'uShadowFloor', 'uTime', 'uCanopyMap', 'uCanopyBox', 'uCanopyAmt',
  'uWalker', 'uWalkDir',
] as const;

export const MOSS_BASE = { height: 0.012, bulge: 0.035, len: 0.032, star: 0.038, lichen: 0.07, width: 0.0042 };
export const MOSS_SCALE = 1.75;
export const PREVIEW_SHELLS = 10;

export interface StudioMaterials {
  shellMat: THREE.ShaderMaterial;
  dewMaterial: THREE.ShaderMaterial;
  skyMat: THREE.ShaderMaterial;
  plinthMat: THREE.ShaderMaterial;
  hooks: WorldHooks;
  share: (m: THREE.ShaderMaterial) => void;
  setBackdrop: (mode: BackdropMode) => void;
  dispose: () => void;
}

const skyVertex = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = normalize(position);
  vec4 wp = modelMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const skyFragment = /* glsl */ `
precision highp float;
uniform vec3 uLightDir;
uniform vec3 uZenith;
uniform vec3 uHorizon;
uniform vec3 uGround;
uniform vec3 uSunCol;
uniform float uSunGlow;
varying vec3 vDir;
void main() {
  vec3 d = normalize(vDir);
  vec3 L = normalize(uLightDir);
  float h = clamp(d.y, -1.0, 1.0);
  vec3 col = h >= 0.0
    ? mix(uHorizon, uZenith, pow(h, 0.55))
    : mix(uHorizon, uGround, pow(-h, 0.45));
  float sunAmt = max(dot(d, L), 0.0);
  col += uSunCol * (pow(sunAmt, 10.0) * 0.35 + pow(sunAmt, 96.0) * 1.15) * uSunGlow;
  // subtle warm atmospheric halo near horizon toward the sun
  float horiz = exp(-abs(d.y) * 5.5) * pow(max(dot(normalize(vec3(d.x, 0.0, d.z) + 1e-4), normalize(vec3(L.x, 0.0, L.z) + 1e-4)), 0.0), 2.5);
  col += uSunCol * horiz * 0.22 * uSunGlow;
  gl_FragColor = vec4(col, 1.0);
  #include <colorspace_fragment>
}
`;

const plinthVertex = /* glsl */ `
varying vec3 vWorldPos;
varying vec2 vLocalXZ;
void main() {
  vLocalXZ = position.xz;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const plinthFragment = /* glsl */ `
precision highp float;
uniform vec3 uLightDir;
uniform float uPlinthRadius;
uniform vec3 uPlinthTint;
uniform float uGridOn;
${mossLighting}
varying vec3 vWorldPos;
varying vec2 vLocalXZ;
float h21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float n21(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), f.x), f.y);
}
void main() {
  float r = length(vLocalXZ) / max(uPlinthRadius, 1e-4);
  if (r > 1.0) discard;
  DEPTH_ONLY
  vec3 N = vec3(0.0, 1.0, 0.0);
  vec3 L = normalize(uLightDir);
  float shadow = shadowAt(vWorldPos, N);
  float n = n21(vLocalXZ / max(uPlinthRadius, 0.01) * 14.0) * 0.65 + n21(vLocalXZ / max(uPlinthRadius, 0.01) * 38.0) * 0.35;
  vec3 base = uPlinthTint * (0.78 + 0.42 * n);
  // subtle metric polar/radial studio grid lines
  if (uGridOn > 0.5) {
    float rings = abs(fract(r * 4.0) - 0.5);
    float ringLine = 1.0 - smoothstep(0.0, 0.028, rings);
    vec2 g = abs(fract(vLocalXZ / max(uPlinthRadius * 0.25, 1e-4) - 0.5) - 0.5) / max(fwidth(vLocalXZ / max(uPlinthRadius * 0.25, 1e-4)), vec2(1e-4));
    float gridLine = (1.0 - min(min(g.x, g.y), 1.0)) * 0.16;
    base = mix(base, base * 1.8 + vec3(0.04, 0.045, 0.035), clamp(gridLine + ringLine * 0.12, 0.0, 0.35));
  }
  float diff = max(dot(N, L), 0.0);
  vec3 c = base * (0.42 * skyTint(N, 1.0) + 1.55 * diff * shadow);
  float alpha = 1.0 - smoothstep(0.72, 1.0, r);
  gl_FragColor = vec4(tonemap(grade(c)), alpha);
  #include <colorspace_fragment>
}
`;

export const BACKDROP_PRESETS: Record<BackdropMode, {
  label: string;
  zenith: number;
  horizon: number;
  ground: number;
  sunCol: number;
  sunGlow: number;
  plinth: number;
}> = {
  forest: {
    label: 'Forest Sky',
    zenith: 0x1d2b38,
    horizon: 0x5c6858,
    ground: 0x171811,
    sunCol: 0xffe0a0,
    sunGlow: 1.0,
    plinth: 0x091006,
  },
  dusk: {
    label: 'Dusk',
    zenith: 0x161428,
    horizon: 0x543521,
    ground: 0x14100a,
    sunCol: 0xff9b4a,
    sunGlow: 1.35,
    plinth: 0x0b0b07,
  },
  backlight: {
    label: 'Bright Backlight',
    zenith: 0x4b6a88,
    horizon: 0xbec9b4,
    ground: 0x26281e,
    sunCol: 0xfff0c2,
    sunGlow: 1.5,
    plinth: 0x0c1408,
  },
  studio: {
    label: 'Studio Dark',
    zenith: 0x121210,
    horizon: 0x201f1b,
    ground: 0x0e0e0c,
    sunCol: 0xc2b290,
    sunGlow: 0.25,
    plinth: 0x131311,
  },
};

/** Create all shared studio/game materials from the latest hot-reloaded shaders.ts & dew.ts. */
export function createStudioMaterials(sharedUniforms: Record<string, { value: unknown }>): StudioMaterials {
  const share = (m: THREE.ShaderMaterial) => {
    for (const k of SHARED_UNIFORM_KEYS) {
      if (sharedUniforms[k]) m.uniforms[k] = sharedUniforms[k];
    }
  };

  const shellMat = new THREE.ShaderMaterial({
    vertexShader: shellVertex,
    fragmentShader: shellFragment,
    defines: { SHELLS: PREVIEW_SHELLS },
    uniforms: {
      uHeight: { value: MOSS_BASE.height * MOSS_SCALE },
      uBulge: { value: MOSS_BASE.bulge * MOSS_SCALE },
      uScale: { value: MOSS_SCALE },
    },
  });
  share(shellMat);

  const dewMaterial = makeDewMaterial(share);

  const skyMat = new THREE.ShaderMaterial({
    vertexShader: skyVertex,
    fragmentShader: skyFragment,
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      uLightDir: sharedUniforms.uLightDir,
      uZenith: { value: new THREE.Color(BACKDROP_PRESETS.forest.zenith) },
      uHorizon: { value: new THREE.Color(BACKDROP_PRESETS.forest.horizon) },
      uGround: { value: new THREE.Color(BACKDROP_PRESETS.forest.ground) },
      uSunCol: { value: new THREE.Color(BACKDROP_PRESETS.forest.sunCol) },
      uSunGlow: { value: BACKDROP_PRESETS.forest.sunGlow },
    },
  });

  const plinthMat = new THREE.ShaderMaterial({
    vertexShader: plinthVertex,
    fragmentShader: plinthFragment,
    transparent: true,
    depthWrite: true,
    uniforms: {
      uPlinthRadius: { value: 1.0 },
      uPlinthTint: { value: new THREE.Color(BACKDROP_PRESETS.forest.plinth) },
      uGridOn: { value: 1 },
    },
  });
  share(plinthMat);

  const hooks: WorldHooks = {
    dewMaterial,
    shellMat,
    shells: PREVIEW_SHELLS,
    setupFronds(m) {
      share(m);
      m.uniforms.uLen.value = MOSS_BASE.len * MOSS_SCALE;
      m.uniforms.uStarLen.value = MOSS_BASE.star * MOSS_SCALE;
      m.uniforms.uLichenLen.value = MOSS_BASE.lichen * MOSS_SCALE;
      m.uniforms.uWidth.value = MOSS_BASE.width * MOSS_SCALE;
      m.uniforms.uBulge.value = MOSS_BASE.bulge * MOSS_SCALE;
      m.uniforms.uStrawBase.value = 0.0;
      m.uniforms.uStrawMax.value = 0.0;
    },
  };

  const setBackdrop = (mode: BackdropMode) => {
    const p = BACKDROP_PRESETS[mode];
    (skyMat.uniforms.uZenith.value as THREE.Color).setHex(p.zenith);
    (skyMat.uniforms.uHorizon.value as THREE.Color).setHex(p.horizon);
    (skyMat.uniforms.uGround.value as THREE.Color).setHex(p.ground);
    (skyMat.uniforms.uSunCol.value as THREE.Color).setHex(p.sunCol);
    skyMat.uniforms.uSunGlow.value = p.sunGlow;
    (plinthMat.uniforms.uPlinthTint.value as THREE.Color).setHex(p.plinth);
  };

  return {
    shellMat,
    dewMaterial,
    skyMat,
    plinthMat,
    hooks,
    share,
    setBackdrop,
    dispose() {
      shellMat.dispose();
      dewMaterial.dispose();
      skyMat.dispose();
      plinthMat.dispose();
      hooks.sharedFrondMat?.dispose();
    },
  };
}

// ---------------------------------------------------------------------------
// Shared LOD Helpers & Specimen Builders
// ---------------------------------------------------------------------------

const LOD_STEP_CONTROL: ControlDef = {
  kind: 'range',
  key: 'lodStep',
  label: 'LOD Step',
  min: 0,
  max: 3,
  step: 1,
  default: 0,
  labels: ['Auto (Dist)', 'Far · LOD 2', 'Mid · LOD 1', 'Close · LOD 0'],
};

function resolveLodStep(stepVal: unknown, dist: number, nearDist: number, midDist: number): 0 | 1 | 2 {
  const n = Math.round(Number(stepVal ?? 0));
  if (n === 1) return 2; // Far · LOD 2
  if (n === 2) return 1; // Mid · LOD 1
  if (n === 3) return 0; // Close · LOD 0
  return dist < nearDist ? 0 : dist < midDist ? 1 : 2;
}

/** Live shell/frond/dew LOD controller for dressSurface-based specimens (moss turf & mossy rocks). */
function makeMossDressLod(
  group: THREE.Group,
  dewMesh: THREE.Mesh | null,
  shellCounts: readonly [number, number, number],
  frondFracs: readonly [number, number, number],
) {
  let shellsMesh: THREE.InstancedMesh | null = null;
  let maxShells = PREVIEW_SHELLS;
  let frondMesh: THREE.Mesh | null = null;
  let maxFronds = 0;
  for (const o of group.children) {
    const n = o.userData.shells as number | undefined;
    if (n) {
      shellsMesh = o as THREE.InstancedMesh;
      maxShells = n;
    }
    if (o.userData.fronds && o !== dewMesh) {
      frondMesh = o as THREE.Mesh;
      maxFronds = (frondMesh.geometry as THREE.InstancedBufferGeometry).instanceCount;
    }
  }
  let curShells = maxShells;
  let curFronds = maxFronds;
  let curDew = true;
  return {
    apply(lod: 0 | 1 | 2) {
      curShells = Math.min(maxShells, shellCounts[lod]);
      if (shellsMesh) shellsMesh.count = curShells;
      curFronds = Math.round(maxFronds * frondFracs[lod]);
      if (frondMesh) {
        (frondMesh.geometry as THREE.InstancedBufferGeometry).instanceCount = curFronds;
        frondMesh.visible = curFronds > 0;
      }
      curDew = lod === 0;
      if (dewMesh) dewMesh.visible = curDew;
    },
    forShadow(on: boolean) {
      if (frondMesh) frondMesh.visible = !on && curFronds > 0;
      if (shellsMesh) shellsMesh.count = on ? 1 : curShells;
      if (dewMesh) dewMesh.visible = !on && curDew;
    },
  };
}

/** Build a 3-tier LOD group for any floor flora/litter kind (`floor.ts` LUMP_LOD = [1.6, 4.0]). */
function buildFloorLodGroup(
  kind: FloorKind,
  share: (m: THREE.ShaderMaterial) => void,
  opts: { seed?: number; variant?: number; count?: number; radius?: number },
) {
  const root = new THREE.Group();
  const built = ([0, 1, 2] as const).map((lod) => {
    const b = buildPreviewFloorKind(kind, share, { ...opts, lod });
    b.mesh.visible = lod === 0;
    root.add(b.mesh);
    return b;
  });
  return {
    root,
    setLod(lod: 0 | 1 | 2) {
      built[0].mesh.visible = lod === 0;
      built[1].mesh.visible = lod === 1;
      built[2].mesh.visible = lod === 2;
    },
    dispose() {
      for (const b of built) b.dispose();
    },
  };
}

/** Build a standalone floor specimen with live 3-tier LOD switching. */
function buildFloorLodSpecimen(
  kind: FloorKind,
  ctx: BuildContext,
  opts: { variant?: number; count?: number; radius?: number },
  bounds: THREE.Box3,
): BuiltSpecimen {
  const built = buildFloorLodGroup(kind, ctx.share, { seed: ctx.seed, ...opts });
  let lodStep = Math.round(Number(ctx.params.lodStep ?? 0));
  const syncLod = () => {
    built.setLod(resolveLodStep(lodStep, ctx.camera.position.length(), 1.6, 4.0));
  };
  syncLod();
  return {
    root: built.root,
    bounds,
    onParamChange(p) {
      lodStep = Math.round(Number(p.lodStep ?? 0));
      syncLod();
    },
    update() {
      if (lodStep === 0) syncLod();
    },
    dispose: built.dispose,
  };
}

/** Build a mushroom specimen (all 9 species from fungi.ts / models.ts) with live 3-tier LODs. */
function buildMushroomSpecimen(kind: FungusKind, defaultScale: number, ctx: BuildContext): BuiltSpecimen {
  const layout = String(ctx.params.layout ?? 'cluster');
  let growth = Number(ctx.params.growth ?? 1);
  let rot = Number(ctx.params.rot ?? 0);
  let timelapse = Boolean(ctx.params.timelapse ?? false);
  let lodStep = Math.round(Number(ctx.params.lodStep ?? 0));
  const fungi = new Fungi(ctx.share, ctx.dewMaterial);
  const c: Cluster = fungi.spawn(kind, 0, 0, 0, {
    grown: !timelapse && growth >= 0.999,
    seed: ctx.seed,
    scale: defaultScale,
    single: layout === 'single',
  });
  let timeAcc = 0;
  let lapPhase = 0;

  const syncLod = () => {
    fungi.setClusterLod(c, resolveLodStep(lodStep, ctx.camera.position.length(), 2.2, 5.2), timeAcc);
  };

  if (!timelapse) {
    fungi.setProgress(c, growth, rot, 0);
  } else {
    fungi.setProgress(c, 0.05, 0, 0);
  }
  syncLod();

  // When agaric.glb / porcini.glb finishes loading asynchronously, repack and refresh preview
  loadModels().then(() => {
    if (!fungi.list.includes(c)) return;
    c.lod = resolveLodStep(lodStep, ctx.camera.position.length(), 2.2, 5.2);
    fungi.setProgress(c, timelapse ? Math.max(0.05, lapPhase) : growth, timelapse ? 0 : rot, timeAcc);
    ctx.onAsyncReady();
  });

  const h = Math.max(c.height, 0.045);
  const r = Math.max(c.radius, h * 0.45);
  const bounds = new THREE.Box3(new THREE.Vector3(-r, 0, -r), new THREE.Vector3(r, h * 1.05, r));

  return {
    root: fungi.group,
    bounds,
    onParamChange(p) {
      growth = Number(p.growth ?? 1);
      rot = Number(p.rot ?? 0);
      lodStep = Math.round(Number(p.lodStep ?? 0));
      const nextTl = Boolean(p.timelapse ?? false);
      if (nextTl && !timelapse) lapPhase = 0.02;
      timelapse = nextTl;
      const nextLod = resolveLodStep(lodStep, ctx.camera.position.length(), 2.2, 5.2);
      if (!timelapse) {
        c.lod = nextLod;
        fungi.setProgress(c, growth, rot, timeAcc);
      } else {
        fungi.setClusterLod(c, nextLod, timeAcc);
      }
    },
    update(dt, simTime) {
      timeAcc = simTime;
      if (lodStep === 0) syncLod();
      if (timelapse && dt > 0) {
        lapPhase += dt * 0.16;
        if (lapPhase > 1.28) lapPhase = 0.02;
        const g = Math.min(1, lapPhase);
        fungi.setProgress(c, g, 0, simTime);
      }
    },
    dispose() {
      fungi.dispose();
    },
  };
}

/** Build a procedural woodland tree (Norway Spruce, Scots Pine, or Silver Birch) using trees.ts + foliage.ts. */
function buildProceduralTree(species: 'spruce' | 'pine' | 'birch', ctx: BuildContext): BuiltSpecimen {
  const r = mulberry32(ctx.seed);
  const scaleH = Number(ctx.params.heightScale ?? 1.0);
  const showCrown = ctx.params.showCrown !== false;
  const birch = species === 'birch';
  const spruce = species === 'spruce';

  const baseH = birch ? 0.56 + 0.12 * r() : spruce ? 0.62 + 0.14 * r() : 0.44 + 0.12 * r();
  const h = baseH * scaleH;
  const rad = birch ? 0.14 + 0.06 * r() : spruce ? 0.24 + 0.08 * r() : 0.17 + 0.06 * r();
  const turn = r() * Math.PI * 2;
  // Synthetic trunk positioned at a seed-derived offset so Foliage's hash varies with seed, then shifted to (0, 0, 0)!
  const tx = ((ctx.seed % 97) - 48) * 0.13;
  const tz = (((ctx.seed * 31) % 97) - 48) * 0.13;
  const trunk: Trunk = { key: `preview:${species}:${ctx.seed}`, x: tx, z: tz, r: rad, h, turn, birch, spruce };
  const footY = trunkFoot(trunk);

  const root = new THREE.Group();
  const trunkBuilt = buildPreviewTrunk(ctx.share, { birch, radius: rad, height: h, turn });
  root.add(trunkBuilt.mesh);

  let foliage: Foliage | null = null;
  const crownOffset = new THREE.Group();
  crownOffset.position.set(-tx, -footY, -tz);
  root.add(crownOffset);

  let lodStep = Math.round(Number(ctx.params.lodStep ?? 0));
  const mapLodStep = (stepVal: unknown): FoliageLod => {
    const n = Math.round(Number(stepVal ?? 0));
    if (n === 1) return 2; // Far · LOD 2
    if (n === 2) return 1; // Mid · LOD 1
    if (n === 3) return 0; // Close · LOD 0
    return -1; // Auto (Distance)
  };
  const syncTrunkLod = () => {
    const d = Math.max(0, Math.hypot(ctx.camera.position.x, ctx.camera.position.z) - rad);
    trunkBuilt.setLod(resolveLodStep(lodStep, d, 4.5, 12));
  };
  syncTrunkLod();

  if (showCrown) {
    foliage = new Foliage(ctx.share, ctx.lightDir, {
      bough: 1800, mid: 1800, near: 650,
      leaf: 500, birchMid: 500, birchNear: 400,
    });
    crownOffset.add(foliage.root);
    // Pass camera position transformed into foliage's local space so near-bough 3D needles/leaves switch accurately
    const camLocal = ctx.camera.position.clone().sub(crownOffset.position);
    foliage.update([trunk], camLocal);
    foliage.setLodOverride(mapLodStep(lodStep));
  }

  const totalH = 30 * h;
  const crownR = birch ? 4.0 : spruce ? 3.4 : 3.8;
  const bounds = new THREE.Box3(
    new THREE.Vector3(-crownR, 0, -crownR),
    new THREE.Vector3(crownR, totalH * 1.04, crownR),
  );

  return {
    root,
    bounds,
    onParamChange(p) {
      lodStep = Math.round(Number(p.lodStep ?? 0));
      syncTrunkLod();
      if (foliage) {
        foliage.setLodOverride(mapLodStep(lodStep));
      }
    },
    update() {
      if (lodStep === 0) syncTrunkLod();
      if (foliage) {
        const camLocal = ctx.camera.position.clone().sub(crownOffset.position);
        foliage.update([trunk], camLocal);
      }
    },
    forShadow(on) {
      if (foliage) foliage.forShadow(on);
    },
    dispose() {
      trunkBuilt.dispose();
      foliage?.dispose();
    },
  };
}

/** Build the procedural 3-tier sculptural Nordic Scots Pine (curving forked trunk + dark twigs + domed cushions). */
function buildPineSpecimen(ctx: BuildContext): BuiltSpecimen {
  const root = new THREE.Group();
  const mat = createPineMaterial(ctx.share, true);
  const scale = Number(ctx.params.scale ?? 1.0);
  const lods = buildPineLods(ctx.seed);

  // Keep local wind-swept profile framed clearly from front preset (slight natural yaw variation per seed)
  const r = mulberry32(ctx.seed);
  const yaw = (r() - 0.5) * 0.45;
  const m = new THREE.Matrix4().compose(
    new THREE.Vector3(0, -0.04 * scale, 0),
    new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw),
    new THREE.Vector3(scale, scale, scale),
  );
  const makeMesh = (geo: THREE.BufferGeometry) => {
    const mesh = new THREE.InstancedMesh(geo, mat, 1);
    mesh.setMatrixAt(0, m);
    mesh.instanceMatrix.needsUpdate = true;
    mesh.frustumCulled = false;
    root.add(mesh);
    return mesh;
  };
  const farMesh = makeMesh(lods.far);
  const midMesh = makeMesh(lods.mid);
  const closeMesh = makeMesh(lods.close);

  let lodStep = Math.round(Number(ctx.params.lodStep ?? 0));
  const syncLod = () => {
    const active = resolveLodStep(lodStep, ctx.camera.position.length(), 8.5 * scale, 18.5 * scale);
    closeMesh.visible = active === 0;
    midMesh.visible = active === 1;
    farMesh.visible = active === 2;
  };
  syncLod();

  const bounds = new THREE.Box3(
    new THREE.Vector3(-4.5 * scale, 0, -4.5 * scale),
    new THREE.Vector3(6.0 * scale, 11.0 * scale, 4.5 * scale),
  );
  if (lods.mid.boundingBox) {
    bounds.copy(lods.mid.boundingBox);
    bounds.min.multiplyScalar(scale);
    bounds.max.multiplyScalar(scale);
    bounds.min.y = Math.max(0, bounds.min.y);
  }

  return {
    root,
    bounds,
    onParamChange(p) {
      lodStep = Math.round(Number(p.lodStep ?? 0));
      syncLod();
    },
    update() {
      if (lodStep === 0) syncLod();
    },
    dispose() {
      lods.dispose();
      mat.dispose();
      farMesh.dispose();
      midMesh.dispose();
      closeMesh.dispose();
    },
  };
}

/** Build the procedural 3-tier Ancient Oak (gnarled bole + crooked limbs + billowing autumn oak crown). */
function buildOakSpecimen(ctx: BuildContext): BuiltSpecimen {
  const root = new THREE.Group();
  const mat = createOakMaterial(ctx.share);
  const scale = Number(ctx.params.scale ?? 1.0);
  const r = mulberry32(ctx.seed);
  const yaw = r() * Math.PI * 2;
  const lods = buildOakLods(ctx.seed);

  const m = new THREE.Matrix4().compose(
    new THREE.Vector3(0, -0.08 * scale, 0),
    new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw),
    new THREE.Vector3(scale, scale, scale),
  );
  const makeMesh = (geo: THREE.BufferGeometry) => {
    const mesh = new THREE.InstancedMesh(geo, mat, 1);
    mesh.setMatrixAt(0, m);
    mesh.instanceMatrix.needsUpdate = true;
    mesh.frustumCulled = false;
    root.add(mesh);
    return mesh;
  };
  const farMesh = makeMesh(lods.far);
  const midMesh = makeMesh(lods.mid);
  const closeMesh = makeMesh(lods.close);

  let lodStep = Math.round(Number(ctx.params.lodStep ?? 0));
  const syncLod = () => {
    const active = resolveLodStep(lodStep, ctx.camera.position.length(), 18 * scale, 34 * scale);
    closeMesh.visible = active === 0;
    midMesh.visible = active === 1;
    farMesh.visible = active === 2;
  };
  syncLod();

  const bounds = new THREE.Box3(
    new THREE.Vector3(-11 * scale, 0, -11 * scale),
    new THREE.Vector3(11 * scale, 16 * scale, 11 * scale),
  );
  if (lods.mid.boundingBox) {
    bounds.copy(lods.mid.boundingBox);
    bounds.min.multiplyScalar(scale);
    bounds.max.multiplyScalar(scale);
    bounds.min.y = Math.max(0, bounds.min.y);
  }

  return {
    root,
    bounds,
    onParamChange(p) {
      lodStep = Math.round(Number(p.lodStep ?? 0));
      syncLod();
    },
    update() {
      if (lodStep === 0) syncLod();
    },
    dispose() {
      lods.dispose();
      mat.dispose();
      farMesh.dispose();
      midMesh.dispose();
      closeMesh.dispose();
    },
  };
}

/** Build a sculpted circular Moss Patch / Turf with real shell moss, fronds, and dew drops. */
function buildMossPatchSpecimen(ctx: BuildContext, optsOverride?: { radius?: number; speciesMode?: string; showFronds?: boolean; showDew?: boolean }): BuiltSpecimen {
  const speciesMode = optsOverride?.speciesMode ?? String(ctx.params.species ?? 'mix');
  const showFronds = optsOverride?.showFronds ?? (ctx.params.fronds !== false);
  const showDew = optsOverride?.showDew ?? (ctx.params.dew !== false);
  const radius = optsOverride?.radius ?? 0.44;
  const seed = ctx.seed;
  const rand = mulberry32(seed);
  const N = 44;
  const step = (radius * 2) / N;
  const count = (N + 1) * (N + 1);
  const pos = new Float32Array(count * 3);
  const nor = new Float32Array(count * 3);
  const mnor = new Float32Array(count * 3);
  const surf = new Float32Array(count * 3);
  const fields = new Float32Array(count * 4);
  const moss = new Float32Array(count);
  const species = new Float32Array(count * MOSS_SPECIES);
  const w = new Float32Array(MOSS_SPECIES);
  const ss = THREE.MathUtils.smoothstep;

  const hAt = (x: number, z: number) => {
    const r = Math.hypot(x, z) / radius;
    const mound = Math.max(0, 1 - r * r);
    const bumps = fbm3(x * 3.8 + seed * 0.1, 0, z * 3.8 - seed * 0.1, 3, seed % 97) * 0.045;
    return mound * (0.085 + bumps);
  };

  for (let j = 0, i = 0; j <= N; j++) {
    for (let k = 0; k <= N; k++, i++) {
      const x = -radius + k * step;
      const z = -radius + j * step;
      const y = hAt(x, z);
      pos[i * 3] = x; pos[i * 3 + 1] = y; pos[i * 3 + 2] = z;
      const e = step;
      const dx = (hAt(x + e, z) - hAt(x - e, z)) / (2 * e);
      const dz = (hAt(x, z + e) - hAt(x, z - e)) / (2 * e);
      const l = Math.hypot(dx, 1, dz);
      nor[i * 3] = -dx / l; nor[i * 3 + 1] = 1 / l; nor[i * 3 + 2] = -dz / l;
      const e2 = step * 3;
      const dx2 = (hAt(x + e2, z) - hAt(x - e2, z)) / (2 * e2);
      const dz2 = (hAt(x, z + e2) - hAt(x, z - e2)) / (2 * e2);
      const l2 = Math.hypot(dx2, 1, dz2);
      mnor[i * 3] = -dx2 / l2; mnor[i * 3 + 1] = 1 / l2; mnor[i * 3 + 2] = -dz2 / l2;

      surf[i * 3] = 0; surf[i * 3 + 1] = x; surf[i * 3 + 2] = z;
      fields[i * 4] = deadAt(x, y, z) * 0.65;
      fields[i * 4 + 1] = pillowAt(x, y, z);
      fields[i * 4 + 2] = domeAt(x, y, z);
      fields[i * 4 + 3] = 0;

      const radN = Math.hypot(x, z) / radius;
      const edgeFade = 1 - ss(radN, 0.72, 1.0);
      moss[i] = edgeFade * (0.72 + 0.28 * (fbm3(x * 5, y * 5, z * 5, 2, seed + 5) * 0.5 + 0.5));

      w.fill(0);
      if (speciesMode === 'feather') w[0] = 1;
      else if (speciesMode === 'star') w[1] = 1;
      else if (speciesMode === 'lichen') w[2] = 1;
      else if (speciesMode === 'cushion') w[3] = 1;
      else if (speciesMode === 'coral') w[4] = 1;
      else {
        const f = (s2: number, kk: number) => fbm3(x * kk, y * kk, z * kk, 3, s2);
        w[0] = 1.0;
        w[1] = 1.3 * ss(f(31, 2.5), 0.02, 0.28);
        w[2] = 0.55 * ss(f(32, 3.0), 0.15, 0.35);
        w[3] = 0.6 * ss(f(33, 2.2), 0.12, 0.35);
        w[4] = 0.7 * ss(f(34, 2.6), 0.12, 0.35);
        let sum = 0;
        for (let c = 0; c < MOSS_SPECIES; c++) { w[c] = w[c] ** 3; sum += w[c]; }
        for (let c = 0; c < MOSS_SPECIES; c++) w[c] /= sum;
      }
      for (let c = 0; c < MOSS_SPECIES; c++) species[i * MOSS_SPECIES + c] = w[c];
    }
  }

  const idx: number[] = [];
  for (let j = 0; j < N; j++) for (let k = 0; k < N; k++) {
    const a = j * (N + 1) + k, b = a + 1, c = a + N + 1, d = c + 1;
    // trim outer corners into a clean organic circular pad
    const mx = (-radius + (k + 0.5) * step), mz = (-radius + (j + 0.5) * step);
    if (Math.hypot(mx, mz) > radius * 0.98) continue;
    idx.push(a, c, b, b, c, d);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  geo.setAttribute('mossNormal', new THREE.BufferAttribute(mnor, 3));
  geo.setAttribute('surf', new THREE.BufferAttribute(surf, 3));
  geo.setAttribute('fields', new THREE.BufferAttribute(fields, 4));
  geo.setAttribute('moss', new THREE.BufferAttribute(moss, 1));
  const ib = new THREE.InterleavedBuffer(species, MOSS_SPECIES);
  geo.setAttribute('speciesW', new THREE.InterleavedBufferAttribute(ib, 4, 0));
  geo.setAttribute('speciesW2', new THREE.InterleavedBufferAttribute(ib, 1, 4));
  geo.setIndex(idx);
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.05, 0), radius * 1.2);

  // Use a local frond material or sharedFrondMat cleanly via dressSurface
  const dressed = dressSurface(ctx.hooks, geo, moss, species, count, showFronds ? 7500 : 0, seed);
  // Keep buildFronds referenced cleanly
  void buildFronds;

  let dewMesh: THREE.Mesh | null = null;
  if (showDew) {
    const drops: number[] = [];
    for (let i = 0; i < 120; i++) {
      const a = rand() * Math.PI * 2;
      const d = Math.sqrt(rand()) * radius * 0.82;
      const x = Math.cos(a) * d, z = Math.sin(a) * d;
      const y = hAt(x, z) + 0.035 + rand() * 0.022;
      drops.push(x, y, z, 0.002 + rand() * 0.003);
    }
    dewMesh = buildDew(drops, ctx.dewMaterial);
    dressed.group.add(dewMesh);
  }

  const dressLod = makeMossDressLod(dressed.group, dewMesh, [PREVIEW_SHELLS, 6, 3], [1, 0.25, 0]);
  let lodStep = Math.round(Number(ctx.params.lodStep ?? 0));
  const syncLod = () => {
    dressLod.apply(resolveLodStep(lodStep, ctx.camera.position.length(), 2.0, 3.4));
  };
  syncLod();

  const bounds = new THREE.Box3(
    new THREE.Vector3(-radius, 0, -radius),
    new THREE.Vector3(radius, 0.16, radius),
  );

  return {
    root: dressed.group,
    bounds,
    onParamChange(p) {
      lodStep = Math.round(Number(p.lodStep ?? 0));
      syncLod();
    },
    update() {
      if (lodStep === 0) syncLod();
    },
    forShadow: dressLod.forShadow,
    dispose() {
      for (const d of dressed.disposables) d.dispose();
      dewMesh?.geometry.dispose();
    },
  };
}

/** Build a rich miniature Forest Floor Litter diorama (moss bed + leaves + stones + sorrel + grass + cups + wild fungi). */
function buildFloorLitterDiorama(ctx: BuildContext): BuiltSpecimen {
  const root = new THREE.Group();
  const subDisposables: (() => void)[] = [];
  const subShadows: ((on: boolean) => void)[] = [];

  const moss = buildMossPatchSpecimen(ctx, { radius: 0.56, speciesMode: 'mix', showFronds: true, showDew: true });
  root.add(moss.root);
  subDisposables.push(() => moss.dispose());
  if (moss.forShadow) subShadows.push(moss.forShadow);

  const leaves = buildFloorLodGroup('LEAF', ctx.share, { seed: ctx.seed + 1, count: 24, radius: 0.44 });
  leaves.root.position.y = 0.055;
  root.add(leaves.root);
  subDisposables.push(() => leaves.dispose());

  const stones = buildFloorLodGroup('STONE', ctx.share, { seed: ctx.seed + 2, count: 3, radius: 0.32 });
  stones.root.position.y = 0.025;
  root.add(stones.root);
  subDisposables.push(() => stones.dispose());

  const sorrel = buildFloorLodGroup('SORREL', ctx.share, { seed: ctx.seed + 3, count: 22, radius: 0.34 });
  sorrel.root.position.set(0.14, 0.05, 0.08);
  root.add(sorrel.root);
  subDisposables.push(() => sorrel.dispose());

  const grass = buildFloorLodGroup('GRASS', ctx.share, { seed: ctx.seed + 4, count: 36, radius: 0.38 });
  grass.root.position.set(-0.1, 0.045, -0.08);
  root.add(grass.root);
  subDisposables.push(() => grass.dispose());

  const cups = buildFloorLodGroup('CUP', ctx.share, { seed: ctx.seed + 5, count: 14, radius: 0.12 });
  cups.root.position.set(-0.18, 0.055, 0.14);
  root.add(cups.root);
  subDisposables.push(() => cups.dispose());

  const fungi = new Fungi(ctx.share, ctx.dewMaterial);
  const f1 = fungi.spawn('funnel', 0.02, 0.065, -0.05, { grown: true, seed: ctx.seed + 11, scale: 1.0 });
  const f2 = fungi.spawn('finger', -0.14, 0.055, -0.14, { grown: true, seed: ctx.seed + 17, scale: 0.9 });
  root.add(fungi.group);
  subDisposables.push(() => fungi.dispose());

  let lodStep = Math.round(Number(ctx.params.lodStep ?? 0));
  const syncProps = () => {
    const lod = resolveLodStep(lodStep, ctx.camera.position.length(), 1.6, 4.0);
    leaves.setLod(lod);
    stones.setLod(lod);
    sorrel.setLod(lod);
    grass.setLod(lod);
    cups.setLod(lod);
    fungi.setClusterLod(f1, lod);
    fungi.setClusterLod(f2, lod);
  };
  syncProps();

  return {
    root,
    bounds: new THREE.Box3(new THREE.Vector3(-0.56, 0, -0.56), new THREE.Vector3(0.56, 0.28, 0.56)),
    onParamChange(p) {
      lodStep = Math.round(Number(p.lodStep ?? 0));
      moss.onParamChange?.(p);
      syncProps();
    },
    update(dt, simTime, rawDt) {
      moss.update?.(dt, simTime, rawDt);
      if (lodStep === 0) syncProps();
    },
    forShadow(on) {
      for (const fn of subShadows) fn(on);
      grass.root.visible = !on;
    },
    dispose() {
      for (const d of subDisposables) d();
    },
  };
}

/** Build the sculpted rock.ts boulder with adjustable smoothness & moss coverage. */
function buildSculptedRockSpecimen(ctx: BuildContext): BuiltSpecimen {
  const smoothLevels = Number(ctx.params.smooth ?? 2);
  const mossCoverage = Number(ctx.params.moss ?? 0.65);
  const fronds = ctx.params.fronds !== false;
  // Direct call to buildPreviewBoulder using rock.ts's buildRock under the hood
  void buildRock;
  const built = buildPreviewBoulder(ctx.hooks, {
    seed: ctx.seed,
    size: 0.72,
    fronds,
    mossCoverage,
    linearLevels: 3,
    smoothLevels,
  });
  const dressLod = makeMossDressLod(built.group, null, [PREVIEW_SHELLS, 5, 1], [1, 0.3, 0]);
  let lodStep = Math.round(Number(ctx.params.lodStep ?? 0));
  const syncLod = () => {
    dressLod.apply(resolveLodStep(lodStep, ctx.camera.position.length(), 2.4, 5.0));
  };
  syncLod();
  return {
    root: built.group,
    bounds: new THREE.Box3(new THREE.Vector3(-0.85, 0, -0.85), new THREE.Vector3(0.85, 1.15, 0.85)),
    onParamChange(p) {
      lodStep = Math.round(Number(p.lodStep ?? 0));
      syncLod();
    },
    update() {
      if (lodStep === 0) syncLod();
    },
    forShadow: dressLod.forShadow,
    dispose: built.dispose,
  };
}

/** Build a seamless procedural furrowed spruce-bark CanvasTexture for synchronized climbing inspection. */
function makeBarkPreviewTexture(): THREE.CanvasTexture {
  const w = 256, h = 256;
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d')!;
  g.fillStyle = '#4c3a2b';
  g.fillRect(0, 0, w, h);
  const r = mulberry32(9137);
  // Vertical furrowed bark plates & ridges (seamless wrap in X and Y)
  for (let i = 0; i < 240; i++) {
    const x = r() * w, y = r() * h;
    const rw = 4 + r() * 14, rh = 22 + r() * 68;
    const tone = r();
    g.fillStyle = tone < 0.35 ? 'rgba(32, 23, 16, 0.55)' : tone < 0.72 ? 'rgba(96, 74, 54, 0.42)' : 'rgba(128, 102, 74, 0.32)';
    for (const oy of [-h, 0, h]) {
      for (const ox of [-w, 0, w]) {
        if (x + ox + rw < 0 || x + ox > w || y + oy + rh < 0 || y + oy > h) continue;
        g.fillRect(x + ox, y + oy, rw, rh);
      }
    }
  }
  // Horizontal bark crevices & subtle lichen flecks so vertical bark travel & paw lock read unmistakably
  for (let i = 0; i < 95; i++) {
    const x = r() * w, y = r() * h;
    const lw = 8 + r() * 24, lh = 1.5 + r() * 2.5;
    g.fillStyle = r() < 0.35 ? 'rgba(154, 166, 134, 0.34)' : 'rgba(24, 17, 12, 0.55)';
    g.fillRect(x, y, lw, lh);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.repeat.set(2, 2); // 1 full V repeat = BARK_TILE_H metres vertically
  tex.needsUpdate = true;
  return tex;
}

/** Build the Eurasian Red Squirrel with live animated poses, morph-target climb & spore-dusted toggle. */
function buildSquirrelSpecimen(ctx: BuildContext): BuiltSpecimen {
  const root = new THREE.Group();
  const geo = squirrelGeometry();
  const { mesh, mat, bones, morphW } = makeSquirrelMesh(geo, ctx.share, ctx.seed * 0.37 + 2.1);
  root.add(mesh);

  // Textured vertical spruce-bark trunk shown in Climb / Perch mode (scrolls 1:1 with climb stride!)
  const POST_R = 0.115;
  const POST_H = 1.0;
  const BARK_TILE_H = POST_H / 2; // matches barkTex.repeat.y = 2
  const barkTex = makeBarkPreviewTexture();
  const postGeo = new THREE.CylinderGeometry(POST_R, POST_R * 1.04, POST_H, 32, 1, false);
  const postMat = new THREE.MeshStandardMaterial({ map: barkTex, roughness: 0.94, metalness: 0.02 });
  const post = new THREE.Mesh(postGeo, postMat);
  post.position.set(0, 0.24, -POST_R - 0.002);
  post.visible = false;
  root.add(post);

  // Fill light only for the bark post standard material (squirrel itself uses custom mossLighting)
  const postLight = new THREE.DirectionalLight(0xffe6c2, 1.9);
  postLight.position.set(1, 2, 2);
  const postAmb = new THREE.AmbientLight(0x8c96a8, 1.15);
  root.add(postLight, postAmb);

  // Subtle ground track ring shown when Half-Bound Gallop runs in a circle so stride & speed read clearly
  const CIRCLE_R = 0.54;
  const trackGeo = new THREE.RingGeometry(CIRCLE_R - 0.004, CIRCLE_R + 0.004, 72);
  trackGeo.rotateX(-Math.PI * 0.5);
  const trackMat = new THREE.MeshBasicMaterial({ color: 0xe8dcc2, transparent: true, opacity: 0.22, depthWrite: false });
  const track = new THREE.Mesh(trackGeo, trackMat);
  track.position.y = 0.003;
  track.visible = false;
  root.add(track);

  let mode: AnimMode = (ctx.params.pose as AnimMode) || 'sit';
  let runCircle = Boolean(ctx.params.circle ?? true);
  let sporedOn = Boolean(ctx.params.spored ?? false);
  let spored = sporedOn ? 1 : 0;
  let sporeGrow = sporedOn ? 1 : 0;
  let hop = 0;
  let climbCycle = 0;
  let circleAngle = 0;
  let headYaw = 0, headTarget = 0, headPitch = 0, headPitchTarget = 0, headTimer = 0.5;
  const climbOut: ClimbEvalOut = { weights: morphW, strideU: 0, velNorm: 1, accelNorm: 0 };
  const rand = mulberry32(ctx.seed + 71);

  const applyPoseMeta = () => {
    const onTrunk = mode === 'climb' || mode === 'perch';
    post.visible = onTrunk;
    postLight.visible = onTrunk;
    postAmb.visible = onTrunk;
    track.visible = mode === 'bound' && runCircle;
  };
  applyPoseMeta();

  const updatePose = (dt: number, simTime: number) => {
    const strideVar = 1 + 0.06 * Math.sin(simTime * 0.8 + ctx.seed);
    if (mode === 'bound') hop += dt * 16.5 * strideVar; // ~0.38s/bound (~2.6 Hz): crisp, readable 6-phase wave!
    else if (mode === 'climb') climbCycle += (dt / 0.52) * strideVar; // ~0.52s per vertical morph-target bound!

    if (sporedOn) {
      spored = Math.min(1, spored + dt * 3.5);
      sporeGrow = Math.min(1, sporeGrow + dt * 1.4);
    } else {
      spored = Math.max(0, spored - dt * 4.0);
      sporeGrow = Math.max(0, sporeGrow - dt * 3.0);
    }

    headTimer -= dt;
    if (headTimer <= 0) {
      if (mode === 'sit') {
        headTarget = (rand() - 0.5) * 0.95;
        headPitchTarget = (rand() - 0.45) * 0.28;
        headTimer = 0.45 + rand() * 1.1;
      } else if (mode === 'alert' || mode === 'perch') {
        headTarget = (rand() - 0.5) * 0.85;
        headPitchTarget = 0.05;
        headTimer = 0.55 + rand() * 0.8;
      } else {
        headTarget = 0;
        headPitchTarget = 0;
        headTimer = 0.3;
      }
    }
    const hEase = 1 - Math.exp(-Math.max(dt, 0.001) * 24);
    headYaw += (headTarget - headYaw) * hEase;
    headPitch += (headPitchTarget - headPitch) * hEase;

    if (mode === 'climb') {
      // Pure morph-target vertical climbing (zero skeletal bone matrices!)
      evalClimbMorphs(climbOut, climbCycle, ctx.seed);
      mat.uniforms.uMorphMix.value = 1.0;
      mat.uniforms.uTrunkR.value = POST_R;
      mat.uniforms.uClimbAccel.value = climbOut.accelNorm;
      // Scroll bark texture downward at exact 1:1 synchronized root climb velocity so gripping paws stay glued to bark!
      const dy = (CLIMB_STRIDE / 0.52) * climbOut.velNorm * strideVar * dt;
      barkTex.offset.y = (barkTex.offset.y + dy / BARK_TILE_H) % 1;
      // Subtle root spring bounce inside the camera frame while bark scrolls past
      const bobY = (climbOut.velNorm - 1.0) * 0.007;
      mesh.position.set(0, 0.20 + bobY, 0.004);
      mesh.rotation.order = 'YXZ';
      mesh.rotation.set(-Math.PI * 0.5, Math.PI, 0);
    } else {
      mat.uniforms.uMorphMix.value = 0.0;
      mat.uniforms.uTrunkR.value = 0.0;
      mat.uniforms.uClimbAccel.value = 0.0;
      evalBones(bones, {
        mode,
        phase: hop,
        time: simTime,
        headYaw: mode === 'bound' && runCircle ? -0.18 : headYaw,
        headPitch,
        headRoll: headYaw * 0.2,
        tailFlick: mode === 'alert' ? 1.1 : mode === 'perch' ? 0.7 : 0.35,
        spored,
        seed: ctx.seed * 0.37 + 2.1,
      });

      if (mode === 'perch') {
        mesh.position.set(0, 0.22, 0.008);
        mesh.rotation.order = 'YXZ';
        mesh.rotation.set(Math.PI * 0.5, 0, 0);
      } else if (mode === 'bound') {
        const surge = boundSpeedSurge(hop);
        const lift = Math.max(0, boundElevation(hop) - 0.20) * 0.032;
        if (runCircle) {
          const speed = 1.65 * surge;
          circleAngle += (speed / CIRCLE_R) * dt;
          mesh.position.set(Math.cos(circleAngle) * CIRCLE_R, lift, Math.sin(circleAngle) * CIRCLE_R);
          mesh.rotation.order = 'YXZ';
          mesh.rotation.set(0, -circleAngle, 0.14);
        } else {
          mesh.position.set(0, lift, 0);
          mesh.rotation.set(0, 0, 0);
        }
      } else {
        mesh.position.set(0, 0, 0);
        mesh.rotation.set(0, 0, 0);
      }
    }
    mat.uniforms.uSpored.value = spored;
    mat.uniforms.uGrow.value = sporeGrow;
    postLight.position.copy(ctx.lightDir).multiplyScalar(3);
  };

  let lodStep = Math.round(Number(ctx.params.lodStep ?? 0));
  let activeShells = 24;
  const syncLod = () => {
    const lod = resolveLodStep(lodStep, ctx.camera.position.distanceTo(mesh.position), 3.6, 6.5);
    activeShells = lod === 0 ? 24 : lod === 1 ? 10 : 3;
    mesh.count = activeShells;
  };

  // Initialize bind pose & fur-shell LOD immediately for frame 0
  updatePose(0, 0);
  syncLod();

  return {
    root,
    bounds: new THREE.Box3(
      new THREE.Vector3(mode === 'bound' && runCircle ? -0.62 : -0.18, 0, mode === 'bound' && runCircle ? -0.62 : -0.24),
      new THREE.Vector3(mode === 'bound' && runCircle ? 0.62 : 0.18, 0.34, mode === 'bound' && runCircle ? 0.62 : 0.20),
    ),
    onParamChange(p) {
      mode = (p.pose as AnimMode) || 'sit';
      runCircle = Boolean(p.circle ?? true);
      const nextSpore = Boolean(p.spored ?? false);
      if (nextSpore && !sporedOn) { spored = 1; sporeGrow = 0.08; }
      sporedOn = nextSpore;
      lodStep = Math.round(Number(p.lodStep ?? 0));
      applyPoseMeta();
      updatePose(0, Number(mat.uniforms.uTime?.value ?? 0));
      syncLod();
    },
    update(dt, simTime) {
      updatePose(dt, simTime);
      if (lodStep === 0) syncLod();
    },
    forShadow(on) {
      mesh.count = on ? 1 : activeShells;
      track.visible = !on && mode === 'bound' && runCircle;
    },
    hidePlinth() {
      return mode === 'climb' || mode === 'perch';
    },
    dispose() {
      (geo.userData.climbAtlas as ClimbMorphAtlas | undefined)?.texture.dispose();
      geo.dispose();
      mat.dispose();
      mesh.dispose();
      postGeo.dispose();
      postMat.dispose();
      barkTex.dispose();
      trackGeo.dispose();
      trackMat.dispose();
    },
  };
}

/** Build the Carpenter / Wood Ant specimen (ants.ts) with live 3-tier LODs & tripod leg gait animation. */
function buildAntSpecimen(ctx: BuildContext): BuiltSpecimen {
  const formation = String(ctx.params.formation ?? 'single');
  let walking = ctx.params.walking !== false;
  let lodStep = Math.round(Number(ctx.params.lodStep ?? 0));
  const count = formation === 'trail' ? 5 : 1;
  const built = buildPreviewAnts(ctx.share, count);
  const phases = built.phase.array as Float32Array;
  const walks = built.walk.array as Float32Array;

  const setWalk = () => {
    for (let i = 0; i < built.count; i++) walks[i] = walking ? 1 : 0;
    built.walk.needsUpdate = true;
  };
  const syncLod = () => {
    built.setLod(resolveLodStep(lodStep, ctx.camera.position.length(), 0.65, 1.8));
  };
  setWalk();
  syncLod();

  const bounds = formation === 'trail'
    ? new THREE.Box3(new THREE.Vector3(-0.012, 0, -0.032), new THREE.Vector3(0.012, 0.008, 0.032))
    : new THREE.Box3(new THREE.Vector3(-0.005, 0, -0.006), new THREE.Vector3(0.005, 0.006, 0.0075));

  return {
    root: built.mesh,
    bounds,
    onParamChange(p) {
      walking = p.walking !== false;
      lodStep = Math.round(Number(p.lodStep ?? 0));
      setWalk();
      syncLod();
    },
    update(dt) {
      if (lodStep === 0) syncLod();
      if (!walking || dt <= 0) return;
      for (let i = 0; i < built.count; i++) {
        phases[i] += dt * (22 + (i % 3) * 3.5);
      }
      built.phase.needsUpdate = true;
    },
    dispose: built.dispose,
  };
}

// ---------------------------------------------------------------------------
// Complete Categorized Asset Catalog
// ---------------------------------------------------------------------------

const MUSHROOM_CONTROLS: ControlDef[] = [
  LOD_STEP_CONTROL,
  {
    kind: 'select', key: 'layout', label: 'Arrangement', default: 'cluster', rebuild: true,
    options: [
      { value: 'cluster', label: 'Cluster' },
      { value: 'single', label: 'Single Specimen' },
    ],
  },
  { kind: 'range', key: 'growth', label: 'Growth / Age', min: 0.05, max: 1, step: 0.01, default: 1 },
  { kind: 'range', key: 'rot', label: 'Wither / Rot', min: 0, max: 0.95, step: 0.01, default: 0 },
  { kind: 'toggle', key: 'timelapse', label: 'Timelapse Regrow', default: false },
];

const mushroomAssets: AssetDefinition[] = SPECIES.map((sp) => ({
  id: `mushroom-${sp.kind}`,
  name: sp.en,
  subtitle: `${sp.sv} · ${sp.latin}`,
  category: 'Mushrooms',
  sourceFile: sp.kind === 'agaric' || sp.kind === 'porcini' ? 'fungi.ts · models.ts' : 'fungi.ts',
  defaultSeed: sp.seed,
  controls: MUSHROOM_CONTROLS,
  build: (ctx) => buildMushroomSpecimen(sp.kind, sp.scale, ctx),
}));

const TREE_CONTROLS: ControlDef[] = [
  { kind: 'range', key: 'heightScale', label: 'Height Scale', min: 0.5, max: 1.4, step: 0.05, default: 0.85, rebuild: true },
  { kind: 'toggle', key: 'showCrown', label: 'Show Crown Foliage', default: true, rebuild: true },
];

const CONIFER_TREE_CONTROLS: ControlDef[] = [
  LOD_STEP_CONTROL,
  ...TREE_CONTROLS,
];

const treeAssets: AssetDefinition[] = [
  {
    id: 'tree-spruce',
    name: 'Norway Spruce',
    subtitle: 'Picea abies · 3-tier LOD whorled crown',
    category: 'Trees',
    sourceFile: 'trees.ts · foliage.ts',
    defaultSeed: 14,
    defaultPreset: 'front',
    controls: CONIFER_TREE_CONTROLS,
    build: (ctx) => buildProceduralTree('spruce', ctx),
  },
  {
    id: 'tree-pine',
    name: 'Scots Pine',
    subtitle: 'Pinus sylvestris · 3-tier LOD curving trunk & domed cushions',
    category: 'Trees',
    sourceFile: 'pine.ts',
    defaultSeed: 27,
    defaultPreset: 'front',
    controls: [
      LOD_STEP_CONTROL,
      { kind: 'range', key: 'scale', label: 'Scale', min: 0.6, max: 1.5, step: 0.05, default: 1.0, rebuild: true },
    ],
    build: buildPineSpecimen,
  },
  {
    id: 'tree-birch',
    name: 'Silver Birch',
    subtitle: 'Betula pendula · 3-tier LOD weeping crown',
    category: 'Trees',
    sourceFile: 'trees.ts · foliage.ts',
    defaultSeed: 19,
    defaultPreset: 'front',
    controls: CONIFER_TREE_CONTROLS,
    build: (ctx) => buildProceduralTree('birch', ctx),
  },
  {
    id: 'tree-oak',
    name: 'Ancient Oak',
    subtitle: 'Quercus robur · 3-tier LOD gnarled oak',
    category: 'Trees',
    sourceFile: 'oak.ts',
    defaultSeed: 7,
    defaultPreset: 'front',
    controls: [
      LOD_STEP_CONTROL,
      { kind: 'range', key: 'scale', label: 'Scale', min: 0.5, max: 1.6, step: 0.05, default: 1.0, rebuild: true },
    ],
    build: buildOakSpecimen,
  },
];

const greenAssets: AssetDefinition[] = [
  {
    id: 'green-fern',
    name: 'Wood Fern',
    subtitle: 'Athyrium filix-femina · 3-tier LOD fronds & dew',
    category: 'Greens',
    sourceFile: 'ferns.ts · dew.ts',
    defaultSeed: 17,
    controls: [
      LOD_STEP_CONTROL,
      {
        kind: 'select', key: 'stand', label: 'Stand', default: 'single', rebuild: true,
        options: [
          { value: 'single', label: 'Single Crown' },
          { value: 'cluster', label: 'Fern Stand (3)' },
        ],
      },
      {
        kind: 'select', key: 'stage', label: 'Autumn Stage', default: 'auto', rebuild: true,
        options: [
          { value: 'auto', label: 'Natural Mix' },
          { value: '0.08', label: 'Fresh Green' },
          { value: '0.45', label: 'Golden' },
          { value: '0.78', label: 'Autumn Rust' },
        ],
      },
      { kind: 'toggle', key: 'dew', label: 'Dew Drops', default: true, rebuild: true },
    ],
    build(ctx) {
      const stageRaw = String(ctx.params.stage ?? 'auto');
      const stage = stageRaw === 'auto' ? null : Number(stageRaw);
      const count = ctx.params.stand === 'cluster' ? 3 : 1;
      const showDew = ctx.params.dew !== false;
      const root = new THREE.Group();
      const built = ([0, 1, 2] as const).map((lod) => {
        const b = buildPreviewFern(ctx.share, ctx.dewMaterial, {
          seed: ctx.seed,
          size: 1.25,
          lod,
          stage,
          count,
          showDew,
        });
        root.add(b.group);
        return b;
      });

      let lodStep = Math.round(Number(ctx.params.lodStep ?? 0));
      const syncLod = () => {
        const active = resolveLodStep(lodStep, ctx.camera.position.length(), 4.8, 9.5);
        built[0].group.visible = active === 0;
        built[1].group.visible = active === 1;
        built[2].group.visible = active === 2;
      };
      syncLod();

      const r = count > 1 ? 1.45 : 1.15;
      return {
        root,
        bounds: new THREE.Box3(new THREE.Vector3(-r, 0, -r), new THREE.Vector3(r, 0.85, r)),
        onParamChange(p) {
          lodStep = Math.round(Number(p.lodStep ?? 0));
          syncLod();
        },
        update() {
          if (lodStep === 0) syncLod();
        },
        dispose() {
          for (const b of built) b.dispose();
        },
      };
    },
  },
  {
    id: 'green-moss',
    name: 'Moss Patch / Turf',
    subtitle: 'Shell undercoat + instanced fronds + dew',
    category: 'Greens',
    sourceFile: 'shaders.ts · world.ts · fronds.ts',
    defaultSeed: 12,
    controls: [
      LOD_STEP_CONTROL,
      {
        kind: 'select', key: 'species', label: 'Moss Species', default: 'mix', rebuild: true,
        options: [
          { value: 'mix', label: 'Woodland Mix' },
          { value: 'feather', label: 'Feather Moss' },
          { value: 'star', label: 'Star Haircap' },
          { value: 'lichen', label: 'Reindeer Lichen' },
          { value: 'cushion', label: 'Pincushion Dome' },
          { value: 'coral', label: 'Green Coral' },
        ],
      },
      { kind: 'toggle', key: 'fronds', label: 'Instanced Fronds', default: true, rebuild: true },
      { kind: 'toggle', key: 'dew', label: 'Dew Drops', default: true, rebuild: true },
    ],
    build: (ctx) => buildMossPatchSpecimen(ctx),
  },
  {
    id: 'green-grass',
    name: 'Woodland Grass',
    subtitle: 'Deschampsia flexuosa · 3-tier LOD hair-grass & sedge',
    category: 'Greens',
    sourceFile: 'floor.ts',
    defaultSeed: 21,
    controls: [
      LOD_STEP_CONTROL,
      {
        kind: 'select', key: 'tone', label: 'Autumn Tone', default: '0', rebuild: true,
        options: [
          { value: '0', label: 'Natural Mix' },
          { value: '1', label: 'Woodland Green' },
          { value: '2', label: 'Straw Gold' },
          { value: '3', label: 'Autumn Russet' },
        ],
      },
      { kind: 'range', key: 'count', label: 'Blades', min: 16, max: 96, step: 4, default: 48, rebuild: true },
    ],
    build: (ctx) => buildFloorLodSpecimen(
      'GRASS',
      ctx,
      { variant: Number(ctx.params.tone ?? 0), count: Number(ctx.params.count ?? 48) },
      new THREE.Box3(new THREE.Vector3(-0.22, 0, -0.22), new THREE.Vector3(0.22, 0.28, 0.22)),
    ),
  },
  {
    id: 'green-flowers',
    name: 'Meadow Flowers',
    subtitle: 'Starflower, wood violet, tormentil & twinflower · 3-tier LOD',
    category: 'Greens',
    sourceFile: 'floor.ts',
    defaultSeed: 31,
    controls: [
      LOD_STEP_CONTROL,
      {
        kind: 'select', key: 'variant', label: 'Species', default: '0', rebuild: true,
        options: [
          { value: '0', label: 'All 4 Species' },
          { value: '1', label: 'Starflower (White)' },
          { value: '2', label: 'Wood Violet (Blue)' },
          { value: '3', label: 'Tormentil (Yellow)' },
          { value: '4', label: 'Twinflower (Pink)' },
        ],
      },
      { kind: 'range', key: 'count', label: 'Blossoms', min: 4, max: 28, step: 2, default: 14, rebuild: true },
    ],
    build: (ctx) => buildFloorLodSpecimen(
      'FLOWER',
      ctx,
      { variant: Number(ctx.params.variant ?? 0), count: Number(ctx.params.count ?? 14) },
      new THREE.Box3(new THREE.Vector3(-0.24, 0, -0.24), new THREE.Vector3(0.24, 0.22, 0.24)),
    ),
  },
  {
    id: 'green-sorrel',
    name: 'Wood Sorrel',
    subtitle: 'Oxalis acetosella · 3-tier LOD heart leaflets',
    category: 'Greens',
    sourceFile: 'floor.ts',
    defaultSeed: 13,
    controls: [
      LOD_STEP_CONTROL,
      { kind: 'range', key: 'count', label: 'Stems', min: 8, max: 52, step: 2, default: 30, rebuild: true },
    ],
    build: (ctx) => buildFloorLodSpecimen(
      'SORREL',
      ctx,
      { count: Number(ctx.params.count ?? 30) },
      new THREE.Box3(new THREE.Vector3(-0.24, 0, -0.24), new THREE.Vector3(0.24, 0.16, 0.24)),
    ),
  },
  {
    id: 'green-cups',
    name: 'Lichen Cups',
    subtitle: 'Cladonia fimbriata & British soldier · 3-tier LOD',
    category: 'Greens',
    sourceFile: 'floor.ts',
    defaultSeed: 29,
    controls: [
      LOD_STEP_CONTROL,
      {
        kind: 'select', key: 'variant', label: 'Tip Style', default: '0', rebuild: true,
        options: [
          { value: '0', label: 'Mixed Patch' },
          { value: '1', label: 'Pixie Cup (Green)' },
          { value: '2', label: 'British Soldier (Red)' },
        ],
      },
      { kind: 'range', key: 'count', label: 'Goblets', min: 6, max: 32, step: 2, default: 18, rebuild: true },
    ],
    build: (ctx) => buildFloorLodSpecimen(
      'CUP',
      ctx,
      { variant: Number(ctx.params.variant ?? 0), count: Number(ctx.params.count ?? 18) },
      new THREE.Box3(new THREE.Vector3(-0.12, 0, -0.12), new THREE.Vector3(0.12, 0.075, 0.12)),
    ),
  },
  {
    id: 'green-cushion',
    name: 'Moss Cushions',
    subtitle: 'Cladonia rangiferina · 3-tier LOD reindeer lichen',
    category: 'Greens',
    sourceFile: 'floor.ts',
    defaultSeed: 41,
    controls: [
      LOD_STEP_CONTROL,
      { kind: 'range', key: 'count', label: 'Cushions', min: 1, max: 6, step: 1, default: 3, rebuild: true },
    ],
    build: (ctx) => buildFloorLodSpecimen(
      'CUSHION',
      ctx,
      { count: Number(ctx.params.count ?? 3) },
      new THREE.Box3(new THREE.Vector3(-0.24, 0, -0.24), new THREE.Vector3(0.24, 0.14, 0.24)),
    ),
  },
  {
    id: 'green-leaves',
    name: 'Fallen Autumn Leaves',
    subtitle: 'Curled birch leaves · 3-tier LOD yellow, amber & umber',
    category: 'Greens',
    sourceFile: 'floor.ts',
    defaultSeed: 16,
    controls: [
      LOD_STEP_CONTROL,
      { kind: 'range', key: 'count', label: 'Leaves', min: 4, max: 40, step: 2, default: 18, rebuild: true },
    ],
    build: (ctx) => buildFloorLodSpecimen(
      'LEAF',
      ctx,
      { count: Number(ctx.params.count ?? 18) },
      new THREE.Box3(new THREE.Vector3(-0.24, 0, -0.24), new THREE.Vector3(0.24, 0.09, 0.24)),
    ),
  },
  {
    id: 'green-litter',
    name: 'Forest Floor Litter',
    subtitle: 'Moss humus, leaves, stones, sorrel, cups & fungi',
    category: 'Greens',
    sourceFile: 'props.ts · floor.ts · world.ts',
    defaultSeed: 5,
    controls: [LOD_STEP_CONTROL],
    build: buildFloorLitterDiorama,
  },
];

const rockAssets: AssetDefinition[] = [
  {
    id: 'rock-boulder',
    name: 'Mossy Woodland Boulder',
    subtitle: 'Subdivided hull + shell moss & fronds',
    category: 'Rocks',
    sourceFile: 'boulders.ts · rock.ts',
    defaultSeed: 23,
    controls: [
      LOD_STEP_CONTROL,
      { kind: 'range', key: 'moss', label: 'Moss Coverage', min: 0, max: 1, step: 0.05, default: 1.0, rebuild: true },
      { kind: 'toggle', key: 'fronds', label: 'Moss Fronds', default: true, rebuild: true },
    ],
    build(ctx) {
      const built = buildPreviewBoulder(ctx.hooks, {
        seed: ctx.seed,
        size: 0.85,
        fronds: ctx.params.fronds !== false,
        mossCoverage: Number(ctx.params.moss ?? 1.0),
      });
      const dressLod = makeMossDressLod(built.group, null, [PREVIEW_SHELLS, 5, 1], [1, 0.3, 0]);
      let lodStep = Math.round(Number(ctx.params.lodStep ?? 0));
      const syncLod = () => {
        dressLod.apply(resolveLodStep(lodStep, ctx.camera.position.length(), 2.4, 5.0));
      };
      syncLod();
      return {
        root: built.group,
        bounds: new THREE.Box3(new THREE.Vector3(-1.05, 0, -1.05), new THREE.Vector3(1.05, 1.35, 1.05)),
        onParamChange(p) {
          lodStep = Math.round(Number(p.lodStep ?? 0));
          syncLod();
        },
        update() {
          if (lodStep === 0) syncLod();
        },
        forShadow: dressLod.forShadow,
        dispose: built.dispose,
      };
    },
  },
  {
    id: 'rock-sculpted',
    name: 'Sculpted Moss Rock',
    subtitle: 'Day 05 faceted stone · cavity AO & domes',
    category: 'Rocks',
    sourceFile: 'rock.ts · shaders.ts',
    defaultSeed: 7,
    controls: [
      LOD_STEP_CONTROL,
      { kind: 'range', key: 'moss', label: 'Moss Coverage', min: 0, max: 1, step: 0.05, default: 0.65, rebuild: true },
      { kind: 'range', key: 'smooth', label: 'Edge Rounding', min: 0, max: 2, step: 1, default: 2, rebuild: true },
      { kind: 'toggle', key: 'fronds', label: 'Moss Fronds', default: true, rebuild: true },
    ],
    build: buildSculptedRockSpecimen,
  },
  {
    id: 'rock-stone',
    name: 'Woodland Floor Stone',
    subtitle: 'Lumpy granite · 3-tier LOD with crust lichen & moss cap',
    category: 'Rocks',
    sourceFile: 'floor.ts',
    defaultSeed: 43,
    controls: [
      LOD_STEP_CONTROL,
      { kind: 'range', key: 'count', label: 'Stones', min: 1, max: 5, step: 1, default: 1, rebuild: true },
    ],
    build(ctx) {
      const n = Number(ctx.params.count ?? 1);
      const r = n > 1 ? 0.28 : 0.16;
      return buildFloorLodSpecimen(
        'STONE',
        ctx,
        { count: n },
        new THREE.Box3(new THREE.Vector3(-r, 0, -r), new THREE.Vector3(r, 0.16, r)),
      );
    },
  },
];

const animalAssets: AssetDefinition[] = [
  {
    id: 'animal-squirrel',
    name: 'Eurasian Red Squirrel',
    subtitle: 'Sciurus vulgaris · 14-bone rig + 3-tier fur shells',
    category: 'Animals',
    sourceFile: 'squirrels.ts',
    defaultSeed: 2,
    controls: [
      LOD_STEP_CONTROL,
      {
        kind: 'select', key: 'pose', label: 'Pose / Gait', default: 'sit',
        options: [
          { value: 'sit', label: 'Sit / Idle' },
          { value: 'alert', label: 'Alert Watch' },
          { value: 'bound', label: 'Half-Bound Gallop' },
          { value: 'climb', label: 'Bark Scramble' },
          { value: 'perch', label: 'Head-Down Perch' },
        ],
      },
      { kind: 'toggle', key: 'circle', label: 'Run in Circle', default: true },
      { kind: 'toggle', key: 'spored', label: 'Spore-Dusted', default: false },
    ],
    build: buildSquirrelSpecimen,
  },
  {
    id: 'animal-ant',
    name: 'Wood Ant',
    subtitle: 'Camponotus herculeanus · 3-tier LOD glossy chitin',
    category: 'Animals',
    sourceFile: 'ants.ts',
    defaultSeed: 1,
    controls: [
      LOD_STEP_CONTROL,
      {
        kind: 'select', key: 'formation', label: 'Formation', default: 'single', rebuild: true,
        options: [
          { value: 'single', label: 'Single Hero' },
          { value: 'trail', label: 'Marching Trail (5)' },
        ],
      },
      { kind: 'toggle', key: 'walking', label: 'Tripod Gait', default: true },
    ],
    build: buildAntSpecimen,
  },
];

export const ASSETS: AssetDefinition[] = [
  ...mushroomAssets,
  ...treeAssets,
  ...greenAssets,
  ...rockAssets,
  ...animalAssets,
];

export const ASSET_MAP = new Map<string, AssetDefinition>(ASSETS.map((a) => [a.id, a]));
