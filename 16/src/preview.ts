// Day 16 — Live Vite-HMR 3D Asset Preview Editor.
// IMPORTANT HMR DESIGN: This entry module ONLY imports Three.js/OrbitControls, preview.css,
// and `./previewAssets`. Every Day 16 generator & shader lives behind `./previewAssets` so Vite
// hot-replaces `./previewAssets` in-place whenever ANY shader or generator file is saved —
// keeping camera, lighting, seed, animation state, and UI completely intact with zero reload.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import './preview.css';
import * as initialAssets from './previewAssets';
import type {
  AssetCategory,
  AssetDefinition,
  BackdropMode,
  BuiltSpecimen,
  StudioMaterials,
} from './previewAssets';

type AssetsModule = typeof initialAssets;
type CameraPreset = 'threeQuarter' | 'below' | 'front' | 'top' | 'fit';

interface EditorState {
  selectedId: string;
  search: string;
  collapsed: Record<string, boolean>;
  seeds: Record<string, number>;
  assetParams: Record<string, Record<string, string | number | boolean>>;
  backdrop: BackdropMode;
  sunAzimuth: number;
  sunElevation: number;
  exposure: number;
  rim: number;
  shadows: boolean;
  plinth: boolean;
  dapple: boolean;
  wireframe: boolean;
  turntable: boolean;
  playing: boolean;
  speed: number;
  activePreset: CameraPreset;
  cameraPos?: [number, number, number];
  cameraTarget?: [number, number, number];
}

// Friendly short aliases for `?item=fern`, `?item=squirrel`, `?item=agaric`, etc.
function resolveItemId(mod: AssetsModule, raw: string | null): string {
  if (!raw) return mod.ASSETS[0].id;
  const q = raw.trim().toLowerCase();
  if (mod.ASSET_MAP.has(q)) return q;
  for (const prefix of ['green-', 'mushroom-', 'tree-', 'rock-', 'animal-']) {
    if (mod.ASSET_MAP.has(prefix + q)) return prefix + q;
  }
  const byName = mod.ASSETS.find(
    (a) => a.name.toLowerCase().includes(q) || a.id.toLowerCase().includes(q),
  );
  return byName ? byName.id : mod.ASSETS[0].id;
}

const hotData = import.meta.hot?.data as { state?: EditorState } | undefined;
let assetsMod: AssetsModule = initialAssets;

const urlParams = new URLSearchParams(location.search);
const initialItem = resolveItemId(assetsMod, urlParams.get('item'));

const state: EditorState = hotData?.state ?? {
  selectedId: initialItem,
  search: '',
  collapsed: {},
  seeds: {},
  assetParams: {},
  backdrop: 'forest',
  sunAzimuth: 27,
  sunElevation: 38,
  exposure: 1.45,
  rim: 2.1,
  shadows: true,
  plinth: true,
  dapple: false,
  wireframe: false,
  turntable: false,
  playing: true,
  speed: 1.0,
  activePreset: 'threeQuarter',
};

