// 16 / Spore — crawl over an endless moss carpet with a worm's eye. Day 05's moss (shell undercoat plus
// instanced fronds) on a forest floor built in chunks around you, under a low sun through the canopy.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { TexturePass } from 'three/addons/postprocessing/TexturePass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import Stats from 'three/addons/libs/stats.module.js';
import { shellVertex, shellFragment, mossLighting } from './shaders';
import { World, groundHeight, land, mossAt, puddleAt, type WorldHooks } from './world';
import { Puddles } from './puddles';
import { Props } from './props';
import { Ferns } from './ferns';
import { Trees, TREE_RANGE, trunkFoot, trunkRadius, type Trunk } from './trees';
import { makeDewMaterial } from './dew';
import { makeAtmosPass, makeLensPass } from './post';
import { Fungi, type FungusKind } from './fungi';
import { loadModels } from './models';
import { Spores } from './spores';
import { Dust } from './dust';
import { Floor } from './floor';
import { Boulders } from './boulders';
import { Foliage } from './foliage';
import { Forest } from './forest';
import { soundboard } from './soundboard';
import { reference } from './reference';
import { lookboard } from './lookboard';
import { vegboard } from './vegboard';
import { Oaks } from './oak';
import { Pines } from './pine';
import { Fungarium, type Species } from './fungarium';
import { Pouch } from './pouch';
import { Sound } from './sound';
import { Ants } from './ants';
import { Gnats } from './gnats';
import { Squirrels, runSquirrelDebug } from './squirrels';
import { Annotations } from './annotations';
import { Minimap } from './minimap';
import { mulberry32 } from './noise';
import { COARSE } from './perf';

// ?clean: the scene alone, no furniture (docs/DESIGN.md)
const params = new URLSearchParams(location.search);
if (params.has('clean')) document.body.classList.add('clean');

const coarse = COARSE;
const SHELLS = 6; // the fronds carry the top; 6 layers keeps lush velvet while cutting 40% shell overdraw & vertex load
const BG = new THREE.Color(0x14100a);

const canvas = document.querySelector<HTMLCanvasElement>('#c')!;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
// High-res default ON on desktop (up to 1.25x Retina, softly capped around ~2.6 MP so large Retina windows stay 60fps),
// OFF on mobile (0.85 adaptive 0.75..0.95). ?dpr= overrides.
const fixedDpr = Number(params.get('dpr')) || 0;
let highRes = !coarse;
let dprLocked = !!fixedDpr;
const dprForQuality = (hi: boolean) => {
  if (fixedDpr) return fixedDpr;
  if (!hi) return coarse ? 0.85 : 0.78;
  const maxDpr = Math.min(devicePixelRatio || 1, coarse ? 1.25 : 1.25);
  if (coarse) return maxDpr;
  // Soft pixel-budget cap (~2.6 MP) so giant HiDPI desktop viewports stay crisp and locked at 60 fps
  const area = Math.max(innerWidth * innerHeight, 1);
  return Math.max(0.95, Math.min(maxDpr, Math.sqrt(2_600_000 / area)));
};
let curDpr = dprForQuality(highRes);
renderer.setPixelRatio(Math.min(devicePixelRatio, curDpr));
renderer.setClearColor(BG);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(40, 1, 0.01, 80);
camera.rotation.order = 'YXZ';

// dusk: the sun nine degrees over the horizon, ahead and to the right, so you crawl into it. Everything is
// backlit, every frond tip and blade catches it, and anything standing up throws a long shadow your way.
// the sun, ahead and to the right, SUN_UP degrees over the horizon: a morning sun at 45, its rays coming down from
// above through the crowns (?sun=9 for the dusk the day began with, a low sun straight through the trunks)
const SUN_UP = THREE.MathUtils.degToRad(Number(params.get('sun')) || 45);
const SUN_FLAT = new THREE.Vector2(0.45, -0.88).normalize();
const lightDir = new THREE.Vector3(SUN_FLAT.x * Math.cos(SUN_UP), Math.sin(SUN_UP), SUN_FLAT.y * Math.cos(SUN_UP));
/** the sun to another height, live (the look panel): every uniform holds this same vector */
function setSunHeight(deg: number) {
  const a = THREE.MathUtils.degToRad(Math.min(deg, 88));
  lightDir.set(SUN_FLAT.x * Math.cos(a), Math.sin(a), SUN_FLAT.y * Math.cos(a));
  shadowCentre.set(Infinity, 0, 0); // the shadow map drawn again
  foliage.canopyDirty = true; // and the crowns' shade, moved along the new sun
}
// (the look panel can hold the focus by hand)
const focusHold = { hold: false, at: 1.6 };
/** 0 at dusk (nine degrees) .. 1 with a morning sun (forty five): the light whiter, the air paler */
const MORNING = THREE.MathUtils.smoothstep(SUN_UP, THREE.MathUtils.degToRad(9), THREE.MathUtils.degToRad(45));
const shellMat = new THREE.ShaderMaterial({
  vertexShader: shellVertex,
  fragmentShader: shellFragment,
  defines: coarse ? { SHELLS, MOBILE_FAST: 1 } : { SHELLS },
  uniforms: {
    uHeight: { value: 0 },
    uBulge: { value: 0 },
    uScale: { value: 1 },
    uLightDir: { value: lightDir },
    uLightDirC: { value: lightDir },
    uRimDir: { value: lightDir },
    uRim: { value: 2.2 },
    uHemi: { value: 1 },
    uTone: { value: 2 }, // ACES
    uCavityAO: { value: 1 },
    uExposure: { value: 1.45 },
    toneMappingExposure: { value: 1 },
    uShadowMap: { value: null },
    uShadowMatrix: { value: new THREE.Matrix4() },
    uShadowOn: { value: 0 },
    uDepthOnly: { value: 0 },
    uShadowFloor: { value: 0.2 },
    uTime: { value: 0 },
    uCanopyMap: { value: null as THREE.Texture | null },
    uCanopyBox: { value: new THREE.Vector3(0, 0, 1) },
    uCanopyAmt: { value: 1 },
    uWalker: { value: new THREE.Vector4(0, 0, 0, 0) }, // walker's foot position (xyz) for parting grass/flowers
    uWalkDir: { value: new THREE.Vector2(0, -1) }, // walker's facing XZ so blades part cleanly left/right
  },
});
const SHARED_UNIFORMS = ['uCavityAO', 'uLightDir', 'uLightDirC', 'uRimDir', 'uRim', 'uHemi', 'uTone', 'uExposure', 'toneMappingExposure', 'uShadowMap', 'uShadowMatrix', 'uShadowOn', 'uDepthOnly', 'uShadowFloor', 'uTime', 'uCanopyMap', 'uCanopyBox', 'uCanopyAmt', 'uWalker', 'uWalkDir'];
const share = (m: THREE.ShaderMaterial) => {
  for (const k of SHARED_UNIFORMS) m.uniforms[k] = shellMat.uniforms[k];
  if (coarse) m.defines = { ...(m.defines ?? {}), MOBILE_FAST: 1 };
};

// ?debug=squirrel: isolated closeup turntable of the red squirrel on its own (drag to orbit, scroll to zoom)
if (params.get('debug') === 'squirrel') {
  const s = new Sound(camera);
  runSquirrelDebug(renderer, canvas, share, lightDir, () => s.chatter(new THREE.Vector3(0, 0.12, 0), 1.3));
  await new Promise(() => {}); // keep isolated debug viewer running without booting the forest
}

// ---- moss size: day 05's numbers at 175 %
const BASE = { height: 0.012, bulge: 0.035, len: 0.032, star: 0.038, lichen: 0.07, width: 0.0042 };
const mossScale = 1.75;
shellMat.uniforms.uHeight.value = BASE.height * mossScale;
shellMat.uniforms.uBulge.value = BASE.bulge * mossScale;
shellMat.uniforms.uScale.value = mossScale;

// ---- the endless floor
// dew drops, one material for all of them
const dewMaterial = makeDewMaterial(share);
const hooks: WorldHooks = {
  dewMaterial,
  shellMat,
  shells: SHELLS,
  setupFronds(m) {
    share(m);
    m.uniforms.uLen.value = BASE.len * mossScale;
    m.uniforms.uStarLen.value = BASE.star * mossScale;
    m.uniforms.uLichenLen.value = BASE.lichen * mossScale;
    m.uniforms.uWidth.value = BASE.width * mossScale;
    m.uniforms.uBulge.value = BASE.bulge * mossScale;
    // no grass straws: moss only
    m.uniforms.uStrawBase.value = 0.0;
    m.uniforms.uStrawMax.value = 0.0;
  },
};
const world = new World(hooks, coarse);
scene.add(world.root);

// ---- small fungi, thrown or found, and the spores that make them
const fungi = new Fungi(share);
scene.add(fungi.group);
// dancing woodland gnats in shady pockets under the canopy
const gnats = new Gnats(share);
scene.add(gnats.mesh);
// the spore smoke is drawn after the atmosphere, in a scene of its own (see the render chain)
const spores = new Spores(share);
// a whoosh when you fling, a puff where it lands and where you sow
const sound = new Sound(camera);
// the wood's own: wind in the spruces and birds round you
const forest = new Forest(sound, camera);
// ?debug: a soundboard to try them one by one
if (params.has('debug')) soundboard(forest, sound, camera);
// and the splash as a reference to work toward, in a window (R: big, hidden, small)
if (params.has('debug')) reference(`${import.meta.env.BASE_URL}spore-intro.png`);
const creakAt = new THREE.Vector3();
const creakNext = new WeakMap<object, number>(); // when each growing cluster creaks next
const fxScene = new THREE.Scene();
fxScene.add(spores.mesh);
// dust hanging in the air, showing only in the sun's beams
const dust = new Dust(share);
fxScene.add(dust.mesh);
// and glowing motes, fewer and bigger, rising in the light (the splash's gold orbs)
const motes = new Dust(share, { motes: true, count: coarse ? 60 : 140, box: new THREE.Vector3(9, 2.4, 9) });
fxScene.add(motes.mesh);
// where a cluster stands: its foot down in the moss, stems coming up through it
const fungusFoot = (x: number, z: number) => { const g = groundHeight(x, z); return g + 0.03 * mossAt(x, g, z); };

