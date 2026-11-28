// A honeybee (model/bee.py -> public/bee.glb) with no skeleton: every pose is a morph target, and the page only
// mixes them. This is the bench for looking at them: a slider per target, a few poses, and two loops (fly, walk)
// that drive the targets the way an animation would.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

const query = new URLSearchParams(location.search);
// ?clean: no page furniture, the scene alone (screengrabs, clips)
if (query.has('clean')) document.body.classList.add('clean');

const canvas = document.querySelector<HTMLCanvasElement>('#c')!;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.toneMapping = THREE.NeutralToneMapping;
renderer.setClearColor(0xe8e3d6);

const scene = new THREE.Scene();
scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.45;
const sun = new THREE.DirectionalLight(0xfff2dc, 1.3);
sun.position.set(2, 4, 3);
scene.add(sun);

const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 100);
camera.position.set(2.9, 1.5, 3.1);
const controls = new OrbitControls(camera, canvas);
controls.target.set(0, -0.05, -0.15);
controls.enableDamping = true;
controls.minDistance = 1.2;
controls.maxDistance = 12;

// ---- the bee ---------------------------------------------------------------------------------------------------------------
type Weights = Record<string, number>;
const parts: THREE.Mesh[] = []; // one mesh per material, all with the same targets
let names: string[] = [];
const now: Weights = {}; // what is on the mesh
const goal: Weights = {}; // what a pose asks for; `now` eases to it

const LEGS = ['fl', 'fr', 'ml', 'mr', 'hl', 'hr'];
const TRIPOD = new Set(['fl', 'mr', 'hl']); // the three feet that move together; the other three are half a step behind
const FOLDED: Weights = { wing_l_fold: 1, wing_r_fold: 1 };
const POSES: Record<string, Weights> = {
  rest: {},
  fold: FOLDED,
  fly: { legs_tuck: 1, abdomen_down: 0.3, head_down: 0.15 },
  walk: FOLDED,
  sting: { ...FOLDED, abdomen_down: 1, abdomen_stretch: 1, head_down: 0.8, mandibles_open: 1 },
  feed: { ...FOLDED, tongue_out: 1, head_down: 0.5, antenna_l_down: 1, antenna_r_down: 1, abdomen_up: 0.6 },
  look: { ...FOLDED, head_right: 1, head_tilt_l: 0.5, antenna_l_up: 1, antenna_r_out: 1, leg_fr_lift: 1 },
};
let mode = 'manual';
let clock = 0;

function mark(name: string) {
  mode = name;
  document.querySelectorAll<HTMLButtonElement>('.bench .poses button').forEach((b) => b.classList.toggle('on', b.dataset.pose === name));
}

function pose(name: string) {
  if (!POSES[name]) return;
  mark(name);
  for (const n of names) goal[n] = POSES[name][n] ?? 0;
}

/** a slider was touched: whatever was driving lets go, and the bee stays as it is */
function manual() {
  if (mode === 'manual') return;
  mark('manual');
  for (const n of names) goal[n] = now[n];
}

/** the loops: written over the pose each frame, the way an animation would drive the targets */
function drive(t: number) {
  if (mode === 'fly') {
    // a stroke is up and down; the blade pitches as it turns round at either end
    const a = t * Math.PI * 2 * 11;
    for (const side of ['l', 'r']) {
      goal[`wing_${side}_up`] = Math.max(0, Math.sin(a));
      goal[`wing_${side}_down`] = Math.max(0, -Math.sin(a));
      goal[`wing_${side}_twist`] = Math.cos(a) * 0.9;
    }
    goal.abdomen_down = 0.3 + 0.1 * Math.sin(t * 3);
    goal.abdomen_left = Math.max(0, Math.sin(t * 1.7)) * 0.2;
    goal.abdomen_right = Math.max(0, -Math.sin(t * 1.7)) * 0.2;
  } else if (mode === 'walk') {
    // two tripods, half a step apart: a foot goes back on the ground and comes forward in the air
    LEGS.forEach((leg) => {
      const a = t * Math.PI * 2 * 2.2 + (TRIPOD.has(leg) ? 0 : Math.PI);
      goal[`leg_${leg}_fwd`] = Math.max(0, Math.cos(a)) * 0.8;
      goal[`leg_${leg}_back`] = Math.max(0, -Math.cos(a)) * 0.8;
      goal[`leg_${leg}_lift`] = Math.max(0, -Math.sin(a)) * 0.8;
    });
    const sway = Math.sin(t * Math.PI * 2 * 2.2);
    goal.abdomen_left = Math.max(0, sway) * 0.3;
    goal.abdomen_right = Math.max(0, -sway) * 0.3;
    goal.antenna_l_up = 0.5 + 0.5 * Math.sin(t * 7);
    goal.antenna_r_up = 0.5 + 0.5 * Math.sin(t * 7 + 2);
  }
}