// ---- DOM elements ----
const canvas = document.querySelector<HTMLCanvasElement>('#canvas')!;
const searchInput = document.querySelector<HTMLInputElement>('#search')!;
const assetListEl = document.querySelector<HTMLElement>('#asset-list')!;
const specNameEl = document.querySelector<HTMLElement>('#spec-name')!;
const specSourceEl = document.querySelector<HTMLElement>('#spec-source')!;
const specSubtitleEl = document.querySelector<HTMLElement>('#spec-subtitle')!;
const hmrToastEl = document.querySelector<HTMLElement>('#hmr-toast')!;
const hmrStatusEl = document.querySelector<HTMLElement>('#hmr-status')!;
const seedInput = document.querySelector<HTMLInputElement>('#seed-input')!;
const rerollBtn = document.querySelector<HTMLButtonElement>('#reroll-btn')!;
const speedInput = document.querySelector<HTMLInputElement>('#ctrl-speed')!;
const speedOut = document.querySelector<HTMLOutputElement>('#val-speed')!;
const playBtn = document.querySelector<HTMLButtonElement>('#play-btn')!;
const assetControlsEl = document.querySelector<HTMLElement>('#asset-controls')!;
const backdropSelect = document.querySelector<HTMLSelectElement>('#ctrl-backdrop')!;
const azInput = document.querySelector<HTMLInputElement>('#ctrl-az')!;
const azOut = document.querySelector<HTMLOutputElement>('#val-az')!;
const elInput = document.querySelector<HTMLInputElement>('#ctrl-el')!;
const elOut = document.querySelector<HTMLOutputElement>('#val-el')!;
const expInput = document.querySelector<HTMLInputElement>('#ctrl-exp')!;
const expOut = document.querySelector<HTMLOutputElement>('#val-exp')!;
const rimInput = document.querySelector<HTMLInputElement>('#ctrl-rim')!;
const rimOut = document.querySelector<HTMLOutputElement>('#val-rim')!;
const shadowsInput = document.querySelector<HTMLInputElement>('#ctrl-shadows')!;
const plinthInput = document.querySelector<HTMLInputElement>('#ctrl-plinth')!;
const dappleInput = document.querySelector<HTMLInputElement>('#ctrl-dapple')!;
const wireframeInput = document.querySelector<HTMLInputElement>('#ctrl-wireframe')!;
const turntableInput = document.querySelector<HTMLInputElement>('#ctrl-turntable')!;
const camButtons = [...document.querySelectorAll<HTMLButtonElement>('.cam-bar button[data-cam]')];
const statTris = document.querySelector<HTMLElement>('#stat-tris')!;
const statCalls = document.querySelector<HTMLElement>('#stat-calls')!;
const statGeos = document.querySelector<HTMLElement>('#stat-geos')!;
const statTex = document.querySelector<HTMLElement>('#stat-tex')!;
const statFps = document.querySelector<HTMLElement>('#stat-fps')!;

// ---- Three.js Renderer, Scene, Camera, Controls ----
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setClearColor(0x100f0c, 1);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(36, 1, 0.002, 200);
const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.maxPolarAngle = Math.PI * 0.96; // allow orbiting freely below the horizon (worm's-eye underside view!)
controls.minPolarAngle = 0.04;

// ---- Shared Lighting Uniforms (matching main.ts's mossLighting contract) ----
const lightDir = new THREE.Vector3();
const whiteCanopyTex = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1, THREE.RGBAFormat);
whiteCanopyTex.needsUpdate = true;

const SHADOW_SIZE = 2048;
const shadowRT = new THREE.WebGLRenderTarget(SHADOW_SIZE, SHADOW_SIZE, {
  depthTexture: new THREE.DepthTexture(SHADOW_SIZE, SHADOW_SIZE, THREE.UnsignedIntType),
});
const lightCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.01, 40);

const sharedUniforms: Record<string, { value: unknown }> = {
  uCavityAO: { value: 1 },
  uLightDir: { value: lightDir },
  uLightDirC: { value: lightDir },
  uRimDir: { value: lightDir },
  uRim: { value: state.rim },
  uHemi: { value: 1 },
  uTone: { value: 2 }, // ACES Filmic, matching main.ts
  uExposure: { value: state.exposure },
  toneMappingExposure: { value: 1 },
  uShadowMap: { value: null },
  uShadowMatrix: { value: new THREE.Matrix4() },
  uShadowOn: { value: 0 },
  uDepthOnly: { value: 0 },
  uShadowFloor: { value: 0.24 },
  uTime: { value: 0 },
  uCanopyMap: { value: whiteCanopyTex },
  uCanopyBox: { value: new THREE.Vector3(-50, -50, 100) },
  // 3.0 with open=1.0 gives clean unspotted sunlight; 0.0 gives dappled woodland canopy flecks
  uCanopyAmt: { value: state.dapple ? 0.0 : 3.0 },
  // Keep invisible walker far away so floor grass/sorrel/flowers stand naturally upright at (0,0,0)
  uWalker: { value: new THREE.Vector4(999, 0, 999, 0) },
  uWalkDir: { value: new THREE.Vector2(0, -1) },
};

let studio: StudioMaterials = assetsMod.createStudioMaterials(sharedUniforms);

