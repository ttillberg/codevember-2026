import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { randomLanding, landingOrder, topEntry, foldTime, foldProgress, glidePose, randomGlide, makePlots, planFlight, sampleFlight, type Plot, type Flight } from './towerPacking';
import { buildHouseNet, generateHouseSpec, MM, type RoofType } from './origamiHouseNet';
import { buildOrigamiHouseRig, createOrigamiMaterials, PAPER_THICK, type OrigamiHouseRig } from './origamiPaperMesh';

const canvas = document.querySelector('canvas')!;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.toneMapping = THREE.NeutralToneMapping;
renderer.toneMappingExposure = 1.02;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(34, 1, 0.25, 350);
const night = !new URLSearchParams(location.search).has('day');
const composer = night ? new EffectComposer(renderer) : undefined;
if (composer) {
  composer.addPass(new RenderPass(scene, camera));
  composer.addPass(new UnrealBloomPass(new THREE.Vector2(1, 1), 0.18, 0.18, 0.48));
  composer.addPass(new OutputPass());
}
function resize() {
  composer?.setSize(innerWidth, innerHeight);
  renderer.setSize(innerWidth, innerHeight);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
}
resize();
window.addEventListener('resize', resize);

const paper = '#f5f4f0';
const sky = night ? '#060b1b' : paper;
scene.background = new THREE.Color(sky);
scene.fog = new THREE.Fog(sky, night ? 38 : 115, night ? 92 : 310);
const sun = new THREE.DirectionalLight(night ? '#91baff' : '#fffdf6', night ? 0.34 : 2.02);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.bias = -0.00032;
sun.shadow.normalBias = 0.045;
sun.shadow.radius = 2.4;
Object.assign(sun.shadow.camera, { left: -32, right: 32, top: 32, bottom: -32, far: 130 });
sun.shadow.camera.updateProjectionMatrix();
const fill = new THREE.DirectionalLight(night ? '#889eff' : paper, night ? 0.54 : 0.28);
fill.position.set(-38, 26, -24);
scene.add(sun, sun.target, fill, night
  ? new THREE.HemisphereLight('#879bdf', '#453255', 0.19)
  : new THREE.HemisphereLight('#fffef9', '#dfd9ce', 1.76));
const ground = new THREE.Mesh(new THREE.PlaneGeometry(800, 800), new THREE.MeshStandardMaterial({ color: night ? '#182543' : paper }));
ground.rotation.x = -Math.PI / 2;
ground.receiveShadow = true;
scene.add(ground);
const tower = new THREE.Group();
scene.add(tower);

const materials = createOrigamiMaterials(renderer.capabilities.getMaxAnisotropy(), {
  enableProjection: false, singlePassDuplex: true,
});
materials.setOutsideColor(paper);
materials.inside.color.set('#fbfaf7');
materials.edge.color.set('#f8f7f3');

// The cutouts are real holes. Light the inner paper and cut edges only,
// leaving the outer faces in moonlight. Settled instances stay lit while
// the same rig is reused for the next unlit sheet.
function lantern(rig: OrigamiHouseRig, index: number) {
  const source = materials.duplexSlots![0];
  const lit = source.clone();
  const light = { value: 0 };
  lit.emissive.set(['#ffad52', '#ffd08a', '#ff913e', '#ffc069'][index % 4]);
  lit.emissiveIntensity = 1.38 + (index % 3) * 0.32;
  lit.customProgramCacheKey = () => 'fold-lantern';
  lit.onBeforeCompile = (shader, renderer) => {
    source.onBeforeCompile(shader, renderer);
    shader.uniforms.uLantern = light;
    shader.fragmentShader = 'uniform float uLantern;\n' + shader.fragmentShader.replace(
      '#include <emissivemap_fragment>',
      `#include <emissivemap_fragment>
       float inside = smoothstep(0.0, 0.8, vPaperFaceY);
       float rim = 1.0 - smoothstep(0.0, 0.5, abs(vPaperFaceY));
       totalEmissiveRadiance *= inside + 0.10 * rim;
       #ifndef USE_INSTANCING
         totalEmissiveRadiance *= uLantern;
       #endif`,
    );
  };
  rig.panels.forEach(({ mesh }) => { mesh.material = lit; });
  return light;
}