function step(dt: number) {
  clock += dt;
  drive(clock);
  const looping = mode === 'fly' || mode === 'walk';
  const k = 1 - Math.exp(-dt * (looping ? 40 : 9));
  names.forEach((n, i) => {
    now[n] += (goal[n] - now[n]) * k;
    for (const part of parts) part.morphTargetInfluences![i] = now[n];
    const slider = sliders[n];
    if (slider && document.activeElement !== slider) slider.value = String(now[n]);
  });
}

new GLTFLoader().loadAsync(`${import.meta.env.BASE_URL}bee.glb`).then((gltf) => {
  gltf.scene.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const was = mesh.material as THREE.MeshStandardMaterial;
    if (was.name === 'wing') {
      mesh.material = new THREE.MeshPhysicalMaterial({
        color: 0xd9c9a3, transparent: true, opacity: 0.42, side: THREE.DoubleSide, depthWrite: false,
        roughness: 0.2, iridescence: 1, iridescenceIOR: 1.35, iridescenceThicknessRange: [120, 420],
      });
      mesh.renderOrder = 1;
    } else if (was.name === 'eye') {
      mesh.material = new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.18, clearcoat: 1, clearcoatRoughness: 0.1 });
    } else {
      mesh.material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55 });
    }
    parts.push(mesh);
  });
  names = Object.keys(parts[0].morphTargetDictionary!);
  for (const n of names) now[n] = goal[n] = 0;
  scene.add(gltf.scene);
  if (bench) build(names);
  pose(query.get('pose') ?? 'rest');
});

// ---- the bench: a slider per target, in dev or with ?settings ----------------------------------------------------------------
const bench = import.meta.env.DEV || query.has('settings');
const sliders: Record<string, HTMLInputElement> = {};

function build(all: string[]) {
  const el = document.createElement('div');
  el.className = 'bench';
  const poses = document.createElement('div');
  poses.className = 'poses';
  for (const name of Object.keys(POSES)) {
    const b = document.createElement('button');
    b.textContent = b.dataset.pose = name;
    b.onclick = () => pose(name);
    poses.append(b);
  }
  el.append(poses);
  const groups: [string, (n: string) => boolean][] = [
    ['Wings', (n) => n.startsWith('wing')],
    ['Legs', (n) => n.startsWith('leg')],
    ['Body', (n) => n.startsWith('abdomen')],
    ['Head', (n) => !/^(wing|leg|abdomen)/.test(n)],
  ];
  for (const [title, mine] of groups) {
    const box = document.createElement('details');
    box.open = title !== 'Legs';
    box.innerHTML = `<summary>${title}</summary>`;
    for (const n of all.filter(mine)) {
      const row = document.createElement('label');
      const input = document.createElement('input');
      input.type = 'range';
      input.min = n.endsWith('twist') ? '-1' : '0';
      input.max = '1';
      input.step = '0.01';
      input.value = '0';
      input.oninput = () => {
        manual();
        now[n] = goal[n] = Number(input.value);
      };
      row.append(n.replace(/^(wing|leg|abdomen|head)s?_/, '').replace(/_/g, ' '), input);
      box.append(row);
      sliders[n] = input;
    }
    el.append(box);
  }
  document.body.append(el);
}

// ---- the frame -------------------------------------------------------------------------------------------------------------
function resize() {
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
}

let last = performance.now();
function frame(t: number) {
  const dt = Math.min(0.05, (t - last) / 1000);
  last = t;
  if (parts.length) step(dt);
  controls.update();
  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}

window.addEventListener('resize', resize);
resize();
requestAnimationFrame(frame);

// for looking at it from a hidden tab, where frames barely tick: step and draw by hand
if (import.meta.env.DEV) {
  Object.assign(window, {
    bee: {
      pose,
      run(seconds: number, dt = 1 / 60) {
        for (let t = 0; t < seconds; t += dt) step(dt);
        renderer.render(scene, camera);
      },
      set(w: Weights) {
        mark('manual');
        for (const n of names) now[n] = goal[n] = w[n] ?? 0;
        step(0);
        renderer.render(scene, camera);
      },
      names: () => names,
    },
  });
}