// Sky dome (follows camera so it never clips regardless of specimen scale)
const skyGeo = new THREE.SphereGeometry(1, 32, 20);
const skyMesh = new THREE.Mesh(skyGeo, studio.skyMat);
skyMesh.frustumCulled = false;
skyMesh.renderOrder = -10;
scene.add(skyMesh);

// Ground plinth disc (auto-scaled to specimen radius)
const plinthGeo = new THREE.PlaneGeometry(2, 2, 1, 1).rotateX(-Math.PI / 2);
const plinthMesh = new THREE.Mesh(plinthGeo, studio.plinthMat);
plinthMesh.position.y = -0.0005;
plinthMesh.receiveShadow = false;
scene.add(plinthMesh);

// Active specimen container (turntable rotates this group smoothly)
const specimenSlot = new THREE.Group();
scene.add(specimenSlot);

let activeDef: AssetDefinition = assetsMod.ASSET_MAP.get(state.selectedId) ?? assetsMod.ASSETS[0];
let activeSpecimen: BuiltSpecimen | null = null;
let currentBounds = new THREE.Box3(new THREE.Vector3(-0.2, 0, -0.2), new THREE.Vector3(0.2, 0.2, 0.2));
let shadowDirty = true;
let simTime = 0;

// ---- Helpers ----
function getSeed(def: AssetDefinition): number {
  if (state.seeds[def.id] === undefined) state.seeds[def.id] = def.defaultSeed;
  return state.seeds[def.id];
}

function getAssetParams(def: AssetDefinition): Record<string, string | number | boolean> {
  let bag = state.assetParams[def.id];
  if (!bag) {
    bag = {};
    state.assetParams[def.id] = bag;
  }
  for (const ctrl of def.controls) {
    if (bag[ctrl.key] === undefined) bag[ctrl.key] = ctrl.default;
  }
  return bag;
}

function updateLightDirection() {
  const az = THREE.MathUtils.degToRad(state.sunAzimuth);
  const el = THREE.MathUtils.degToRad(state.sunElevation);
  lightDir.set(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el)).normalize();
  shadowDirty = true;
}

function syncLightingUniforms() {
  sharedUniforms.uExposure.value = state.exposure;
  sharedUniforms.uRim.value = state.rim;
  sharedUniforms.uCanopyAmt.value = state.dapple ? 0.0 : 3.0;
  studio.setBackdrop(state.backdrop);
  updateLightDirection();
}

function applyWireframe() {
  if (!activeSpecimen) return;
  activeSpecimen.root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const m of mats) {
      if ('wireframe' in m) (m as THREE.MeshBasicMaterial).wireframe = state.wireframe;
    }
  });
}

function computeSpecimenBounds(): THREE.Box3 {
  if (activeSpecimen?.bounds) {
    return activeSpecimen.bounds.clone();
  }
  const box = new THREE.Box3().setFromObject(specimenSlot);
  if (box.isEmpty()) {
    box.set(new THREE.Vector3(-0.2, 0, -0.2), new THREE.Vector3(0.2, 0.2, 0.2));
  }
  return box;
}

function syncPlinthScale() {
  const size = currentBounds.getSize(new THREE.Vector3());
  const horiz = Math.max(size.x, size.z, size.y * 0.6, 0.01);
  const radius = Math.max(horiz * 1.35, 0.014);
  plinthMesh.scale.set(radius, 1, radius);
  plinthMesh.position.y = Math.min(currentBounds.min.y, 0) - radius * 0.002;
  studio.plinthMat.uniforms.uPlinthRadius.value = radius;
  const hiddenBySpecimen = activeSpecimen?.hidePlinth?.() ?? false;
  plinthMesh.visible = state.plinth && !hiddenBySpecimen;
}