// ---- the floor running out under everything, past the chunks
const farVertex = /* glsl */ `
varying vec3 vWorldPos;
varying vec3 vN;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  vN = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;
const farFragment = /* glsl */ `
precision highp float;
uniform vec3 uLightDir;
${mossLighting}
varying vec3 vWorldPos;
varying vec3 vN;
float h31(vec3 p) { p = fract(p * vec3(0.1031, 0.1030, 0.0973)); p += dot(p, p.yxz + 33.33); return fract((p.x + p.y) * p.z); }
float n3(vec3 p) {
  vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(h31(i), h31(i + vec3(1,0,0)), f.x), mix(h31(i + vec3(0,1,0)), h31(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(h31(i + vec3(0,0,1)), h31(i + vec3(1,0,1)), f.x), mix(h31(i + vec3(0,1,1)), h31(i + vec3(1,1,1)), f.x), f.y), f.z);
}
void main() {
  vec3 N0 = normalize(vN);
  vec3 L = normalize(uLightDir);
  vec3 V = normalize(cameraPosition - vWorldPos);

  // Multi-scale forest floor relief that stays visibly textured across 6..28 m (never smooth plastic hills)
  float px = length(fwidth(vWorldPos.xz));
  float midFade = 1.0 - smoothstep(0.12, 0.55, px);
  float fineFade = 1.0 - smoothstep(0.05, 0.28, px);

  float macro = n3(vWorldPos * 0.65 + vec3(2.3, 0.0, 4.1));
  float hummock = n3(vWorldPos * 2.4 + vec3(7.1, 0.0, 1.9));
  float tuft = mix(0.5, n3(vWorldPos * 6.5 + vec3(11.3, 0.0, 5.7)), midFade);
  float grain = mix(0.5, n3(vWorldPos * 16.0 + vec3(3.7, 0.0, 8.3)), fineFade);
  // Crisp mossy clump height + deep dark micro-crevices (simulates the shaded cavities of the 10-shell near moss!)
  float clump = hummock * 0.48 + tuft * 0.34 + grain * 0.18;
  float creviceAO = mix(0.32, 1.0, smoothstep(0.22, 0.74, clump));

  // Strong bump normal from mossy pillows & tufts so sunlit slopes break up into bumpy woodland relief
  float nx = (hummock - 0.5) * 0.45 + (tuft - 0.5) * 0.42 * midFade + (grain - 0.5) * 0.22 * fineFade;
  float nz = (n3(vWorldPos * 2.4 + vec3(15.2, 0.0, 9.4)) - 0.5) * 0.45 + (n3(vWorldPos * 6.5 + vec3(4.1, 0.0, 13.8)) - 0.5) * 0.42 * midFade;
  vec3 N = normalize(N0 + vec3(nx, 0.0, nz));
  float ndv = max(dot(N, V), 0.0);

  // Fade sharp canopy dapples softly into the fog so distant hills don't zebra-stripe
  float camDist = distance(cameraPosition, vWorldPos);
  float farCanopy = mix(canopyAt(vWorldPos), 0.36, smoothstep(5.0, 13.0, camDist));
  float shadow = mix(uShadowFloor, 1.0, farCanopy);
  float wrap = pow(max(dot(N, L) * 0.62 + 0.38, 0.0), 1.8) * shadow;
  float sheen = pow(1.0 - ndv, 2.8) * 0.09 * creviceAO * mix(0.35, 1.0, shadow);

  // Deep earthy Nordic forest-floor palette (darker & more olive-peat than raw shell tips so sunny hills never read neon)
  vec3 deep = mix(vec3(0.005, 0.013, 0.003), vec3(0.008, 0.022, 0.005), smoothstep(0.30, 0.75, macro));
  vec3 moss = mix(vec3(0.018, 0.052, 0.009), vec3(0.032, 0.066, 0.013), smoothstep(0.35, 0.78, hummock));
  // Dark peat / pine-needle humus hollows & fallen autumn leaf speckles breaking up every sunny hillside
  float humus = smoothstep(0.56, 0.82, n3(vWorldPos * 1.35 + vec3(11.0, 0.0, 6.4))) * (1.0 - smoothstep(0.32, 0.72, clump));
  float leafSpeck = smoothstep(0.70, 0.88, n3(vWorldPos * 10.5 + vec3(9.2, 0.0, 2.7))) * 0.45 * midFade;
  moss = mix(moss, vec3(0.075, 0.048, 0.014), leafSpeck);
  deep = mix(deep, vec3(0.022, 0.014, 0.006), leafSpeck * 0.6);

  vec3 velvet = mix(deep, moss, (0.06 + 0.78 * clump) * wrap) + moss * sheen;
  velvet *= creviceAO;
  vec3 humusCol = vec3(0.010, 0.008, 0.005) * (0.45 + 1.05 * wrap);
  velvet = mix(velvet, humusCol, humus * 0.78);

  velvet *= skyTint(N, 1.0 - 0.6 * wrap);
  velvet += rimLight(N, V) * moss * 0.65 * creviceAO * rimShade(shadow);
  // Subtle sunlit warmth only on raised mossy crests (never flooding the whole hillside!)
  velvet += (moss * 0.75 + SUN_GLOW * moss * 0.65) * 0.16 * withSun(V, L) * sunCatch(vWorldPos, shadow) * clump * clump;

  gl_FragColor = vec4(tonemap(grade(velvet)), 1.0);
  #include <colorspace_fragment>
}
`;
const farMat = new THREE.ShaderMaterial({ vertexShader: farVertex, fragmentShader: farFragment, uniforms: {} });
share(farMat);
// fungi standing about in the moss
const props = new Props(fungi, fungusFoot);
// ferns, towering over you
const ferns = new Ferns(share, dewMaterial);
scene.add(ferns.root);
// spruce trunks, three levels of detail
const trees = new Trees(share);
scene.add(trees.root);
// fallen leaves and wood sorrel on the moss
const floorBits = new Floor(share);
scene.add(floorBits.root);
// rainwater puddles pooled in shallow hollows of the moss carpet
const puddles = new Puddles(share);
scene.add(puddles.root);
// boulders grown over with the ground's moss
const boulders = new Boulders(hooks);
scene.add(boulders.root);
// the crowns: spruce boughs and birch leaves on the trunks within TREE_RANGE (beyond that, pure dark trunk silhouettes)
const foliage = new Foliage(share, lightDir, { fadeFar: TREE_RANGE });
scene.add(foliage.root);
// old oaks in the clearings (a Blender model, loaded on its own)
const oaks = new Oaks(share);
scene.add(oaks.root);
// sculptural curving Nordic Scots Pines (unified procedural trunk + dark twigs + domed cushions)
const pines = new Pines(share);
scene.add(pines.root);
shellMat.uniforms.uCanopyMap.value = foliage.canopyMap;
shellMat.uniforms.uCanopyBox.value = foliage.canopyBox;
// wood ants on trails from a nest in the moss up the trunks
const ants = new Ants(share, camera);
scene.add(ants.mesh);
// shy Eurasian red squirrels foraging on the moss hills and spiralling up spruce trunks
const squirrels = new Squirrels(share, {
  chatter: (p, alarm) => sound.chatter(p, alarm),
  trail: (p) => spores.trail(p),
});
scene.add(squirrels.root);

// the floor beyond the chunks: wide rolling terrain extending out past the far silhouette trunk ring (52 m)
const farSegs = coarse ? 64 : 110;
const farGeo = new THREE.PlaneGeometry(108, 108, farSegs, farSegs);
farGeo.rotateX(-Math.PI / 2);
const farBase = Float32Array.from((farGeo.attributes.position as THREE.BufferAttribute).array as Float32Array);
const farFloor = new THREE.Mesh(farGeo, farMat);
farFloor.frustumCulled = false;
scene.add(farFloor);
const farCentre = new THREE.Vector2(Infinity, Infinity);
function placeFarFloor(px: number, pz: number) {
  if (Math.hypot(px - farCentre.x, pz - farCentre.y) < 2) return;
  const sx = Math.round(px / 2) * 2, sz = Math.round(pz / 2) * 2;
  farCentre.set(sx, sz);
  const p = farGeo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const lx = farBase[i * 3], lz = farBase[i * 3 + 2];
    const x = lx + sx, z = lz + sz;
    // follow smooth land() (never aliasing the fine moss hummocks on this coarse grid) and dip deeper
    // underneath the near chunk radius so coarse chords across concave hill valleys never poke through
    const nearDrop = 0.24 * (1 - THREE.MathUtils.smoothstep(Math.hypot(lx, lz), 4.5, 7.5));
    p.setXYZ(i, x, land(x, z) - 0.06 - nearDrop, z);
  }
  p.needsUpdate = true;
  farGeo.computeVertexNormals();
}

// ---- shadow map: the patch ahead of you from the sun. Re-rendered as you crawl, without the fronds and spore
// stalks, which are too small to matter in it and most of its cost.
// (2048, as shaders.ts's penumbra reckons: at 4096 the 6 m patch was 1.5 mm a texel, and each re-render as you
// crawled shaded 17 million pixels with the full materials, a third of a second, every quarter second)
const SHADOW_SIZE = coarse ? 1024 : 2048;
const shadowRT = new THREE.WebGLRenderTarget(SHADOW_SIZE, SHADOW_SIZE, {
  depthTexture: new THREE.DepthTexture(SHADOW_SIZE, SHADOW_SIZE, THREE.UnsignedIntType),
});
const lightCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 40);
const shadowCentre = new THREE.Vector3(Infinity, 0, 0);
let lastShadow = 0;
function renderShadow(centre: THREE.Vector3) {
  const radius = 3.5;
  // snap to whole shadow texels so the shadows do not crawl as the map follows you
  const texel = (radius * 2) / SHADOW_SIZE;
  lightCam.left = -radius; lightCam.right = radius; lightCam.top = radius; lightCam.bottom = -radius;
  lightCam.far = 40;
  lightCam.position.set(0, 0, 0).addScaledVector(lightDir, 16);
  lightCam.lookAt(0, 0, 0);
  lightCam.updateMatrixWorld();
  const local = centre.clone().applyMatrix4(lightCam.matrixWorldInverse);
  local.x = Math.round(local.x / texel) * texel;
  local.y = Math.round(local.y / texel) * texel;
  const snapped = local.applyMatrix4(lightCam.matrixWorld);
  lightCam.position.copy(snapped).addScaledVector(lightDir, 16);
  lightCam.lookAt(snapped);
  lightCam.updateProjectionMatrix();
  lightCam.updateMatrixWorld();
  const u = shellMat.uniforms;
  u.uShadowOn.value = 0;
  u.uShadowMap.value = null;
  u.uDepthOnly.value = 1;
  world.forShadow(true, centre.x, centre.z, 4.3);
  ferns.forShadow(true, centre.x, centre.z, 6);
  boulders.forShadow(true);
  foliage.forShadow(true);
  floorBits.forShadow(true);
  squirrels.forShadow(true);
  // Distant silhouettes & high overhead pine/oak canopies already cast ground shade via uCanopyMap;
  // skipping them in the local 3.5 m shadow map cuts shadow pass geometry by ~80%.
  const silVis = trees.silhouettes.visible;
  const silCrownVis = trees.silCrowns.visible;
  const pinesVis = pines.root.visible;
  const oaksVis = oaks.root.visible;
  trees.silhouettes.visible = false;
  trees.silCrowns.visible = false;
  pines.root.visible = false;
  oaks.root.visible = false;
  farFloor.visible = false;
  ants.mesh.visible = false; // too small to cast anything worth the map
  gnats.mesh.visible = false;
  const puddlesVis = puddles.root.visible;
  puddles.root.visible = false; // water does not cast shadows
  renderer.setRenderTarget(shadowRT);
  renderer.clear();
  renderer.render(scene, lightCam);
  renderer.setRenderTarget(null);
  world.forShadow(false);
  ferns.forShadow(false);
  boulders.forShadow(false);
  foliage.forShadow(false);
  floorBits.forShadow(false);
  squirrels.forShadow(false);
  trees.silhouettes.visible = silVis;
  trees.silCrowns.visible = silCrownVis;
  pines.root.visible = pinesVis;
  oaks.root.visible = oaksVis;
  farFloor.visible = true;
  ants.mesh.visible = true;
  gnats.mesh.visible = true;
  puddles.root.visible = puddlesVis;
  u.uDepthOnly.value = 0;
  u.uShadowMap.value = shadowRT.depthTexture;
  u.uShadowMatrix.value.multiplyMatrices(lightCam.projectionMatrix, lightCam.matrixWorldInverse);
  u.uShadowOn.value = 1;
  shadowCentre.copy(centre);
}

// ---- render chain: the scene into a multisampled target with depth, then atmosphere (haze, sky),
// lens (DOF, grade), sRGB out. GTAO is opt-in (?ao) because it re-renders the entire 3D scene a second time
// every frame while the moss/boulders/fungi already compute crisp analytic cavity AO + shadows.
const useGtao = params.has('ao') && !coarse;
const beautyRT = new THREE.WebGLRenderTarget(1, 1, {
  type: THREE.HalfFloatType,
  samples: coarse ? 0 : 2, // 2x MSAA on desktop cuts resolve bandwidth in half vs 4x while keeping crisp silhouettes
  depthTexture: new THREE.DepthTexture(1, 1),
});
const composer = new EffectComposer(renderer);
composer.addPass(new TexturePass(beautyRT.texture));
const aoPass = new GTAOPass(scene, camera, 1, 1, { depthTexture: beautyRT.depthTexture! });
aoPass.updateGtaoMaterial({ radius: 0.12, distanceExponent: 1, thickness: 1, scale: 1, samples: 12 });
aoPass.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 4, samples: 8 });
aoPass.blendIntensity = 0.8;
{
  const setSize = aoPass.setSize.bind(aoPass);
  aoPass.setSize = (w: number, h: number) => setSize(Math.ceil(w / 2), Math.ceil(h / 2));
}
aoPass.enabled = useGtao;
composer.addPass(aoPass);
const atmosMat = makeAtmosPass(beautyRT.depthTexture!, coarse);
atmosMat.uniforms.cameraNear.value = camera.near;
atmosMat.uniforms.uSunDir.value = lightDir;
atmosMat.uniforms.uCanopyMap.value = foliage.canopyMap; // the beams through the same gaps the floor is lit by
atmosMat.uniforms.uCanopyBox.value = foliage.canopyBox;
atmosMat.uniforms.uCanopyAmt = shellMat.uniforms.uCanopyAmt; // one value: the floor and the beams together
// a morning sun is whiter than a dusk one, the air paler and a little cooler
atmosMat.uniforms.uSunCol.value.lerp(new THREE.Color(1.0, 0.86, 0.62), MORNING);
atmosMat.uniforms.uHaze.value.lerp(new THREE.Color(0.092, 0.084, 0.064), MORNING);
// thick forest air: a worm cannot see far anyway
// the air: light, so the trunks stand in layers a long way back, paler and paler, the sun coming through between
// them (it was thick and golden, 0.22 and 0.9: past two metres everything melted into one yellow wall)
atmosMat.uniforms.uFog.value = 0.035; // (thinner: at 0.06 the depth of the wood went grey and the sun on the trunks was lost)
atmosMat.uniforms.uMistStart.value = 2.5; // the mist from a few steps off, so the near trunks' feet stand clear
atmosMat.uniforms.uMist.value = 0.55; // and a mist lying on the moss, glowing towards the sun, the beams lighting it
const atmos = new ShaderPass(atmosMat);
composer.addPass(atmos);
// spore smoke into the finished, hazy image: its own lighter haze keeps a column visible from far off
spores.material.uniforms.tDepth.value = beautyRT.depthTexture;
spores.material.uniforms.cameraNear.value = camera.near;
for (const d of [dust, motes]) {
  d.material.uniforms.tDepth.value = beautyRT.depthTexture;
  d.material.uniforms.cameraNear.value = camera.near;
  d.material.uniforms.cameraFar.value = camera.far;
}
const fx = new RenderPass(fxScene, camera);
fx.clear = false;
composer.addPass(fx);
const lensMat = makeLensPass(coarse);
lensMat.uniforms.uAperture.value = 0.22; // macro: a thin slice in focus, but the moss right in front still reads
const lens = new ShaderPass(lensMat);
composer.addPass(lens); // the last: it writes the screen in sRGB itself (no OutputPass)
// Streamlined direct post pipeline (used whenever GTAO is off, on both desktop and mobile):
// beautyRT -> single postRT (atmos + fxScene) -> screen (lensQuad). Eliminates EffectComposer TexturePass + ping-pong targets.
const postRT = !useGtao ? new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType }) : null;
const quadGeo = new THREE.PlaneGeometry(2, 2);
const atmosQuad = new THREE.Mesh(quadGeo, atmosMat);
const lensQuad = new THREE.Mesh(quadGeo, lensMat);
const atmosCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
if (postRT) {
  atmosMat.uniforms.tDiffuse.value = beautyRT.texture;
  lensMat.uniforms.tDiffuse.value = postRT.texture;
}

function resize() {
  if (!dprLocked && !coarse) curDpr = dprForQuality(highRes);
  renderer.setPixelRatio(Math.min(devicePixelRatio, curDpr));
  renderer.setSize(innerWidth, innerHeight);
  if (useGtao) {
    composer.setPixelRatio(renderer.getPixelRatio());
    composer.setSize(innerWidth, innerHeight);
  }
  const px = renderer.getDrawingBufferSize(new THREE.Vector2());
  beautyRT.setSize(px.x, px.y);
  postRT?.setSize(px.x, px.y);
  lensMat.uniforms.uRes.value.copy(px);
  lensMat.uniforms.uMaxBlur.value = (coarse ? 7.5 : 10) * renderer.getPixelRatio() * Math.max(1, innerWidth / 1400);
  camera.aspect = innerWidth / innerHeight;
  // a portrait phone sees as much to the sides: widen the lens
  camera.fov = camera.aspect < 1 ? 58 : 40;
  camera.updateProjectionMatrix();
  spores.setSize(px.x, px.y, camera.fov);
  dust.setSize(px.x, px.y, camera.fov);
  motes.setSize(px.x, px.y, camera.fov);
  gnats.setSize(px.x, px.y, camera.fov);
  (dewMaterial as THREE.ShaderMaterial).uniforms.uPx.value = px.y / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2));
}
addEventListener('resize', resize);
resize();

// ---- crawling and looking. Drag to turn your head, hold still to crawl where you look (drag while holding
// to steer; crawl straight into a trunk and you climb it), tap anywhere to throw spores at the sight in the middle of the screen. Keys: W or up crawls (shift runs, C crouches, space hops), S or down backs off, A D or left right
// turn your head.
// climbing: the trunk you are on, the angle round it (atan2 of z, x) and the height over its foot
const me = { x: 0, z: 0, y: 0, speed: 0, side: 0, bob: 0, hop: 0, vy: 0, dip: 0, dipV: 0, crouch: 0, climb: null as null | { t: Trunk; phi: number; h: number } };
const CLIMB_MAX = 2; // a bit up the trunk: high enough to look down on the moss and the ferns, not into the haze
const look = { yaw: 0, pitch: 0.12, tYaw: 0, tPitch: 0.12 }; // a little up: the fern over you
const PITCH_MIN = -0.6, PITCH_MAX = 0.85; // up far enough to see under a cap, not past it
// on a trunk you can look straight down past your feet
const clampPitch = (v: number) => THREE.MathUtils.clamp(v, me.climb ? -1.45 : PITCH_MIN, PITCH_MAX);
let holding = false;
let backing = false; // a finger held low on the screen: crawl backwards
const autoWalk = params.has('walk'); // ?walk: crawls by itself, for clips
const keys = new Set<string>();
const target = document.querySelector<HTMLElement>('.target')!;
let down = false, dragging = false;
let downAt = 0, downX = 0, downY = 0, lastX = 0, lastY = 0;
let holdTimer = 0;
let charging = false; // a mouse held down: a throw wound up
let look0 = { yaw: 0, pitch: 0 }; // where you looked when the finger went down: a flick up gives the look back
// the pointer lock (desktop, the pill bottom centre or L): the mouse itself is the look, no drag; click throws,
// hold the button to fling at the sight
const locked = () => document.pointerLockElement === canvas;
const lockPill = document.querySelector<HTMLButtonElement>('.lockpill')!;
const lock = () => { if (!fungarium.isOpen) canvas.requestPointerLock?.(); };
lockPill.addEventListener('click', lock);
document.addEventListener('pointerlockchange', () => document.body.classList.toggle('locked', locked()));
// turning: a screen height of drag turns about twice the field of view; held and dragged off the spot where the
// finger went down, you also keep turning that way, faster the further out, so a hairpin needs no second swipe
const HOP = 1.3; // m/s up off the moss: about nine centimetres high
const DRAG_TURN = 2.2, STEER_RATE = 2.4, STEER_DEAD = 14;
canvas.addEventListener('pointerdown', (e) => {
  if (!locked()) try { canvas.setPointerCapture(e.pointerId); } catch { /* a synthetic pointer */ }
  down = true; dragging = false;
  downAt = performance.now(); downX = lastX = e.clientX; downY = lastY = e.clientY;
  look0 = { yaw: look.tYaw, pitch: look.tPitch };
  clearTimeout(holdTimer);
  // held without sliding: a finger crawls; a mouse winds up a throw at the sight, let go to fling it (the keys crawl)
  const mouse = e.pointerType === 'mouse';
  holdTimer = window.setTimeout(() => {
    if (!down || dragging) return;
    if (mouse) { charging = true; target.classList.add('charge'); } else { holding = true; backing = downY > innerHeight * 0.78; }
  }, 220);
});
canvas.addEventListener('pointermove', (e) => {
  if (locked()) {
    // locked: mouse right looks right, up looks up, as in a shooter
    const k = THREE.MathUtils.degToRad(camera.fov) / innerHeight * 1.6;
    look.tYaw -= e.movementX * k;
    look.tPitch = clampPitch(look.tPitch - e.movementY * k);
    return;
  }
  if (!down) return;
  if (!dragging && Math.hypot(e.clientX - downX, e.clientY - downY) > 8) dragging = true;
  if (dragging) {
    const k = THREE.MathUtils.degToRad(camera.fov) / innerHeight * DRAG_TURN;
    // just looking you drag the world round; crawling you steer, so drag left and you turn left
    look.tYaw += (e.clientX - lastX) * k * (holding ? -1 : 1);
    // up and down the same as across: just looking, finger or mouse, you drag the world (up looks down; a mouse
    // pointing, up looking up, went against its own sideways drag); crawling, a finger steers: up looks up, as left
    // turns left
    const tilt = holding ? -1 : 1;
    look.tPitch = clampPitch(look.tPitch + (e.clientY - lastY) * k * tilt);
  }
  lastX = e.clientX; lastY = e.clientY;
});
const release = (e: PointerEvent) => {
  clearTimeout(holdTimer);
  const quick = performance.now() - downAt < 350;
  const tap = !holding && !dragging && !charging && quick;
  // a finger flicked up, quick and mostly straight: fling at the sight (and the look it dragged goes back)
  const dx = e.clientX - downX, dy = e.clientY - downY;
  const flick = e.pointerType !== 'mouse' && !holding && quick && dy < -40 && -dy > 1.5 * Math.abs(dx);
  if (flick) { look.tYaw = look0.yaw; look.tPitch = look0.pitch; }
  const fling = (charging || flick) && e.type === 'pointerup';
  down = false; holding = false; dragging = false; charging = false;
  target.classList.remove('charge');
  if (fling) throwAt();
  // a pinch sown where you clicked (locked, there is no pointer: at the sight)
  else if (tap && e.type === 'pointerup') { if (locked()) throwNear(); else throwNear(e.clientX, e.clientY); }
};
canvas.addEventListener('pointerup', release);
canvas.addEventListener('pointercancel', release);
// gyro (phones): turning and tilting the phone turns your head, on top of dragging. iOS asks first, from a tap.
// the mute, top right (or M)
const muteButton = document.querySelector<HTMLButtonElement>('.mute')!;
const showMute = () => { muteButton.classList.toggle('muted', sound.muted); muteButton.setAttribute('aria-pressed', String(sound.muted)); muteButton.ariaLabel = sound.muted ? 'Unmute' : 'Mute'; };
const toggleMute = () => { sound.mute(!sound.muted); showMute(); };
muteButton.addEventListener('click', toggleMute);
addEventListener('keydown', (e) => { if (e.code === 'KeyM' && !e.repeat) toggleMute(); });
showMute();

// botanical field-scanner annotations overlay (default ON; toggled via View options popover or I)
const annotations = new Annotations({ fungi, floor: floorBits, ferns, trees, oaks, boulders, puddles, squirrels, ants }, !params.has('noscan'));
const minimap = new Minimap({
  fungi, trees, oaks, boulders, puddles, squirrels,
  onTeleport: (wx, wz) => {
    const [tx, tz] = trees.collide(wx, wz, 0.08);
    const [ox, oz] = oaks.collide(tx, tz, 0.08);
    let [cx, cz] = boulders.collide(ox, oz, 0.08);
    for (const c of ferns.crowns) {
      const dx = cx - c.x, dz = cz - c.z, d = Math.hypot(dx, dz), min = 0.08;
      if (d < min && d > 1e-6) { cx = c.x + (dx / d) * min; cz = c.z + (dz / d) * min; }
    }
    me.climb = null;
    me.hop = 0; me.vy = 0; me.speed = 0; me.side = 0;
    me.x = cx; me.z = cz;
    const g = groundHeight(cx, cz);
    const pd = puddleAt(cx, cz);
    const surf = Math.max(g + 0.055 * mossAt(cx, g, cz), pd && pd.u < 1 ? pd.puddle.y : -Infinity);
    me.y = surf + 0.11;
    me.dipV = -0.14;
    shadowCentre.set(Infinity, 0, 0);
    const wet = !pd ? 0 : pd.u < 1.0 ? 1 : 1 - THREE.MathUtils.smoothstep(pd.u, 1.0, 1.15);
    forest.step(1.1, me.crouch, true, wet);
    if (wet > 0.4) puddles.splash(cx, cz, clock.elapsedTime, 1.0);
  },
});
// top-right eye button + View options popover (species overlay, map, shortcuts, high-res)
const viewButton = document.querySelector<HTMLButtonElement>('.viewbtn')!;
const viewMenu = document.querySelector<HTMLElement>('.viewmenu')!;
const viewSpecies = viewMenu.querySelector<HTMLInputElement>('input[data-view="species"]')!;
const viewMap = viewMenu.querySelector<HTMLInputElement>('input[data-view="map"]')!;
const viewShortcuts = viewMenu.querySelector<HTMLInputElement>('input[data-view="shortcuts"]')!;
const viewHighRes = viewMenu.querySelector<HTMLInputElement>('input[data-view="highres"]')!;
let viewOpen = false;
let showMap = true;
const setViewOpen = (on: boolean) => {
  viewOpen = on;
  viewMenu.classList.toggle('open', on);
  viewButton.classList.toggle('on', on);
  viewButton.setAttribute('aria-expanded', String(on));
  if (on && helpOpen) showTouchHelp(false);
};
const syncViewInputs = () => {
  viewSpecies.checked = annotations.enabled;
  viewMap.checked = showMap;
  viewShortcuts.checked = !document.body.classList.contains('hide-shortcuts');
  viewHighRes.checked = highRes;
};
viewSpecies.addEventListener('change', () => { annotations.setEnabled(viewSpecies.checked); });
viewMap.addEventListener('change', () => {
  showMap = viewMap.checked;
  document.body.classList.toggle('hide-map', !showMap);
});
viewShortcuts.addEventListener('change', () => {
  document.body.classList.toggle('hide-shortcuts', !viewShortcuts.checked);
});
viewHighRes.addEventListener('change', () => {
  highRes = viewHighRes.checked;
  dprLocked = !!fixedDpr || (coarse && highRes);
  curDpr = dprForQuality(highRes);
  resize();
});
viewButton.addEventListener('pointerdown', (e) => e.stopPropagation());
viewButton.addEventListener('click', (e) => { e.stopPropagation(); setViewOpen(!viewOpen); viewButton.blur(); });
viewMenu.addEventListener('pointerdown', (e) => e.stopPropagation());
viewMenu.addEventListener('click', (e) => e.stopPropagation());
addEventListener('pointerdown', (e) => {
  if (viewOpen && !viewMenu.contains(e.target as Node) && !viewButton.contains(e.target as Node)) setViewOpen(false);
});
addEventListener('keydown', (e) => {
  if (e.code === 'KeyI' && !e.repeat && !fungarium.isOpen) { annotations.toggle(); syncViewInputs(); }
  if (e.code === 'Escape' && viewOpen) { e.preventDefault(); setViewOpen(false); }
});
syncViewInputs();
const touch = params.has('touch') || coarse;
if (touch) document.body.classList.add('touch');

// frosted controls modal + ? help button (auto-opens at start on phones; opened via ? on desktop with full shortcut list)
const helpButton = document.querySelector<HTMLButtonElement>('.help')!;
const veil = document.querySelector<HTMLElement>('.veil')!;
let helpOpen = false;
const icon = (w: number, h: number, box: string, body: string) =>
  `<svg width="${w}" height="${h}" viewBox="${box}" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
