import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { bridgeNetwork, building } from './towerBridges';
import { leaveStreet, spiralRoad } from './towerRoad';
import { roofSupports } from './towerSupport';
import { facadeFolds, trim } from './towerDetails';
import { furnish, card } from './towerRooms';
import * as THREE from 'three';
import { randomLanding, landingOrder, topEntry, foldTime, foldProgress, glidePose, randomGlide, makePlots, planFlight, sampleFlight, type Plot, type Flight } from './towerPacking';
import { buildHouseNet, generateHouseSpec, MM, type RoofType } from './origamiHouseNet';
import { buildOrigamiHouseRig, createOrigamiMaterials, PAPER_THICK, type OrigamiHouseRig, type WallOpening } from './origamiPaperMesh';

const canvas = document.querySelector('canvas')!;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.toneMapping = THREE.NeutralToneMapping;
renderer.toneMappingExposure = 1.02;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(34, 1, 0.25, 350);
const theme = document.querySelector<HTMLButtonElement>('#theme')!;
let night = !new URLSearchParams(location.search).has('day');
const lampStrength = { value: 1 };
// Render straight to the antialiased canvas with fixed exposure.
function resize() {
  renderer.setSize(innerWidth, innerHeight);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
}
resize();
window.addEventListener('resize', resize);

const paper = '#f5f4f0';
const sun = new THREE.DirectionalLight();
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.bias = -0.00032;
sun.shadow.normalBias = 0.045;
sun.shadow.radius = 2.4;
Object.assign(sun.shadow.camera, { left: -32, right: 32, top: 32, bottom: -32, far: 130 });
sun.shadow.camera.updateProjectionMatrix();
const fill = new THREE.DirectionalLight();
fill.position.set(-38, 26, -24);
const ambient = new THREE.HemisphereLight();
scene.add(sun, sun.target, fill, ambient);
const ground = new THREE.Mesh(new THREE.PlaneGeometry(800, 800), new THREE.MeshStandardMaterial());
ground.rotation.x = -Math.PI / 2;
ground.receiveShadow = true;
scene.add(ground);
const tower = new THREE.Group();
scene.add(tower);
const bridges = bridgeNetwork(tower);
const road = spiralRoad(tower);

const supports = roofSupports();

function applyTheme() {
  const sky = night ? '#060b1b' : paper;
  scene.background = new THREE.Color(sky);
  scene.fog = new THREE.Fog(sky, night ? 47 : 115, night ? 92 : 310);
  ground.material.color.set(night ? '#182543' : paper);
  sun.color.set(night ? '#91baff' : '#fffdf6');
  sun.intensity = night ? 0.34 : 2.02;
  fill.color.set(night ? '#889eff' : paper);
  fill.intensity = night ? 0.54 : 0.28;
  ambient.color.set(night ? '#879bdf' : '#fffef9');
  ambient.groundColor.set(night ? '#453255' : '#dfd9ce');
  ambient.intensity = night ? 0.19 : 1.76;
  lampStrength.value = night ? 1 : 0;
  theme.setAttribute('aria-pressed', String(night));
  theme.title = night ? 'Switch to daylight' : 'Switch to dark mode';
}
applyTheme();
theme.addEventListener('click', event => {
  night = !night;
  applyTheme();
  const url = new URL(location.href);
  if (night) url.searchParams.delete('day');
  else url.searchParams.set('day', '1');
  history.replaceState(history.state, '', url);
  if (event.detail) theme.blur();
});

const materials = createOrigamiMaterials(renderer.capabilities.getMaxAnisotropy(), {
  enableProjection: false, singlePassDuplex: true,
});
materials.setOutsideColor(paper);
materials.inside.color.set('#fbfaf7');
materials.edge.color.set('#f8f7f3');