function applyCameraPreset(preset: CameraPreset) {
  state.activePreset = preset === 'fit' ? 'threeQuarter' : preset;
  for (const b of camButtons) {
    b.classList.toggle('active', b.dataset.cam === state.activePreset);
  }
  const center = currentBounds.getCenter(new THREE.Vector3());
  const size = currentBounds.getSize(new THREE.Vector3());
  const radius = Math.max(size.length() * 0.5, 0.006);
  const fovRad = THREE.MathUtils.degToRad(camera.fov);
  const dist = (radius / Math.sin(fovRad * 0.5)) * 1.18;

  // Dynamic clip planes so both a 9 mm ant and a 26 m pine render cleanly with zero z-fighting!
  camera.near = Math.max(0.0004, dist * 0.004);
  camera.far = Math.max(80, dist * 16);
  camera.updateProjectionMatrix();
  controls.minDistance = Math.max(0.004, radius * 0.35);
  controls.maxDistance = Math.max(2, dist * 5.5);

  // Target slightly below geometric center for grounded woodland silhouettes
  const target = center.clone();
  if (state.activePreset === 'threeQuarter') {
    camera.position.set(target.x + dist * 0.68, target.y + dist * 0.34, target.z + dist * 0.72);
  } else if (state.activePreset === 'below') {
    // Worm's-eye angle looking upward through fronds / gills against the sunlit sky!
    const lowY = Math.max(currentBounds.min.y + size.y * 0.06, target.y - dist * 0.34);
    camera.position.set(target.x + dist * 0.52, lowY, target.z + dist * 0.62);
    target.y = currentBounds.min.y + size.y * 0.62;
  } else if (state.activePreset === 'front') {
    camera.position.set(target.x, target.y + dist * 0.06, target.z + dist * 1.05);
  } else if (state.activePreset === 'top') {
    camera.position.set(target.x, target.y + dist * 1.12, target.z + dist * 0.06);
  }
  controls.target.copy(target);
  controls.update();
}

function renderShadowMap() {
  shadowDirty = false;
  if (!state.shadows || !activeSpecimen) {
    sharedUniforms.uShadowOn.value = 0;
    sharedUniforms.uShadowMap.value = null;
    return;
  }
  const center = currentBounds.getCenter(new THREE.Vector3());
  const size = currentBounds.getSize(new THREE.Vector3());
  const radius = Math.max(size.length() * 0.65, 0.012);
  const back = Math.max(radius * 4, 0.5);
  lightCam.left = -radius;
  lightCam.right = radius;
  lightCam.top = radius;
  lightCam.bottom = -radius;
  lightCam.near = Math.max(0.001, back - radius * 3);
  lightCam.far = back + radius * 3.5;
  lightCam.position.copy(center).addScaledVector(lightDir, back);
  lightCam.lookAt(center);
  lightCam.updateProjectionMatrix();
  lightCam.updateMatrixWorld();

  sharedUniforms.uShadowOn.value = 0;
  sharedUniforms.uShadowMap.value = null;
  sharedUniforms.uDepthOnly.value = 1;
  const skyVis = skyMesh.visible;
  const plinthVis = plinthMesh.visible;
  skyMesh.visible = false;
  plinthMesh.visible = false;
  activeSpecimen.forShadow?.(true);

  renderer.setRenderTarget(shadowRT);
  renderer.clear();
  renderer.render(scene, lightCam);
  renderer.setRenderTarget(null);

  activeSpecimen.forShadow?.(false);
  skyMesh.visible = skyVis;
  plinthMesh.visible = plinthVis;
  sharedUniforms.uDepthOnly.value = 0;
  (sharedUniforms.uShadowMatrix.value as THREE.Matrix4).multiplyMatrices(
    lightCam.projectionMatrix,
    lightCam.matrixWorldInverse,
  );
  sharedUniforms.uShadowMap.value = shadowRT.depthTexture;
  sharedUniforms.uShadowOn.value = 1;
}

function disposeCurrentSpecimen() {
  if (!activeSpecimen) return;
  specimenSlot.remove(activeSpecimen.root);
  activeSpecimen.dispose();
  activeSpecimen = null;
}

function mountSpecimen(fitCamera: boolean) {
  disposeCurrentSpecimen();
  const def = activeDef;
  const seed = getSeed(def);
  const params = getAssetParams(def);

  if (fitCamera) specimenSlot.rotation.y = 0;

  activeSpecimen = def.build({
    seed,
    params,
    share: studio.share,
    hooks: studio.hooks,
    dewMaterial: studio.dewMaterial,
    lightDir,
    camera,
    onAsyncReady() {
      currentBounds = computeSpecimenBounds();
      syncPlinthScale();
      applyWireframe();
      shadowDirty = true;
    },
  });
  specimenSlot.add(activeSpecimen.root);
  currentBounds = computeSpecimenBounds();
  syncPlinthScale();
  applyWireframe();
  shadowDirty = true;

  specNameEl.textContent = def.name;
  specSourceEl.textContent = def.sourceFile;
  specSubtitleEl.textContent = def.subtitle;
  seedInput.value = String(seed);

  if (fitCamera) {
    applyCameraPreset(def.defaultPreset ?? 'threeQuarter');
  }
}