const headphones =
  '<svg width="64" height="64" viewBox="0 0 24 24" aria-hidden="true"><path d="M4.5 13.6V11.6a7.5 7.5 0 0 1 15 0v2" fill="none" stroke="currentColor" stroke-width="0.8" stroke-linecap="round"/><g fill="currentColor"><rect x="3" y="13.2" width="3.1" height="6.6" rx="1.55"/><rect x="5.2" y="12.4" width="2.7" height="8.6" rx="1.35"/><rect x="17.9" y="13.2" width="3.1" height="6.6" rx="1.55"/><rect x="16.1" y="12.4" width="2.7" height="8.6" rx="1.35"/></g></svg>';
const controlsList = touch
  ? `<li>${icon(28, 20, '0 0 28 20', '<circle cx="14" cy="10" r="3" fill="currentColor" stroke="none" /><path d="M4.5 6.5 1 10l3.5 3.5M23.5 6.5 27 10l-3.5 3.5" />')}Drag to look</li>
     <li>${icon(28, 20, '0 0 28 20', '<circle cx="14" cy="10" r="3.5" fill="currentColor" stroke="none" /><circle cx="14" cy="10" r="8" />')}Hold to walk &amp; steer</li>
     <li>${icon(28, 20, '0 0 28 20', '<circle cx="14" cy="6" r="3.5" fill="currentColor" stroke="none" /><path d="M9.5 13.5 14 17.5l4.5-4" />')}Hold low to back away</li>
     <li>${icon(28, 20, '0 0 28 20', '<circle cx="14" cy="10" r="3.5" fill="currentColor" stroke="none" /><path d="M14 2v2.5M14 15.5V18M6 10h2.5M19.5 10H22" />')}Tap to sow / fling</li>`
  : `<li><i class="wasd"><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd></i><span>Walk &amp; turn</span></li>
     <li><kbd>Shift</kbd>Run</li>
     <li><kbd>Click / Hold</kbd>Sow &amp; fling</li>
     <li><span class="range"><kbd class="sq">1</kbd><span class="dash">-</span><kbd class="sq">9</kbd></span>Pick species</li>
     <li><kbd>Space</kbd>Jump</li>
     <li><kbd>C</kbd>Crouch</li>
     <li><kbd>F</kbd>Fungarium</li>
     <li><kbd>I</kbd>Species overlay</li>`;
