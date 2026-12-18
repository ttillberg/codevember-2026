import { houseInspector } from './towerInspect';
import { foldAnchors, foldSchedule, loweredRoofSpan } from './towerFold';
import { paper } from './towerPaper';
import { framePacer, towerProfile } from './towerProfile';
import { towerWater } from './towerWater';
import { foldingStrips, sectionInstances, uprightWall } from './towerBatches';
import { streetLighting, sconce, wallPool, fixtureMaterial, lightPool } from './towerLanterns';
import { instanceSlots, towerVisibility } from './towerVisibility';
import { skylight } from './towerSkylight';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { terraceNetwork } from './towerTerraceMesh';
import { bridgeNetwork, building } from './towerBridges';
import { leaveStreet, spiralRoad } from './towerRoad';
import { roofSupports } from './towerSupport';
import { facadeFolds, trim } from './towerDetails';
import { nightStars, paperMoon } from './towerMoon';
import { startsAtNight } from './towerTheme';
import { paperCraft } from './towerPaperCraft';
import { cloudLight } from './towerCloudLight';
import { towerClouds } from './towerClouds';
import { furnish, card } from './towerRooms';
import * as THREE from 'three';
import { backgroundPlanner, type Arrival } from './towerBackground';
import { frontDistance, horizon, openingProgress, towerPlanner, towerSpin } from './towerPlanner';
import { foldTime, foldProgress, glidePose, landingFlex, sampleFlight } from './towerPacking';
import { buildHouseNet, generateHouseSpec, MM, type RoofType } from './origamiHouseNet';
import { buildOrigamiHouseRig, createOrigamiMaterials, PAPER_THICK, type OrigamiHouseRig, type WallOpening } from './origamiPaperMesh';

// Choose once at launch so rotation never rebuilds the town.
const mobile = matchMedia('(pointer: coarse), (max-width: 700px)').matches;
const params = new URLSearchParams(location.search);
const debug = params.has('debug') && !['0', 'false', 'off'].includes(params.get('debug')!);
document.body.classList.toggle('debug', debug);
const options = mobile ? new URLSearchParams() : params;
const loading = document.querySelector<HTMLElement>('#loading')!;
const progress = loading.querySelector('progress')!;
let lastPaint = performance.now();
async function showProgress(value: number) {
  progress.value = value;
  // Yield between batches so the browser can paint and respond on mobile.
  await new Promise(resolve => requestAnimationFrame(() => setTimeout(resolve, 0)));
  lastPaint = performance.now();
}
performance.mark('tower-start');
const halfRadius = mobile || options.get('halfRadius') === '1';
const lightShadows = options.get('lightShadows') === '1';
const withFurniture = !mobile && options.get('interiors') !== '0';
const canvas = document.querySelector('canvas')!;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(mobile ? 1 : Math.min(devicePixelRatio, 2));
renderer.toneMapping = THREE.NeutralToneMapping;
renderer.toneMappingExposure = 1.02;
renderer.shadowMap.enabled = !mobile;
renderer.shadowMap.type = THREE.PCFShadowMap;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(34, 1, 0.25, 350);
const theme = document.querySelector<HTMLButtonElement>('#theme')!;
let night = startsAtNight(params.get('day'));
const lampStrength = { value: 1 };
const lampClock = { value: new THREE.Vector2() }; // current time, last nightfall
// Render straight to the antialiased canvas with fixed exposure.
function resize() {
  renderer.setSize(innerWidth, innerHeight);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
}
resize();
window.addEventListener('resize', resize);

const cameraYaw = 0.6;
const moonlight = paperMoon(cameraYaw);
const stars = nightStars(renderer.getPixelRatio());
scene.add(moonlight.moon, stars);
const backdrop = '#dddddc';
const sun = new THREE.DirectionalLight();
sun.castShadow = true;
sun.shadow.mapSize.setScalar(lightShadows ? 1024 : 2048);
sun.shadow.bias = -0.00032;
sun.shadow.normalBias = 0.045;
sun.shadow.radius = 2.4;
Object.assign(sun.shadow.camera, { left: -32, right: 32, top: 32, bottom: -32, far: 130 });
sun.shadow.camera.updateProjectionMatrix();
const fill = new THREE.DirectionalLight();
fill.position.set(-38, 26, -24);
const ambient = new THREE.HemisphereLight();
scene.add(sun, sun.target, fill, ambient);
const seabed = new THREE.MeshStandardMaterial({ color: backdrop });
const ground = new THREE.Mesh(new THREE.PlaneGeometry(800, 800), seabed);
ground.rotation.x = -Math.PI / 2;
ground.receiveShadow = true;
// One rotating world. Cameras and lights stay in scene coordinates.
const tower = new THREE.Group();
tower.add(ground);
scene.add(tower);
const glow = cloudLight(tower);
const sconces = sectionInstances(tower, sconce, fixtureMaterial);
const washes = sectionInstances(tower, wallPool, lightPool);
const terraces = terraceNetwork(tower, !lightShadows);
const bridges = bridgeNetwork(tower, !lightShadows);
const road = options.get('road') === '1' ? spiralRoad(tower) : undefined;

const supports = roofSupports();

const coast = document.querySelector<HTMLAudioElement>('#coast');
const soundButton = document.querySelector<HTMLButtonElement>('#sound');
if (coast && soundButton) {
  const syncSoundButton = () => {
    soundButton.setAttribute('aria-pressed', String(!coast.paused));
    soundButton.title = coast.paused ? 'Play wind and seagulls' : 'Mute wind and seagulls';
  };
  coast.onplay = coast.onpause = syncSoundButton;
  soundButton.onclick = event => {
    if (coast.paused) void coast.play().catch(syncSoundButton);
    else coast.pause();
    if (event.detail) soundButton.blur();
  };
}