// ---- Sidebar & Inspector UI Rendering ----
function getVisibleAssets(): AssetDefinition[] {
  const q = state.search.trim().toLowerCase();
  if (!q) return assetsMod.ASSETS;
  return assetsMod.ASSETS.filter(
    (a) =>
      a.name.toLowerCase().includes(q) ||
      a.subtitle.toLowerCase().includes(q) ||
      a.category.toLowerCase().includes(q) ||
      a.sourceFile.toLowerCase().includes(q),
  );
}

function renderSidebar() {
  const visible = getVisibleAssets();
  const byCat = new Map<AssetCategory, AssetDefinition[]>();
  for (const cat of assetsMod.CATEGORY_ORDER) byCat.set(cat, []);
  for (const a of visible) byCat.get(a.category)?.push(a);

  assetListEl.innerHTML = '';
  let renderedCount = 0;

  for (const cat of assetsMod.CATEGORY_ORDER) {
    const items = byCat.get(cat) ?? [];
    if (!items.length) continue;
    renderedCount += items.length;

    const group = document.createElement('div');
    group.className = 'cat-group' + (state.collapsed[cat] && !state.search ? ' collapsed' : '');

    const head = document.createElement('button');
    head.type = 'button';
    head.className = 'cat-head';
    head.innerHTML = `<span class="cat-head-left"><span class="cat-chev">▾</span><span>${cat}</span></span><span class="cat-count">${items.length}</span>`;
    head.onclick = () => {
      state.collapsed[cat] = !state.collapsed[cat];
      group.classList.toggle('collapsed', !!state.collapsed[cat]);
    };
    group.append(head);

    const list = document.createElement('div');
    list.className = 'cat-items';
    for (const item of items) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'asset-item' + (item.id === state.selectedId ? ' active' : '');
      btn.dataset.id = item.id;
      btn.innerHTML = `<span class="asset-item-name">${item.name}</span><span class="asset-item-sub">${item.subtitle}</span>`;
      btn.onclick = () => selectAsset(item.id);
      list.append(btn);
    }
    group.append(list);
    assetListEl.append(group);
  }

  if (renderedCount === 0) {
    assetListEl.innerHTML = '<div class="empty-search">No matching assets.</div>';
  }
}

function renderAssetControls() {
  assetControlsEl.innerHTML = '';
  const def = activeDef;
  const params = getAssetParams(def);

  for (const ctrl of def.controls) {
    if (ctrl.kind === 'select') {
      const row = document.createElement('div');
      row.className = 'ctrl-row';
      const label = document.createElement('div');
      label.className = 'ctrl-label';
      label.innerHTML = `<span>${ctrl.label}</span>`;
      const sel = document.createElement('select');
      for (const opt of ctrl.options) {
        const o = document.createElement('option');
        o.value = opt.value;
        o.textContent = opt.label;
        sel.append(o);
      }
      sel.value = String(params[ctrl.key] ?? ctrl.default);
      sel.onchange = () => {
        params[ctrl.key] = sel.value;
        if (ctrl.rebuild) {
          mountSpecimen(false);
        } else {
          activeSpecimen?.onParamChange?.(params);
          syncPlinthScale();
          shadowDirty = true;
        }
      };
      row.append(label, sel);
      assetControlsEl.append(row);
    } else if (ctrl.kind === 'range') {
      const row = document.createElement('div');
      row.className = 'ctrl-row';
      const val = Number(params[ctrl.key] ?? ctrl.default);
      const label = document.createElement('div');
      label.className = 'ctrl-label';
      const out = document.createElement('output');
      const fmt = (n: number) => {
        if (ctrl.labels) {
          const idx = Math.round((n - ctrl.min) / ctrl.step);
          if (idx >= 0 && idx < ctrl.labels.length) return ctrl.labels[idx];
        }
        return ctrl.step >= 1 ? String(Math.round(n)) : n.toFixed(2);
      };
      out.textContent = fmt(val);
      label.innerHTML = `<span>${ctrl.label}</span>`;
      label.append(out);

      const input = document.createElement('input');
      input.type = 'range';
      input.min = String(ctrl.min);
      input.max = String(ctrl.max);
      input.step = String(ctrl.step);
      input.value = String(val);
      input.oninput = () => {
        const next = Number(input.value);
        params[ctrl.key] = next;
        out.textContent = fmt(next);
        if (ctrl.rebuild) {
          mountSpecimen(false);
        } else {
          activeSpecimen?.onParamChange?.(params);
          shadowDirty = true;
        }
      };
      row.append(label, input);
      assetControlsEl.append(row);
    } else if (ctrl.kind === 'toggle') {
      const row = document.createElement('label');
      row.className = 'toggle-row';
      const span = document.createElement('span');
      span.textContent = ctrl.label;
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.checked = Boolean(params[ctrl.key] ?? ctrl.default);
      input.onchange = () => {
        params[ctrl.key] = input.checked;
        if (ctrl.rebuild) {
          mountSpecimen(false);
        } else {
          activeSpecimen?.onParamChange?.(params);
          shadowDirty = true;
        }
      };
      row.append(span, input);
      assetControlsEl.append(row);
    }
  }
}