veil.innerHTML = `<div class="card">
  <button class="card-close" type="button" aria-label="Close controls"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg></button>
  ${headphones}
  <b>Headphones recommended</b><i lang="ja">ヘッドホン推奨</i>
  <ul>${controlsList}</ul>
  <em></em>
</div>`;
const foot = veil.querySelector('em')!;
const closeBtn = veil.querySelector<HTMLButtonElement>('.card-close')!;
const showTouchHelp = (on: boolean, first = false) => {
  helpOpen = on;
  if (on && viewOpen) setViewOpen(false);
  if (on) foot.textContent = first ? 'Tap to begin' : '';
  veil.classList.toggle('open', on);
  helpButton.classList.toggle('on', on);
  helpButton.setAttribute('aria-expanded', String(on));
};
helpButton.addEventListener('click', () => { showTouchHelp(!helpOpen); helpButton.blur(); });
closeBtn.addEventListener('click', (e) => { e.stopPropagation(); showTouchHelp(false); closeBtn.blur(); });
veil.addEventListener('pointerdown', (e) => e.stopPropagation());
veil.addEventListener('click', (e) => { e.stopPropagation(); showTouchHelp(false); });
addEventListener('keydown', (e) => {
  if (e.code === 'Escape' && helpOpen) { e.preventDefault(); showTouchHelp(false); }
});
// Saved camera spots in localStorage + clipboard JSON copy/recall:
// - Alt+Shift+0..9 saves position + camera angle; Alt+0..9 recalls
// - Cmd/Ctrl+Alt+C copies current position JSON to clipboard; Cmd/Ctrl+P recalls valid JSON from clipboard
const SPOTS_KEY = 'codevember-16-spots';
type SavedSpot = { x: number; y?: number; z: number; yaw?: number; pitch?: number; crouch?: number };
const loadSpots = (): Record<string, SavedSpot> => {
  try { return JSON.parse(localStorage.getItem(SPOTS_KEY) || '{}') || {}; } catch { return {}; }
};
const saveSpots = (spots: Record<string, SavedSpot>) => {
  try { localStorage.setItem(SPOTS_KEY, JSON.stringify(spots)); } catch { /* private mode */ }
};
const spotToast = document.createElement('div');
spotToast.className = 'spot-toast';
document.body.appendChild(spotToast);
let spotToastTimer = 0;
const showSpotToast = (msg: string) => {
  spotToast.textContent = msg;
  spotToast.classList.add('show');
  clearTimeout(spotToastTimer);
  spotToastTimer = window.setTimeout(() => spotToast.classList.remove('show'), 1400);
};
const round4 = (n: number) => Math.round(n * 1e4) / 1e4;
const currentSpot = (): SavedSpot => ({
  x: round4(me.x), y: round4(me.y), z: round4(me.z),
  yaw: round4(look.yaw), pitch: round4(look.pitch), crouch: round4(me.crouch),
});
const isFiniteNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const parseSpot = (raw: string): SavedSpot | null => {
  try {
    const o = JSON.parse(raw.trim());
    if (!o || typeof o !== 'object' || !isFiniteNum(o.x) || !isFiniteNum(o.z)) return null;
    const spot: SavedSpot = { x: o.x, z: o.z };
    if (isFiniteNum(o.y)) spot.y = o.y;
    if (isFiniteNum(o.yaw)) spot.yaw = o.yaw;
    if (isFiniteNum(o.pitch)) spot.pitch = o.pitch;
    if (isFiniteNum(o.crouch)) spot.crouch = THREE.MathUtils.clamp(o.crouch, 0, 1);
    return spot;
  } catch { return null; }
};
const applySpot = (s: SavedSpot) => {
  me.climb = null;
  me.hop = 0; me.vy = 0; me.speed = 0; me.side = 0; wheelFwd = 0;
  me.x = s.x; me.z = s.z;
  if (isFiniteNum(s.y)) {
    me.y = s.y;
  } else {
    const g = groundHeight(s.x, s.z);
    const pd = puddleAt(s.x, s.z);
    const surf = Math.max(g + 0.055 * mossAt(s.x, g, s.z), pd && pd.u < 1 ? pd.puddle.y : -Infinity);
    me.y = surf + 0.11;
  }
  me.crouch = s.crouch ?? 0;
  if (isFiniteNum(s.yaw)) look.yaw = look.tYaw = s.yaw;
  if (isFiniteNum(s.pitch)) look.pitch = look.tPitch = s.pitch;
  shadowCentre.set(Infinity, 0, 0);
  foliage.canopyDirty = true;
};
const copyText = async (text: string) => {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.cssText = 'position:fixed;opacity:0;pointer-events:none';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  }
};
const viewCopyPos = viewMenu.querySelector<HTMLButtonElement>('button[data-action="copy-pos"]')!;
viewCopyPos.addEventListener('click', () => {
  void copyText(JSON.stringify(currentSpot())).then((ok) => showSpotToast(ok ? 'Copied position · Paste anywhere to restore' : 'Copy failed'));
  setViewOpen(false);
  viewCopyPos.blur();
});
addEventListener('paste', (e) => {
  if (fungarium.isOpen) return;
  const t = e.target as HTMLElement | null;
  if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
  const txt = e.clipboardData?.getData('text/plain');
  if (!txt) return;
  const s = parseSpot(txt);
  if (!s) return;
  e.preventDefault();
  applySpot(s);
  showSpotToast('Restored position');
});
addEventListener('keydown', (e) => {
  if (e.repeat || fungarium.isOpen) return;
  const cmd = e.metaKey || e.ctrlKey;
  // Cmd/Ctrl + Alt + C: copy current position JSON to clipboard
  if (cmd && e.altKey && !e.shiftKey && e.code === 'KeyC') {
    e.preventDefault();
    const json = JSON.stringify(currentSpot());
    void copyText(json).then((ok) => showSpotToast(ok ? 'Copied position' : 'Copy failed'));
    return;
  }
  // Cmd/Ctrl + P: read clipboard and recall if it contains valid position JSON
  if (cmd && !e.altKey && !e.shiftKey && e.code === 'KeyP') {
    e.preventDefault();
    if (!navigator.clipboard?.readText) { showSpotToast('Clipboard unavailable'); return; }
    void navigator.clipboard.readText().then((txt) => {
      const s = parseSpot(txt);
      if (!s) { showSpotToast('No valid position in clipboard'); return; }
      applySpot(s);
      showSpotToast('Recalled position');
    }).catch(() => showSpotToast('Clipboard read denied'));
    return;
  }
  if (!e.altKey || cmd) return;
  const m = /^Digit(\d)$/.exec(e.code);
  if (!m) return;
  e.preventDefault();
  const slot = m[1];
  const spots = loadSpots();
  if (e.shiftKey) {
    spots[slot] = currentSpot();
    saveSpots(spots);
    showSpotToast(`Saved spot ${slot}`);
  } else {
    const s = spots[slot];
    if (!s) { showSpotToast(`Spot ${slot} empty`); return; }
    applySpot(s);
    showSpotToast(`Spot ${slot}`);
  }
});
addEventListener('keydown', (e) => { if (!fungarium.isOpen && !e.altKey && !e.metaKey && !e.ctrlKey) keys.add(e.code); });
addEventListener('keyup', (e) => keys.delete(e.code));
addEventListener('blur', () => { keys.clear(); holding = false; down = false; });