const waterButton = document.querySelector<HTMLButtonElement>('#water')!;
const starsButton = document.querySelector<HTMLButtonElement>('#stars')!;
let waterRequested = params.get('water') === '1';
let starsEnabled = params.get('stars') !== '0';
let waterEnabled = false;
const skyColor = new THREE.Color();
scene.background = skyColor;
const fog = new THREE.Fog(backdrop, 115, 310);
const daySky = new THREE.Color(backdrop).convertLinearToSRGB();
const nightSky = new THREE.Color('#060b1b').convertLinearToSRGB();
const daySun = new THREE.Color('#ffdfb4'), nightSun = new THREE.Color('#a1c9ff');
const dayFill = new THREE.Color(paper), nightFill = new THREE.Color('#889eff');
const dayAmbient = new THREE.Color('#ffffff'), nightAmbient = new THREE.Color('#879bdf');
const dayGround = new THREE.Color('#f1f0ee'), nightGround = new THREE.Color('#453255');
let dusk = Number(night);
let sweepFrom = dusk, sweepStart = -Infinity;
function updateLighting(value: number) {
  dusk = value;
  const { lerp, smoothstep } = THREE.MathUtils;
  skyColor.lerpColors(daySky, nightSky, dusk).convertSRGBToLinear();
  fog.color.copy(skyColor);
  moonlight.setNight(dusk);
  stars.material.uniforms.fade.value = smoothstep(dusk, .36, .96);
  stars.visible = starsEnabled && dusk > .36;
  sun.color.lerpColors(daySun, nightSun, dusk);
  sun.intensity = lerp(2.85, .61, dusk);
  fill.color.lerpColors(dayFill, nightFill, dusk);
  fill.intensity = lerp(.28, .68, dusk);
  ambient.color.lerpColors(dayAmbient, nightAmbient, dusk);
  ambient.groundColor.lerpColors(dayGround, nightGround, dusk);
  ambient.intensity = lerp(2.15, .19, dusk);
  lampStrength.value = smoothstep(dusk, .06, .75);
  streetLighting(lampStrength.value);
}
function applyTheme() {
  waterEnabled = !night && waterRequested;
  waterButton.hidden = night;
  starsButton.hidden = !night;
  waterButton.setAttribute('aria-pressed', String(waterRequested));
  starsButton.setAttribute('aria-pressed', String(starsEnabled));
  scene.fog = waterEnabled ? null : fog;
  updateLighting(dusk);
  theme.setAttribute('aria-pressed', String(night));
  theme.title = night ? 'Switch to daylight' : 'Switch to dark mode';
}
applyTheme();
theme.addEventListener('click', event => {
  night = !night;
  sweepFrom = dusk;
  sweepStart = performance.now();
  if (night && dusk === 0) lampClock.value.y = time;
  applyTheme();
  const url = new URL(location.href);
  url.searchParams.set('day', night ? '0' : '1');
  history.replaceState(history.state, '', url);
  if (event.detail) theme.blur();
});

const materials = createOrigamiMaterials(renderer.capabilities.getMaxAnisotropy(), {
  enableProjection: false, singlePassDuplex: true,
});
materials.setOutsideColor(paper);
materials.inside.color.set('#fffefd');
materials.edge.color.set('#f7f7f6');
const sheet = materials.duplexSlots![0];
sheet.bumpScale = 0.012;
card.bumpMap = sheet.bumpMap;
card.bumpScale = sheet.bumpScale;
trim.bumpMap = sheet.bumpMap;
trim.bumpScale = sheet.bumpScale;