function selectAsset(id: string, fitCamera = true) {
  const found = assetsMod.ASSET_MAP.get(id);
  if (!found) return;
  state.selectedId = found.id;
  activeDef = found;

  // Update active highlight in sidebar & scroll into view gently
  for (const el of assetListEl.querySelectorAll<HTMLButtonElement>('.asset-item')) {
    const isAct = el.dataset.id === found.id;
    el.classList.toggle('active', isAct);
    if (isAct) el.scrollIntoView({ block: 'nearest' });
  }

  // Persist in URL query so manual reload keeps your spot
  const nextUrl = new URL(location.href);
  nextUrl.searchParams.set('item', found.id);
  history.replaceState(null, '', nextUrl.toString());

  renderAssetControls();
  mountSpecimen(fitCamera);
}

function stepAsset(delta: number) {
  const list = getVisibleAssets();
  if (!list.length) return;
  const idx = list.findIndex((a) => a.id === state.selectedId);
  const next = list[(idx + delta + list.length) % list.length];
  if (next) selectAsset(next.id);
}

// ---- HMR Toast ----
let toastTimer = 0;
function showHmrToast(message: string) {
  hmrToastEl.textContent = message;
  hmrToastEl.classList.add('show');
  hmrStatusEl.classList.add('flash');
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    hmrToastEl.classList.remove('show');
    hmrStatusEl.classList.remove('flash');
  }, 2400);
}

// ---- Wire Static Controls ----
function syncControlsFromState() {
  searchInput.value = state.search;
  backdropSelect.value = state.backdrop;
  azInput.value = String(state.sunAzimuth);
  azOut.textContent = `${state.sunAzimuth}°`;
  elInput.value = String(state.sunElevation);
  elOut.textContent = `${state.sunElevation}°`;
  expInput.value = String(state.exposure);
  expOut.textContent = state.exposure.toFixed(2);
  rimInput.value = String(state.rim);
  rimOut.textContent = state.rim.toFixed(2);
  speedInput.value = String(state.speed);
  speedOut.textContent = `${state.speed.toFixed(2)}×`;
  playBtn.textContent = state.playing ? 'Pause' : 'Play';
  playBtn.classList.toggle('active', state.playing);
  shadowsInput.checked = state.shadows;
  plinthInput.checked = state.plinth;
  dappleInput.checked = state.dapple;
  wireframeInput.checked = state.wireframe;
  turntableInput.checked = state.turntable;
}

searchInput.oninput = () => {
  state.search = searchInput.value;
  renderSidebar();
};

seedInput.onchange = () => {
  const n = Math.max(1, Math.floor(Number(seedInput.value) || 1));
  state.seeds[activeDef.id] = n;
  seedInput.value = String(n);
  mountSpecimen(false);
};