/** Where a screen point's ray first meets the moss, or null. */
const ndc = new THREE.Vector2();
const rc = new THREE.Raycaster();
function groundAt(cx: number, cy: number) {
  ndc.set((cx / innerWidth) * 2 - 1, -(cy / innerHeight) * 2 + 1);
  rc.setFromCamera(ndc, camera);
  const o = rc.ray.origin, d = rc.ray.direction;
  for (let t = 0.03; t < 7; t += t < 1 ? 0.008 : 0.03) {
    const x = o.x + d.x * t, y = o.y + d.y * t, z = o.z + d.z * t;
    const g = groundHeight(x, z);
    const pd = puddleAt(x, z);
    const surf = Math.max(g + 0.055 * mossAt(x, g, z), pd && pd.u < 1 ? pd.puddle.y : -Infinity);
    if (y < surf) return new THREE.Vector3(x, pd && pd.u < 1 ? pd.puddle.y : g, z);
  }
  return null;
}

// the fungarium: pick what your spores grow, and watch it grow up close (tap the packet, or F)
let throwKind: FungusKind = 'funnel';
const fungarium = new Fungarium((kind) => { throwKind = kind; pouch.pick(kind, false); });
// the pouch in hand: the same choice, with number keys, the wheel or a tap on it; shift and a number plants one
// tapped, the packet opens the fungarium (a little notebook sat bottom left for that, for a while)
const pouch = new Pouch((kind) => { throwKind = kind; fungarium.select(kind); }, plantAt, () => fungarium.isOpen, () => { keys.clear(); fungarium.toggle(); });
// the specimens are drawn once things have settled, on the fungarium's own little renderer
setTimeout(() => pouch.setThumbs(fungarium.drawThumbs()), 1500);
fungarium.onThumbs = () => pouch.setThumbs(fungarium.thumbs);
/** Shift and a number: that species' specimen pushes up where you aim (the middle of the screen without a mouse). */
function plantAt(s: Species) {
  const hit = aimAt(0.45);
  pouch.pick(s.kind, true);
  fungi.spawn(s.kind, hit.x, fungusFoot(hit.x, hit.z), hit.z, { seed: s.seed, scale: s.scale });
  dropOldest();
}
// What you grow stays, up to so many; past that the oldest withers away (back into the moss over sixteen seconds),
// one for each new one. (They withered on a timer for a while, a minute or two after growing.)
const KEEP = coarse ? 100 : 300;
function dropOldest() {
  const standing = fungi.list.filter((c) => !c.key && c.wither === undefined);
  for (const c of standing.slice(0, Math.max(0, standing.length - KEEP))) c.wither = c.age;
}
addEventListener('keydown', (e) => {
  if (e.code === 'KeyF') { keys.clear(); if (locked()) document.exitPointerLock(); fungarium.toggle(); }
  if (e.code === 'KeyL' && !fungarium.isOpen && !coarse) { if (locked()) document.exitPointerLock(); else lock(); }
  // a hop: up off the moss and down again (from the moss, not off the bark)
  if (e.code === 'Space' && !fungarium.isOpen && !e.repeat) { e.preventDefault(); if (!me.climb && me.hop <= 0) me.vy = HOP; }
  if (e.code === 'Escape' && fungarium.isOpen) fungarium.close();
});
/** Where the sight in the middle of the screen lands: a squirrel if aimed at one, else the moss or a couple of steps ahead. */
function aimAt(far = 2.6) {
  const hit = groundAt(innerWidth / 2, innerHeight / 2);
  const sq = squirrels.pickRay(rc.ray.origin, rc.ray.direction, 11);
  if (sq) return sq.pos;
  if (hit) return hit;
  const d = rc.ray.direction;
  const l = Math.hypot(d.x, d.z) || 1;
  const x = camera.position.x + (d.x / l) * far, z = camera.position.z + (d.z / l) * far;
  const pd = puddleAt(x, z);
  return new THREE.Vector3(x, pd && pd.u < 1 ? pd.puddle.y : groundHeight(x, z), z);
}
const SOW_REACH = 1.05; // within this distance a click sows right on the moss; beyond it, the slingshot fires at once
/** Click or tap to sow near you, or automatically fire an immediate slingshot shot when aiming beyond reach or at a squirrel. */
function throwNear(cx = innerWidth / 2, cy = innerHeight / 2) {
  const hit = groundAt(cx, cy);
  // clicking a shy squirrel (on the moss or up on a trunk) automatically launches a slingshot shot straight at it
  const sq = squirrels.pickRay(rc.ray.origin, rc.ray.direction, 11);
  if (sq) { throwTo(sq.pos, true); return; }
  const o = camera.position, r = rc.ray.direction; // groundAt aimed the ray through the point
  const h = Math.hypot(r.x, r.z) || 1;
  // how far along the line of sight, measured flat
  const d = hit ? Math.hypot(hit.x - o.x, hit.z - o.z) : Infinity;
  if (d > SOW_REACH) {
    // beyond arm's reach: immediately launch a slingshot arc right to the clicked spot (or 2.6 m ahead in open air)
    const D = hit ? Math.min(d, 5.5) : 2.6;
    const x = o.x + (r.x / h) * D, z = o.z + (r.z / h) * D;
    const pd = puddleAt(x, z);
    const y = hit && d <= 5.5 ? hit.y : pd && pd.u < 1 ? pd.puddle.y : groundHeight(x, z);
    throwTo(new THREE.Vector3(x, y, z), true);
    return;
  }
  const D = Math.max(d, 0.45);
  const x = o.x + (r.x / h) * D, z = o.z + (r.z / h) * D;
  const pd = puddleAt(x, z);
  throwTo(new THREE.Vector3(x, pd && pd.u < 1 ? pd.puddle.y : groundHeight(x, z), z), false);
}
const SPORE_CAP_COL: Record<FungusKind, number> = {
  funnel: 0x9b6e24, finger: 0xd9a832, chanterelle: 0xe69e18, puffball: 0xd6cdb4,
  agaric: 0xc42212, porcini: 0x6b3e1e, slippery: 0x7c451c, morel: 0x5c422c, waxcap: 0x6a6358,
};
/** Flung at the sight, arcing over the moss like a grenade. */
function throwAt() { throwTo(aimAt(), true); }
function throwTo(hit: THREE.Vector3, far: boolean) {
  if (far) {
    target.classList.remove('fire');
    void target.offsetWidth; // restart the pulse
    target.classList.add('fire');
  }
  // not right at your own feet
  const fromCam = new THREE.Vector3(hit.x - camera.position.x, 0, hit.z - camera.position.z);
  if (fromCam.length() < 0.22) {
    fromCam.setLength(0.22);
    hit.set(camera.position.x + fromCam.x, 0, camera.position.z + fromCam.z);
    hit.y = groundHeight(hit.x, hit.z);
  }
  pouch.kick();
  // flung shots leave from the mushroom held in the right hand; close sowings release just ahead of the eye
  const from = far
    ? camera.localToWorld(new THREE.Vector3(0.045, -0.055, -0.17))
    : camera.position.clone().add(new THREE.Vector3(0, -0.03, 0)).addScaledVector(camera.getWorldDirection(new THREE.Vector3()), 0.15);
  const kind = throwKind;
  const land = (p: THREE.Vector3, size: number) => {
    const hitSq = squirrels.dustNear(p, 1.05, new THREE.Color(SPORE_CAP_COL[kind]));
    const pd = puddleAt(p.x, p.z);
    if (pd && pd.u < 1.0 && p.y <= pd.puddle.y + 0.15) {
      sound.plop(p, size);
      puddles.splash(p.x, p.z, clock.elapsedTime, 0.7 + 0.5 * size);
      if (pd.u < 0.94) return; // spores landing in open water ripple instead of sprouting underwater
    } else {
      sound.puff(p, size);
    }
    // if the shot hit a squirrel perched high up on a trunk, dust it without spawning floating mushrooms in mid-air
    if (hitSq && p.y > groundHeight(p.x, p.z) + 0.35) return;
    // the cloud settles first; then, one after another, they push up
    setTimeout(() => {
      fungi.spawn(kind, p.x, fungusFoot(p.x, p.z), p.z);
      dropOldest();
    }, 1200);
  };
  // sown: no throw, just a cloud let go there; flung: an arc over the moss and a burst where it lands
  if (far) {
    spores.throw(from, hit, (p) => land(p, 1));
    sound.whoosh(0.36 + from.distanceTo(hit) * 0.22); // as long as the flight
  }
  else {
    // the cloud is let go over the moss's top, not in it: down among the fronds it was hidden
    const g = groundHeight(hit.x, hit.z);
    spores.sow(new THREE.Vector3(hit.x, g + 0.055 * mossAt(hit.x, g, hit.z) + 0.035, hit.z));
    land(hit, 0.45);
  }
}