// Interior lights start only once the house has settled.
function lantern(rig: OrigamiHouseRig) {
  const progress = { value: 0 };
  const boundaries = Array.from({ length: 5 }, () => new THREE.Vector4(0, 0, 0, 100));
  const schedule = Array.from({ length: 5 }, () => new THREE.Vector2());
  const height = { value: rig.net.spec.H * MM * 0.86 };
  function light(source: THREE.MeshStandardMaterial, paper: boolean, upright = false) {
    const mat = source.clone();
    mat.customProgramCacheKey = () => 'central-lamp-' + paper + '-' + upright;
    mat.onBeforeCompile = (shader, renderer) => {
      source.onBeforeCompile(shader, renderer);
      if (upright) {
        shader.vertexShader = 'attribute float paperFace;\n' + shader.vertexShader
          .replace('vPaperFaceY = objectNormal.y;', 'vPaperFaceY = paperFace;')
          .replace('vec4 panelUp = vec4(0.0, 1.0, 0.0, 0.0);', 'vec4 panelUp = vec4(1.0, 0.0, 0.0, 0.0);');
      }
      Object.assign(shader.uniforms, { uLampStrength: lampStrength, uLampClock: lampClock, uHeight: height,
        uBoundaries: { value: boundaries }, uSchedule: { value: schedule } });
      shader.vertexShader = `varying vec3 vHouse;
        flat varying float vSettled;
        #ifdef USE_INSTANCING
          attribute vec3 housePosition;
          attribute float settledAt;
        #endif
      ` + shader.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
        #ifdef USE_INSTANCING
          vSettled = settledAt;
          vHouse = housePosition;
        #else
          vSettled = -1.;
          vHouse = vec3(0.);
        #endif`);
      shader.fragmentShader = `
        varying vec3 vHouse;
        flat varying float vSettled;
        uniform float uHeight, uLampStrength;
        uniform vec2 uLampClock, uSchedule[5];
        uniform vec4 uBoundaries[5];

        // Fixed per room and instance. Only the fade depends on elapsed time.
        vec3 lampTint(float seed) {
          float tint = fract(seed * 23.47);
          if (tint < .26) return vec3(1.12, .34, .085);
          if (tint < .72) return vec3(1., .51, .18);
          return vec3(.89, .69, .44);
        }
        float roomLight(float seed, float age, float occupancy) {
          vec3 pick = fract(seed * vec3(13.71, 31.37, 7.93));
          if (pick.x > occupancy) return 0.;
          bool dusk = vSettled <= uLampClock.y;
          float delay = dusk ? .08 + .72 * pick.y : .25 + 8. * pick.y;
          float on = smoothstep(delay, delay + (dusk ? .26 : .85), age);
          if (pick.z > .32) return on;
          // At most one quiet interval per minute, with long holds on both sides.
          float phase = mod(age, 62. + 37. * pick.x);
          float off = 19. + 52. * pick.z + 7. * pick.y;
          float back = off + 12. + 9. * pick.x;
          return on * (1. - smoothstep(off, off + 1.1, phase) + smoothstep(back, back + 1.2, phase));
        }
      ` + shader.fragmentShader.replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        if (uLampStrength > 0. && vSettled >= 0. && submerged <= 0.) {
          vec4 boundary = uBoundaries[0];
          vec2 schedule = uSchedule[0];
          for (int i = 1; i < 5; i++) {
            if (vHouse.y >= uBoundaries[i].w) {
              boundary = uBoundaries[i];
              schedule = uSchedule[i];
            }
          }
          float side = dot(vHouse.xz, boundary.xy) - boundary.z;
          float adjacent = smoothstep(-0.008, 0.008, side);
          float age = uLampClock.x - max(vSettled, uLampClock.y);
          float house = fract(vSettled * .618034);
          vec2 seeds = house + schedule;
          vec3 mainLight = lampTint(seeds.x) * roomLight(seeds.x, age, .84);
          vec3 sideLight = lampTint(seeds.y) * roomLight(seeds.y, age, .49);
          float down = uHeight - vHouse.y;
          float radius = length(vHouse.xz);
          float cone = 1.0 - smoothstep(0.18, 1.12, radius / max(0.08, down));
          float direct = smoothstep(0.0, 0.3, down) * cone * 3.2 /
            (1.0 + radius * radius + down * down * 0.16);
          float bounce = 0.85 / (1.0 + 0.6 * radius * radius + 0.08 * down * down);
          float face = ${paper ? 'smoothstep(0.0, 0.8, vPaperFaceY)' : '1.0'};
          reflectedLight.directDiffuse += diffuseColor.rgb *
            uLampStrength * face * mix(mainLight * (direct + bounce), sideLight * (0.18 + bounce), adjacent);
        }`);
    };
    return mat;
  }
  const lit = light(materials.duplexSlots![0], true);
  rig.baseMesh.material = lit;
  rig.panels.forEach(({ mesh }) => { mesh.material = lit; });
  return { lit, upright: light(materials.duplexSlots![0], true, true), furniture: light(card, false), progress, boundaries, schedule };
}

// Each upper floor rides a crease on the front wall. Counter-rotate it
// as the wall rises so the sheets separate like a pop-up book.
function floorSheets(rig: OrigamiHouseRig, index: number, lamp: ReturnType<typeof lantern>) {
  const { W, D, H, levels, architecture } = rig.net.spec;
  const front = rig.panels.get('front')!.pivot;
  const weights = Array.from({ length: levels }, (_, i) =>
    architecture?.facades.front.levels[i]?.heightWeight ?? 1);
  const unit = H * MM / weights.reduce((sum, w) => sum + w, 0);
  const hinges: THREE.Group[] = [];
  let height = 0;
  function addRoom(floor: THREE.Mesh, i: number) {
    const room = furnish(floor, 703 + index * 7919 + i * 4937, lamp.furniture, unit * weights[i], withFurniture);
    const { x, z } = room.normal;
    const offset = 0.5 + z * (i ? i * PAPER_THICK : 0);
    lamp.boundaries[i].set(x, z, offset, height);
    lamp.schedule[i].copy(room.lightSeeds);
    return room.fold;
  }
  const rooms = [addRoom(rig.baseMesh, 0)];
  for (let i = 1; i < levels; i++) {
    height += unit * weights[i - 1];
    const hinge = new THREE.Group();
    hinge.position.set(0, i * PAPER_THICK, height);
    front.add(hinge);
    const sheet = new THREE.Mesh(
      new THREE.BoxGeometry(W * MM - 2 * PAPER_THICK, PAPER_THICK, D * MM - 2 * PAPER_THICK),
      rig.baseMesh.material,
    );
    sheet.position.z = -D * MM / 2 + i * PAPER_THICK;
    sheet.receiveShadow = true;
    hinge.add(sheet);
    rooms.push(addRoom(sheet, i));
    hinges.push(hinge);
  }
  return () => {
    // Follow the actual gap between sheets, including roof-first folds.
    const opening = Math.abs(Math.sin(front.rotation.x));
    for (const room of rooms) room(opening);
    for (const hinge of hinges) hinge.quaternion.copy(front.quaternion).invert();
  };
}

// Rebase the hinge tree on a selected face. Its fully folded transform
// is the reference, so every route ends in the same upright house.
function createFold(rig: OrigamiHouseRig, anchor: string, raiseFloors: () => void) {
  const schedule = foldSchedule(rig.net, anchor);
  const panel = rig.panels.get(anchor);
  const frame = rig.houseGroup;
  const target = new THREE.Matrix4();
  const current = new THREE.Matrix4();
  function panelTransform(out: THREE.Matrix4) {
    out.identity();
    for (let node: THREE.Object3D | null = panel?.pivot ?? null; node && node !== frame; node = node.parent) {
      node.updateMatrix();
      out.premultiply(node.matrix);
    }
    return out;
  }
  for (const id of rig.panelIds) rig.updatePanelVisual(id, 1, 0, false);
  panelTransform(target);
  let lastFlight = -1;
  function foldPanels(flight: number) {
    const t = foldTime(flight);
    const common = foldProgress(t);
    for (const panel of schedule) {
      rig.updatePanelVisual(panel.id, panel.progress(t, common), 0, false);
    }
    raiseFloors();
    if (panel) {
      panelTransform(current).invert().premultiply(target);
      current.decompose(frame.position, frame.quaternion, frame.scale);
    }
    rig.setFoldLinesVisible(common.wall > 0.14 && t < 0.48);
  }
  return (flight: number, deployed = 0) => {
    // At touchdown the paper stops moving while the facade keeps opening.
    if (flight !== lastFlight) {
      foldPanels(flight);
      lastFlight = flight;
    }
    // Carry the cutouts on the sheet from frame zero. Roof hinges close
    // very late, so give the smaller folds their own longer interval.
    for (const detail of rig.details) {
      const roofDetail = detail.windRole === 'chimney' || detail.windRole === 'dormer';
      const progress = roofDetail ? THREE.MathUtils.smoothstep(flight, 0.62, 0.98)
        : THREE.MathUtils.smoothstep(deployed, 0, 0.7);
      detail.pivot.rotation[detail.axis] = detail.targetAngle * progress;
    }
  };
}

// Measure in house space so the turning tower never changes a clearance test.
function measure(root: THREE.Object3D) {
  const box = new THREE.Box3();
  const part = new THREE.Box3();
  function visit(obj: THREE.Object3D, parent: THREE.Matrix4) {
    if (!obj.visible) return;
    obj.updateMatrix();
    const matrix = obj.matrixWorld.multiplyMatrices(parent, obj.matrix);
    if (obj instanceof THREE.Mesh) {
      if (!obj.geometry.boundingBox) obj.geometry.computeBoundingBox();
      box.union(part.copy(obj.geometry.boundingBox).applyMatrix4(matrix));
    }
    for (const child of obj.children) visit(child, matrix);
  }
  visit(root, new THREE.Matrix4());
  return box;
}

const seed = Number(options.get('seed') ?? 1701) >>> 0;
const capacity = 64;
interface FoldingRoof {
  lower: (progress: number) => void;
}
const rooftops = new Map<string, FoldingRoof>();
type HouseVariant = [roof: RoofType, floors: 1 | 2 | 3 | 4 | 5];
function makeHouse([roofType, levels]: HouseVariant, i: number) {
  const spec = generateHouseSpec(i + 1, { houses: 1, topology: 'cross', roofType, levels, seed: 201 + i });
  const pointed = roofType === 'hip' || roofType === 'spire';
  const pitch = roofType === 'spire' ? 0.96 : roofType === 'mansard' ? 1.05 : 0.5 + (i % 3) * 0.11;
  const net = buildHouseNet({
    ...spec, yawOffset: 0, W: 30, D: 30, H: 11 * levels + 4,
    pitch, mansardLip: 0, gableProfile: 'classic', mansardRatio: roofType === 'mansard' ? 0.62 : 0,
    parapetH: 0, hasChimney: roofType === 'gable' || roofType === 'mansard', dormerCount: roofType === 'gable' ? 1 : 0,
  });
  const openings: WallOpening[] = [];
  const rig = buildOrigamiHouseRig(net, materials, false, 'city', openings);
  rig.root.rotation.y = 0;
  rig.setWindowOpen('random', 0.35);
  rig.setPaperRelief(1);
  rig.baseMesh.castShadow = true;
  const anchors = foldAnchors(net, i, seed);
  const lamp = lantern(rig);
  const furnitureMaterial = lamp.furniture;
  const raiseFloors = floorSheets(rig, i, lamp);
  const folds = anchors.map(anchor => createFold(rig, anchor, raiseFloors));
  let foldHouse = folds[0];
  foldHouse(1, 1);
  const upright = measure(rig.root);
  const extent = Math.max(-upright.min.x, upright.max.x, -upright.min.z, upright.max.z);
  const scale = Math.min(1, 1.5 / extent);
  // Keep the trim pressed against the paper for the whole flight.
  const details = facadeFolds(rig, openings, i);
  const { fold: foldTrim, access, fences, walk, walls } = details;
  foldTrim(0);
  const drop = 6 + i % 4;
  const scaleMatrix = new THREE.Matrix4().makeScale(scale, scale, scale);
  const routesInFlight = folds.map(fold => {
    const path = sampleFlight(t => {
      fold(t);
      return measure(rig.root).applyMatrix4(scaleMatrix);
    }, drop);
    const box = path.poses[0];
    const radius = new THREE.Vector3().max(box.max).max(box.min.clone().negate()).length();
    return { path, radius };
  });
  // Only the final, fully deployed pose is baked into the static instances.
  foldHouse(1, 1);
  foldTrim(1);
  rig.root.updateMatrixWorld(true);

  // Fade coverage in shadow-map space. The pattern stays fixed between
  // frames and the existing PCF filter softens the transition.
  const depth = new THREE.MeshDepthMaterial();
  depth.onBeforeCompile = shader => {
    shader.uniforms.uApproach = lamp.progress;
    shader.fragmentShader = 'uniform float uApproach;\n' + shader.fragmentShader.replace(
      '#include <clipping_planes_fragment>',
      `#include <clipping_planes_fragment>
       float coverage = smoothstep(0.35, 0.82, uApproach);
       float threshold = fract(52.982 * fract(dot(gl_FragCoord.xy, vec2(0.06711, 0.005838))));
       if (threshold >= coverage) discard;`,
    );
  };
  const casters: THREE.Mesh[] = [];
  const stripsToBatch = new Set<THREE.Mesh>(details.strips);
  // Keep the original panel geometry and duplex material. Only moving houses
  // need a live skeleton. Recycle the oldest instances far below the camera.
  const parts: { mesh: THREE.InstancedMesh; local: THREE.Matrix4; gate?: THREE.Group }[] = [];
  const roofs: THREE.InstancedMesh[] = [];
  const optional = new Map<THREE.Mesh, THREE.BufferGeometry[]>();
  const paving: THREE.BufferGeometry[] = [];
  walk.traverse(obj => { if (obj instanceof THREE.Mesh) optional.set(obj, paving); });
  const fromFront = walls[0].matrixWorld.clone().invert();
  const facades = walls.map(wall => {
    const face = wall.parent!;
    return { face, pivot: face.parent! };
  });
  const wallTransforms = walls.map(wall => wall.matrixWorld.clone().multiply(fromFront));
  const routes = access.map(({ root, feet, rail }) => {
    const pieces: THREE.BufferGeometry[] = [];
    root.traverse(obj => { if (obj instanceof THREE.Mesh) optional.set(obj, pieces); });
    rail?.forEach(p => p.applyMatrix4(root.matrixWorld));
    return { root, rail, feet: feet.map(p => p.applyMatrix4(root.matrixWorld)), pieces };
  });
  const petals: ((matrix: THREE.Matrix4, index: number, progress: number) => void)[] = [];
  // Batch all settled furniture panels for this house in one draw.
  const furniture: THREE.BufferGeometry[] = [];
  const exterior: THREE.BufferGeometry[] = [];
  const uprightPieces: THREE.BufferGeometry[] = [];
  const fixtures: { batch: typeof sconces; local: THREE.Matrix4 }[] = [];
  const panels = new Map([...rig.panels.values()].map(panel => [panel.mesh, panel]));
  rig.root.traverseVisible(obj => {
    if (!(obj instanceof THREE.Mesh)) return;
    if (obj.geometry === sconce || obj.geometry === wallPool) {
      fixtures.push({ batch: obj.geometry === sconce ? sconces : washes, local: obj.matrixWorld.clone() });
      return;
    }
    if (!stripsToBatch.has(obj) && (obj.material === trim || obj.castShadow)) {
      casters.push(obj);
      obj.customDepthMaterial = depth;
    }
    if (obj.material === trim && !fences.has(obj)) {
      (optional.get(obj) ?? exterior).push(obj.geometry.clone().applyMatrix4(obj.matrixWorld));
      return;
    }
    if (obj.material === lamp.lit || obj.material === furnitureMaterial) {
      const coords = obj.geometry.getAttribute('position').clone();
      coords.applyMatrix4(obj.matrixWorld);
      obj.geometry.setAttribute('housePosition', coords);
    }
    const panel = panels.get(obj);
    if (panel?.stage === 'wall' && obj.material === lamp.lit) {
      uprightPieces.push(uprightWall(obj));
      return;
    }
    if (obj.material === furnitureMaterial) {
      furniture.push(obj.geometry.clone().applyMatrix4(obj.matrixWorld));
      return;
    }
    const mesh = new THREE.InstancedMesh(obj.geometry, obj.material, capacity);
    mesh.castShadow = obj.castShadow || (!lightShadows && fences.has(obj));
    mesh.receiveShadow = obj.receiveShadow || fences.has(obj);
    mesh.count = 0;
    mesh.frustumCulled = false;
    tower.add(mesh);
    const local = obj.matrixWorld.clone();
    parts.push({ mesh, local });
    if (fences.has(obj)) {
      const folded = new THREE.Matrix4();
      const turn = new THREE.Matrix4();
      petals.push((matrix, index, progress) => {
        folded.multiplyMatrices(matrix, local).multiply(turn.makeRotationX(-progress * Math.PI / 2));
        mesh.setMatrixAt(index, folded);
        mesh.instanceMatrix.needsUpdate = true;
      });
      return;
    }

    if (panel?.stage === 'roof' || panel?.stage === 'cap') roofs.push(mesh);
    if (!pointed || panel?.stage !== 'roof') return;
    // Shorten the slope as the peak descends so all four tips stay together.
    const hinge = panel.pivot.matrixWorld.clone();
    const relative = hinge.clone().invert().multiply(local);
    const span = new THREE.Vector3(1, 1, 1);
    const rotation = new THREE.Matrix4();
    const world = new THREE.Matrix4();
    petals.push((matrix, index, progress) => {
      const length = loweredRoofSpan(pitch, progress);
      if (panel.hingeAxis3D.x) span.z = length;
      else span.x = length;
      rotation.makeRotationAxis(panel.hingeAxis3D, pitch * progress).scale(span);
      world.multiplyMatrices(matrix, hinge).multiply(rotation).multiply(relative);
      mesh.setMatrixAt(index, world);
      mesh.instanceMatrix.needsUpdate = true;
    });
  });
  function batch(pieces: THREE.BufferGeometry[], material: THREE.Material, gate?: THREE.Group) {
    const mesh = new THREE.InstancedMesh(mergeGeometries(pieces), material, capacity);
    mesh.count = 0;
    mesh.frustumCulled = false;
    mesh.receiveShadow = material === trim || material === lamp.upright;
    mesh.castShadow = mesh.receiveShadow && !(lightShadows && material === trim);
    tower.add(mesh);
    const local = new THREE.Matrix4();
    parts.push({ mesh, local, gate });
    return local;
  }
  if (uprightPieces.length) batch(uprightPieces, lamp.upright);
  if (furniture.length) batch(furniture, furnitureMaterial);
  batch(exterior, trim);
  const walkTransform = batch(paving, trim, walk);
  for (const route of routes) batch(route.pieces, trim, route.root);
  const group = new THREE.Group();
  const strips = foldingStrips(details.strips, trim);
  strips.frustumCulled = strips.visible = false;
  strips.receiveShadow = true;
  strips.castShadow = !lightShadows;
  group.add(rig.root, strips);
  group.scale.setScalar(scale);
  group.updateMatrix();
  group.matrixAutoUpdate = false;
  group.visible = false;
  for (const { mesh } of parts) mesh.userData.drawGroup = 'Settled';
  group.traverse(obj => { obj.userData.drawGroup = 'Folding'; });
  const settledAt = new THREE.InstancedBufferAttribute(new Float32Array(capacity), 1);
  for (const { mesh } of parts) {
    if (mesh.geometry.hasAttribute('housePosition')) mesh.geometry.setAttribute('settledAt', settledAt);
  }
  const instances = instanceSlots(parts, settledAt);
  const slots: ReturnType<typeof instances.add>[] = [];
  const retire: (() => void)[] = [];
  let cursor = 0;
  let reserved: ReturnType<typeof building>;
  let flight: Arrival | undefined;
  let previous: FoldingRoof | undefined;
  let removeTerrace: (() => void) | undefined;
  let touchdown: number | undefined;
  const hidden = new THREE.Matrix4().makeScale(0, 0, 0);
  function settle() {
    const { center, halfSize } = reserved.envelope;
    const slot = slots[cursor] ??= instances.add(center, halfSize.length() + 1);
    slot.center = center;
    settledAt.setX(slot.index, touchdown! + 1.25);
    settledAt.needsUpdate = true;
    const stamp = settledAt.getX(slot.index);
    const houseSeed = stamp * .618034 % 1;
    const inverseLanding = group.matrix.clone().invert();
    const windows = reserved.ports.flatMap(({ point }, index) => {
      const opening = openings[index];
      if (opening.door) return [];
      const local = point.clone().applyMatrix4(inverseLanding);
      const boundary = lamp.boundaries[opening.level];
      const side = local.x * boundary.x + local.z * boundary.y > boundary.z;
      const seed = houseSeed + lamp.schedule[opening.level][side ? 'y' : 'x'];
      const center = point.clone();
      center.y += .4 * scale;
      return [{ point: center, side, seed }];
    });
    const removeWindows = glow.register(windows, stamp);
    const removeRoof = supports.add(group.matrix, roofs, slot);
    const removeFixtures = fixtures.map(({ batch, local }) =>
      batch.add(new THREE.Matrix4().multiplyMatrices(group.matrix, local), center, halfSize.length() + 1));
    const removeStrings = routes.flatMap(({ root, rail }) => root.visible && rail
      ? [bridges.rail(rail[0].clone().applyMatrix4(group.matrix), rail[1].clone().applyMatrix4(group.matrix), stamp)]
      : []);
    const removeLinks = retire[cursor];
    retire[cursor] = () => {
      removeWindows(); removeRoof(); removeLinks();
      removeFixtures.forEach(remove => remove());
      removeStrings.forEach(remove => remove());
    };
    for (const { mesh, local, gate } of parts) {
      mesh.setMatrixAt(slot.index, gate && !gate.visible ? hidden : new THREE.Matrix4().multiplyMatrices(group.matrix, local));
      mesh.instanceMatrix.needsUpdate = true;
    }
    if (petals.length && flight) {
      const matrix = group.matrix.clone();
      rooftops.set(flight.plot.ring + "/" + flight.plot.index, {
        lower: progress => petals.forEach(turn => turn(matrix, slot.index, progress)),
      });
    }
    cursor = (cursor + 1) % capacity;
    group.visible = false;
    // Detached rigs don't need a full matrix traversal as the tower spins.
    group.removeFromParent();
    flight = undefined;
  }
  const landing = new THREE.Matrix4();
  const flex = new THREE.Matrix4();
  let impact: ReturnType<typeof landingFlex>;
  const pose = new THREE.Matrix4();
  function launch(plan: Arrival, house: ReturnType<typeof building>) {
    flight = plan;
    foldHouse = folds[plan.foldIndex];
    touchdown = undefined;
    strips.visible = false;
    const plotKey = plan.plot.ring + "/" + plan.plot.index;
    previous = rooftops.get(plotKey);
    rooftops.delete(plotKey);
    if (plan.terrace?.peer) {
      const { peer } = plan.terrace;
      const peerKey = peer.ring + "/" + peer.index;
      const first = previous, second = rooftops.get(peerKey);
      rooftops.delete(peerKey);
      previous = { lower(t) { first?.lower(t); second?.lower(t); } };
    }
    if (plan.terrace) removeTerrace = terraces.add(plan.terrace, plan.start, plan.duration);
    landing.copy(plan.landing);
    impact = landingFlex(plan, drop, net.spec.W * MM * scale / 2);
    const destination = landing.clone().scale(group.scale);
    // Evaluate the final roof position before the sheet enters the frame.
    previous?.lower(1);
    for (const { root, feet } of routes) root.visible = supports.supports(destination, feet);
    previous?.lower(0);
    reserved = house;
    const side = plan.plot.ring >= 2 ? bridges.sidewalk(reserved, details.width, details.depth) : -1;
    walk.visible = side >= 0;
    if (walk.visible) {
      walls[side].add(walk);
      walkTransform.copy(wallTransforms[side]);
    }
    bridges.reserve(reserved.bounds);
    tower.add(group);
    // Invisible descendants still cost a matrix update on every turn.
    for (const { face } of facades) face.removeFromParent();
    foldTrim(0);
    group.visible = true;
  }
  function animate(now: number, draw = true) {
    if (!flight) return;
    const t = Math.min(1, (now - flight.start) / flight.duration);
    if (previous) {
      const end = flight.terrace ? .23 : .56;
      previous.lower(THREE.MathUtils.smoothstep(t, flight.terrace ? .04 : .1, end));
      if (t >= end) previous = undefined;
    }
    glidePose(t, flight.glide, pose, drop, flight.lift).premultiply(landing);
    if (t === 1 && impact) pose.multiply(impact(now - flight.start - flight.duration, flex));
    group.matrix.copy(pose).scale(group.scale);
    group.matrixWorldNeedsUpdate = true;
    if (t === 1 && touchdown === undefined) {
      touchdown = flight.start + flight.duration;
      strips.visible = true;
      for (const { face, pivot } of facades) pivot.add(face);
      retire[cursor]?.();
      sky.invalidate();
      const removeBridge = bridges.land(reserved, road?.clearance(flight.base - 1));
      const release = removeTerrace;
      retire[cursor] = () => { removeBridge(); release?.(); };
      removeTerrace = undefined;
    }
    const deployed = touchdown === undefined ? 0 : Math.min(1, (now - touchdown) / 1.25);
    if (deployed === 1) return settle();
    if (!draw) return;
    foldHouse(t, deployed);
    if (touchdown !== undefined) foldTrim(deployed);
    lamp.progress.value = t;
    // The origami rig sets its own per-hinge flags while folding.
    for (const mesh of casters) mesh.castShadow = t > 0.35 && !(lightShadows && mesh.material === trim);
  }
  return { launch, animate, roofType, routesInFlight, group, parts, slots,
    warmup() {
      // Draw a real template under the loading screen. Some drivers wait
      // until the first draw to compile each instanced shader variant.
      tower.add(group);
      group.visible = true;
      for (const { mesh } of parts) mesh.count = 1;
      renderer.render(scene, camera);
      for (const { mesh } of parts) mesh.count = 0;
      group.visible = false;
      group.removeFromParent();
    }, cull: instances.cull, inFrame: instances.inFrame,
    halfSize: 1.5 * scale, height: upright.max.y * scale,
    deck: (pointed ? net.spec.H * MM + PAPER_THICK * 1.5 : upright.max.y) * scale,
    destination(plan: Arrival) {
      return building(plan.landing.clone().scale(group.scale), openings, net.spec.H * MM, upright.max.y);
    },
    get active() { return flight; } };
}

const variants: HouseVariant[] = [
  ['flat', 2], ['flat', 1], ['flat', 3], ['flat', 2],
  ['flat', 5], ['flat', 1], ['flat', 2], ['flat', 4],
  ['hip', 3], ['hip', 2], ['hip', 1], ['hip', 2],
  ['mansard', 4], ['mansard', 2], ['mansard', 3],
  ['spire', 1], ['spire', 2], ['gable', 1], ['gable', 3], ['gable', 2],
];
const houses: ReturnType<typeof makeHouse>[] = [];
for (const [index, variant] of variants.entries()) {
  houses.push(makeHouse(variant, index));
  if (performance.now() - lastPaint > 45) {
    await showProgress(.35 * houses.length / variants.length);
  }
}
performance.mark('tower-templates');

type House = typeof houses[number];
const queue: { h: House; plan: Arrival; destination: ReturnType<House['destination']> }[] = [];
let time = 0;
let top = 0;
function viewDistance(d = distance) { return d * zoom / Math.min(1, camera.aspect); }
const overhead = options.get('view') === 'top';
function enqueue(index: number, plan: Arrival) {
  const h = houses[index];
  queue.push({ h, plan, destination: h.destination(plan) });
}
function planningView() {
  return { yaw: cameraYaw - tower.rotation.y - time * towerSpin, pitch: overhead ? pitch : undefined,
    aspect: camera.aspect, fov: camera.fov, zoom, mobile };
}
// Streets consume full collision sweeps and reserve two minutes of landings.
// Ordinary playback only needs the final pose and glide parameters.
async function startPlanner() {
  if (road || typeof Worker === 'undefined') return;
  try {
    const planner = backgroundPlanner(seed, houses, enqueue, halfRadius);
    await planner.request(2, planningView());
    return planner;
  } catch (error) {
    console.warn('Worker unavailable, planning on the main thread', error);
  }
}
function planUntil(until: number) {
  if (!local) return;
  const { plots, decks } = local;
  local.planUntil(until, planningView());
  if (!road) return;
  // Stay below the next possible approach on every growing street.
  const ceiling = Math.min(...plots.filter(p => p.ring < 3).map(p => decks.get(p) ?? 0));
  if (road.needsPlan(ceiling)) {
    road.plan(queue.map(({ plan, destination: { envelope, ports } }) => ({
      envelope, ports, landed: plan.start + plan.duration, sweep: plan.sweep ?? [],
    })), ceiling);
  }
}

let paused = false;

let pitch = overhead ? THREE.MathUtils.degToRad(84) : horizon;
let zoom = 1;
let focus = 4;
let frontHeight = 4;
let liftStart = -Infinity;
let liftBase = frontHeight;
let distance = 21;
const inspect = houseInspector(tower, houses);
const sky = skylight(scene, tower, bridges.settledBounds, !debug || params.get('sky') !== '0');
const craft = paperCraft(tower, halfRadius, cameraYaw, towerSpin);
const water = towerWater(scene, tower, bridges.houses, halfRadius);
const cloudButton = document.querySelector<HTMLButtonElement>('#clouds')!;
let cloudsEnabled = params.get('clouds') !== '0';
cloudButton.setAttribute('aria-pressed', String(cloudsEnabled));
cloudButton.onclick = event => {
  cloudsEnabled = !cloudsEnabled;
  cloudButton.setAttribute('aria-pressed', String(cloudsEnabled));
  const url = new URL(location.href);
  if (cloudsEnabled) url.searchParams.delete('clouds');
  else url.searchParams.set('clouds', '0');
  history.replaceState(history.state, '', url);
  if (event.detail) cloudButton.blur();
};
waterButton.onclick = event => {
  waterRequested = !waterRequested;
  applyTheme();
  const url = new URL(location.href);
  if (waterRequested) url.searchParams.set('water', '1');
  else url.searchParams.delete('water');
  history.replaceState(history.state, '', url);
  if (event.detail) waterButton.blur();
};
starsButton.onclick = event => {
  starsEnabled = !starsEnabled;
  stars.visible = starsEnabled && dusk > .36;
  starsButton.setAttribute('aria-pressed', String(starsEnabled));
  const url = new URL(location.href);
  if (starsEnabled) url.searchParams.delete('stars');
  else url.searchParams.set('stars', '0');
  history.replaceState(history.state, '', url);
  if (event.detail) starsButton.blur();
};
window.addEventListener('keydown', e => {
  if (e.code === 'Space' && !(e.target instanceof HTMLButtonElement) && !e.repeat) paused = !paused;
  if (e.code === 'KeyR') location.reload();
});
let tap: PointerEvent | undefined;
canvas.onpointerdown = e => {
  tap = e.isPrimary && e.button === 0 && !document.querySelector('#cloud-settings:popover-open') ? e : undefined;
  canvas.setPointerCapture(e.pointerId);
};
canvas.onpointercancel = () => { tap = undefined; };
canvas.onpointerup = e => {
  const start = tap;
  tap = undefined;
  if (!start || start.pointerId !== e.pointerId || firstFrame ||
      Math.hypot(e.clientX - start.clientX, e.clientY - start.clientY) > 6) return;
  const rect = canvas.getBoundingClientRect();
  const x = 2 * (e.clientX - rect.left) / rect.width - 1;
  const y = 1 - 2 * (e.clientY - rect.top) / rect.height;
  if (start.metaKey || start.ctrlKey) return inspect.pick(camera, x, y);
  if (!inspect.active) craft.launch(camera, x, y, frameCamera().d);
};
canvas.onpointermove = e => {
  if (!canvas.hasPointerCapture(e.pointerId)) return;
  if (tap && Math.hypot(e.clientX - tap.clientX, e.clientY - tap.clientY) > 6) tap = undefined;
  if (inspect.active) return inspect.rotate(e.movementX, e.movementY);
  tower.rotation.y += e.movementX * 0.006;
  pitch = THREE.MathUtils.clamp(pitch + e.movementY * 0.005, horizon, Math.PI / 2 - 0.001);
};
canvas.onwheel = e => {
  if (inspect.active) return inspect.dolly(e.deltaY);
  zoom = THREE.MathUtils.clamp(zoom * Math.exp(e.deltaY * 0.001), 0.45, 2);
};

const profile = debug ? towerProfile(renderer, scene, () => [
  (mobile ? 'Mobile' : 'Desktop') + ' · Seed ' + seed + ' · ' + time.toFixed(1) + ' s',
  night ? 'Night' : 'Day', halfRadius ? 'Half radius' : 'Full radius',
  renderer.shadowMap.enabled ? (lightShadows ? 'Light shadows' : 'Shadows on') : 'Shadows off',
  'Clouds ' + (cloudsEnabled ? 'on' : 'off'), 'Skylight ' + (sky.enabled ? 'on' : 'off'), 'Water ' + (waterEnabled ? 'on' : 'off'),
  'Walls on', 'Furniture ' + (withFurniture ? 'on' : 'off'), 'Road ' + (road ? 'on' : 'off'),
  paused ? 'Paused' : 'Playing', inspect.active ? 'Inspecting' : 'Tracking',
].join(' · ')) : undefined;
function advance(dt: number, draw = true) {
  if (background) {
    if (background.through < time + 1.6) background.request(time + 2, planningView());
    // Never launch a late batch all at once if a device falls behind.
    dt = Math.min(dt, Math.max(0, background.through - time));
  }
  time += dt;
  tower.rotation.y -= dt * towerSpin;
  if (local) planUntil(time + (road ? 120 : 1));
  if (draw) profile?.mark('Plan');
  while (queue.length && queue[0].plan.start <= time) {
    const { h, plan, destination } = queue.shift()!;
    h.launch(plan, destination);
    top = Math.max(top, plan.base + h.height);
  }
  bridges.advance(dt, draw);
  road?.advance(time, dt, draw);
  for (const h of houses) h.animate(time, draw);
  const ease = 1 - Math.exp(-dt * 1.25);
  focus += (Math.max(4, top * 0.55, top - 3) - focus) * ease;
  water.advance(focus, dt);
  // Hold on the façades while the tide climbs, then reframe by a few floors.
  const liftDuration = 2.2;
  const clearance = 3.5 + 1.7 * THREE.MathUtils.smoothstep(focus, 5, 15);
  if (time - liftStart >= liftDuration && frontHeight - water.height < clearance) {
    liftBase = frontHeight;
    liftStart = time;
  }
  if (Number.isFinite(liftStart)) {
    frontHeight = liftBase + 2 * THREE.MathUtils.smoothstep(time - liftStart, 0, liftDuration);
  }
  distance += (Math.min(36, 24 + 0.9 * time) - distance) * ease;
}

if (road) await showProgress(.35);
const background = await startPlanner();
const local = background ? undefined : towerPlanner(seed, houses, enqueue,
  road && { leaveStreet, clearance: road.clearance }, halfRadius);
planUntil(road ? 120 : 1);
performance.mark('tower-plan');

function frameCamera() {
  const tilt = pitch;
  // Keep the overhead view independent of the opening push-in.
  const wide = THREE.MathUtils.smoothstep(camera.aspect, 1, 1.75);
  const front = 1 - THREE.MathUtils.smoothstep(tilt, 0, 0.4);
  const d = viewDistance(THREE.MathUtils.lerp(distance, frontDistance(time, mobile), front));
  const radius = d * Math.cos(tilt);
  // Frame the inhabited levels, even when a single roof races ahead.
  const tracking = focus - 4.8 * THREE.MathUtils.smoothstep(focus, 4, 17) * Math.cos(tilt);
  const intro = front * (1 - openingProgress(time, mobile));
  const shoreline = THREE.MathUtils.lerp(tracking, frontHeight + 1.2 * (1 - wide), front);
  const centerY = THREE.MathUtils.lerp(tracking - 2.25 * intro, shoreline, waterEnabled ? THREE.MathUtils.smoothstep(focus, 10, 14) : 0);
  camera.position.set(radius * Math.sin(cameraYaw), centerY + d * Math.sin(tilt), radius * Math.cos(cameraYaw));
  camera.lookAt(0, centerY, 0);
  return { d, centerY };
}

// Count settled centres in the actual frame, without the padding used to
// retain offscreen shadow casters. Occluded houses still cost draw work.
const frame = new THREE.Frustum();
const clip = new THREE.Matrix4();
function inFrame(view: THREE.Camera) {
  view.updateWorldMatrix(true, false);
  tower.updateWorldMatrix(true, false);
  clip.multiplyMatrices(view.projectionMatrix, view.matrixWorldInverse).multiply(tower.matrixWorld);
  frame.setFromProjectionMatrix(clip);
  return houses.reduce((count, h) => count + h.inFrame(frame), 0);
}

{
  const start = Math.min(180, Number(options.get('t')));
  while (time < start) {
    if (background && background.through < time + 1) await background.request(time + 2, planningView());
    advance(0.1, false);
    if (performance.now() - lastPaint > 45) await showProgress(.4 + .55 * time / start);
  }
}
// During preroll only the simulation runs. Materialize just the poses
// that survive into the first visible frame, including partially open bridges.
if (time > 0) {
  for (const h of houses) h.animate(time);
  bridges.syncPose();
  road?.advance(time, 0);
}
performance.mark('tower-built');
await showProgress(.96);
if (mobile) {
  const { centerY } = frameCamera();
  water.update(time, night, camera, false, centerY);
  renderer.setScissor(0, 0, 1, 1);
  renderer.setScissorTest(true);
  houses[0].warmup();
  renderer.setScissorTest(false);
  await showProgress(.99);
}
let firstFrame = true;

const visibility = towerVisibility();
const lastView = new THREE.Matrix4(), lastProjection = new THREE.Matrix4();
let lastTime = -1, lastRotation = 0;
const clouds = towerClouds(mobile, tower, halfRadius, backdrop, glow);
let wasDynamic = false, lastNight = night;
let last = performance.now();
const frameDue = framePacer(60);
renderer.setAnimationLoop(now => {
  if (!frameDue(now)) return;
  // Do not replay a long frame or a tab suspension as one large camera jump.
  const dt = THREE.MathUtils.clamp((now - last) / 1000, 0, 1 / 24);
  last = now;
  profile?.begin(now);
  if (!paused && !inspect.active) advance(dt);
  if (dusk !== Number(night)) {
    const t = THREE.MathUtils.clamp((now - sweepStart) / 1000, 0, 1);
    updateLighting(THREE.MathUtils.lerp(sweepFrom, Number(night), 1 - (1 - t) ** 2));
  }
  lampClock.value.x = time;
  profile?.mark('Fold');
  const { d, centerY } = frameCamera();
  // Follow the build height with the shadow map while keeping sunlight parallel.
  const view = inspect.active ? inspect.view(camera.aspect) : camera;
  // Portrait framing moves the camera back. Keep the same depth of mist
  // over the buildings instead of placing them beyond the night fog.
  if (scene.fog instanceof THREE.Fog) {
    const extra = d - Math.min(45, d * Math.min(camera.aspect, 1));
    fog.near = THREE.MathUtils.lerp(115, 47 + extra, dusk);
    fog.far = THREE.MathUtils.lerp(310, 92 + extra, dusk);
  }
  const height = inspect.active ? inspect.height : centerY;
  sun.target.position.y = height;
  const direction = moonlight.update(centerY, camera.aspect, d);
  sun.position.copy(sun.target.position).addScaledVector(direction, 58);
  profile?.mark('Camera');
  if (ambient.visible) sky.update(height);
  profile?.mark('Sky');
  clouds(view, time, dusk, centerY, Math.min(top, focus + 3), cloudsEnabled, direction, sun.color);
  profile?.mark('Clouds');
  // Keep the deep-water backdrop in the frustum as the camera climbs.
  ground.visible = waterEnabled;
  if (waterEnabled) ground.position.y = water.level - 6;
  water.update(time, night, view, waterEnabled, centerY, inspect.active);
  if (!paused && !inspect.active) craft.advanceThrows(dt);
  craft.update(time, waterEnabled, water.heightAt, centerY, d * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)), camera.aspect, dusk);
  // Reuse transforms and
  // visibility only while both the town and the camera remain stationary.
  const dynamic = inspect.active || waterEnabled || dusk !== Number(night);
  view.updateWorldMatrix(true, false);
  scene.matrixWorldAutoUpdate = time !== lastTime || dynamic || wasDynamic ||
    lastRotation !== tower.rotation.y || lastNight !== night ||
    !lastView.equals(view.matrixWorld) || !lastProjection.equals(view.projectionMatrix);
  if (scene.matrixWorldAutoUpdate) {
    const visible = inspect.active ? inspect.visible : visibility(view, tower, d);
    for (const h of houses) h.cull(visible);
    sconces.cull(visible);
    washes.cull(visible);
    bridges.cull(visible, lampStrength.value > 0, time);
    terraces.cull(time, visible);
    lastNight = night;
    road?.cull(visible);
    lastView.copy(view.matrixWorld);
    lastProjection.copy(view.projectionMatrix);
    lastTime = time;
    lastRotation = tower.rotation.y;
    wasDynamic = dynamic;
  }
  if (cloudsEnabled) glow.update(time, dusk > 0, lampClock.value.y, centerY, waterEnabled ? water.heightAt : undefined);
  profile?.render();
  if (inspect.active) inspect.render(renderer, scene);
  else renderer.render(scene, view);
  profile?.end(() => inFrame(view), background ? background.through - time : undefined);
  if (firstFrame) {
    firstFrame = false;
    loading.remove();
    performance.mark('tower-first-frame');
  }
});