rerollBtn.onclick = () => {
  const n = 1 + Math.floor(Math.random() * 9999);
  state.seeds[activeDef.id] = n;
  seedInput.value = String(n);
  mountSpecimen(false);
};

speedInput.oninput = () => {
  state.speed = Number(speedInput.value);
  speedOut.textContent = `${state.speed.toFixed(2)}×`;
};

playBtn.onclick = () => {
  state.playing = !state.playing;
  playBtn.textContent = state.playing ? 'Pause' : 'Play';
  playBtn.classList.toggle('active', state.playing);
};

backdropSelect.onchange = () => {
  state.backdrop = backdropSelect.value as BackdropMode;
  studio.setBackdrop(state.backdrop);
};

azInput.oninput = () => {
  state.sunAzimuth = Number(azInput.value);
  azOut.textContent = `${state.sunAzimuth}°`;
  updateLightDirection();
};

elInput.oninput = () => {
  state.sunElevation = Number(elInput.value);
  elOut.textContent = `${state.sunElevation}°`;
  updateLightDirection();
};

expInput.oninput = () => {
  state.exposure = Number(expInput.value);
  expOut.textContent = state.exposure.toFixed(2);
  sharedUniforms.uExposure.value = state.exposure;
};

rimInput.oninput = () => {
  state.rim = Number(rimInput.value);
  rimOut.textContent = state.rim.toFixed(2);
  sharedUniforms.uRim.value = state.rim;
};

shadowsInput.onchange = () => {
  state.shadows = shadowsInput.checked;
  shadowDirty = true;
};

plinthInput.onchange = () => {
  state.plinth = plinthInput.checked;
  syncPlinthScale();
};

dappleInput.onchange = () => {
  state.dapple = dappleInput.checked;
  sharedUniforms.uCanopyAmt.value = state.dapple ? 0.0 : 3.0;
};

wireframeInput.onchange = () => {
  state.wireframe = wireframeInput.checked;
  applyWireframe();
};

turntableInput.onchange = () => {
  state.turntable = turntableInput.checked;
};

for (const b of camButtons) {
  b.onclick = () => {
    const preset = b.dataset.cam as CameraPreset;
    applyCameraPreset(preset);
  };
}

// ---- Keyboard Shortcuts ----
const onKeyDown = (e: KeyboardEvent) => {
  const target = e.target as HTMLElement | null;
  const typing = target && (target.tagName === 'INPUT' || target.tagName === 'SELECT' || target.tagName === 'TEXTAREA');

  if (e.key === '/' && !typing && !e.metaKey && !e.ctrlKey) {
    e.preventDefault();
    searchInput.focus();
    searchInput.select();
    return;
  }
  if (e.key === 'Escape' && document.activeElement === searchInput) {
    searchInput.blur();
    return;
  }
  if (typing || e.metaKey || e.ctrlKey || e.altKey) return;

  if (e.key === 'ArrowDown' || e.key === ']') {
    e.preventDefault();
    stepAsset(1);
  } else if (e.key === 'ArrowUp' || e.key === '[') {
    e.preventDefault();
    stepAsset(-1);
  } else if (e.key === 'r' || e.key === 'R') {
    e.preventDefault();
    rerollBtn.click();
  } else if (e.code === 'Space') {
    e.preventDefault();
    playBtn.click();
  } else if (e.key === '1') {
    applyCameraPreset('threeQuarter');
  } else if (e.key === '2') {
    applyCameraPreset('below');
  } else if (e.key === '3') {
    applyCameraPreset('front');
  } else if (e.key === '4') {
    applyCameraPreset('top');
  } else if (e.key === '5') {
    applyCameraPreset('fit');
  }
};
window.addEventListener('keydown', onKeyDown);

// ---- Viewport Resize ----
const viewportEl = canvas.parentElement!;
const resize = () => {
  const w = Math.max(1, viewportEl.clientWidth);
  const h = Math.max(1, viewportEl.clientHeight);
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  studio.dewMaterial.uniforms.uPx.value = (h * renderer.getPixelRatio()) / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov * 0.5)));
};
const resizeObs = new ResizeObserver(resize);
resizeObs.observe(viewportEl);