/** Distance to the first thing the view ray hits: the moss or a mushroom. The lens focuses there. */
const ray = new THREE.Vector3();
const FOCUS_FUNGI = 3; // only fungi this near are tried: past that the moss or a trunk is found anyway, and with
// hundreds sown, trying them all at every step of the ray was the cost
function focusDistance(fast = false) {
  camera.getWorldDirection(ray);
  const o = camera.position;
  const nearFungi = fungi.list.filter((c) => Math.hypot(c.x - o.x, c.z - o.z) < FOCUS_FUNGI + c.radius);
  const nearTrunks = trees.trunks.filter((t) => Math.hypot(t.x - o.x, t.z - o.z) < 8 + t.r * 1.6);
  const stepNear = fast ? 0.045 : 0.01;
  const stepFar = fast ? 0.2 : 0.04;
  for (let t = 0.03; t < 8; t += t < 1 ? stepNear : stepFar) {
    const x = o.x + ray.x * t, y = o.y + ray.y * t, z = o.z + ray.z * t;
    const pd = puddleAt(x, z);
    const surf = Math.max(groundHeight(x, z) + 0.05, pd && pd.u < 1 ? pd.puddle.y : -Infinity);
    if (y < surf) return t;
    if ((t < FOCUS_FUNGI && fungi.hit(x, y, z, nearFungi)) || trees.hit(x, y, z, nearTrunks)) return t;
  }
  return 8;
}

// Never quite still: a slow breath, the eye rising and falling a little and the head with it. Walking, the head
// looks about on its own, slowly this way and that and a little up and down, as one does going through a
// wood. Only the eye moves, not where you are or aim; none of it for those who ask for less motion.
const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
let breath = 0, roam = Math.random() * 100, roamW = 0;
let puffed = 0; // out of breath after a hop, fading
let stepAt = 0; // which footfall the gait is on
function alive(dt: number, walking: number) {
  if (still) return { yaw: 0, pitch: 0, up: 0 };
  const b0 = Math.sin(breath * 1.7);
  breath += dt;
  roam += dt;
  // heard too: in as the eye rises, out as it falls; deeper walking and for a while after a hop
  const b1 = Math.sin(breath * 1.7);
  if ((b0 < 0) !== (b1 < 0)) forest.breathe(b1 > 0, 0.6 + 0.6 * walking + puffed);
  roamW += (walking - roamW) * Math.min(1, dt * 1.5); // eases in and out, no snap when you stop
  const w = 1 - 0.5 * walking; // the breath is less with the walk carrying you
  return {
    yaw: (Math.sin(roam * 0.37) * 0.035 + Math.sin(roam * 0.17 + 2.0) * 0.025) * roamW,
    pitch: Math.sin(breath * 1.7) * 0.004 * w + Math.sin(roam * 0.29 + 1.0) * 0.015 * roamW,
    up: Math.sin(breath * 1.7 + 0.8) * 0.0006 * w,
  };
}

let wheelFwd = 0;
addEventListener('wheel', (e) => {
  if (fungarium.isOpen || helpOpen || viewOpen) return;
  if (Math.abs(e.deltaY) < 1) return;
  e.preventDefault();
  const dy = e.deltaMode === 1 ? e.deltaY * 24 : e.deltaY;
  wheelFwd = THREE.MathUtils.clamp(wheelFwd - dy * 0.018, -1.4, 2.2);
}, { passive: false });

function crawl(dt: number) {
  const keyFwd = (keys.has('KeyW') || keys.has('ArrowUp') || (holding && !backing) || autoWalk ? 1 : 0) - (keys.has('KeyS') || keys.has('ArrowDown') || (holding && backing) ? 0.5 : 0);
  const fwd = THREE.MathUtils.clamp(keyFwd + wheelFwd, -1.2, 2.2);
  wheelFwd *= Math.exp(-dt * 7.5);
  if (Math.abs(wheelFwd) < 0.005) wheelFwd = 0;
  const turn = (keys.has('KeyA') || keys.has('ArrowLeft') ? 1 : 0) - (keys.has('KeyD') || keys.has('ArrowRight') ? 1 : 0);
  // with the pointer locked the mouse turns, so A and D (and the side arrows) step sideways, as in a shooter
  const strafe = locked() && !me.climb ? -turn : 0;
  if (!strafe && !locked()) look.tYaw += turn * dt * 2.2;
  // held and dragged out sideways: keep turning that way, like a stick
  if (holding && !locked()) {
    const off = lastX - downX, out = Math.max(0, Math.abs(off) - STEER_DEAD) / (Math.min(innerWidth, innerHeight) * 0.3);
    look.tYaw -= Math.sign(off) * Math.min(1, out) * STEER_RATE * dt;
  }
  // C held: crouch, the eye down among the frond tips, creeping at half the pace; shift held: run, twice the pace
  const crouching = keys.has('KeyC') && !me.climb;
  me.crouch += ((crouching ? 1 : 0) - me.crouch) * Math.min(1, dt * 7);
  const run = (keys.has('ShiftLeft') || keys.has('ShiftRight') ? 2 : 1) * (1 - 0.5 * me.crouch);
  me.speed += (fwd * 0.36 * run - me.speed) * Math.min(1, dt * 4);
  me.side += (strafe * 0.26 * run - me.side) * Math.min(1, dt * 4);
  const fx = -Math.sin(look.yaw), fz = -Math.cos(look.yaw); // you crawl where you look
  // two feet, a step each side: slower than an ant's patter, each step a little shove forward as it pushes off
  const pace = Math.hypot(me.speed, me.side);
  const walking = Math.min(1, pace / 0.2);
  me.bob += dt * (2 + 16 * pace);
  // a footfall each time the eye comes down, heard
  const stepWet = (x: number, z: number) => {
    const pd = puddleAt(x, z);
    return !pd ? 0 : pd.u < 1.0 ? 1 : 1 - THREE.MathUtils.smoothstep(pd.u, 1.0, 1.15);
  };
  const stepNow = Math.floor(me.bob / Math.PI);
  if (stepNow !== stepAt) {
    if (walking > 0.25 && !me.climb && me.hop <= 0) {
      const wet = stepWet(me.x, me.z);
      forest.step(0.5 + 0.5 * walking, me.crouch, stepNow % 2 === 0, wet);
      if (wet > 0.5) puddles.splash(me.x, me.z, clock.elapsedTime, 0.65);
    }
    stepAt = stepNow;
  }
  puffed = Math.max(0, puffed - dt * 0.12);
  const shove = 1 + 0.35 * Math.sin(me.bob * 2) * walking;
  if (me.climb) climb(dt, fx, fz, me.speed * shove);
  else walk(dt, fx, fz, me.speed * shove);
  // eased a little: a head turning, not a mouse
  look.yaw += (look.tYaw - look.yaw) * Math.min(1, dt * 10);
  look.pitch += (look.tPitch - look.pitch) * Math.min(1, dt * 10);
  // on two feet: the eye lifts over each step and dips as the foot comes down (twice a stride), sways to the
  // side the weight is on and rolls a little with it, and the head nods with each footfall
  const heave = (Math.abs(Math.sin(me.bob)) - 0.64) * 0.005 * walking;
  const lean = Math.sin(me.bob) * walking;
  const a = alive(dt, walking);
  // a hop: thrown up, falling back; landing, the knees give a little and spring back
  if (me.hop > 0 || me.vy > 0) {
    me.vy -= 9.8 * dt;
    me.hop += me.vy * dt;
    if (me.hop <= 0) {
      me.dipV -= Math.min(0.35, -me.vy * 0.3); me.hop = 0; me.vy = 0;
      const wet = stepWet(me.x, me.z);
      forest.step(1.6, me.crouch, true, wet); forest.step(1.2, me.crouch, false, wet); puffed = Math.min(1, puffed + 0.5);
      if (wet > 0.4) puddles.splash(me.x, me.z, clock.elapsedTime, 1.3);
    }
  }
  me.dipV += (-me.dip * 260 - me.dipV * 22) * dt;
  me.dip += me.dipV * dt;
  const sx = -fz, sz = fx; // your right
  const y = me.y + heave + a.up + me.hop + me.dip * 0.5 - me.crouch * 0.055;
  camera.position.set(me.x + sx * lean * 0.0025, y, me.z + sz * lean * 0.0025);
  camera.rotation.set(look.pitch + Math.sin(me.bob * 2 + 0.6) * 0.006 * walking + a.pitch, look.yaw + a.yaw, -lean * 0.012);
  camera.updateMatrixWorld();
  return { fx, fz };
}

/** On the ground: over the moss, round the stipes, and up a trunk if you crawl straight into one. */
function walk(dt: number, fx: number, fz: number, v: number) {
  me.x += fx * v * dt - fz * me.side * dt;
  me.z += fz * v * dt + fx * me.side * dt;
  // the tight bunch of stipes at a fern's crown is solid; the fronds you crawl under; small fungi you crawl over
  const [tx, tz] = trees.collide(me.x, me.z, 0.05);
  const [ox, oz] = oaks.collide(tx, tz, 0.05);
  const [cx, cz] = boulders.collide(ox, oz, 0.05);
  if (v > 0.05 && (cx !== me.x || cz !== me.z)) {
    // pushed off a trunk while crawling at it head on: start up it
    const t = trees.trunks.reduce((a, b) => (Math.hypot(b.x - me.x, b.z - me.z) - b.r < Math.hypot(a.x - me.x, a.z - me.z) - a.r ? b : a));
    const ox = cx - t.x, oz = cz - t.z, d = Math.hypot(ox, oz);
    // (not looking down: climbing down facing the bark lets you off without catching you again)
    if (-(fx * ox + fz * oz) / d > 0.75 && look.pitch > -0.35) me.climb = { t, phi: Math.atan2(oz, ox), h: me.y - trunkFoot(t) };
  }
  me.x = cx; me.z = cz;
  for (const c of ferns.crowns) {
    const dx = me.x - c.x, dz = me.z - c.z, d = Math.hypot(dx, dz), min = 0.05;
    if (d < min && d > 1e-6) { me.x = c.x + (dx / d) * min; me.z = c.z + (dz / d) * min; }
  }
  // a worm's eye: just over the moss, rising and falling with it, a slow heave while crawling
  const g = groundHeight(me.x, me.z);
  const pd = puddleAt(me.x, me.z);
  const surf = Math.max(g + 0.055 * mossAt(me.x, g, me.z), pd && pd.u < 1 ? pd.puddle.y : -Infinity);
  const ground = surf + 0.11; // just over the frond tips or water surface
  me.y += (ground - me.y) * Math.min(1, dt * 6);
}

/**
 * On a trunk: you crawl over the bark where you look. Facing the trunk, forward is up; facing away, down; to
 * the side, round it. Looking up or down adds to it. Climb down to the moss and you are on the ground again.
 */
function climb(dt: number, fx: number, fz: number, v: number) {
  const c = me.climb!;
  const nx = Math.cos(c.phi), nz = Math.sin(c.phi); // out of the bark
  const cp = Math.cos(look.pitch), sp = Math.sin(look.pitch);
  let up = -(fx * nx + fz * nz) * cp + sp, round = (-fx * nz + fz * nx) * cp;
  const l = Math.hypot(up, round);
  if (l > 1) { up /= l; round /= l; }
  v *= 0.7; // slower up a trunk than over the moss
  c.h = Math.min(CLIMB_MAX, c.h + up * v * dt);
  const R = trunkRadius(c.t, c.phi, c.h) + 0.11; // the eye a worm's height off the bark
  c.phi += (round * v * dt) / R;
  const x = c.t.x + Math.cos(c.phi) * R, z = c.t.z + Math.sin(c.phi) * R, y = trunkFoot(c.t) + c.h;
  // eased onto the bark, so getting on is a move and not a jump
  const k = Math.min(1, dt * 10);
  me.x += (x - me.x) * k; me.z += (z - me.z) * k; me.y += (y - me.y) * k;
  // down at the moss: off the trunk
  const g = groundHeight(x, z);
  if (up * v < 0 && y < g + 0.055 * mossAt(x, g, z) + 0.11) {
    me.climb = null;
    look.tPitch = clampPitch(look.tPitch);
  }
}