// A single downward cone in house space. Moving panels pass through
// the beam. Settled instances reuse their final local coordinates.
function lantern(rig: OrigamiHouseRig) {
  const inverse = { value: new THREE.Matrix4() };
  const progress = { value: 0 };
  const boundaries = Array.from({ length: 5 }, () => new THREE.Vector4(0, 0, 0, 100));
  const schedule = Array.from({ length: 5 }, () => new THREE.Vector2());
  const height = { value: rig.net.spec.H * MM * 0.86 };
  function light(source: THREE.MeshStandardMaterial, paper: boolean) {
    const mat = source.clone();
    mat.customProgramCacheKey = () => 'central-lamp-' + paper;
    mat.onBeforeCompile = (shader, renderer) => {
      source.onBeforeCompile(shader, renderer);
      Object.assign(shader.uniforms, { uLampStrength: lampStrength, uInverseHouse: inverse, uProgress: progress, uHeight: height,
        uBoundaries: { value: boundaries }, uSchedule: { value: schedule } });
      // Three defines USE_INSTANCING only in the vertex shader. Decide
      // power here so reusing a moving rig never dims its settled copies.
      shader.vertexShader = `varying vec3 vHouse;
        varying float vFlight;
        #ifdef USE_INSTANCING
          attribute vec3 housePosition;
        #else
          uniform mat4 uInverseHouse;
          uniform float uProgress;
        #endif
      ` + shader.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
        #ifdef USE_INSTANCING
          vFlight = 1.0;
          vHouse = housePosition;
        #else
          vFlight = uProgress;
          vHouse = (uInverseHouse * modelMatrix * vec4(position, 1.0)).xyz;
        #endif`);
      shader.fragmentShader = 'varying vec3 vHouse; varying float vFlight; uniform float uHeight, uLampStrength; uniform vec4 uBoundaries[5]; uniform vec2 uSchedule[5];\n' +
        shader.fragmentShader.replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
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
          float mainLight = smoothstep(schedule.x, schedule.x + 0.16, vFlight);
          float sideLight = smoothstep(schedule.y, schedule.y + 0.085, vFlight);
          float down = uHeight - vHouse.y;
          float radius = length(vHouse.xz);
          float cone = 1.0 - smoothstep(0.18, 1.12, radius / max(0.08, down));
          float direct = smoothstep(0.0, 0.3, down) * cone * 3.2 /
            (1.0 + radius * radius + down * down * 0.16);
          float bounce = 0.85 / (1.0 + 0.6 * radius * radius + 0.08 * down * down);
          float face = ${paper ? 'smoothstep(0.0, 0.8, vPaperFaceY)' : '1.0'};
          reflectedLight.directDiffuse += diffuseColor.rgb * vec3(1.0, 0.51, 0.18) *
            uLampStrength * face * mix(mainLight * (direct + bounce), sideLight * (0.18 + bounce), adjacent);`);
    };
    return mat;
  }
  const lit = light(materials.duplexSlots![0], true);
  rig.baseMesh.material = lit;
  rig.panels.forEach(({ mesh }) => { mesh.material = lit; });
  return { lit, furniture: light(card, false), inverse, progress, boundaries, schedule };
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
    const room = furnish(floor, 703 + index * 7919 + i * 4937, lamp.furniture, unit * weights[i]);
    const { x, z } = room.normal;
    const offset = 0.5 + z * (i ? i * PAPER_THICK : 0);
    lamp.boundaries[i].set(x, z, offset, height);
    lamp.schedule[i].set(room.onset, room.secondary);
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
function createFold(rig: OrigamiHouseRig, anchor: string, index: number, lamp: ReturnType<typeof lantern>) {
  const raiseFloors = floorSheets(rig, index, lamp);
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
  return (flight: number, deployed = 0) => {
    const t = foldTime(flight);
    const { wall, roof, cap } = foldProgress(t);
    for (const id of rig.panelIds) {
      const stage = rig.net.panelMap.get(id)?.stage;
      let progress = stage === 'cap' ? cap : stage === 'roof' ? roof : wall;
      if (anchor === 'roofL') {
        // Wrap down from the roof, with the opposite wall closing last.
        if (id === 'roofL') progress = THREE.MathUtils.smoothstep(t, 0.08, 0.62);
        else if (id === 'right') progress = t ** 4;
        else if (id !== 'left') progress = THREE.MathUtils.smoothstep(t, 0.34, 0.9);
      } else if (id === anchor) {
        progress = THREE.MathUtils.smoothstep(t, 0.07, 0.69);
      }
      rig.updatePanelVisual(id, progress, 0, false);
    }
    raiseFloors();
    if (panel) {
      panelTransform(current).invert().premultiply(target);
      current.decompose(frame.position, frame.quaternion, frame.scale);
    }
    // Carry the cutouts on the sheet from frame zero. Roof hinges close
    // very late, so give the smaller folds their own longer interval.
    for (const detail of rig.details) {
      const roofDetail = detail.windRole === 'chimney' || detail.windRole === 'dormer';
      const progress = roofDetail ? THREE.MathUtils.smoothstep(flight, 0.62, 0.98)
        : THREE.MathUtils.smoothstep(deployed, 0, 0.7);
      detail.pivot.rotation[detail.axis] = detail.targetAngle * progress;
    }
    rig.setFoldLinesVisible(wall > 0.14 && t < 0.48);
  };
}

// Measure in house space so the turning tower never changes a clearance test.
function measure(root: THREE.Object3D) {
  const box = new THREE.Box3();
  const part = new THREE.Box3();
  function visit(obj: THREE.Object3D, parent: THREE.Matrix4) {
    if (!obj.visible) return;
    obj.updateMatrix();
    const matrix = new THREE.Matrix4().multiplyMatrices(parent, obj.matrix);
    if (obj instanceof THREE.Mesh) {
      if (!obj.geometry.boundingBox) obj.geometry.computeBoundingBox();
      box.union(part.copy(obj.geometry.boundingBox).applyMatrix4(matrix));
    }
    for (const child of obj.children) visit(child, matrix);
  }
  visit(root, new THREE.Matrix4());
  return box;
}

const random = () => THREE.MathUtils.seededRandom();
THREE.MathUtils.seededRandom(1701);
const capacity = 64;
interface FoldingRoof {
  lower: (progress: number) => void;
}
const rooftops = new Map<Plot, FoldingRoof>();
type HouseVariant = [roof: RoofType, floors: 1 | 2 | 3 | 4 | 5];
function makeHouse([roofType, levels]: HouseVariant, i: number) {
  const spec = generateHouseSpec(i + 1, { houses: 1, topology: 'cross', roofType, levels, seed: 201 + i });
  const pointed = roofType === 'hip' || roofType === 'spire';
  const pitch = roofType === 'spire' ? 0.96 : roofType === 'mansard' ? 1.05 : 0.5 + (i % 3) * 0.11;
  const net = buildHouseNet({
    ...spec, yawOffset: 0, W: 30, D: 30, H: 11 * levels + 4,
    pitch, gableProfile: 'classic', mansardRatio: roofType === 'mansard' ? 0.62 : 0,
    parapetH: 0, hasChimney: roofType === 'gable' || roofType === 'mansard', dormerCount: roofType === 'gable' ? 1 : 0,
  });
  const openings: WallOpening[] = [];
  const rig = buildOrigamiHouseRig(net, materials, false, 'city', openings);
  rig.root.rotation.y = 0;
  rig.setWindowOpen('random', 0.35);
  rig.setPaperRelief(1);
  rig.baseMesh.castShadow = true;
  const anchors = roofType === 'flat' ? ['base', 'left', 'roofL', 'front'] : ['base', 'back'];
  const lamp = lantern(rig);
  const furnitureMaterial = lamp.furniture;
  const foldHouse = createFold(rig, anchors[i % anchors.length], i, lamp);
  foldHouse(1, 1);
  const upright = measure(rig.root);
  const extent = Math.max(-upright.min.x, upright.max.x, -upright.min.z, upright.max.z);
  const scale = Math.min(1, 1.5 / extent);
  // Keep the trim pressed against the paper for the whole flight.
  const details = facadeFolds(rig, openings, i);
  const { fold: foldTrim, access, fences, walk, walls } = details;
  foldTrim(0);
  const drop = 6 + i % 4;
  let radius = 0;
  const path = sampleFlight(t => {
    foldHouse(t);
    const box = measure(rig.root).applyMatrix4(new THREE.Matrix4().makeScale(scale, scale, scale));
    if (t === 0) {
      radius = new THREE.Vector3().max(box.max).max(box.min.clone().negate()).length();
    }
    return box;
  }, drop);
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
  // Keep the original panel geometry and duplex material. Only moving houses
  // need a live skeleton. Recycle the oldest instances far below the camera.
  const parts: { mesh: THREE.InstancedMesh; local: THREE.Matrix4; gate?: THREE.Group }[] = [];
  const roofs: THREE.InstancedMesh[] = [];
  const optional = new Map<THREE.Mesh, THREE.BufferGeometry[]>();
  const paving: THREE.BufferGeometry[] = [];
  walk.traverse(obj => { if (obj instanceof THREE.Mesh) optional.set(obj, paving); });
  const fromFront = walls[0].matrixWorld.clone().invert();
  const wallTransforms = walls.map(wall => wall.matrixWorld.clone().multiply(fromFront));
  const routes = access.map(({ root, feet }) => {
    const pieces: THREE.BufferGeometry[] = [];
    root.traverse(obj => { if (obj instanceof THREE.Mesh) optional.set(obj, pieces); });
    return { root, feet: feet.map(p => p.applyMatrix4(root.matrixWorld)), pieces };
  });
  const petals: ((matrix: THREE.Matrix4, index: number, progress: number) => void)[] = [];
  // Batch all settled furniture panels for this house in one draw.
  const furniture: THREE.BufferGeometry[] = [];
  const exterior: THREE.BufferGeometry[] = [];
  rig.root.traverseVisible(obj => {
    if (!(obj instanceof THREE.Mesh)) return;
    if (obj.material === trim || obj.castShadow) {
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
    if (obj.material === furnitureMaterial) {
      furniture.push(obj.geometry.clone().applyMatrix4(obj.matrixWorld));
      return;
    }
    const mesh = new THREE.InstancedMesh(obj.geometry, obj.material, capacity);
    mesh.castShadow = obj.castShadow || fences.has(obj);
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
    const panel = [...rig.panels.values()].find(p => p.mesh === obj);
    if (panel?.stage === 'roof' || panel?.stage === 'cap') roofs.push(mesh);
    if (!pointed || panel?.stage !== 'roof') return;
    // Rotate each triangle about its actual eave. Alternate the final crease
    // slightly below horizontal so the layers of paper don't flicker.
    const hinge = panel.pivot.matrixWorld.clone();
    const relative = hinge.clone().invert().multiply(local);
    const tuck = panel.id === 'roofL' || panel.id === 'roofR' ? 0.025 : 0.01;
    const rotation = new THREE.Matrix4();
    const world = new THREE.Matrix4();
    petals.push((matrix, index, progress) => {
      rotation.makeRotationAxis(panel.hingeAxis3D, (pitch + tuck) * progress);
      world.multiplyMatrices(matrix, hinge).multiply(rotation).multiply(relative);
      mesh.setMatrixAt(index, world);
      mesh.instanceMatrix.needsUpdate = true;
    });
  });
  function batch(pieces: THREE.BufferGeometry[], material: THREE.Material, gate?: THREE.Group) {
    const mesh = new THREE.InstancedMesh(mergeGeometries(pieces), material, capacity);
    mesh.count = 0;
    mesh.frustumCulled = false;
    mesh.castShadow = mesh.receiveShadow = material === trim;
    tower.add(mesh);
    const local = new THREE.Matrix4();
    parts.push({ mesh, local, gate });
    return local;
  }
  batch(furniture, furnitureMaterial);
  batch(exterior, trim);
  const walkTransform = batch(paving, trim, walk);
  for (const route of routes) batch(route.pieces, trim, route.root);
  const group = new THREE.Group();
  group.add(rig.root);
  group.scale.setScalar(scale);
  group.visible = false;
  tower.add(group);
  const retire: (() => void)[] = [];
  let cursor = 0;
  let reserved: ReturnType<typeof building>;
  let flight: Flight | undefined;
  let previous: FoldingRoof | undefined;
  let touchdown: number | undefined;
  const hidden = new THREE.Matrix4().makeScale(0, 0, 0);
  function settle() {
    group.updateMatrix();
    const removeRoof = supports.add(group.matrix, roofs, cursor);
    const removeLinks = retire[cursor];
    retire[cursor] = () => { removeRoof(); removeLinks(); };
    for (const { mesh, local, gate } of parts) {
      mesh.setMatrixAt(cursor, gate && !gate.visible ? hidden : new THREE.Matrix4().multiplyMatrices(group.matrix, local));
      mesh.count = Math.min(capacity, mesh.count + 1);
      mesh.instanceMatrix.needsUpdate = true;
    }
    if (petals.length && flight) {
      const index = cursor;
      const matrix = group.matrix.clone();
      rooftops.set(flight.plot, {
        lower: progress => petals.forEach(turn => turn(matrix, index, progress)),
      });
    }
    cursor = (cursor + 1) % capacity;
    group.visible = false;
    flight = undefined;
  }
  const landing = new THREE.Matrix4();
  const pose = new THREE.Matrix4();
  function launch(plan: Flight, house: ReturnType<typeof building>) {
    flight = plan;
    touchdown = undefined;
    previous = rooftops.get(plan.plot);
    rooftops.delete(plan.plot);
    landing.copy(plan.landing);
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
    group.visible = true;
  }
  function animate(now: number) {
    if (!flight) return;
    const t = Math.min(1, (now - flight.start) / flight.duration);
    if (previous) {
      previous.lower(THREE.MathUtils.smoothstep(t, 0.1, 0.56));
      if (t >= 0.56) previous = undefined;
    }
    glidePose(t, flight.glide, pose, drop, flight.lift).premultiply(landing);
    group.position.setFromMatrixPosition(pose);
    group.quaternion.setFromRotationMatrix(pose);
    if (t === 1 && touchdown === undefined) {
      touchdown = now;
      retire[cursor]?.();
      retire[cursor] = bridges.land(reserved, road.clearance(flight.base - 1));
    }
    const deployed = touchdown === undefined ? 0 : Math.min(1, (now - touchdown) / 1.25);
    if (deployed === 1) return settle();
    foldHouse(t, deployed);
    foldTrim(deployed);
    lamp.progress.value = t;
    // The origami rig sets its own per-hinge flags while folding.
    for (const mesh of casters) mesh.castShadow = t > 0.35;
    rig.houseGroup.updateWorldMatrix(true, false);
    lamp.inverse.value.copy(rig.houseGroup.matrixWorld).invert();
  }
  return { launch, animate, roofType, path, radius,
    halfSize: 1.5 * scale, height: upright.max.y * scale,
    deck: (pointed ? net.spec.H * MM + PAPER_THICK * 1.5 : upright.max.y) * scale,
    destination(plan: Flight) {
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
const houses = variants.map(makeHouse);

const plots = makePlots(random);
type House = typeof houses[number];
const queue: { h: House; plan: Flight; destination: ReturnType<House['destination']> }[] = [];
const busy = new Map<House, Flight>();
const decks = new Map<Plot, number>();
const horizon = 120;
let planned = 0, plannedTop = 0, plannedFocus = 4;
let time = 0;
let top = 0;
let next = 0;
let laneIndex = 0;
function viewDistance(d = distance) { return d * zoom / Math.min(1, camera.aspect); }
const overhead = new URLSearchParams(location.search).get('view') === 'top';
function viewTilt(t = time) {
  return overhead ? pitch : Math.max(0.06, pitch - 0.24 * THREE.MathUtils.smoothstep(t, 4, 36));
}
function grow() {
  const active = [...busy.values()];
  const yaw = cameraYaw - tower.rotation.y + (planned - time) * 0.19;
  const d = viewDistance(Math.min(36, 24 + 0.9 * planned));
  const ranked = landingOrder(plots, new Set(active.map(a => a.plot)));
  const glide = randomGlide(random, yaw);
  // Interleave near and far entrances so the unfolded sheets have room.
  const lane = ((laneIndex * 0.618034) % 1 - 0.5) * 1.8;
  // From above, screen-up points away from the tower. Move the entry
  // lanes toward the camera so every flight still starts above the roofs.
  const laneDepth = (laneIndex++ % 5) - 2;
  const depth = THREE.MathUtils.lerp(laneDepth * Math.min(8, d * 0.2),
    Math.min(17, d * 0.42) + laneDepth * 2.2,
    THREE.MathUtils.smoothstep(viewTilt(planned), 0.55, 1.25));
  const duration = 2.65 + random() * 1.2;
  const firstTurn = Math.floor(random() * 4);
  for (const { plot, score } of ranked) {
    // Wait for a low landing to clear instead of growing isolated spires.
    if (score > ranked[0].score + 4.5) break;
    const final = plot.height + 3 >= plot.limit;
    const pool = houses.filter(h => !busy.has(h) && (final ? h.roofType !== 'flat' : h.roofType !== 'gable'));
    if (!pool.length) continue;
    const h = pool[Math.floor(random() * pool.length)];
    glide.entry = topEntry(yaw, viewTilt(planned), d, plannedFocus,
      camera.fov, camera.aspect, h.radius, lane, depth);
    const base = decks.get(plot) ?? plot.height;
    const proposal = randomLanding(plot, random);
    let target = leaveStreet(proposal, plot.ring, base, h.height, h.halfSize);
    // The street may have moved the proposed landing off its roof.
    const roof = plot.lot.center;
    if (base > 0 && Math.hypot(target.x - roof.x, target.z - roof.z) > 2.05) {
      // Try the same roof from a different side of the bend.
      const angle = random() * Math.PI * 2;
      const offset = random() * 1.9;
      target = leaveStreet({ x: roof.x + offset * Math.cos(angle), z: roof.z + offset * Math.sin(angle),
        angle: proposal.angle }, plot.ring, base, h.height, h.halfSize);
      if (Math.hypot(target.x - roof.x, target.z - roof.z) > 2.05) continue;
    }
    const plan = planFlight(plot, plots, active, h.path, planned, duration, firstTurn,
      glide, base, target, road.clearance(base));
    if (!plan) continue;
    plot.lot.copy(plan.footprint);
    plot.height = plan.base + h.height;
    if (h.roofType === 'gable') plot.limit = plot.height;
    decks.set(plot, plan.base + h.deck);
    busy.set(h, plan);
    queue.push({ h, plan, destination: h.destination(plan) });
    plannedTop = Math.max(plannedTop, plot.height);
    return;
  }
}

// Fixed simulation ticks keep the reservations independent of rendering.
// A rig stays occupied through the last facade fold and one playback frame.
function planUntil(until: number) {
  while (planned < until) {
    planned += 0.1;
    for (const [h, f] of busy) if (planned >= f.start + f.duration + 1.45) busy.delete(h);
    while (planned >= next) {
      grow();
      next += (0.035 + random() * 0.045) * (planned < 4 ? 2 : 1);
    }
    plannedFocus += (Math.max(4, plannedTop * 0.55, plannedTop - 3) - plannedFocus) * (1 - Math.exp(-0.125));
  }
  // Stay below the next possible approach on every growing street.
  const ceiling = Math.min(...plots.filter(p => p.ring < 3).map(p => decks.get(p) ?? 0));
  if (road.needsPlan(ceiling)) {
    road.plan(queue.map(({ plan, destination: { envelope, ports } }) => ({
      envelope, ports, landed: plan.start + plan.duration, sweep: plan.sweep,
    })), ceiling);
  }
}

let paused = false;
const cameraYaw = 0.6;
let pitch = overhead ? THREE.MathUtils.degToRad(84) : 0.54;
let zoom = 1;
let focus = 4;
let distance = 21;
window.addEventListener('keydown', e => {
  if (e.code === 'Space' && e.target !== theme && !e.repeat) paused = !paused;
  if (e.code === 'KeyR') location.reload();
});
canvas.onpointerdown = e => canvas.setPointerCapture(e.pointerId);
canvas.onpointermove = e => {
  if (!canvas.hasPointerCapture(e.pointerId)) return;
  tower.rotation.y += e.movementX * 0.006;
  pitch = THREE.MathUtils.clamp(pitch + e.movementY * 0.005, 0.08, Math.PI / 2 - 0.001);
};
canvas.onwheel = e => { zoom = THREE.MathUtils.clamp(zoom * Math.exp(e.deltaY * 0.001), 0.45, 2); };

function advance(dt: number, draw = true) {
  time += dt;
  tower.rotation.y -= dt * 0.19;
  planUntil(time + horizon);
  while (queue.length && queue[0].plan.start <= time) {
    const { h, plan, destination } = queue.shift()!;
    h.launch(plan, destination);
    top = Math.max(top, plan.base + h.height);
  }
  bridges.advance(dt);
  road.advance(time, dt, draw);
  for (const h of houses) h.animate(time);
  const ease = 1 - Math.exp(-dt * 1.25);
  focus += (Math.max(4, top * 0.55, top - 3) - focus) * ease;
  distance += (Math.min(36, 24 + 0.9 * time) - distance) * ease;
}

planUntil(horizon);

// Preview a later stage without waiting through the entire orbit.
const start = Math.min(180, Number(new URLSearchParams(location.search).get('t')));
while (time < start) advance(0.1, false);

let last = performance.now();
renderer.setAnimationLoop(now => {
  const dt = THREE.MathUtils.clamp((now - last) / 1000, 0, 0.15);
  last = now;
  if (!paused) advance(dt);
  const d = viewDistance();
  const tilt = viewTilt();
  const radius = d * Math.cos(tilt);
  camera.position.set(radius * Math.sin(cameraYaw), focus + d * Math.sin(tilt), radius * Math.cos(cameraYaw));
  camera.lookAt(0, focus, 0);
  // Follow the build height with the shadow map while keeping sunlight parallel.
  sun.target.position.y = focus;
  sun.position.set(24, 42 + focus, 19);
  renderer.render(scene, camera);
});