// ---- Initial Boot ----
syncControlsFromState();
syncLightingUniforms();
renderSidebar();
renderAssetControls();
resize();

const hasSavedCam = !!(state.cameraPos && state.cameraTarget);
mountSpecimen(!hasSavedCam);
if (hasSavedCam && state.cameraPos && state.cameraTarget) {
  camera.position.set(...state.cameraPos);
  controls.target.set(...state.cameraTarget);
  controls.update();
}

// ---- Render Loop ----
let raf = 0;
let lastNow = performance.now();
let fpsFrames = 0;
let fpsLast = lastNow;
let statsAcc = 0;

function formatInt(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 10_000) return `${(n / 1000).toFixed(1)}k`;
  return n.toLocaleString();
}

function frame(now: number) {
  raf = requestAnimationFrame(frame);
  const rawDt = Math.min((now - lastNow) * 0.001, 0.05);
  lastNow = now;
  const dt = state.playing ? rawDt * state.speed : 0;
  simTime += dt;
  sharedUniforms.uTime.value = simTime;

  if (state.turntable) {
    specimenSlot.rotation.y += rawDt * 0.55;
    if (state.shadows) shadowDirty = true;
  }

  activeSpecimen?.update?.(dt, simTime, rawDt);
  controls.update();

  // Keep sky dome centered on camera & scaled cleanly inside far plane
  skyMesh.position.copy(camera.position);
  skyMesh.scale.setScalar(camera.far * 0.55);

  if (shadowDirty) {
    renderShadowMap();
  }

  renderer.render(scene, camera);

  fpsFrames++;
  statsAcc += rawDt;
  if (now - fpsLast >= 400) {
    const fps = Math.round((fpsFrames * 1000) / (now - fpsLast));
    statFps.textContent = String(fps);
    fpsFrames = 0;
    fpsLast = now;
  }
  if (statsAcc >= 0.25) {
    statsAcc = 0;
    statTris.textContent = formatInt(renderer.info.render.triangles);
    statCalls.textContent = String(renderer.info.render.calls);
    statGeos.textContent = String(renderer.info.memory.geometries);
    statTex.textContent = String(renderer.info.memory.textures);
  }
}
raf = requestAnimationFrame(frame);

// ---- True In-Place Vite HMR ----
function hotSwapAssets(nextMod: AssetsModule) {
  const t0 = performance.now();
  disposeCurrentSpecimen();

  // Rebuild shared studio materials from fresh shaders.ts & dew.ts without resetting sharedUniforms!
  const oldStudio = studio;
  studio = nextMod.createStudioMaterials(sharedUniforms);
  skyMesh.material = studio.skyMat;
  plinthMesh.material = studio.plinthMat;
  studio.setBackdrop(state.backdrop);
  resize();
  oldStudio.dispose();

  assetsMod = nextMod;
  activeDef = assetsMod.ASSET_MAP.get(state.selectedId) ?? assetsMod.ASSETS[0];
  state.selectedId = activeDef.id;

  renderSidebar();
  renderAssetControls();
  mountSpecimen(false); // preserve OrbitControls camera position & target verbatim!

  const ms = Math.max(1, Math.round(performance.now() - t0));
  showHmrToast(`HMR updated · ${ms}ms`);
}

function cleanupApp() {
  cancelAnimationFrame(raf);
  window.clearTimeout(toastTimer);
  window.removeEventListener('keydown', onKeyDown);
  resizeObs.disconnect();
  controls.dispose();
  disposeCurrentSpecimen();
  studio.dispose();
  skyGeo.dispose();
  plinthGeo.dispose();
  whiteCanopyTex.dispose();
  shadowRT.dispose();
  renderer.dispose();
}

if (import.meta.hot) {
  import.meta.hot.accept('./previewAssets', (nextMod) => {
    if (!nextMod) return;
    hotSwapAssets(nextMod as unknown as AssetsModule);
  });

  import.meta.hot.dispose((data) => {
    state.cameraPos = [camera.position.x, camera.position.y, camera.position.z];
    state.cameraTarget = [controls.target.x, controls.target.y, controls.target.z];
    data.state = state;
    cleanupApp();
  });

  import.meta.hot.accept();
}