// first build: everything in range before the first frame, so you do not start in a void
me.y = groundHeight(0, 0) + 0.055 * mossAt(0, groundHeight(0, 0), 0) + 0.11;
crawl(0);
while (world.update(me.x, me.z, 0, -1, 64) > 0);
for (let i = 0; i < 200 && props.update(me.x, me.z); i++);
for (let i = 0; i < 200 && ferns.update(me.x, me.z); i++);
trees.update(me.x, me.z);
pines.update(trees.trunks, me.x, me.z);
for (let i = 0; i < 300 && floorBits.update(me.x, me.z); i++);
puddles.update(me.x, me.z);
for (let i = 0; i < 40 && boulders.update(me.x, me.z); i++);
placeFarFloor(me.x, me.z);
// a few already standing in front of you when you arrive
fungi.spawn('funnel', 0.05, fungusFoot(0.05, -0.38), -0.38, { grown: true, seed: 11, scale: 1.1 });
fungi.spawn('finger', -0.16, fungusFoot(-0.16, -0.5), -0.5, { grown: true, seed: 5 });
renderShadow(new THREE.Vector3(0, 0, -1.5));

const clock = new THREE.Clock();
const sunScreen = new THREE.Vector3();
const camDir = new THREE.Vector3();
let focus = 1;
// dev: tuning handles in the console
if (import.meta.env.DEV) Object.assign(window, { renderShadow, foliage, oaks, pines, boulders, floorBits, puddles, squirrels, sound, forest, trees, ants, ferns, props, fungi, fungarium, spores, throwAt, shellMat, lensMat, atmosMat, camera, aoPass, lens, atmos, beautyRT, scene, renderer, composer, world, me, look });
// loading (as day 12's ink drawing): the splash, a card in the middle, over the forest drawn as a golden wire mesh
// (everything in its plain geometry, the moss's shells one sheet). Once the models are in and the picture's
// shaders compiled, and the card has been up two seconds and a half, the card goes and the picture fades in over
// the mesh's last frame. A tap on the card lets you in at once.
const splash = document.querySelector<HTMLElement>('.splash');
let loading = !!splash && !document.body.classList.contains('clean');
let revealNow = false;
const wireMat = new THREE.MeshBasicMaterial({ color: 0xe0b56c, wireframe: true, transparent: true, opacity: 0.08, depthWrite: true });
const WIRE_BG = new THREE.Color(0x120e08);
// (the mesh goes into the dark with distance, so it has depth)
const wireFog = new THREE.Fog(WIRE_BG, 0.4, 9);
if (!loading) { document.body.classList.remove('loading'); splash?.remove(); }
else {
  const shown = performance.now();
  splash!.addEventListener('pointerdown', (e) => { e.stopPropagation(); revealNow = true; });
  Promise.all([loadModels(), renderer.compileAsync(scene, camera).catch(() => {})])
    .then(() => setTimeout(() => { revealNow = true; }, Math.max(0, 2500 - (performance.now() - shown))));
}
/** the mesh drawn instead of the picture; on the last one, kept in a canvas over the page and faded out */
function drawWire() {
  scene.overrideMaterial = wireMat;
  scene.fog = wireFog;
  renderer.setClearColor(WIRE_BG);
  renderer.setRenderTarget(null);
  renderer.render(scene, camera);
  scene.overrideMaterial = null;
  scene.fog = null;
  renderer.setClearColor(BG);
  if (!revealNow) return;
  const snap = document.createElement('canvas');
  snap.className = 'wiresnap';
  snap.width = canvas.width; snap.height = canvas.height;
  snap.getContext('2d')!.drawImage(canvas, 0, 0); // (now, before the frame is handed on: no preserved buffer needed)
  document.body.append(snap);
  loading = false;
  document.body.classList.remove('loading');
  if (touch && !document.body.classList.contains('clean')) showTouchHelp(true, true);
  splash!.classList.add('gone');
  setTimeout(() => splash!.remove(), 1000);
  // the picture's first frames underneath first, then the mesh fades off them
  requestAnimationFrame(() => requestAnimationFrame(() => snap.classList.add('gone')));
  setTimeout(() => snap.remove(), 2000);
}

// the look panel: grade, depth of field, light and air
if (params.has('debug')) lookboard({ lens: lensMat, atmos: atmosMat, focus: focusHold, sun: { deg: THREE.MathUtils.radToDeg(SUN_UP), set: setSunHeight }, canopy: { canvas: foliage.canopyCanvas, box: foliage.canopyBox, camera, light: lightDir } });
// the vegetation panel: each kind taken away to see what it does
if (params.has('debug')) vegboard([
  { name: 'spruce trunks', objects: trees.levels },
  { name: 'spruce boughs', objects: [foliage.boughs, foliage.model] },
  { name: 'scots pines', objects: [pines.root] },
  { name: 'birch trunks', objects: trees.birches },
  { name: 'birch leaves', objects: [foliage.leaves] },
  { name: 'oaks', objects: [oaks.root] },
  { name: 'ferns', objects: [ferns.root] },
  { name: 'fungi', objects: [fungi.group] },
  { name: 'boulders', objects: [boulders.root] },
  { name: 'leaves, sorrel', objects: [floorBits.root] },
  { name: 'grass, flowers', objects: floorBits.flora },
  { name: 'puddles', objects: [puddles.root] },
  { name: 'squirrels', objects: [squirrels.root] },
], () => shadowCentre.set(Infinity, 0, 0), [
  // to the nearest oak, a crown's width off on its sunny side, looking up at it
  { label: 'go to oak', run: () => {
    const o = oaks.oaks.slice().sort((a, b) => Math.hypot(a.x - me.x, a.z - me.z) - Math.hypot(b.x - me.x, b.z - me.z))[0];
    if (!o) return;
    const a = Math.atan2(lightDir.z, lightDir.x);
    me.x = o.x + Math.cos(a) * 12 * o.s; me.z = o.z + Math.sin(a) * 12 * o.s;
    look.yaw = look.tYaw = Math.atan2(-(o.x - me.x), -(o.z - me.z)); look.pitch = look.tPitch = 0.4;
  } },
  // to the nearest puddle, standing right at its bank looking across it toward the sun
  { label: 'go to puddle', run: () => {
    const p = puddles.list.slice().sort((a, b) => Math.hypot(a.x - me.x, a.z - me.z) - Math.hypot(b.x - me.x, b.z - me.z))[0];
    if (!p) return;
    const d = Math.max(p.rx, p.rz) * 0.95 + 0.14;
    me.x = p.x - SUN_FLAT.x * d; me.z = p.z - SUN_FLAT.y * d;
    look.yaw = look.tYaw = Math.atan2(-(p.x - me.x), -(p.z - me.z)); look.pitch = look.tPitch = -0.22;
  } },
  // to a squirrel, keeping just outside its flee range so you can watch it or lob spores at it
  { label: 'go to squirrel', run: () => {
    const sq = squirrels.list.slice().sort((a, b) => Math.hypot(a.x - me.x, a.z - me.z) - Math.hypot(b.x - me.x, b.z - me.z))[0];
    if (!sq) return;
    const a = Math.atan2(lightDir.z, lightDir.x) + 0.6;
    me.x = sq.x - Math.cos(a) * 4.7; me.z = sq.z - Math.sin(a) * 4.7;
    look.yaw = look.tYaw = Math.atan2(-(sq.x - me.x), -(sq.z - me.z));
    look.pitch = look.tPitch = THREE.MathUtils.clamp(Math.atan2(sq.y + 0.12 - (groundHeight(me.x, me.z) + 0.14), 4.7), -0.4, 0.7);
  } },
]);

// Optional live performance HUD (?fps, ?bench, or ?debug) + Three.js Stats graph + mobile adaptive DPR scaler
const bench = params.has('bench');
const showPerf = params.has('fps') || bench || params.has('debug');
const stats = showPerf ? (() => {
  const s = new Stats();
  s.showPanel(0); // 0: fps, 1: ms, 2: mb (tap to cycle)
  s.dom.style.cssText = 'position:fixed;top:10px;left:10px;z-index:9999;cursor:pointer;opacity:0.9';
  for (const ev of ['pointerdown', 'pointerup', 'touchstart']) s.dom.addEventListener(ev, (e) => e.stopPropagation());
  document.body.appendChild(s.dom);
  return s;
})() : null;
const fpsEl = showPerf ? (() => {
  const el = document.createElement('div');
  el.style.cssText = 'position:fixed;top:10px;left:96px;z-index:9999;padding:4px 8px;border-radius:6px;background:rgba(16,13,9,0.78);color:#e6d5b8;font:11px/1.35 ui-monospace,SFMono-Regular,Menlo,monospace;letter-spacing:0.02em;pointer-events:none;white-space:nowrap';
  document.body.appendChild(el);
  renderer.info.autoReset = false;
  return el;
})() : null;
let peakEl: HTMLElement | null = null;
if (bench) {
  // Touch-friendly A/B profiler bar to isolate the exact bottleneck live on a phone
  const bar = document.createElement('div');
  bar.style.cssText = 'position:fixed;top:64px;left:10px;z-index:9999;display:flex;flex-wrap:wrap;gap:5px;max-width:calc(100vw - 20px)';
  for (const ev of ['pointerdown', 'pointerup', 'touchstart', 'click']) bar.addEventListener(ev, (e) => e.stopPropagation());
  const btn = (label: string, onClick: (b: HTMLButtonElement) => void) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.style.cssText = 'padding:5px 8px;border-radius:6px;border:1px solid rgba(230,213,184,0.35);background:rgba(16,13,9,0.82);color:#e6d5b8;font:11px/1 ui-monospace,SFMono-Regular,Menlo,monospace;cursor:pointer';
    b.addEventListener('click', () => onClick(b));
    bar.appendChild(b);
    return b;
  };
  const dprs = [0.95, 0.75, 0.60];
  let di = 0;
  btn(`DPR ${curDpr.toFixed(2)}`, (b) => {
    dprLocked = true;
    di = (di + 1) % dprs.length;
    curDpr = dprs[di];
    resize();
    b.textContent = `DPR ${curDpr.toFixed(2)}`;
  });
  let dofOn = true;
  btn('DOF ON', (b) => {
    dofOn = !dofOn;
    lensMat.uniforms.uAperture.value = dofOn ? 0.22 : 0;
    b.textContent = `DOF ${dofOn ? 'ON' : 'OFF'}`;
    b.style.opacity = dofOn ? '1' : '0.55';
  });
  const shellSteps = [SHELLS, 4, 1];
  let si = 0;
  btn(`SHELLS ${SHELLS}`, (b) => {
    si = (si + 1) % shellSteps.length;
    world.maxShells = shellSteps[si];
    world.applyPerf();
    b.textContent = `SHELLS ${world.maxShells}`;
  });
  btn('FRONDS ON', (b) => {
    world.showFronds = !world.showFronds;
    world.applyPerf();
    b.textContent = `FRONDS ${world.showFronds ? 'ON' : 'OFF'}`;
    b.style.opacity = world.showFronds ? '1' : '0.55';
  });
  btn('FLORA ON', (b) => {
    floorBits.root.visible = !floorBits.root.visible;
    b.textContent = `FLORA ${floorBits.root.visible ? 'ON' : 'OFF'}`;
    b.style.opacity = floorBits.root.visible ? '1' : '0.55';
  });
  btn('FERNS ON', (b) => {
    ferns.root.visible = !ferns.root.visible;
    b.textContent = `FERNS ${ferns.root.visible ? 'ON' : 'OFF'}`;
    b.style.opacity = ferns.root.visible ? '1' : '0.55';
  });
  peakEl = document.createElement('div');
  peakEl.style.cssText = 'flex-basis:100%;padding:3px 7px;border-radius:6px;background:rgba(16,13,9,0.78);color:#f0c97d;font:10px/1.3 ui-monospace,SFMono-Regular,Menlo,monospace;pointer-events:none';
  peakEl.textContent = 'peak: waiting…';
  bar.appendChild(peakEl);
  document.body.appendChild(bar);
}
let peakMs = 0, peakAt = 0, peakText = '';
let lastFrameAt = performance.now();
let avgMs = 16.7;
let avgJsMs = 2.0;
let lastDprAdjust = 0;
let lastHudAt = 0;
let focusTarget = 1;
let lastFocusAt = -999;
let lastMapAt = -999;
let lastScanAt = -999;
const shadowTargetCentre = new THREE.Vector3();