// Rebase the hinge tree on a selected face. Its fully folded transform
// is the reference, so every route ends in the same upright house.
function createFold(rig: OrigamiHouseRig, anchor: string) {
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
  return (flight: number) => {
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
    if (panel) {
      panelTransform(current).invert().premultiply(target);
      current.decompose(frame.position, frame.quaternion, frame.scale);
      rig.baseMesh.castShadow = t < 0.9;
    }
    rig.panels.forEach(p => { p.mesh.castShadow = wall > 0.04; });
    for (const detail of rig.details) detail.pivot.visible = wall > 0.14;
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
  deck: number;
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
    parapetH: 0, hasChimney: roofType === 'gable', dormerCount: roofType === 'gable' ? 1 : 0,
  });
  const rig = buildOrigamiHouseRig(net, materials, false, 'city');
  const light = night ? lantern(rig, i) : undefined;
  rig.root.rotation.y = 0;
  rig.setWindowOpen('random', 0.35);
  rig.setPaperRelief(1);
  if (rig.baseMesh) rig.baseMesh.castShadow = false;
  const anchors = roofType === 'flat' ? ['base', 'left', 'roofL', 'front'] : ['base', 'back'];
  const fold = createFold(rig, anchors[i % anchors.length]);
  fold(1);
  const upright = measure(rig.root);
  const extent = Math.max(-upright.min.x, upright.max.x, -upright.min.z, upright.max.z);
  const scale = Math.min(1, 1.5 / extent);
  const drop = 6 + i % 4;
  let radius = 0;
  const path = sampleFlight(t => {
    fold(t);
    const box = measure(rig.root).applyMatrix4(new THREE.Matrix4().makeScale(scale, scale, scale));
    if (t === 0) {
      radius = new THREE.Vector3().max(box.max).max(box.min.clone().negate()).length();
    }
    return box;
  }, drop);
  rig.root.updateMatrixWorld(true);

  // Keep the original panel geometry and duplex material. Only moving houses
  // need a live skeleton. Recycle the oldest instances far below the camera.
  const parts: { mesh: THREE.InstancedMesh; local: THREE.Matrix4 }[] = [];
  const petals: ((matrix: THREE.Matrix4, index: number, progress: number) => void)[] = [];
  rig.root.traverseVisible(obj => {
    if (!(obj instanceof THREE.Mesh)) return;
    const mesh = new THREE.InstancedMesh(obj.geometry, obj.material, capacity);
    mesh.castShadow = obj.castShadow;
    mesh.receiveShadow = obj.receiveShadow;
    mesh.count = 0;
    mesh.frustumCulled = false;
    tower.add(mesh);
    const local = obj.matrixWorld.clone();
    parts.push({ mesh, local });
    if (!pointed) return;
    const panel = [...rig.panels.values()].find(p => p.mesh === obj && p.stage === 'roof');
    if (!panel) return;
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
  const group = new THREE.Group();
  group.add(rig.root);
  group.scale.setScalar(scale);
  group.visible = false;
  tower.add(group);
  let cursor = 0;
  let flight: Flight | undefined;
  let previous: FoldingRoof | undefined;
  function settle() {
    group.updateMatrix();
    for (const { mesh, local } of parts) {
      mesh.setMatrixAt(cursor, new THREE.Matrix4().multiplyMatrices(group.matrix, local));
      mesh.count = Math.min(capacity, mesh.count + 1);
      mesh.instanceMatrix.needsUpdate = true;
    }
    if (petals.length && flight) {
      const index = cursor;
      const matrix = group.matrix.clone();
      rooftops.set(flight.plot, {
        deck: flight.base + (net.spec.H * MM + PAPER_THICK * 1.5) * scale,
        lower: progress => petals.forEach(turn => turn(matrix, index, progress)),
      });
    }
    cursor = (cursor + 1) % capacity;
    group.visible = false;
    flight = undefined;
  }
  const landing = new THREE.Matrix4();
  const pose = new THREE.Matrix4();
  function launch(plan: Flight) {
    flight = plan;
    previous = rooftops.get(plan.plot);
    rooftops.delete(plan.plot);
    landing.copy(plan.landing);
    plan.plot.lot.copy(plan.footprint);
    group.visible = true;
    plan.plot.height = plan.base + upright.max.y * scale;
    if (roofType === 'gable') plan.plot.limit = plan.plot.height;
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
    if (t >= 1) return settle();
    if (light) light.value = THREE.MathUtils.smoothstep(t, 0.48, 0.94);
    fold(t);
  }
  return { launch, animate, roofType, path, radius, get active() { return flight; } };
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
let time = 0;
let top = 0;
let next = 0;
let laneIndex = 0;
function viewDistance() { return distance * zoom / Math.min(1, camera.aspect); }
function viewTilt() { return Math.max(0.06, pitch - 0.24 * THREE.MathUtils.smoothstep(time, 4, 36)); }
function grow() {
  const active = houses.flatMap(h => h.active ? [h.active] : []);
  const ranked = landingOrder(plots, new Set(active.map(a => a.plot)));
  const glide = randomGlide(random, cameraYaw - tower.rotation.y);
  // Interleave near and far entrances so the unfolded sheets have room.
  const lane = ((laneIndex * 0.618034) % 1 - 0.5) * 1.8;
  const depth = ((laneIndex++ % 5) - 2) * Math.min(8, viewDistance() * 0.2);
  const duration = 2.65 + random() * 1.2;
  const firstTurn = Math.floor(random() * 4);
  for (const { plot, score } of ranked) {
    // Wait for a low landing to clear instead of growing isolated spires.
    if (score > ranked[0].score + 4.5) break;
    const final = plot.height + 3 >= plot.limit;
    const pool = houses.filter(h => !h.active && (final ? h.roofType !== 'flat' : h.roofType !== 'gable'));
    if (!pool.length) continue;
    const h = pool[Math.floor(random() * pool.length)];
    glide.entry = topEntry(cameraYaw - tower.rotation.y, viewTilt(), viewDistance(), focus,
      camera.fov, camera.aspect, h.radius, lane, depth);
    const plan = planFlight(plot, plots, active, h.path, time, duration, firstTurn, glide, rooftops.get(plot)?.deck, randomLanding(plot, random));
    if (!plan) continue;
    h.launch(plan);
    top = Math.max(top, plot.height);
    return;
  }
}

let paused = false;
const cameraYaw = 0.6;
let pitch = 0.54;
let zoom = 1;
let focus = 4;
let distance = 21;
window.addEventListener('keydown', e => {
  if (e.code === 'Space' && !e.repeat) paused = !paused;
  if (e.code === 'KeyR') location.reload();
});
canvas.onpointerdown = e => canvas.setPointerCapture(e.pointerId);
canvas.onpointermove = e => {
  if (!canvas.hasPointerCapture(e.pointerId)) return;
  tower.rotation.y += e.movementX * 0.006;
  pitch = THREE.MathUtils.clamp(pitch + e.movementY * 0.005, 0.08, 1.4);
};
canvas.onwheel = e => { zoom = THREE.MathUtils.clamp(zoom * Math.exp(e.deltaY * 0.001), 0.45, 2); };

function advance(dt: number) {
  time += dt;
  tower.rotation.y -= dt * 0.19;
  while (time >= next) {
    grow();
    next += (0.035 + random() * 0.045) * (time < 4 ? 2 : 1);
  }
  for (const h of houses) h.animate(time);
  const ease = 1 - Math.exp(-dt * 1.25);
  focus += (Math.max(4, top * 0.55, top - 3) - focus) * ease;
  distance += (Math.min(34, 23 + 0.9 * time) - distance) * ease;
}

// Preview a later stage without waiting through the entire orbit.
const start = Math.min(180, Number(new URLSearchParams(location.search).get('t')));
while (time < start) advance(0.1);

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
  if (composer) composer.render();
  else renderer.render(scene, camera);
});