renderer.setAnimationLoop(() => {
  stats?.begin();
  const frameNow = performance.now();
  const rawMs = frameNow - lastFrameAt;
  lastFrameAt = frameNow;
  if (rawMs > 1 && rawMs < 150) avgMs += (rawMs - avgMs) * 0.1;
  const dt = Math.min(clock.getDelta(), 0.05);
  shellMat.uniforms.uTime.value = clock.elapsedTime;
  const { fx, fz } = crawl(dt);
  shellMat.uniforms.uWalker.value.set(me.x, me.y + me.hop - 0.11, me.z, me.crouch);
  shellMat.uniforms.uWalkDir.value.set(fx, fz);
  pouch.update(dt, me.bob, Math.min(1, Math.abs(me.speed) / 0.2));
  fungi.update(dt, clock.elapsedTime, me.x, me.z);
  // the ones growing near you creak now and then, each kind in its own voice
  // (unevenly: each waits a random while, long or short, and now and then two or three come in a run)
  const tNow = clock.elapsedTime;
  for (const c of fungi.list) {
    if (c.grown || c.age <= 0) continue;
    const g = c.age / c.end;
    if (g < 0.03 || g > 0.97) continue;
    const next = creakNext.get(c);
    if (next === undefined) { creakNext.set(c, tNow + Math.random() * 1.5); continue; }
    if (tNow < next) continue;
    creakAt.set(c.x, c.y + c.height * 0.5, c.z);
    sound.creak(creakAt, c.kind);
    const burst = Math.random() < 0.3;
    creakNext.set(c, tNow + (burst ? 0.12 + 0.3 * Math.random() : -Math.log(1 - Math.random()) * 1.3 + 0.15));
  }
  spores.update(dt, clock.elapsedTime);
  dust.update(groundHeight(me.x, me.z));
  motes.update(groundHeight(me.x, me.z));
  gnats.update(me.x, me.z);
  // Budget at most ONE heavy streaming/shadow build per frame so walking or turning never stacks stalls
  let busy = false;
  const t0 = performance.now();
  const wBefore = world.chunks.size;
  world.update(me.x, me.z, fx, fz, 1);
  const tw = performance.now() - t0;
  if (tw > 3.5 || (coarse && world.chunks.size !== wBefore)) busy = true;

  const t1 = performance.now();
  if (!busy) {
    if (props.update(me.x, me.z)) busy = true;
  }
  let tfn = 0;
  if (!busy) {
    const tf0 = performance.now();
    if (ferns.update(me.x, me.z, dt)) busy = true;
    tfn = performance.now() - tf0;
  }
  trees.update(me.x, me.z);
  pines.update(trees.trunks, me.x, me.z);
  oaks.update(me.x, me.z);
  foliage.update(trees.trunks, camera.position);
  let tfl = 0;
  if (!busy) {
    const tl0 = performance.now();
    if (floorBits.update(me.x, me.z)) busy = true;
    tfl = performance.now() - tl0;
  }
  puddles.update(me.x, me.z);
  let tb = 0;
  if (!busy) {
    const tb0 = performance.now();
    if (boulders.update(me.x, me.z)) busy = true;
    tb = performance.now() - tb0;
  }
  ants.update(dt, me.x, me.z, trees.trunks);
  squirrels.update(dt, me.x, me.z, fx, fz, trees.trunks);
  if (!busy) placeFarFloor(me.x, me.z);
  const tRest = performance.now() - t1 - tfn - tfl - tb;

  // shadow map: centre on the walker (360° radius 3.5 m) so turning your head NEVER re-renders shadows;
  // walking only re-renders every ~0.65 m (desktop) / ~1.1 m (phone) and never on the same frame as a streaming build
  shadowTargetCentre.set(me.x, me.y, me.z);
  const now = performance.now();
  const wantShadow = shadowTargetCentre.distanceTo(shadowCentre) > (coarse ? 1.1 : 0.65) || fungi.changed;
  let tsh = 0;
  if (!busy && wantShadow && now - lastShadow > (coarse ? 1200 : 450)) {
    const ts0 = performance.now();
    renderShadow(shadowTargetCentre);
    tsh = performance.now() - ts0;
    world.changed = false;
    fungi.changed = false;
    ferns.changed = false;
    trees.changed = false;
    lastShadow = now;
  }
  // autofocus on whatever is straight ahead (20 Hz on desktop / 10 Hz on phones saves per-frame raymarch CPU)
  if (frameNow - lastFocusAt > (coarse ? 100 : 50)) {
    lastFocusAt = frameNow;
    focusTarget = focusDistance(coarse);
  }
  focus += (focusTarget - focus) * Math.min(1, dt * 5);
  lensMat.uniforms.uFocus.value = focusHold.hold ? focusHold.at : focus;
  atmosMat.uniforms.uInvProj.value.copy(camera.projectionMatrixInverse);
  atmosMat.uniforms.uCamWorld.value.copy(camera.matrixWorld);
  atmosMat.uniforms.uTime.value = shellMat.uniforms.uTime.value;
  // where the sun is on screen, for the shafts; they fade out as it goes behind you
  sunScreen.copy(camera.position).addScaledVector(lightDir, 50).project(camera);
  atmosMat.uniforms.uSunUv.value.set(sunScreen.x * 0.5 + 0.5, sunScreen.y * 0.5 + 0.5);
  atmosMat.uniforms.uSunOn.value = THREE.MathUtils.smoothstep(camera.getWorldDirection(camDir).dot(lightDir), 0.0, 0.5);
  atmosMat.uniforms.uAspect.value = camera.aspect;
  atmosMat.uniforms.uGroundY.value = groundHeight(me.x, me.z);
  if (loading) { drawWire(); forest.update(dt); stats?.end(); return; }
  // Mobile adaptive DPR: gently nudge between 0.75 and 0.95 only if sustained FPS drops below ~30
  if (coarse && !dprLocked && clock.elapsedTime > 3.5 && frameNow - lastDprAdjust > 2500) {
    if (avgMs > 34 && curDpr > 0.75) {
      curDpr = Math.max(0.75, +(curDpr - 0.05).toFixed(2));
      lastDprAdjust = frameNow;
      resize();
    } else if (avgMs < 19 && curDpr < 0.95) {
      curDpr = Math.min(0.95, +(curDpr + 0.05).toFixed(2));
      lastDprAdjust = frameNow;
      resize();
    }
  }
  if (fpsEl) renderer.info.reset();
  const tr0 = performance.now();
  renderer.setRenderTarget(beautyRT);
  renderer.render(scene, camera);
  if (postRT) {
    // beautyRT -> postRT (atmos fog/mist/beams + spores/dust) -> screen (macro DOF + film grade)
    renderer.setRenderTarget(postRT);
    renderer.render(atmosQuad, atmosCam);
    const auto = renderer.autoClear;
    renderer.autoClear = false;
    renderer.render(fxScene, camera);
    renderer.autoClear = auto;
    renderer.setRenderTarget(null);
    renderer.render(lensQuad, atmosCam);
  } else {
    renderer.setRenderTarget(null);
    composer.render();
  }
  const tRnd = performance.now() - tr0;
  if (!fungarium.isOpen && !document.body.classList.contains('clean')) {
    if (frameNow - lastScanAt > 33) {
      const scanDt = Math.min(0.1, (frameNow - lastScanAt) / 1000);
      lastScanAt = frameNow;
      annotations.update(scanDt > 0 ? scanDt : dt, camera);
    }
    if (showMap && frameNow - lastMapAt > 50) {
      lastMapAt = frameNow;
      minimap.update(me.x, me.z, look.yaw, camera.fov, clock.elapsedTime);
    }
  }
  const ta0 = performance.now();
  forest.update(dt);
  const tAud = performance.now() - ta0;
  const jsMs = performance.now() - frameNow;
  avgJsMs += (jsMs - avgJsMs) * 0.15;
  if (peakEl) {
    if (frameNow - peakAt > 2500 || rawMs > peakMs) {
      peakMs = frameNow - peakAt > 2500 ? rawMs : Math.max(peakMs, rawMs);
      peakAt = frameNow;
      peakText = `peak ${rawMs.toFixed(0)}ms (js ${jsMs.toFixed(1)}) | w:${tw.toFixed(1)} fn:${tfn.toFixed(1)} fl:${tfl.toFixed(1)} b:${tb.toFixed(1)} sh:${tsh.toFixed(1)} rst:${tRest.toFixed(1)} rnd:${tRnd.toFixed(1)} aud:${tAud.toFixed(1)}`;
    }
  }
  if (fpsEl && frameNow - lastHudAt > 250) {
    lastHudAt = frameNow;
    const r = renderer.info.render;
    const triOf = (root: THREE.Object3D) => {
      let tot = 0;
      root.traverseVisible((o) => {
        const m = o as THREE.Mesh;
        if (!m.geometry) return;
        const g = m.geometry;
        const base = g.index ? g.index.count / 3 : (g.attributes.position?.count ?? 0) / 3;
        const inst = (m as THREE.InstancedMesh).isInstancedMesh
          ? (m as THREE.InstancedMesh).count
          : (g as THREE.InstancedBufferGeometry).isInstancedBufferGeometry
            ? (g as THREE.InstancedBufferGeometry).instanceCount
            : 1;
        tot += base * inst;
      });
      return Math.round(tot / 1000);
    };
    const brk = `w:${triOf(world.root)}k fol:${triOf(foliage.root)}k pn:${triOf(pines.root)}k ok:${triOf(oaks.root)}k tr:${triOf(trees.root)}k bl:${triOf(boulders.root)}k fn:${triOf(ferns.root)}k fl:${triOf(floorBits.root)}k fg:${triOf(fungi.group)}k sq:${triOf(squirrels.root)}k`;
    fpsEl.textContent = `${Math.round(1000 / Math.max(avgMs, 1))} fps · ${avgMs.toFixed(1)}ms (js ${avgJsMs.toFixed(1)}) · ${r.calls}c · ${(r.triangles / 1000).toFixed(0)}k · dpr ${renderer.getPixelRatio().toFixed(2)} | ${brk}`;
    if (peakEl && peakText) peakEl.textContent = peakText;
  }
  stats?.end();
});
