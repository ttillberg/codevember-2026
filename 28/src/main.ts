// A honeybee (model/bee.py -> public/bee.glb) with no skeleton: every pose is a morph target, and the page only
// mixes them. This is the bench for looking at them: a slider per target, a few poses, and two loops (fly, walk)
// that drive the targets the way an animation would. The fur is made here, in three layers: a painted ground, quads
// wearing painted tufts, and hairs (?nofur for the ground alone), fewer of the last two the smaller the bee is seen.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { makeHive, lightOn, type Hive } from './hive';
import { makePost, gpuMs } from './post';
import { noiseTexture } from './noise';
import { makeBuzz } from './buzz';

const query = new URLSearchParams(location.search);
// The hive is where it lands: 2000 bees on a ball (hive.ts), ?hive=N for another number. ?detail is the one bee on its bench.
const crowd = query.has('detail') ? 0 : Number(query.get('hive')) || 1000;
// ?turn=N: how fast the ball turns about its axis, the camera still (6 degrees a second at 1; 0.5 is a turn in two minutes; 0 for none)
const TURN = Number(query.get('turn') ?? (crowd === 1 ? 0 : 0.5)); // (one bee, for looking at, holds still)
// What the post chain does, live (the `post` section of the bench; ?dof=, ?ssao=, ?look=, ?debug= are where they start)
const tune = {
  dof: Number(query.get('dof') ?? (crowd ? 4 : 0)), // blur away from the focus, 0 none
  ssao: Number(query.get('ssao') ?? (crowd ? 1.8 : 0)), // dark in creases
  look: Number(query.get('look') ?? (crowd ? 1 : 0)), // the colour grade, bloom and vignette
  focus: 0, // cm, moved from where it is (the bees' backs): plus further from the camera
  dim: crowd > 1 && query.has('dark') ? 1 : 0, // how dark what is far from the hive goes (only in the warm dark room)
  debug: Number(query.get('debug')) || 0, // 0 the picture, 1 how much each pixel blurs, 2 how far it is
};
const balls = Math.max(1, Math.min(2, Math.floor(Number(query.get('balls') ?? 1)) || 1)); // ?balls=2: two balls, one inside the other (one is the default)
let hive: Hive | undefined;
// ---- the hum (buzz.ts): a browser lets a page make sound only after a touch, so the first touch on the scene, or the
// button, starts it; the button and the m key then switch it. ?mute starts it off.
const buzz = crowd ? makeBuzz() : undefined;
if (buzz) {
  buzz.muted = query.has('mute');
  const sound = document.createElement('button');
  sound.className = 'sound';
  const say = () => (sound.textContent = buzz.started && !buzz.muted ? 'sound: on' : 'sound: off');
  const toggle = () => {
    if (!buzz.started) buzz.muted = false;
    else buzz.muted = !buzz.muted;
    buzz.start();
    say();
  };
  sound.onclick = toggle;
  say();
  document.body.append(sound);
  const first = (e: Event) => {
    if ((e.target as Element | null)?.closest?.('.sound')) return;
    window.removeEventListener('pointerdown', first);
    if (!buzz.muted) buzz.start();
    say();
  };
  window.addEventListener('pointerdown', first);
  window.addEventListener('keydown', (e) => {
    if (e.code === 'KeyM' && !(e.target instanceof HTMLInputElement)) toggle();
  });
}
// ?pause, the space bar or p, or the bench's button: everything holds still, and can still be looked round
let paused = query.has('pause');
const pauseButtons: HTMLButtonElement[] = [];
function pause(on = !paused) {
  paused = on;
  for (const b of pauseButtons) b.textContent = paused ? 'play' : 'pause';
}
function pauseButton() {
  const b = document.createElement('button');
  b.textContent = paused ? 'play' : 'pause';
  b.onclick = () => pause();
  pauseButtons.push(b);
  return b;
}
window.addEventListener('keydown', (e) => {
  if ((e.code !== 'Space' && e.code !== 'KeyP') || e.target instanceof HTMLInputElement || e.metaKey || e.ctrlKey) return;
  e.preventDefault();
  pause();
});
// ?clean: no page furniture, the scene alone (screengrabs, clips)
if (query.has('clean')) document.body.classList.add('clean');

const canvas = document.querySelector<HTMLCanvasElement>('#c')!;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: Number(query.get('fluff') ?? 1) <= 0 }); // (the post chain draws to its own multisampled buffer: the window's needs none)
renderer.toneMapping = THREE.NeutralToneMapping;
renderer.setClearColor(0xe8e3d6);

const scene = new THREE.Scene();
scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.55;
const sun = new THREE.DirectionalLight(0xfff2dc, 1.3);
sun.position.set(2, 4, 3);
// and one from the other side, lower, so neither flank of the bee is in the dark
const fill = new THREE.DirectionalLight(0xfff6e8, 0.7);
fill.position.set(-3, 1.5, 2.5);
scene.add(sun, fill);

const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 200);
camera.position.set(2.6, 1.3, 2.9);
const controls = new OrbitControls(camera, canvas);
controls.target.set(0, 0.1, -0.2);
controls.enableDamping = true;
controls.minDistance = 1.2;
controls.maxDistance = 100; // far enough to see the coat thin out (the level of detail)
// How large the bee is seen, 1 as the page opens: the camera stands so many times further off. ?scale=0.25, or
// the bench's slider, which goes in these steps so two sizes are easily held against each other.
let HOME = camera.position.distanceTo(controls.target);
const SCALES = [1, 0.75, 0.5, 0.35, 0.25, 0.15, 0.1, 0.05];
let home = HOME; // the distance that is scale 1: as the page opens, or where a reference's photographer stood
function seen(scale: number) {
  camera.position.sub(controls.target).setLength(home / scale).add(controls.target);
}
if (query.has('scale')) seen(Number(query.get('scale')) || 1);
// ?far=: from so many cm away
if (query.has('far')) camera.position.sub(controls.target).setLength(Number(query.get('far'))).add(controls.target);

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
  fly: { legs_tuck: 1, abdomen_down: 0.7, head_down: 0.15, antenna_l_up: 0.8, antenna_r_up: 0.8 },
  // fly, held still at the top of a stroke
  hover: { legs_tuck: 1, wing_l_up: 1, wing_r_up: 1, abdomen_down: 0.8, head_down: 0.2, antenna_l_up: 0.8, antenna_r_up: 0.8, pollen: 1 },
  walk: FOLDED,
  sting: { ...FOLDED, abdomen_down: 1, abdomen_stretch: 1, head_down: 0.8, mandibles_open: 1 },
  feed: { ...FOLDED, tongue_out: 1, head_down: 0.5, antenna_l_down: 1, antenna_r_down: 1, abdomen_up: 0.6 },
  look: { ...FOLDED, head_right: 1, head_tilt_l: 0.5, antenna_l_up: 1, antenna_r_out: 1, leg_fr_lift: 1 },
};
let mode = 'manual';
let clock = 0;

function mark(name: string) {
  mode = name;
  document.querySelectorAll<HTMLButtonElement>('.bench button[data-pose]').forEach((b) => b.classList.toggle('on', b.dataset.pose === name));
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
    goal.abdomen_down = 0.7 + 0.1 * Math.sin(t * 3);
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
  for (const hair of hairs) hair.names.forEach((n, j) => (hair.mesh.morphTargetInfluences![j] = now[n]));
  if (shells?.visible) {
    // an instanced mesh takes its targets a row an instance: every shell the same row
    const rows = shells.morphTexture!.image.data as Float32Array, row = names.length + 1;
    rows[0] = 1;
    names.forEach((n, i) => (rows[i + 1] = now[n]));
    for (let k = 1; k < LOD.shell.most; k++) rows.copyWithin(k * row, 0, row);
    shells.morphTexture!.needsUpdate = true;
  }
}

let body: THREE.Mesh | undefined;
let eyes: THREE.Mesh | undefined;
let root: THREE.Object3D | undefined;
let coatPicture: THREE.Texture | undefined, plushPicture: THREE.Texture | undefined; // painted once, whoever asks
// The hair as modelled is a clean yellow gold; a bee's is deeper, amber and honey, and dark at the root. One grade
// over everything that is hair (the painted coats, the shells, the tufts, the hairs): how much of its colour it
// keeps, how bright, and how far towards amber. ?grade=0.85,0.62,0.2. And hair glows where light comes through it,
// at the edge of the coat seen against the light: a rim of gold (?glow=0.8). With them goes the shade baked in the
// file (_AO): dark where shell meets shell and underneath, on the shell and on whatever hair grows there.
const graded = query.get('grade')?.split(',').map(Number) ?? [];
const grade = { value: new THREE.Vector3(graded[0] ?? 0.85, graded[1] ?? 0.62, graded[2] ?? 0.2) };
const glow = { value: Number(query.get('glow') ?? 0.8) };
const GRADE = `
  uniform vec3 uGrade;
  uniform float uGlow;
  vec3 beeGrade(vec3 c) {
    return mix(vec3(dot(c, vec3(0.3, 0.55, 0.15))), c, uGrade.x) * uGrade.y * mix(vec3(1.0), vec3(1.1, 0.84, 0.5), uGrade.z);
  }
  // The back of the thorax, from where it is (the same formula as in model/bee.py, evaluated per pixel so its edge is
  // round and not the zigzag of the mesh): 0 off it, 1 on it; its bare middle (the scutum); and the narrow ring just
  // outside that, where the fur is black at the root.
  float beeBack(vec3 p) {
    float b = clamp(((p.y - 0.01) / 0.225 + 0.2) / 0.5, 0.0, 1.0) * clamp((1.05 - abs(p.z / 0.255 - 0.05)) / 0.4, 0.0, 1.0);
    return b * b * (3.0 - 2.0 * b);
  }
  float beeCore(vec3 p) { float c = clamp((beeBack(p) - 0.6) / 0.35, 0.0, 1.0); return c * c * (3.0 - 2.0 * c); }
  float beeRing(vec3 p) { return smoothstep(0.25, 0.6, beeBack(p)) * (1.0 - beeCore(p)) * smoothstep(-0.12, -0.05, p.z); }
  // how much the hair lights itself (light let in among it): all of it with the light on, a third with it off
  float beeSelf() { return 0.35 + 0.65 * clamp(uGlow / 0.8, 0.0, 1.0); }
  // light through hair at the edge of the coat
  vec3 beeRim(vec3 c, vec3 n, vec3 toEye) {
    float edge = 1.0 - abs(dot(normalize(n), normalize(toEye)));
    return c * vec3(1.35, 1.05, 0.55) * edge * edge * uGlow;
  }`;

// ---- the abdomen's coat ------------------------------------------------------------------------------------------------------
// A picture, painted here when the page opens: across it is once round the abdomen, from the belly and back to it,
// and down it are the six plates, front to rear, a strip each. First the shell (the band across the front of each
// plate, amber on the first three, the rest black, mottled, a lip at the rear), then some thirty thousand hairs,
// each a thin stroke lying backwards, brown at its root and straw at its tip, the rearmost first so that each row
// lies over the roots of the one behind. Thick in the bands, where they hang over the edge as a fringe, and a few
// short dusky ones on the bare part. A second canvas takes the same strokes in white: how much hair is where, which
// is the relief, and where the shell is not polished. Colour and that go to the shader as one texture.
function abdomenCoat() {
  const W = 2048, H = 1024, strip = H / 6;
  const sheet = (fill: string) => {
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const ctx = c.getContext('2d', { willReadFrequently: true })!;
    ctx.fillStyle = fill;
    ctx.fillRect(0, 0, W, H);
    return ctx;
  };
  const paint = sheet('#0c0806'), relief = sheet('#000');
  let seed = 2811;
  const rand = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  // how much of each plate its band covers: a narrow stripe of hair at the front of a plate that is mostly dark
  // and polished (model/bee.py bands the plates the same)
  const BAND = [1, 0.3, 0.28, 0.26, 0.25, 0.25];
  type Hair = { x: number; y: number; dx: number; length: number; bend: number; wide: number; root: string; tip: string };
  const coat: Hair[] = [];

  for (let k = 0; k < 6; k++) {
    const top = k * strip, band = BAND[k] * strip;
    // the band, its rear edge a little uneven, paler where it starts
    const tone = paint.createLinearGradient(0, top, 0, top + band);
    tone.addColorStop(0, k < 3 ? '#a05f18' : '#5e4622');
    tone.addColorStop(1, k < 3 ? '#6a3a10' : '#33240f');
    paint.fillStyle = tone;
    paint.beginPath();
    paint.moveTo(0, top);
    paint.lineTo(W, top);
    for (let x = W; x >= 0; x -= 16) paint.lineTo(x, top + band + (k ? (rand() - 0.5) * 10 : 0));
    paint.fill();
    // mottled, and the lip at the rear of the plate in its own shade
    for (let i = 0; i < 500; i++) {
      paint.fillStyle = rand() > 0.5 ? 'rgba(0, 0, 0, 0.1)' : 'rgba(255, 190, 90, 0.05)';
      paint.beginPath();
      paint.ellipse(rand() * W, top + rand() * strip, 6 + rand() * 26, 4 + rand() * 12, 0, 0, 7);
      paint.fill();
    }
    paint.fillStyle = 'rgba(0, 0, 0, 0.55)';
    paint.fillRect(0, top + strip - 5, W, 5);

    // the hairs of this plate: of its band (the first plate is all band, but under the plush, so fewer), and of the bare part
    const thick = k ? 3400 : 2600;
    for (let i = 0; i < thick; i++) {
      const pale = rand(), light = rand() > 0.85;
      coat.push({
        x: rand() * W, y: top + rand() * band * 1.04, dx: (rand() - 0.5) * 16, length: k ? 16 + rand() * 20 : 24 + rand() * 30, bend: (rand() - 0.5) * 10, wide: 0.9 + rand() * 0.8,
        root: 'rgba(96, 54, 16, 0.9)',
        tip: light ? 'rgba(246, 228, 180, 0.95)' : `rgba(${215 + pale * 25}, ${152 + pale * 45}, ${62 + pale * 50}, 0.95)`,
      });
    }
    for (let i = 0; k && i < 1300; i++) {
      coat.push({
        x: rand() * W, y: top + band + rand() * (strip - band - 12), dx: (rand() - 0.5) * 12, length: 10 + rand() * 18, bend: (rand() - 0.5) * 6, wide: 0.8 + rand() * 0.5,
        root: 'rgba(24, 14, 6, 0.9)', tip: `rgba(${95 + rand() * 45}, ${62 + rand() * 30}, 28, 0.6)`,
      });
    }
  }

  coat.sort((a, b) => b.y - a.y);
  paint.lineCap = relief.lineCap = 'round';
  for (const h of coat) {
    // twice where it crosses the edge of the sheet, which is the belly
    for (const shift of h.x + h.dx < 12 ? [0, W] : h.x + h.dx > W - 12 ? [0, -W] : [0]) {
      const x = h.x + shift;
      for (const [ctx, root, tip, wide] of [[paint, h.root, h.tip, h.wide], [relief, 'rgba(255, 255, 255, 0.45)', 'rgba(255, 255, 255, 0.95)', h.wide + 0.5]] as const) {
        const along = ctx.createLinearGradient(x, h.y, x + h.dx, h.y + h.length);
        along.addColorStop(0, root);
        along.addColorStop(0.45, tip);
        along.addColorStop(1, tip);
        ctx.strokeStyle = along;
        ctx.lineWidth = wide;
        ctx.beginPath();
        ctx.moveTo(x, h.y);
        ctx.quadraticCurveTo(x + h.dx * 0.5 + h.bend, h.y + h.length * 0.5, x + h.dx, h.y + h.length);
        ctx.stroke();
      }
    }
  }

  const rgb = paint.getImageData(0, 0, W, H).data, hair = relief.getImageData(0, 0, W, H).data;
  for (let i = 0; i < rgb.length; i += 4) rgb[i + 3] = hair[i];
  const texture = new THREE.DataTexture(new Uint8Array(rgb.buffer), W, H, THREE.RGBAFormat);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.anisotropy = renderer.capabilities.getMaxAnisotropy();
  texture.needsUpdate = true;
  return texture;
}

// ---- the plush: its ground, and its tufts -------------------------------------------------------------------------------------
// Fur is built in three layers, coarse to fine, and they must be one colour or the layers show: so every one of
// them is a hair's own tone (the file's _FURCOL, by where it grows) times the same scale from root to tip, dark and
// red at the root, the tone itself from halfway, and that scale is all these two pictures hold.
const ROOT = 'rgb(124, 93, 60)', SHADE = 'rgb(69, 48, 29)'; // a hair's root, and the dark between the hairs, as that scale
function prng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function sheet(W: number, H: number, fill?: string) {
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fillRect(0, 0, W, H);
  }
  return ctx;
}

/** a canvas as a texture; its alpha is another canvas's red, or its own */
function asTexture(paint: CanvasRenderingContext2D, alpha?: CanvasRenderingContext2D, repeat = false) {
  const { width: W, height: H } = paint.canvas;
  const rgb = paint.getImageData(0, 0, W, H).data, other = alpha?.getImageData(0, 0, W, H).data;
  for (let i = 0; i < rgb.length; i += 4) {
    if (other) rgb[i + 3] = other[i];
    else if (!rgb[i + 3]) (rgb[i] = 225), (rgb[i + 1] = 215), (rgb[i + 2] = 195); // nothing here: but not black, or it darkens the edge of what is next to it
  }
  const texture = new THREE.DataTexture(new Uint8Array(rgb.buffer), W, H, THREE.RGBAFormat);
  texture.colorSpace = THREE.SRGBColorSpace;
  if (repeat) texture.wrapS = THREE.RepeatWrapping;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.anisotropy = renderer.capabilities.getMaxAnisotropy();
  texture.needsUpdate = true;
  return texture;
}

/** a hair on a canvas: a sliver from a root of some width to a point, by way of a bend */
function sliver(ctx: CanvasRenderingContext2D, x: number, y: number, tx: number, ty: number, bend: number, wide: number, fill: CanvasGradient | string) {
  const mx = (x + tx) / 2 + bend, my = (y + ty) / 2;
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.moveTo(x - wide, y);
  ctx.quadraticCurveTo(mx - wide * 0.7, my, tx, ty);
  ctx.quadraticCurveTo(mx + wide * 0.7, my, x + wide, y);
  ctx.fill();
}

// The ground: what the plush looks like from straight above, laid on the skin of the thorax and the head the way
// the abdomen's coat is laid on it. Locks of a dozen hairs, their tips drawn together, lying down the picture
// (which is backwards on the thorax and down the face), the rearmost first, with the dark between them.
function plushGround() {
  const W = 2048, H = 1024, rand = prng(2812);
  const paint = sheet(W, H, SHADE), relief = sheet(W, H, '#000');
  const locks = Array.from({ length: 2100 }, () => ({ x: rand() * W, y: rand() * H - 40, reach: 46 + rand() * 64, lean: (rand() - 0.5) * 0.9, hairs: 9 + Math.floor(rand() * 9) }));
  locks.sort((a, b) => b.y - a.y);
  for (const lock of locks) {
    const tx = lock.x + Math.sin(lock.lean) * lock.reach, ty = lock.y + Math.cos(lock.lean) * lock.reach;
    for (let i = 0; i < lock.hairs; i++) {
      const x = lock.x + (rand() - 0.5) * 36, y = lock.y + (rand() - 0.5) * 22, ex = tx + (rand() - 0.5) * 9, ey = ty + (rand() - 0.5) * 16;
      const bend = (rand() - 0.5) * 9, wide = 1.3 + rand() * 1.3, grey = Math.round(205 + rand() * 50);
      for (const shift of x < 70 ? [0, W] : x > W - 70 ? [0, -W] : [0]) {
        const along = paint.createLinearGradient(x + shift, y, ex + shift, ey);
        along.addColorStop(0, ROOT);
        along.addColorStop(0.5, `rgb(${grey}, ${grey}, ${grey})`);
        sliver(paint, x + shift, y, ex + shift, ey, bend, wide, along);
        sliver(relief, x + shift, y, ex + shift, ey, bend, wide + 0.4, 'rgba(255, 255, 255, 0.7)');
      }
    }
  }
  return asTexture(paint, relief, true);
}

// The tufts: four of them side by side, each a lock of hairs from a broad root (the top of the picture) to a
// drawn-out tip, with nothing between the hairs. A quad wears one.
const TUFTS = 4;
function tuftSheet() {
  const TW = 128, TH = 512, rand = prng(2813);
  const paint = sheet(TW * TUFTS, TH);
  for (let tile = 0; tile < TUFTS; tile++) {
    paint.save();
    paint.beginPath();
    paint.rect(tile * TW + 2, 0, TW - 4, TH);
    paint.clip();
    const hairs = 15 + Math.floor(rand() * 8), lean = (rand() - 0.5) * 0.3;
    for (let i = 0; i < hairs; i++) {
      const at = rand(), x = tile * TW + TW * (0.1 + 0.8 * at), reach = TH * (0.5 + 0.5 * Math.sqrt(rand()));
      const ex = tile * TW + TW * (0.5 + (at - 0.5) * 0.3 + lean + (rand() - 0.5) * 0.16), grey = Math.round(205 + rand() * 50);
      const along = paint.createLinearGradient(x, 0, ex, reach);
      along.addColorStop(0, ROOT);
      along.addColorStop(0.5, `rgb(${grey}, ${grey}, ${grey})`);
      sliver(paint, x, 0, Math.min(Math.max(ex, tile * TW + 8), (tile + 1) * TW - 8), reach, (rand() - 0.5) * 14, 5 + rand() * 4, along);
    }
    paint.restore();
  }
  return asTexture(paint);
}

// ---- the hair --------------------------------------------------------------------------------------------------------------
// Over the ground, two more layers, both grown here at random spots of the skin and shaped by the file's four
// attributes. Close to the body, where there is most of it, the plush is quads: a few thousand, each wearing a
// painted tuft. And over those, real hairs for the detail and the outline: each a ribbon of three bits, twisted so
// it is never edge on all the way up. Both have to follow the targets, and a target only knows the skin's own
// vertices: so for the triangle one stands on, each target is read as the turn and move it gives that triangle,
// and it is given the same. They are grouped by which targets move their ground, a mesh a group, so the thorax's
// (most of them) carry no targets at all.
const HAIR = { length: 0.12, plush: 2600, fine: 1800, tufts: 1500 }; // cm at _FUR 1 in plush; hairs, and tufts, per cm2
const hairs: { mesh: THREE.Mesh; names: string[]; strands: number }[] = [];
const PER = 18; // indices to a strand: three bits, two triangles each

// ---- the level of detail ---------------------------------------------------------------------------------------------------
// The bee is seldom seen as large as the bench shows it, and a hair thinner than a pixel is only noise. So by how
// large the bee is on the screen: a hair is never drawn thinner than LOD.hair pixels, a tuft never narrower than
// LOD.tuft. Where they would be, there are fewer of them, each as much wider (to LOD.most times), so the coat covers
// what it did. Smaller still and they go altogether: first the hairs, then the tufts, and what is left is the
// painted ground, which is the same colours. Each mesh's strands are in no order, so the first so many are a
// thinner coat. The body itself is always whole.
// The wings let light through (transmission), and for that the renderer draws everything behind them a second time,
// every frame, into a picture as large as the window. Under LOD.wing pixels to a cm they are plain see-through
// film instead, and that second drawing is not done.
// Between the two, where the bee is a few hundred pixels long, the coat is shells (shellsOn): the plush parts of
// the body drawn again a few times, each a little further out, each showing only where a hair would be cut at
// that height. One draw for all of them, and it reads as plush, where a few thousand hairs a pixel wide read as
// bristle and noise. The strands are for close to; they go as the shells come.
const LOD = {
  hair: { thin: 1.5, most: 2, gone: 0.6, grown: 0.0045 }, // never thinner than `thin` pixels, never more than `most` times
  tuft: { thin: 7, most: 3, gone: 0.7, grown: 0.042 }, // as wide as grown (cm); all gone at `gone` of that
  // shells: coming in between `near` and `full` pixels to a cm, going between `far` and `gone`; one every `step`
  // pixels of hair, `most` at most; a hair in them `cell` pixels across at least; and so much of the tufts kept
  shell: { near: 320, full: 240, far: 60, gone: 38, step: 5, most: 10, cell: 2.4, tufts: 0.3 },
  wing: 240,
};
// Quality, 1, 2 or 4 (?q=, the bench's buttons): how much is spent on a bee of a given size. Everything above is
// decided as if the bee were quality/4 as large as it is, so at 1 a bee is drawn as one a quarter its size is at 4.
// And the body itself has levels, the same bee built four times (model/bee.py: whole, low, tiny, speck), the same
// targets in each, the geometry swapped under the same meshes by those same pixels: whole while it has hairs, then
// 4 000 triangles, then 670, then 124. Tufts only on the whole one: they were grown on it. ?level=2 holds one.
// The hive starts at 2 (a crowd is seen small, and 4 spent 25 frames a second on an M2); the one bee at what was last set.
let quality = [1, 2, 4].includes(Number(query.get('q'))) ? Number(query.get('q')) : crowd ? 2 : Number(stored('bee-q')) || 4;
const FILES = ['bee.glb', 'bee-low.glb', 'bee-tiny.glb', 'bee-speck.glb'];
const BODY_LOD = [240, 90, 28]; // pixels to a cm under which the next sparser is enough
const BODY_NAME = ['whole', 'low', 'tiny', 'speck'];
const levels: Record<string, THREE.BufferGeometry>[] = [{}, {}, {}, {}];
const part: Record<string, THREE.Mesh> = {};
const heroSource: Record<string, THREE.Mesh> = {}; // the whole bee's meshes, for the heroes of a crowd
let held = query.has('level') ? Number(query.get('level')) : -1;
let level = -1;
/** the level a bee of so many (spent) pixels to a cm wants, of those there are */
function levelFor(eff: number) {
  let want = held >= 0 ? held : BODY_LOD.findIndex((under) => eff >= under);
  if (want < 0) want = 3;
  while (want < 3 && !levels[want].body) want++;
  while (want > 0 && !levels[want].body) want--;
  return want;
}
/** put that level's geometry under these meshes (a part a level has not got is not drawn) */
function wear(meshes: Record<string, THREE.Mesh>, want: number) {
  for (const name of Object.keys(meshes)) {
    const g = levels[want][name === 'coat' ? 'body' : name];
    meshes[name].visible = !!g;
    if (g) meshes[name].geometry = g;
  }
}
const shellU = { uShells: { value: 8 }, uLong: { value: 0.1 }, uCell: { value: 0.012 }, uShow: { value: 0 } }; // uLong: cm, the longest
let shells: THREE.InstancedMesh | undefined;
const HIVE_SHELLS = Math.max(1, Math.min(10, Math.floor(Number(query.get('shells'))) || 3)); // to a bee in the crowd (?shells=N)
const wing: { mesh?: THREE.Mesh; near?: THREE.Material; far?: THREE.Material } = {};
const wide = { hair: { value: 1 }, tuft: { value: 1 } };
const bare = { value: 0 }; // how much of the coat over the ground is gone: the ground then takes its colour
const drawn = { px: 0, hair: 0, tuft: 0, text: '' };
let forced: number | undefined; // pixels to a cm, when the bench says (?lod=, bee.lod())
if (query.has('lod')) forced = Number(query.get('lod'));
let readout: HTMLElement | undefined;

function detail() {
  if (hive) return; // a crowd is all one level: the ground alone
  // how many pixels a cm of bee is
  const far = camera.position.distanceTo(root ? root.position : controls.target);
  const px = forced ?? canvas.height / (2 * far * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)));
  if (Math.abs(px - drawn.px) < 0.5) return;
  drawn.px = px;
  drawn.hair = drawn.tuft = 0;
  const eff = (px * quality) / 4; // what is spent is decided by this; how fine a hair may be drawn, by the pixels there are
  // the body: whole, or one of the sparser
  const want = levelFor(eff);
  if (want !== level && levels[want].body) {
    level = want;
    wear(part, level);
    if (shells) shells.geometry = part.body.geometry;
  }
  const lean = level > 0;
  const keep = { hair: 0, tuft: 0 };
  for (const kind of ['hair', 'tuft'] as const) {
    const { thin, most, gone, grown } = LOD[kind];
    const across = grown * eff;
    const grow = THREE.MathUtils.clamp(thin / across, 1, most);
    wide[kind].value = grow;
    const left = THREE.MathUtils.smoothstep((across * most) / thin, gone, 1);
    keep[kind] = left / grow;
    bare.value = (kind === 'hair' ? 1 : bare.value) - left * (kind === 'hair' ? 0.35 : 0.65);
  }
  let layers = 0;
  if (shells) {
    const { near, full, far: low, gone, step, most, cell, tufts } = LOD.shell;
    // they come as the hairs go (by what is spent), and go only where the bee really is too small to show them
    const show = (1 - THREE.MathUtils.smoothstep(eff, full, near)) * THREE.MathUtils.smoothstep(px, gone, low);
    layers = show > 0 ? THREE.MathUtils.clamp(Math.round((HAIR.length * eff) / step), 3, most) : 0;
    shells.count = Math.max(1, query.has('shells') ? Math.min(layers, HIVE_SHELLS) : layers); // (?shells=N: only the inner N are drawn, the outer ones go, the rest stay where they are)
    shells.visible = layers > 0;
    shellU.uShells.value = Math.max(1, layers);
    shellU.uShow.value = show;
    shellU.uCell.value = Math.max(0.011, cell / px);
    // as the shells come the hairs go, all of them; the tufts stay only as the fringe at the outline; the ground is covered
    keep.hair *= THREE.MathUtils.smoothstep(eff, full, near);
    keep.tuft *= THREE.MathUtils.lerp(1, tufts, show);
    bare.value *= 1 - show;
  }
  if (lean) keep.tuft = 0;
  for (const { mesh, strands } of hairs) {
    const kind = mesh.userData.tuft ? 'tuft' : 'hair';
    const count = Math.round(strands * keep[kind]);
    mesh.geometry.setDrawRange(0, count * PER);
    mesh.visible = count > 0;
    drawn[kind] += count;
  }
  const film = eff < LOD.wing;
  if (wing.mesh) wing.mesh.material = (film ? wing.far : wing.near)!;
  spread.value = FLUFF * THREE.MathUtils.clamp(0.016 * px, 1.5, 5);
  drawn.text = `${Math.round(px)} px/cm · ${drawn.hair} hairs · ${drawn.tuft} tufts${layers ? ` · ${layers} shells` : ''}${lean ? ` · ${BODY_NAME[level]} body` : ''}${film ? ' · film wings' : ''}`;
}

/** the readout's last word: how many triangles the frame just drawn was (a thing drawn twice counts twice) */
function tally() {
  if (!readout) return;
  const tris = drew.tris;
  const line = `${drawn.text} · ${tris > 99999 ? `${(tris / 1e6).toFixed(2)}M` : tris > 9999 ? `${Math.round(tris / 1000)}k` : tris} tris`;
  if (readout.textContent !== line) readout.textContent = line;
}

// ---- the shells ------------------------------------------------------------------------------------------------------------
// Shell fur for the middle distance. The body's triangles are put in two lots, plush first, and the shells are
// that first lot only, instanced: copy k of n stands k/n of a hair's length out from the skin, bent the way the
// hair lies, as a strand is. What shows of a copy is decided where it is drawn: space is cut in cells (by where
// the skin was at rest, so the pattern is the same in every copy and rides the targets), a cell has one hair, of
// its own length, thick at the root and thin at the tip. The colours are the strands': the hair's tone times the
// same scale from root to tip.
function plushFirst(g: THREE.BufferGeometry) {
  const index = g.index!, a = index.array as Uint16Array | Uint32Array;
  const soft = g.getAttribute('_soft'), fur = g.getAttribute('_fur');
  const plush: number[] = [], rest: number[] = [];
  for (let f = 0; f < a.length; f += 3) {
    const s = (soft.getX(a[f]) + soft.getX(a[f + 1]) + soft.getX(a[f + 2])) / 3, l = (fur.getX(a[f]) + fur.getX(a[f + 1]) + fur.getX(a[f + 2])) / 3;
    (s > 0.3 && l > 0.05 ? plush : rest).push(a[f], a[f + 1], a[f + 2]);
  }
  a.set(plush);
  a.set(rest, plush.length);
  index.needsUpdate = true;
  // a mesh with one material draws both lots; the shells' second material is none, so they draw the first only
  g.clearGroups();
  g.addGroup(0, plush.length, 0);
  g.addGroup(plush.length, rest.length, 1);
}

let cheapEye: THREE.Material | undefined;
let cheapBody: THREE.Material | undefined; // (the chitin without its fine noise, for the sparser levels of a crowd)
function shellMaterial(skin: THREE.Mesh) {
  plushFirst(skin.geometry);
  // (coverage by alpha is for drawing straight to the window: the fluff pass needs the alpha, and softens the edge itself)
  const mat = new THREE.MeshStandardMaterial({ roughness: 0.85, alphaTest: 0.5, alphaToCoverage: FLUFF <= 0 });
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, shellU, { uGrade: grade, uGlow: glow });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        attribute float _fur, _soft, _ao;
        attribute vec3 _furcol, _comb;
        uniform float uShells, uLong;
        varying float vUp, vAo;
        varying vec3 vRest0, vTone;
        varying vec2 vCoat;`)
      .replace('#include <project_vertex>', `
        vUp = (float(gl_InstanceID % int(uShells)) + 1.0) / uShells;   // in a crowd, bee after bee, each its shells
        vRest0 = position; vTone = _furcol; vCoat = vec2(_fur, _soft); vAo = _ao;
        {
          float len = uLong * max(_fur, 0.45 * smoothstep(0.03, 0.1, _fur)) * mix(0.55, 1.0, _soft);   // (short fur is at least a short coat: the plush ground shows through it as blobs)
          vec3 lie = _comb * mix(1.0, 0.4, _soft);
          lie -= objectNormal * dot(lie, objectNormal);
          transformed += objectNormal * (vUp * len - 0.004) + lie * ((0.35 * vUp + 0.6 * vUp * vUp) * len)
            - vec3(0.0, 1.0, 0.0) * (vUp * vUp * len * 0.1);
        }
        #include <project_vertex>`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform float uCell, uShow;${GRADE}
        varying float vUp, vAo;
        varying vec3 vRest0, vTone;
        varying vec2 vCoat;
        float sh3(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        {
          vec3 c = vRest0 / uCell, cell = floor(c);
          float r1 = sh3(cell), r2 = sh3(cell + 17.0), r3 = sh3(cell + 31.0), r4 = sh3(cell + 47.0);
          float even = max(0.85, 1.0 - smoothstep(0.5, 0.9, vCoat.x));       // the coat is all of a length
          float reach = vUp / mix(mix(0.45, 0.82, even), 1.0, r2);  // 0 at this hair's root, 1 at its tip
          if (r3 > uShow || reach > 1.0) discard;
          float across = length(fract(c) - 0.5 - (vec3(r1, r2, r4) - 0.5) * 0.4);
          // Seen edge on, a shell shows only the cross-section of each hair: a dot, and the shells are further apart
          // than the dots are wide, so it is dots in rows. The hair is made as much thicker as the surface is turned
          // from us, and the dots run into one another: strands.
          float seen = 1.0 - abs(dot(normalize(vNormal), normalize(vViewPosition)));
          float thick = 0.5 * (1.0 - 0.5 * reach * reach * (1.0 - seen)) * (1.0 + 2.2 * seen * seen);   // (tips keep their width at the edge: thin ones were the loose dots)
          diffuseColor.a = 0.5 + (thick - across) * 2.0;
          vec3 tone = vTone * vec3(0.93 + 0.19 * r1, 0.74 + 0.38 * r1, 0.5 + 0.5 * r1);
          // (the pale hairs and the pale tips are what shows at the edge of a body as a string of pearls: less of
          // them where the surface is turned from us)
          if (r4 > 0.875) tone = mix(tone, vec3(1.2, 1.15, 1.0) * (tone.r + tone.g + tone.b) * 0.45, 0.65 * (1.0 - seen));
          // (dark in the depth of the coat, bright only at the tips)
          float k = smoothstep(0.1, 1.0, reach), pale = vCoat.y * reach * reach * (1.0 - 0.7 * seen);
          diffuseColor.rgb = mix(tone * vec3(0.2, 0.11, 0.045), tone * (1.0 + vec3(0.15, 0.25, 0.5) * pale) + 0.04 * pale, k);
          diffuseColor.rgb *= 1.0 - 0.9 * beeRing(vRest0); // (the black ring round the back's bare middle)
          diffuseColor.rgb = beeGrade(diffuseColor.rgb) * mix(vAo, 1.0, 0.5 * reach) * mix(0.6, 1.0, smoothstep(0.15, 0.8, reach));   // a tip sees more light than its root; the first layer is the darkest
        }`)
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * 0.14 * beeSelf() + beeRim(diffuseColor.rgb, normal, vViewPosition);')
      .replace('#include <dithering_fragment>', FLUFF > 0 ? '#include <dithering_fragment>\ngl_FragColor.a = 2.0;' : '#include <dithering_fragment>');
  };
  return mat;
}

function shellsOn(skin: THREE.Mesh) {
  const g = skin.geometry;
  shells = new THREE.InstancedMesh(g, [shellMaterial(skin)], LOD.shell.most);
  const row = Object.keys(skin.morphTargetDictionary!).length + 1;
  shells.morphTexture = new THREE.DataTexture(new Float32Array(row * LOD.shell.most), row, LOD.shell.most, THREE.RedFormat, THREE.FloatType);
  for (let k = 0; k < LOD.shell.most; k++) shells.setMatrixAt(k, new THREE.Matrix4()); // all where the skin is
  shells.frustumCulled = false;
  shells.visible = false;
  skin.add(shells);
}

/** the black ring round the bare middle of the thorax's back, 0 to 1 (the same formula as beeRing in the shaders) */
function backRing(p: THREE.Vector3) {
  const sm = (x: number) => x * x * (3 - 2 * x), cl = (x: number) => Math.min(1, Math.max(0, x));
  const back = sm(cl(((p.y - 0.01) / 0.225 + 0.2) / 0.5) * cl((1.05 - Math.abs(p.z / 0.255 - 0.05)) / 0.4));
  const core = sm(cl((back - 0.6) / 0.35));
  return sm(cl((back - 0.25) / 0.35)) * (1 - core) * THREE.MathUtils.smoothstep(p.z, -0.12, -0.05);
}

function hairOn(skin: THREE.Mesh) {
  const g = skin.geometry;
  const index = g.index!.array, pos = g.getAttribute('position'), nor = g.getAttribute('normal');
  const furA = g.getAttribute('_fur'), softA = g.getAttribute('_soft'), toneA = g.getAttribute('_furcol'), combA = g.getAttribute('_comb');
  const aoA = g.getAttribute('_ao');
  const morphs = g.morphAttributes.position as THREE.BufferAttribute[];
  const targetNames = Object.keys(skin.morphTargetDictionary!);
  let seed = 28;
  const rand = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const cellRand = (x: number, y: number, z: number, k: number) => {
    const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7 + k * 19.19) * 43758.5453;
    return s - Math.floor(s);
  };

  // which targets move each vertex
  const moved: number[][] = Array.from({ length: pos.count }, () => []);
  morphs.forEach((m, k) => {
    for (let i = 0; i < m.count; i++) if (Math.abs(m.getX(i)) + Math.abs(m.getY(i)) + Math.abs(m.getZ(i)) > 1e-6) moved[i].push(k);
  });

  type Group = { tuft: boolean; targets: number[]; pos: number[]; nor: number[]; col: number[]; uv: number[]; out: number[]; idx: number[]; morph: number[][] };
  const groups = new Map<string, Group>();
  const v = (a: THREE.BufferAttribute | THREE.InterleavedBufferAttribute, i: number) => new THREE.Vector3().fromBufferAttribute(a, i);
  const mix3 = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, u: number, w: number) =>
    a.clone().multiplyScalar(1 - u - w).addScaledVector(b, u).addScaledVector(c, w);
  const frame = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3) => {
    const e1 = b.clone().sub(a), e2 = c.clone().sub(a), n = e1.clone().cross(e2).normalize();
    return new THREE.Matrix3().set(e1.x, e2.x, n.x, e1.y, e2.y, n.y, e1.z, e2.z, n.z);
  };
  const TS = [0, 0.3, 0.65, 1], WIDTH = [1, 0.85, 0.55, 0.1];
  const down = new THREE.Vector3(0, -1, 0);

  for (let f = 0; f < index.length; f += 3) {
    const ia = index[f], ib = index[f + 1], ic = index[f + 2];
    const fur = (furA.getX(ia) + furA.getX(ib) + furA.getX(ic)) / 3, soft = (softA.getX(ia) + softA.getX(ib) + softA.getX(ic)) / 3;
    if (fur < 0.05) continue;
    const A = v(pos, ia), B = v(pos, ib), C = v(pos, ic);
    const area = B.clone().sub(A).cross(C.clone().sub(A)).length() / 2;
    // a _FUR over 1 is a thicker coat as well as a longer one
    const thick = area * THREE.MathUtils.smoothstep(fur, 0.05, 0.4) * (1 + 1.6 * Math.max(0, fur - 1));
    const hairCount = Math.floor(thick * THREE.MathUtils.lerp(HAIR.fine, HAIR.plush, soft) + rand());
    const tuftCount = soft > 0.3 ? Math.floor(thick * HAIR.tufts * soft + rand()) : 0;
    if (!hairCount && !tuftCount) continue;

    const targets = [...new Set([...moved[ia], ...moved[ib], ...moved[ic]])].sort((a, b) => a - b);
    const groupOf = (tuft: boolean) => {
      const key = (tuft ? 't' : 'h') + targets.join(',');
      if (!groups.has(key)) groups.set(key, { tuft, targets, pos: [], nor: [], col: [], uv: [], out: [], idx: [], morph: targets.map(() => []) });
      return groups.get(key)!;
    };
    // what each of its targets does to this triangle: where its first corner goes, and how the rest turns about it
    const rest = frame(A, B, C).invert();
    const turns = targets.map((k) => {
      const A2 = A.clone().add(v(morphs[k], ia)), B2 = B.clone().add(v(morphs[k], ib)), C2 = C.clone().add(v(morphs[k], ic));
      return { to: A2, turn: frame(A2, B2, C2).multiply(rest) };
    });
    const nA = v(nor, ia), nB = v(nor, ib), nC = v(nor, ic), cA = v(combA, ia), cB = v(combA, ib), cC = v(combA, ic);
    const tA = v(toneA, ia), tB = v(toneA, ib), tC = v(toneA, ic);

    for (let s = 0; s < hairCount + tuftCount; s++) {
      const tuft = s >= hairCount, group = groupOf(tuft);
      let u = rand(), w = rand();
      if (u + w > 1) (u = 1 - u), (w = 1 - w);
      const P = mix3(A, B, C, u, w), N = mix3(nA, nB, nC, u, w).normalize();
      const softHere = softA.getX(ia) * (1 - u - w) + softA.getX(ib) * u + softA.getX(ic) * w;
      const furHere = furA.getX(ia) * (1 - u - w) + furA.getX(ib) * u + furA.getX(ic) * w;
      const aoHere = aoA.getX(ia) * (1 - u - w) + aoA.getX(ib) * u + aoA.getX(ic) * w; // the shade baked where it grows
      const comb = mix3(cA, cB, cC, u, w).multiplyScalar(THREE.MathUtils.lerp(1, 0.4, softHere));
      comb.addScaledVector(N, -comb.dot(N));
      const long = rand();
      // short hair is a pile, all of a length and standing tidy; only the long plush is ragged
      const even = Math.max(0.85, 1 - THREE.MathUtils.smoothstep(furHere, 0.5, 0.9)); // (a bee's coat is even all over: hair of a length lying one way, not ragged)
      // a painted tuft is the body of the coat: shorter than the longest hairs, and it keeps its line
      const length = HAIR.length * furHere * THREE.MathUtils.lerp(0.55, 1, softHere) * THREE.MathUtils.lerp(tuft ? 0.5 + 0.35 * long : 0.55 + 0.75 * long * long, 0.85 + 0.25 * long, even);
      // its own way, and the way of its tuft: the hairs of a tuft draw together towards their tips
      const wander = new THREE.Vector3(rand() - 0.5, rand() - 0.5, rand() - 0.5).multiplyScalar((0.5 + 1.1 * softHere) * (tuft ? 0.5 : 1) * (1 - 0.9 * even));
      const cx = Math.floor(P.x / 0.06), cy = Math.floor(P.y / 0.06), cz = Math.floor(P.z / 0.06);
      const mid = new THREE.Vector3(cx + 0.25 + 0.5 * cellRand(cx, cy, cz, 1), cy + 0.25 + 0.5 * cellRand(cx, cy, cz, 2), cz + 0.25 + 0.5 * cellRand(cx, cy, cz, 3))
        .multiplyScalar(0.06).sub(P);
      mid.addScaledVector(N, -mid.dot(N)).multiplyScalar(softHere * (0.4 + 0.45 * cellRand(cx, cy, cz, 4)) * 0.4);

      const pts = TS.map((t) => P.clone().addScaledVector(N, t * length - 0.004)
        .addScaledVector(comb, (0.35 * t + 0.6 * t * t) * length).addScaledVector(wander, t * t * length * 0.45)
        .addScaledVector(down, t * t * length * 0.1).addScaledVector(mid, t));
      // from rust to straw, one in eight nearly white, dark and red at the root, pale at the tip of plush
      const tone = mix3(tA, tB, tC, u, w), r = rand();
      tone.set(tone.x * (0.93 + 0.19 * r), tone.y * (0.74 + 0.38 * r), tone.z * (0.5 + 0.5 * r));
      if (rand() > 0.875) tone.lerp(new THREE.Vector3(1.2, 1.15, 1).multiplyScalar((tone.x + tone.y + tone.z) * 0.45), 0.65);
      const side = new THREE.Vector3(rand() - 0.5, rand() - 0.5, rand() - 0.5), spin = rand() * 6.28, twist = (rand() - 0.5) * (tuft ? 1.2 : 6);
      const half = tuft ? THREE.MathUtils.lerp(0.016, 0.026, rand()) : THREE.MathUtils.lerp(0.0016, 0.0028, rand()) * THREE.MathUtils.lerp(0.75, 1.3, softHere);
      const tile = Math.floor(rand() * TUFTS);
      // black round the bare middle of the back, where the fur starts to grow
      const ring = 1 - 0.9 * backRing(P);
      const base = group.pos.length / 3;
      const lit = N.clone().addScaledVector(wander, 0.4).normalize();
      TS.forEach((t, i) => {
        const along = pts[Math.min(i + 1, 3)].clone().sub(pts[Math.max(i - 1, 0)]).normalize();
        const U = along.clone().cross(side).normalize(), V = along.clone().cross(U);
        const out = U.multiplyScalar(Math.cos(spin + twist * t)).addScaledVector(V, Math.sin(spin + twist * t)).multiplyScalar(half * (tuft ? 1 : WIDTH[i]));
        // a hair carries the scale from root to tip in its own colours; a tuft's is in its picture
        const k = tuft ? 1 : THREE.MathUtils.smoothstep(t, 0, 0.8), pale = softHere * t * t;
        const cr = THREE.MathUtils.lerp(tone.x * 0.1, tone.x * (1 + 0.15 * pale) + 0.04 * pale, k);
        const cg = THREE.MathUtils.lerp(tone.y * 0.055, tone.y * (1 + 0.25 * pale) + 0.04 * pale, k);
        const cb = THREE.MathUtils.lerp(tone.z * 0.022, tone.z * (1 + 0.5 * pale) + 0.04 * pale, k);
        for (const sgn of [-1, 1]) {
          const p = pts[i].clone().addScaledVector(out, sgn);
          group.pos.push(p.x, p.y, p.z);
          group.out.push(out.x * sgn, out.y * sgn, out.z * sgn);
          group.nor.push(lit.x, lit.y, lit.z);
          const sky = THREE.MathUtils.lerp(aoHere, 1, 0.6 * t) * THREE.MathUtils.lerp(ring, 1, t); // its tip sees more light than its root
          group.col.push(cr * sky, cg * sky, cb * sky);
          if (tuft) group.uv.push((tile + (sgn < 0 ? 0.04 : 0.96)) / TUFTS, t);
          turns.forEach(({ to, turn }, j) => {
            const q = p.clone().sub(A).applyMatrix3(turn).add(to).sub(p);
            group.morph[j].push(q.x, q.y, q.z);
          });
        }
        if (i < 3) group.idx.push(base + 2 * i, base + 2 * i + 1, base + 2 * i + 2, base + 2 * i + 1, base + 2 * i + 3, base + 2 * i + 2);
      });
    }
  }

  // a hair is lit the same from either side, and light gets in among them from all round
  // and it can be drawn wider than it was grown (uWide): from far there are fewer of them, each covering more
  const bothSides = (wide: { value: number }) => (shader: THREE.WebGLProgramParametersWithUniforms) => {
    shader.uniforms.uWide = wide;
    shader.uniforms.uGrade = grade;
    shader.uniforms.uGlow = glow;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 aOut;\nuniform float uWide;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\ntransformed += aOut * (uWide - 1.0);');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>${GRADE}`)
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb = beeGrade(diffuseColor.rgb);')
      .replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal = normalize(vNormal);')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * 0.14 * beeSelf() + beeRim(diffuseColor.rgb, normal, vViewPosition);')
      .replace('#include <dithering_fragment>', FLUFF > 0 ? '#include <dithering_fragment>\ngl_FragColor.a = 2.0;' : '#include <dithering_fragment>');
  };
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, side: THREE.DoubleSide });
  const tuftMat = new THREE.MeshStandardMaterial({
    map: tuftSheet(), vertexColors: true, roughness: 0.85, side: THREE.DoubleSide, alphaTest: 0.3, alphaToCoverage: FLUFF <= 0,
  });
  mat.onBeforeCompile = bothSides(wide.hair);
  tuftMat.onBeforeCompile = bothSides(wide.tuft);
  let total = 0;
  for (const group of groups.values()) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(group.pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(group.nor, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(group.col, 3));
    geo.setAttribute('aOut', new THREE.Float32BufferAttribute(group.out, 3));
    if (group.tuft) geo.setAttribute('uv', new THREE.Float32BufferAttribute(group.uv, 2));
    // in no order: then drawing only the first so many of them thins the coat evenly (the level of detail does)
    const idx = new Uint32Array(group.idx), strands = idx.length / PER, one = new Uint32Array(PER);
    for (let i = strands - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      one.set(idx.subarray(i * PER, i * PER + PER));
      idx.copyWithin(i * PER, j * PER, j * PER + PER);
      idx.set(one, j * PER);
    }
    geo.setIndex(new THREE.BufferAttribute(idx, 1));
    if (group.targets.length) {
      geo.morphAttributes.position = group.morph.map((m) => new THREE.Float32BufferAttribute(m, 3));
      geo.morphTargetsRelative = true;
    }
    const mesh = new THREE.Mesh(geo, group.tuft ? tuftMat : mat);
    mesh.frustumCulled = false;
    mesh.userData.tuft = group.tuft;
    skin.add(mesh);
    hairs.push({ mesh, names: group.targets.map((k) => targetNames[k]), strands });
    total += group.pos.length / 24;
  }
  if (import.meta.env.DEV) console.info(`${total} hairs in ${groups.size} groups`);
}

/** the sparser bees, for when this one is seen small: geometry only, the plush lot first in each for the shells */
async function sparser() {
  await Promise.all(FILES.map(async (file, i) => {
    const hero = crowd && i === 0; // a crowd is the low bee: the whole one is for the heroes
    if (i <= first && !hero) return;
    const gltf = await new GLTFLoader().loadAsync(`${import.meta.env.BASE_URL}${file}`);
    gltf.scene.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      const name = (mesh.material as THREE.Material).name;
      levels[i][name] = mesh.geometry;
      if (hero) heroSource[name] = mesh;
    });
    if (!hero) plushFirst(levels[i].body);
  }));
  drawn.px = 0;
}

// The materials are made on the first file: the whole bee, or for a crowd the low one (?full for the whole one all
// the same). The sparser files are only geometry for the same meshes.
const first = crowd && !query.has('full') ? 1 : 0;
new GLTFLoader().loadAsync(`${import.meta.env.BASE_URL}${FILES[first]}`).then(async (gltf) => {
  gltf.scene.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const was = mesh.material as THREE.MeshStandardMaterial;
    part[was.name] = mesh;
    levels[first][was.name] = mesh.geometry;
    if (was.name === 'wing') {
      // A film, from the three pictures model/bee.py paints: its colour and its veins, their relief, and in the
      // third how clear it is (a vein lets nothing through), how rough, and how thick where it shimmers like a
      // soap bubble. What is behind it shows through.
      const paint = (name: string, colour = false) => {
        const t = new THREE.TextureLoader().load(`${import.meta.env.BASE_URL}${name}`);
        t.flipY = false; // as the glb's own textures would be
        t.colorSpace = colour ? THREE.SRGBColorSpace : THREE.NoColorSpace;
        t.anisotropy = renderer.capabilities.getMaxAnisotropy();
        return t;
      };
      const mix = paint('bee-wing-m.png');
      mesh.material = new THREE.MeshPhysicalMaterial({
        map: paint('bee-wing.png', true), normalMap: paint('bee-wing-n.png'), side: THREE.DoubleSide,
        transmission: 1, transmissionMap: mix, roughness: 0.55, roughnessMap: mix, thickness: 0, ior: 1.3,
        iridescence: 0.7, iridescenceMap: mix, iridescenceIOR: 1.35, iridescenceThicknessRange: [100, 1300], iridescenceThicknessMap: mix,
      });
      // and from far (the level of detail) the same picture as plain see-through film: clear where the third
      // picture says, the veins solid. Very clear: folded, four blades lie over each other and each is drawn back
      // and front, and what is clear enough for one is a white lid for eight.
      const film = new THREE.MeshStandardMaterial({
        map: (mesh.material as THREE.MeshPhysicalMaterial).map, side: THREE.DoubleSide, roughness: 0.6, transparent: true, depthWrite: false,
      });
      film.onBeforeCompile = (shader) => {
        shader.uniforms.uMix = { value: mix };
        shader.fragmentShader = shader.fragmentShader
          .replace('#include <common>', '#include <common>\nuniform sampler2D uMix;')
          .replace('#include <map_fragment>', '#include <map_fragment>\ndiffuseColor.a *= mix(1.0, 0.13, texture2D(uMix, vMapUv).r);');
      };
      wing.mesh = mesh;
      wing.near = mesh.material as THREE.Material;
      wing.far = film;
    } else if (was.name === 'eye') {
      eyes = mesh;
      mesh.material = new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.18, clearcoat: 1, clearcoatRoughness: 0.1 });
      cheapEye = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.18 });
    } else {
      // chitin: dark, and polished where the hair leaves it bare (the legs, the rear of each plate)
      // (not glass: a soft shine, and finely pitted, see the grain below)
      const chitin = new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.4, clearcoat: 0.55, clearcoatRoughness: 0.32 });
      chitin.onBeforeCompile = (shader) => {
        // under plush it is matt: a highlight shining up through thick fur looks like a wet patch. Under the
        // fine hair of the back and the abdomen it keeps its polish, and that is what shows.
        shader.vertexShader = shader.vertexShader
          .replace('#include <common>', '#include <common>\nattribute float _fur, _soft, _ao;\nattribute vec3 _furcol;\nvarying float vHairy, vAo;\nvarying vec2 vPlate, vCoat;\nvarying vec3 vRest0, vTone;')
          .replace('#include <begin_vertex>', '#include <begin_vertex>\nvHairy = _soft * smoothstep(0.15, 0.55, _fur); vAo = _ao; vPlate = uv; vRest0 = position; vCoat = vec2(_fur, _soft); vTone = _furcol;');
        // And where the camera looks straight at it, the detail is drawn, not grown: no hair standing on end
        // reads from above. The abdomen wears a picture of its coat (abdomenCoat), laid on by where on which
        // plate a point is (the file says, in uv), with the hairs' relief. The back of the thorax gets its
        // dusting of glints.
        // The thorax and the head wear the plush's ground the same way, in the tone of the hair that grows there.
        shader.uniforms.uCoat = { value: (coatPicture ??= abdomenCoat()) };
        shader.uniforms.uPlush = { value: (plushPicture ??= plushGround()) };
        shader.uniforms.uBare = bare;
        shader.uniforms.uNoise = { value: noiseTexture() };
        shader.uniforms.uGrade = grade;
        shader.uniforms.uGlow = glow;
        shader.fragmentShader = shader.fragmentShader
          .replace('#include <common>', `#include <common>
            varying float vHairy, vAo;
            varying vec2 vPlate, vCoat;
            varying vec3 vRest0, vTone;
            uniform sampler2D uCoat, uPlush;${GRADE}
            uniform float uBare;
            float beeRelief = 0.0, beeHair = 0.0, beeDust = 0.0, beeGlow = 0.0, beeGrain = 0.5, beeScutum = 0.0;
            float bh1(float n) { return fract(sin(n * 91.345) * 47453.5453); }
            float bh2(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
            float bn1(float x) { float i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f); return mix(bh1(i), bh1(i + 1.0), f); }
            uniform highp sampler3D uNoise;
            float bn3(vec3 p) { return texture(uNoise, p * 0.015625).r; }`)
          .replace('#include <color_fragment>', `#include <color_fragment>
            if (vPlate.x > 0.5 && vPlate.x < 1.5) {
              float plate = 1.0 - vPlate.y;          // a glb's v runs the other way
              float plateK = floor(plate), plateU = clamp((fract(plate) - 0.01) / 0.98, 0.0, 1.0);
              float ang = atan(vRest0.x, vRest0.y + 0.06), alongS = -vRest0.z;      // round it from the top, and along it
              float belly = clamp(-cos(ang), 0.0, 1.0);
              // the coat is a picture (abdomenCoat): round the abdomen from the belly, and plate after plate down it.
              // Round it the coordinate jumps at the belly, so the picture is told how fast it is going by
              // whichever of two ways of counting does not jump here.
              float girth = ang / 6.2831853 + 0.5, other = fract(girth + 0.5);
              vec2 spotUv = vec2(girth, (plateK + plateU) / 6.0);
              vec2 gx = vec2(abs(dFdx(girth)) < abs(dFdx(other)) ? dFdx(girth) : dFdx(other), dFdx(spotUv.y));
              vec2 gy = vec2(abs(dFdy(girth)) < abs(dFdy(other)) ? dFdy(girth) : dFdy(other), dFdy(spotUv.y));
              vec4 coat = textureGrad(uCoat, spotUv, gx, gy);
              beeHair = coat.a;
              beeRelief = coat.a * 0.0012;
              // (the bands' hair is the most amber on a bee: the picture is painted paler than that)
              diffuseColor.rgb = beeGrade(coat.rgb) * mix(vec3(1.0), vec3(1.12, 0.86, 0.56), coat.a * 0.8) * (1.0 - 0.45 * belly);
            } else if (vPlate.x > 1.5) {
              // the plush's ground: round the thorax from the belly and back along it, or round the head from the
              // back of it and down the face (the head is first set upright, as it was made)
              vec3 q = vRest0 - vec3(0.0, 0.01, 0.0);
              float girth = atan(q.x, q.y), lower = (0.30 - q.z) / 0.62;
              if (vPlate.x > 2.5) {
                vec3 d = vRest0 - vec3(0.0, -0.03, 0.325);
                q = vec3(d.x, 0.951 * d.y + 0.309 * d.z, 0.951 * d.z - 0.309 * d.y) / 1.1;
                girth = atan(q.x, q.z);
                lower = (0.18 - q.y) / 0.375;
              }
              girth = girth / 6.2831853 + 0.5;
              float other = fract(girth + 0.5);
              vec2 gx = vec2(abs(dFdx(girth)) < abs(dFdx(other)) ? dFdx(girth) : dFdx(other), dFdx(lower));
              vec2 gy = vec2(abs(dFdy(girth)) < abs(dFdy(other)) ? dFdy(girth) : dFdy(other), dFdy(lower));
              vec4 ground = textureGrad(uPlush, vec2(girth, clamp(lower, 0.0, 1.0)), gx, gy);
              // all of it where the fur is plush; on the polished back only a thin showing of its hairs
              float coated = max(smoothstep(0.1, 0.6, vCoat.y), ground.a * 0.25) * step(0.05, vCoat.x);
              // from far the tufts and hairs over it are gone (uBare), and their colour with them: then the ground
              // is not only what shows between them but the pale of their tips as well
              vec3 lit = mix(ground.rgb, vec3(1.1, 1.04, 0.95), 0.75 * uBare);
              diffuseColor.rgb = mix(diffuseColor.rgb, beeGrade(vTone * lit), coated);
              // round the bare middle of the back the fur is black at its root: a dark ring the fur grows out of
              if (vPlate.x < 2.5) diffuseColor.rgb *= 1.0 - 0.9 * beeRing(vRest0);
              beeHair = coated * mix(0.6, 1.0, ground.a);
              beeRelief = ground.a * coated * 0.0012;
              beeGlow = coated;
              if (vPlate.x < 2.5 && vRest0.y > 0.1 && abs(vRest0.z) < 0.28) {
                // the bare middle of the back (the scutum): polished shell the colour of a dark bottle, green in it
                beeScutum = beeCore(vRest0);
                #ifdef BEE_CHEAP
                // (a small bee: no grain to see, the average of what it would be)
                diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.05, 0.04, 0.012), 0.9 * beeScutum);
                #else
                vec3 grain = floor(vRest0 * 330.0);
                float speck = bh2(grain.xy + grain.z * 17.0);
                // dark bottle green, with patches of dark ochre in it, finely grained
                float ochre = smoothstep(0.38, 0.72, bn3(vRest0 * 38.0) * 0.65 + bn3(vRest0 * 150.0) * 0.35);
                diffuseColor.rgb = mix(diffuseColor.rgb, mix(vec3(0.006, 0.02, 0.013), vec3(0.15, 0.095, 0.02), 0.75 * ochre), 0.9 * beeScutum);
                beeDust = step(0.94, speck) * (1.0 - coated) * (1.0 - beeScutum);   // (none on the bare middle: polished, no specks)
                diffuseColor.rgb += beeDust * mix(vec3(0.5, 0.42, 0.08), vec3(0.1, 0.36, 0.18), bh1(speck * 91.0)) * 0.6;
                #endif
              }
              // the skull, bare between the eyes: black polished shell
              if (vPlate.x > 2.5) {
                beeScutum = (1.0 - smoothstep(0.12, 0.4, vCoat.x)) * (1.0 - 0.8 * coated);
                diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.004, 0.006, 0.005), 0.95 * beeScutum);
              }
            }
            diffuseColor.rgb *= vAo;      // the baked shade
            // Chitin is not glass. It is finely pitted, and that breaks its shine into a rough glitter: a grain in
            // the relief and in how rough it is, wherever hair does not cover it (and gone where a pit would be
            // smaller than a pixel).
            #ifndef BEE_CHEAP
            beeGrain = bn3(vRest0 * 85.0) * 0.6 + bn3(vRest0 * 210.0) * 0.4;
            beeRelief += (1.0 - beeHair) * (beeGrain - 0.5) * 0.0011 * (1.0 + 2.5 * beeScutum) * (1.0 - clamp(length(fwidth(vRest0)) * 85.0, 0.0, 1.0));
            // and here and there a pit catches the light, green or gold, on the plates and the head as on the back
            if (vPlate.x > 0.5) {
              vec3 pitAt = floor(vRest0 * 300.0);
              float glint = bh2(pitAt.xy + pitAt.z * 23.0);
              float lit = step(0.965, glint) * (1.0 - beeHair) * (1.0 - clamp(length(fwidth(vRest0)) * 200.0, 0.0, 1.0));
              diffuseColor.rgb += lit * mix(vec3(0.5, 0.42, 0.08), vec3(0.1, 0.36, 0.18), bh1(glint * 57.0)) * 0.4;
              beeDust = max(beeDust, lit * 0.8);
            }
            #endif`)
          // light gets in among hair from all round: the ground glows as the hairs over it do
          .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += (diffuseColor.rgb * 0.14 * beeSelf() + beeRim(diffuseColor.rgb, normal, vViewPosition)) * beeGlow;')
          .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
            #ifndef BEE_CHEAP
            {
              vec3 spot = -vViewPosition, dpx = dFdx(spot), dpy = dFdy(spot);
              vec3 r1 = cross(dpy, normal), r2 = cross(normal, dpx);
              float det = dot(dpx, r1);
              normal = normalize(abs(det) * normal - sign(det) * (dFdx(beeRelief) * r1 + dFdy(beeRelief) * r2));
            }
            #endif`)
          .replace('#include <lights_physical_fragment>', `#include <lights_physical_fragment>
            material.roughness = mix(mix(material.roughness + (beeGrain - 0.45) * 0.4, 1.0, max(vHairy, beeHair * 0.8)), 0.15, beeDust);
            material.roughness = mix(material.roughness, 0.22, beeScutum);
            #ifdef USE_CLEARCOAT
            material.clearcoat *= 1.0 - max(vHairy, beeHair);
            material.clearcoat = mix(material.clearcoat, 1.0, beeScutum);
            #endif`)
          // for the fluff pass: the painted plush is fur as well, most of the way
          .replace('#include <dithering_fragment>', FLUFF > 0 ? '#include <dithering_fragment>\ngl_FragColor.a = 1.0 + 0.7 * beeGlow;' : '#include <dithering_fragment>');
      };
      mesh.material = chitin;
      // the same, without the grain, the glints and the bump, for the sparser bodies: small bees are most of a crowd
      cheapBody = new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.4 }); // (and no clear coat: a second shine for every light)
      cheapBody.defines = { BEE_CHEAP: '' };
      cheapBody.onBeforeCompile = chitin.onBeforeCompile;
      body = mesh;
    }
    parts.push(mesh);
  });
  names = Object.keys(parts[0].morphTargetDictionary!);
  for (const n of names) now[n] = goal[n] = 0;
  root = gltf.scene;
  if (crowd) {
    // the hive: every bee small, so the painted ground alone, and film for wings
    // and for a coat a few shells each, over the painted ground (?nofur: the ground alone)
    const coat = body && !query.has('nofur') ? { material: shellMaterial(body), layers: HIVE_SHELLS } : undefined;
    shellU.uShells.value = HIVE_SHELLS;
    shellU.uShow.value = 1;
    bare.value = coat ? 0.75 : 1; // (most of the crowd has no shells over its ground: the ground is its coat)
    hive = makeHive(Object.entries(part).map(([name, mesh]) => ({
      name, geometry: mesh.geometry, material: mesh === wing.mesh ? wing.far! : (mesh.material as THREE.Material), names,
      sparse: mesh === body ? cheapBody : mesh === eyes ? cheapEye : undefined,
    })), crowd, coat, balls, Number(query.get('radius')) || (crowd === 1 ? 14.27 : query.has('hive') ? undefined : 10)); // (one bee: on the ball a crowd of 2000 has; the default crowd: a ball of 10 cm, half of them in the air)
    scene.add(hive.group);
    // From outside the ball, a little above it, so near that it fills the viewport: its edge is a little past the top and
    // the bottom of the picture (the sides, the picture being wider, are left for the bees in the air). With the 90
    // degrees a crowd opens through that is 1.3 radii (a wide lens close), with 30 four (that is scale 1).
    camera.fov = THREE.MathUtils.clamp(Number(query.get('fov')) || 45, FOV[0], FOV[1]);
    camera.updateProjectionMatrix();
    // (far enough that the ball is some three quarters of the picture's height, the bees in the air round it)
    const away = THREE.MathUtils.clamp(hive.radius / (Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * 0.72), hive.radius * 1.15, hive.radius * 6);
    controls.target.set(0, 0, 0);
    camera.position.set(0.3, 0.5, 4.2).normalize().multiplyScalar(away);
    home = camera.position.distanceTo(controls.target);
    controls.maxDistance = home / SCALES[SCALES.length - 1] + 1;
    controls.minDistance = hive.radius + 0.9; // (no nearer than a bee's height and a little over the bees' backs)
    if (query.has('scale')) seen(Number(query.get('scale')) || 1);
    camera.far = Math.max(controls.maxDistance * 1.5, home + hive.radius * 7); // (and past the bees out on their rounds)
    camera.updateProjectionMatrix();
    await refsReady;
    if (bench && query.has('debug')) hiveBench(); // (the whole panel is for ?debug)
    sparser().then(() => {
      // the sparser bodies, to the crowd that has the low one: each bee wears its own
      for (const lv of [2, 3]) hive!.setGeometry(lv, levels[lv] as Record<string, THREE.BufferGeometry | undefined>);
      buildHeroes();
    });
    return;
  }
  if (body && !query.has('nofur')) {
    hairOn(body);
    shellsOn(body);
  }
  await sparser();
  scene.add(root);
  await refsReady;
  if (bench) build(names);
  pose(query.get('pose') ?? 'rest');
  if (refNames.includes(stored('bee-ref'))) showRef(stored('bee-ref'));
});

// ---- the bench: a slider per target, in dev or with ?settings ----------------------------------------------------------------
const bench = import.meta.env.DEV || query.has('settings');
const sliders: Record<string, HTMLInputElement> = {};

function build(all: string[]) {
  const el = document.createElement('div');
  el.className = 'bench';
  // the whole panel folds away to its one button, and stays that way over a reload
  const fold = document.createElement('button');
  fold.className = 'fold';
  const shut = (on: boolean) => {
    el.classList.toggle('shut', on);
    fold.textContent = on ? 'bench +' : '–';
    store('bee-bench', on ? 'shut' : '');
  };
  fold.onclick = () => shut(!el.classList.contains('shut'));
  el.append(fold);
  shut(stored('bee-bench') === 'shut');
  readout = document.createElement('div');
  readout.className = 'lod';
  el.append(scaleSlider(), lensSlider(), qualityButtons(), readout);
  drawn.px = 0;
  const poses = document.createElement('div');
  poses.className = 'poses';
  for (const name of Object.keys(POSES)) {
    const b = document.createElement('button');
    b.textContent = b.dataset.pose = name;
    b.onclick = () => pose(name);
    poses.append(b);
  }
  const many = document.createElement('button');
  many.textContent = 'hive →';
  many.onclick = () => (location.search = '');
  poses.append(many, pauseButton());
  el.append(poses);
  const refRow = refButtons(false);
  if (refRow) el.append(refRow);
  const groups: [string, (n: string) => boolean][] = [
    ['Wings', (n) => n.startsWith('wing')],
    ['Legs', (n) => /^(leg|pollen)/.test(n)],
    ['Body', (n) => n.startsWith('abdomen')],
    ['Head', (n) => !/^(wing|leg|pollen|abdomen)/.test(n)],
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

/** how large it is seen, in steps (and it follows the camera when something else moves it: scaleFollows) */
/** The lens. The field of view, in degrees, the way a camera is spoken of: wide (a big angle, near, edges bent, depth
 * exaggerated) or long (a small one, far, flat, things in a row of a size). By default the camera is moved as the
 * lens changes (a dolly zoom), so that what it looks at stays as large and only the perspective changes: how far
 * it is from the camera, and how far everything else, is what is then the difference. `?fov=` opens at one, and
 * `?nodolly` leaves the camera where it is, so that the lens zooms. */
const FOV = [8, 90];
const dolly = !query.has('nodolly');
let lensSlide: HTMLInputElement | undefined, lensSays: HTMLElement | undefined;
function lens35(fov: number) {
  return Math.round(12 / Math.tan(THREE.MathUtils.degToRad(fov / 2))); // mm of a 35 mm camera with this field of view tall
}
function setLens(wanted: number) {
  const fov = THREE.MathUtils.clamp(Math.round(wanted), FOV[0], FOV[1]);
  if (fov === camera.fov) return;
  if (dolly) {
    const k = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) / Math.tan(THREE.MathUtils.degToRad(fov / 2));
    camera.position.sub(controls.target).multiplyScalar(k).add(controls.target);
    home *= k;
    HOME *= k;
    controls.minDistance *= k;
    controls.maxDistance *= k;
    camera.far = Math.max(camera.far, controls.maxDistance * 1.5);
  }
  camera.fov = fov;
  camera.updateProjectionMatrix();
  drawn.px = 0; // (what is drawn is by how large it is: the next frame says again)
  if (lensSlide && lensSays) {
    lensSlide.value = String(fov);
    lensSays.textContent = `${fov}° · ${lens35(fov)} mm`;
  }
}
if (!crowd && query.has('fov')) setLens(Number(query.get('fov')) || camera.fov); // (a crowd's camera is placed after)
function lensSlider() {
  const row = document.createElement('label');
  row.className = 'size lens';
  const slide = document.createElement('input'), says = document.createElement('span');
  slide.type = 'range';
  slide.min = String(FOV[0]);
  slide.max = String(FOV[1]);
  slide.step = '1';
  slide.value = String(camera.fov);
  says.textContent = `${Math.round(camera.fov)}° · ${lens35(camera.fov)} mm`;
  slide.oninput = () => setLens(Number(slide.value));
  lensSlide = slide;
  lensSays = says;
  row.append('lens', slide, says);
  return row;
}

/** the post chain, live: a folded section of sliders and the debug views */
function postSettings() {
  const box = document.createElement('details');
  box.className = 'size post';
  const title = document.createElement('summary');
  title.textContent = 'post';
  box.append(title);
  const row = (name: string, key: 'dof' | 'ssao' | 'look' | 'focus' | 'dim', min: number, max: number, step: number) => {
    const label = document.createElement('label');
    label.className = 'size lens';
    const slide = document.createElement('input'), says = document.createElement('span');
    slide.type = 'range';
    slide.min = String(min);
    slide.max = String(max);
    slide.step = String(step);
    slide.value = String(tune[key]);
    const show = () => (says.textContent = Number(slide.value).toFixed(step < 1 ? 2 : 0));
    slide.oninput = () => {
      tune[key] = Number(slide.value);
      show();
    };
    show();
    label.append(name, slide, says);
    box.append(label);
  };
  row('dof', 'dof', 0, 4, 0.05);
  row('ssao', 'ssao', 0, 3, 0.05);
  row('grade', 'look', 0, 1, 0.05);
  row('focus', 'focus', -10, 10, 0.1);
  row('dark', 'dim', 0, 1, 0.05);
  const views = document.createElement('div');
  views.className = 'poses';
  ['picture', 'blur', 'depth'].forEach((name, i) => {
    const b = document.createElement('button');
    b.textContent = name;
    b.classList.toggle('on', i === tune.debug);
    b.onclick = () => {
      tune.debug = i;
      views.querySelectorAll('button').forEach((o, j) => o.classList.toggle('on', j === i));
    };
    views.append(b);
  });
  box.append(views);
  return box;
}

function scaleSlider() {
  const size = document.createElement('label');
  size.className = 'size';
  const slide = document.createElement('input'), says = document.createElement('span');
  slide.type = 'range';
  slide.min = '0';
  slide.max = String(SCALES.length - 1);
  slide.step = '1';
  slide.oninput = () => seen(SCALES[Number(slide.value)]);
  scaleSlide = slide;
  scaleSays = says;
  size.append('scale', slide, says);
  return size;
}

/** a button a photograph in process/ref: the bee's (named 1, 2, top, ...) or the hive's (named hive-...) */
function refButtons(forHive: boolean) {
  const mine = refNames.filter((n) => n.startsWith('hive') === forHive);
  if (!mine.length) return undefined;
  const row = document.createElement('div');
  row.className = 'poses refs';
  for (const name of mine) {
    const b = document.createElement('button');
    b.textContent = `ref ${name.replace(/^hive-/, '')}`;
    b.dataset.ref = name;
    b.onclick = () => showRef(shown === name ? '' : name);
    row.append(b);
  }
  return row;
}

/** how much is spent on a bee: 1x, 2x, 4x */
function qualityButtons() {
  const grades = document.createElement('div');
  grades.className = 'poses quality';
  for (const q of [1, 2, 4]) {
    const b = document.createElement('button');
    b.textContent = `${q}×`;
    b.classList.toggle('on', q === quality);
    b.onclick = () => {
      quality = q;
      store('bee-q', String(q));
      drawn.px = 0;
      grades.querySelectorAll('button').forEach((other) => other.classList.toggle('on', other === b));
    };
    grades.append(b);
  }
  return grades;
}

/** in the hive the bench is only the way back, and what a frame costs */
function hiveBench() {
  const el = document.createElement('div');
  el.className = 'bench shut';
  const back = document.createElement('button');
  back.className = 'fold';
  back.textContent = '← one bee';
  back.onclick = () => (location.search = '?detail');
  readout = document.createElement('div');
  readout.className = 'lod';
  const hold = pauseButton();
  hold.className = 'fold';
  const refs = refButtons(true);
  el.append(back, hold, lightButton(), scaleSlider(), lensSlider(), qualityButtons(), ...(post ? [postSettings()] : []), ...(refs ? [refs] : []), readout);
  document.body.append(el);
}

// ---- the references (dev): photographs beside the bee ------------------------------------------------------------------------
// Whatever images lie in process/ref, which is not in the repo and never in a build: the dev server lists them
// (vite.config.ts). A `ref` button puts one in the left half of the window and the scene in the right, and for
// the ones it knows (by file name) poses the bee and stands the camera where the photographer stood. Orbit from there.
const refUrl: Record<string, string> = {};
let refNames: string[] = [];
const refsReady: Promise<void> = import.meta.env.DEV && !query.has('clean')
  ? fetch('/__refs')
      .then((r) => r.json())
      .then((files: string[]) => {
        for (const f of files) refUrl[f.replace(/\.\w+$/, '')] = `/process/ref/${f}`;
        refNames = Object.keys(refUrl).sort();
        if (refNames.length) document.body.append(refPane);
      })
      .catch(() => {})
  : Promise.resolve();
const REF_VIEWS: Record<string, { pose: string; eye: number[]; at: number[]; pitch: number }> = {
  '1': { pose: 'hover', eye: [-2.8, -0.1, 2.0], at: [0, -0.2, -0.2], pitch: 0.32 }, // from ahead on its right, nose a little up
  '2': { pose: 'hover', eye: [3.0, 0.3, 1.7], at: [0, -0.15, -0.3], pitch: 0.12 }, // from its left
  '3': { pose: 'fold', eye: [1.9, 0.55, 1.75], at: [0, -0.05, -0.1], pitch: 0 }, // standing, from ahead on its left
  top: { pose: 'rest', eye: [-0.85, 3.1, -0.6], at: [0, 0, -0.45], pitch: 0 }, // from above, wings out, its head to the right
};
let shown = '';
const refPane = document.createElement('div');
refPane.className = 'refpane';
const refImage = document.createElement('img');
refPane.append(refImage);

/** what the bench remembers over a reload (which reference, folded or not) */
function stored(key: string) {
  try {
    return localStorage.getItem(key) ?? '';
  } catch {
    return '';
  }
}

function store(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // private window: it just will not be remembered
  }
}

function showRef(name: string) {
  shown = name;
  store('bee-ref', name);
  document.body.classList.toggle('ref', !!name);
  document.querySelectorAll<HTMLButtonElement>('.bench .refs button').forEach((b) => b.classList.toggle('on', b.dataset.ref === name));
  if (name) {
    refImage.src = refUrl[name];
    // half a window is not much: fold the sliders away so the bench does not stand in front of the bee
    document.querySelectorAll<HTMLDetailsElement>('.bench details').forEach((d) => (d.open = false));
  }
  const view = REF_VIEWS[name];
  if (root) root.rotation.x = view ? -view.pitch : 0;
  resize();
  if (view) {
    pose(view.pose);
    // half a window is narrow: stand further back until the whole bee is in it
    const back = Math.max(1, 1.15 / camera.aspect);
    controls.target.fromArray(view.at);
    camera.position.fromArray(view.eye).sub(controls.target).multiplyScalar(back).add(controls.target);
  }
  // Where the camera now stands is scale 1 for this reference: the slider goes from here, and the photograph
  // shrinks and grows with the bee (refZoom), so the two are always the same size to hold against each other.
  if (!crowd) home = view ? camera.position.distanceTo(controls.target) : HOME;
}

/** the slider and its number say how large the bee is seen, whoever moved the camera: the slider itself (in its
 * steps), the wheel or two fingers (anywhere between: the slider then stands at the nearest step) */
let scaleSlide: HTMLInputElement | undefined, scaleSays: HTMLElement | undefined, saidScale = 0;
function scaleFollows() {
  if (!scaleSlide || !scaleSays) return;
  const scale = home / camera.position.distanceTo(controls.target);
  if (Math.abs(scale - saidScale) < 0.004 * scale) return;
  saidScale = scale;
  const near = SCALES.reduce((best, v, i) => (Math.abs(Math.log(v / scale)) < Math.abs(Math.log(SCALES[best] / scale)) ? i : best), 0);
  scaleSlide.value = String(near);
  scaleSays.textContent = `×${Math.abs(scale - SCALES[near]) < 0.006 ? SCALES[near] : scale.toFixed(2)}`;
}

/** the photograph beside the bee, as much smaller or larger as the bee is seen */
let refScale = 1;
function refZoom() {
  if (!shown) return;
  const scale = home / camera.position.distanceTo(controls.target);
  if (Math.abs(scale - refScale) < 0.002) return;
  refScale = scale;
  refImage.style.transform = `scale(${scale})`;
}

// ---- the anatomy -----------------------------------------------------------------------------------------------------------
// Seen large (the scale at 0.75 or more), the one bee names its parts: the pointer over one, or a finger on it,
// and a card says what it is and what it is for. The file says which part each vertex is of (_PART, in the order
// of model/bee.py's PARTS); the eyes are a mesh of their own, compound at the sides, simple on the crown.
const ANATOMY: [string, string][] = [
  ['Thorax', 'The engine. It is packed with the flight muscle that beats the wings some 230 times a second, and all six legs and four wings are joined to it.'],
  ['Abdomen', 'Holds the honey stomach, the wax glands underneath and the heart along the back. Its plates slide over one another, so it can stretch, curl and pump air.'],
  ['Sting', 'Hidden in the last segment: a barbed lance that was once an egg-laying tube, so only females have one. A worker that stings a mammal leaves it behind and dies.'],
  ['Head', 'Carries the senses and the mouth: two compound eyes, three simple eyes, the antennae, and a brain of about a million nerve cells.'],
  ['Antenna', 'Nose, fingertips and ears in one. It smells, tastes, feels, and picks up vibration and moving air. Twelve segments on a worker, with an elbow after the first.'],
  ['Mandible', 'Jaws that close sideways, smooth and spoon-shaped. They knead wax, carry out rubbish, feed the brood and bite; they do not chew food.'],
  ['Fore leg', 'Has a notch with a comb in it, the antenna cleaner: the bee draws an antenna through it to wipe it clean.'],
  ['Middle leg', 'Brushes pollen off the thorax and hands it back to the hind leg. A spur on it helps pry the pollen loads off in the hive.'],
  ['Hind leg', 'The pollen carrier. Combs on its inner side rake the pollen together, and a press at the joint pushes it up into the basket.'],
  ['Pollen basket', 'The corbicula: a smooth hollow on the outside of the hind shin, fenced with curved hairs, where pollen wetted with nectar is packed into a ball.'],
  ['Fore wing', 'The larger pair. A thin film on a net of veins; in flight it is hooked to the hind wing, so the two beat as one.'],
  ['Hind wing', 'Its front edge carries a row of some twenty hooks, the hamuli, that catch a fold on the fore wing.'],
  ['Tongue', 'The proboscis: a hairy tongue in a sheath made of other mouthparts, unfolded to lap nectar and folded back under the head.'],
  ['Compound eye', 'About 6 900 facets on a worker, each with its own lens. It sees ultraviolet, blue and green but not red, and the polarised light of the sky. Hairs grow between the facets.'],
  ['Simple eyes', 'Three ocelli on the crown. They form no picture; they measure light, and help the bee hold itself level in flight.'],
];
const card = document.createElement('div');
card.className = 'anatomy';
card.hidden = true;
document.body.append(card);
const pointer = new THREE.Vector2(), caster = new THREE.Raycaster();
let asked = false, named = -1;

function nameAt(x: number, y: number) {
  const box = canvas.getBoundingClientRect();
  pointer.set(((x - box.left) / box.width) * 2 - 1, 1 - ((y - box.top) / box.height) * 2);
  card.style.left = `${Math.min(x + 18, innerWidth - 276)}px`;
  card.style.top = `${Math.min(y + 18, innerHeight - 150)}px`;
  asked = true;
}

/** once a frame at most, and only when the pointer has moved: a ray against a posed bee is not cheap */
function anatomy() {
  if (!asked) return;
  asked = false;
  let part = -1;
  const large = camera.position.distanceTo(controls.target) <= home / 0.74;
  if (large && !hive && !query.has('clean')) {
    caster.setFromCamera(pointer, camera);
    const hit = caster.intersectObjects(parts, false)[0];
    if (hit?.face) {
      const mesh = hit.object as THREE.Mesh, where = mesh.geometry.getAttribute('_part');
      if ((mesh.material as THREE.Material).name === 'eye' || mesh === eyes) {
        part = Math.abs(mesh.geometry.getAttribute('position').getX(hit.face.a)) < 0.08 ? 14 : 13;
      } else if (where) part = Math.round(where.getX(hit.face.a));
    }
  }
  if (part === named) return;
  named = part;
  card.hidden = part < 0;
  if (part >= 0) card.innerHTML = `<b>${ANATOMY[part][0]}</b>${ANATOMY[part][1]}`;
}
canvas.addEventListener('pointermove', (e) => nameAt(e.clientX, e.clientY));
canvas.addEventListener('pointerdown', (e) => nameAt(e.clientX, e.clientY));
canvas.addEventListener('pointerleave', () => nameAt(-1e4, -1e4));

// ---- the heroes ------------------------------------------------------------------------------------------------------------
// The crowd is instanced, and wears one level of body and a few shells of coat, which close up is dots. The
// nearest bees, as many as the quality allows (so many a size), are taken out of the crowd (their instance is
// scaled to nothing) and drawn as the one bee is: the whole body, and its strands and tufts. A hero is a group of
// the whole bee's three meshes and its hairs, put where the bee is and given its pose each frame; there are as many
// as are needed, and one that is not any more goes back in the pool.
type Hero = { group: THREE.Group; meshes: THREE.Mesh[]; hair: { mesh: THREE.Mesh; names: string[] }[] };
let heroBase: { body: THREE.Mesh; wing: THREE.Mesh; eye: THREE.Mesh; names: string[][] } | undefined;
const heroPool: Hero[] = [];
const heroes = new Map<number, Hero>();
let heroTick = 0;

function buildHeroes() {
  const { body, wing: blades, eye } = heroSource;
  if (!hive || !body || !blades || !eye || query.has('nofur')) return;
  body.material = part.body.material;
  blades.material = wing.far!;
  eye.material = part.eye.material;
  const start = hairs.length;
  hairOn(body); // the strands and tufts are children of the body, one mesh a set of targets
  heroBase = { body, wing: blades, eye, names: hairs.slice(start).map((h) => h.names) };
}

function newHero(): Hero {
  const base = heroBase!, group = new THREE.Group();
  const body = base.body.clone(), blades = base.wing.clone(), eye = base.eye.clone();
  group.add(body, blades, eye);
  for (const mesh of [body, blades, eye]) mesh.frustumCulled = false; // (a bee at the edge of the picture is posed by morphs: its rest-pose bounds are not where it is)
  group.matrixAutoUpdate = false;
  scene.add(group);
  return { group, meshes: [body, blades, eye], hair: body.children.map((c, j) => ({ mesh: c as THREE.Mesh, names: base.names[j] })) };
}

const heroAt: Record<string, number> = {}; // (a name's column in a row of weights; filled when the names are known)
function poseHero(h: Hero, row: Float32Array) {
  if (!heroAt[names[0]]) names.forEach((n, i) => (heroAt[n] = i + 1));
  const at = heroAt;
  for (const mesh of h.meshes) for (const [n, j] of Object.entries(mesh.morphTargetDictionary!)) mesh.morphTargetInfluences![j] = row[at[n]];
  for (const { mesh, names: ns } of h.hair) ns.forEach((n, j) => (mesh.morphTargetInfluences![j] = row[at[n]]));
}

const heroPoint = new THREE.Vector3(), heroMatrix = new THREE.Matrix4();
function chooseHeroes() {
  if (!hive || !heroBase) return;
  // as many as the quality says; a bee is one when it is at least 600 / quality pixels to a cm (a little less, to keep it)
  const cap = quality === 4 ? 20 : quality === 2 ? 10 : 3, need = 600 / quality;
  const size = 2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
  const near: [number, number][] = [];
  for (let i = 0; i < hive.count; i++) {
    if (hive.lofi(i)) continue; // (the inner ball's bees stay the sparsest)
    hive.where(i, heroPoint).applyMatrix4(hive.group.matrixWorld); // (the ball turns: where it is in the world)
    const d = camera.position.distanceTo(heroPoint);
    if (canvas.height / (size * d) >= need * (heroes.has(i) ? 0.9 : 1)) near.push([heroes.has(i) ? d * 0.85 : d, i]); // (a hero keeps its place against one a little nearer: at the cap two would trade every few frames)
  }
  near.sort((a, b) => a[0] - b[0]);
  const want = new Set(near.slice(0, cap).map((n) => n[1]));
  for (const [i, h] of heroes) {
    if (want.has(i)) continue;
    hive.hide(i, false);
    h.group.visible = false;
    heroPool.push(h);
    heroes.delete(i);
  }
  for (const i of want) {
    if (heroes.has(i)) continue;
    const h = heroPool.pop() ?? newHero();
    h.group.visible = true;
    heroes.set(i, h);
    hive.hide(i, true);
  }
}

function placeHeroes() {
  if (!hive || !heroBase) return;
  for (const [i, h] of heroes) {
    hive.matrix(i, heroMatrix);
    h.group.matrix.copy(heroMatrix); // (hive.matrix is already in the world: on the turning ball)
    h.group.matrixWorldNeedsUpdate = true;
    poseHero(h, hive.row(i));
  }
}

// ---- the room ----------------------------------------------------------------------------------------------------------------
// A hive's comb is lit from beneath in a dark room: a warm lamp under it (and the comb's own cells glowing, see
// hive.ts), the room near black and brown. Light off (the bench's button, ?light=0) it is dim and cold: blue
// grey where the room's glow was, the bees only a rim of cold light and a glint. The light eases on and off.
const under = new THREE.DirectionalLight(0xffb347, 0);
under.position.set(0, -6, 4);
under.visible = false;
scene.add(under);
let lightGoal = query.get('light') === '0' ? 0 : 1;
// The room: white (the default), ?black, or ?dark for the warm dark room with what is far from the hive dimmed
const ROOM = !crowd ? 'paper' : query.has('black') ? 'black' : query.has('dark') ? 'dark' : 'white';
const WHITE = ROOM === 'white';
if (WHITE) document.body.classList.add('white');
const warm = { sun: new THREE.Color(0xffb870), fill: new THREE.Color(0xffa050), room: new THREE.Color(0x0e0703) };
const cold = { sun: new THREE.Color(0x6f8cc8), fill: new THREE.Color(0x3c5a9a), room: new THREE.Color(0x05070c) };
function lighting(dt: number) {
  under.visible = true;
  lightOn.value += (lightGoal - lightOn.value) * (1 - Math.exp(-dt * 4));
  const l = lightOn.value;
  under.intensity = 3.2 * l;
  sun.color.copy(cold.sun).lerp(warm.sun, l);
  sun.intensity = THREE.MathUtils.lerp(0.6, 0.3, l);
  fill.color.copy(cold.fill).lerp(warm.fill, l);
  fill.intensity = THREE.MathUtils.lerp(0.45, 0.12, l);
  scene.environmentIntensity = THREE.MathUtils.lerp(0.2, 0.1, l);
  glow.value = THREE.MathUtils.lerp(0.15, 0.8, l);
  grade.value.set(THREE.MathUtils.lerp(0.45, 0.85, l), THREE.MathUtils.lerp(0.5, 0.62, l), THREE.MathUtils.lerp(0, 0.2, l)); // how much colour, how bright, how amber
  if (WHITE) paper.value.set(0xffffff);
  else if (ROOM === 'black') paper.value.set(0x000000);
  else paper.value.copy(cold.room).lerp(warm.room, l);
  renderer.setClearColor(paper.value);
}
function lightButton() {
  const b = document.createElement('button');
  b.className = 'fold';
  const say = () => (b.textContent = lightGoal ? 'light: on' : 'light: off');
  say();
  b.onclick = () => {
    lightGoal = lightGoal ? 0 : 1;
    say();
  };
  return b;
}

// ---- the picture after the scene ---------------------------------------------------------------------------------------------
// One chain of passes over what was drawn (post.ts): fur let to spread at its edge, the occlusion in creases (SSAO),
// depth of field, a little bloom and a colour grade. In a crowd, in its dark room, all of them: the photographs it
// is held against are macro, and shallow, and graded. The one bee on its paper keeps only the fur: the paper is the
// page's and may not be graded. ?fluff=0 draws straight to the window; ?dof=, ?ssao= and ?look= are how much (0 off,
// 1 as it is in a crowd) of the others, for either.
const FLUFF = Number(query.get('fluff') ?? 1);
const post = FLUFF > 0 ? makePost(renderer) : undefined;
const paper = post?.paper ?? { value: new THREE.Color(0xe8e3d6) };
const spread = post?.spread ?? { value: 3 };
const drew = { tris: 0, calls: 0 };

function draw() {
  if (post) {
    // sharp where the camera looks: on a ball the bees' backs on its near side (the ball's radius, and a bee's height, from the middle)
    const focus = choreFocus ?? Math.max(0.15, camera.position.distanceTo(controls.target) - (hive ? hive.radius + 0.8 : 0) + tune.focus);
    const done = post.render(scene, camera, { focus, dof: tune.dof, ssao: tune.ssao, look: tune.look, light: lightOn.value, fov: camera.fov, time: performance.now() / 1000, debug: tune.debug, vignette: WHITE ? 0 : 1, dim: hive && tune.dim > 0 ? { centre: hive.group.position, from: hive.radius + 1.8, to: hive.radius * 2.6, amount: tune.dim } : undefined });
    drew.tris = done.tris;
    drew.calls = done.calls;
  } else {
    renderer.render(scene, camera);
    drew.tris = renderer.info.render.triangles;
    drew.calls = renderer.info.render.calls;
  }
}

// ---- the frame -------------------------------------------------------------------------------------------------------------
function resize() {
  const w = canvas.clientWidth, h = canvas.clientHeight; // the canvas is half the window beside a reference
  if (!w || !h) return; // a window not shown yet has no size, and a camera with no aspect is lost for good
  // the hive is drawn at 1.25 pixels to a pixel at most (?dpr=): every pass of the post chain is paid for per pixel
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, Number(query.get('dpr')) || (crowd ? 1.25 : 2)));
  renderer.setSize(w, h, false);
  const size = renderer.getDrawingBufferSize(new THREE.Vector2());
  post?.resize(size.x, size.y);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}

/** the hive's readout: how many bees, and frames a second over the last second */
let frames = 0, since = 0;
function cost(t: number) {
  // a hair in the shells is never finer than a few pixels, however far the crowd is
  // (from the camera to the bees nearest it, on the ball's face: not to the middle of the ball, 14 cm further, or the
  // coat of a bee close up was cut for a crowd far away: dots a bee's width, flat on it like scales)
  const near = Math.max(camera.position.distanceTo(controls.target) - hive!.radius, 0.5);
  const px = canvas.height / (2 * near * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)));
  shellU.uCell.value = Math.max(0.011, LOD.shell.cell / px);
  spread.value = FLUFF * THREE.MathUtils.clamp(0.016 * px, 1.5, 5);
  // Shells further apart than a few pixels are not fur but balloons round the body. So the coat is as long as its
  // shells can cover at the spacing the one bee uses (LOD.shell.step pixels), for the bees near the camera (about
  // one and a half times as large as the middle of the picture): short close up, up to its full length far off.
  shellU.uLong.value = THREE.MathUtils.clamp((HIVE_SHELLS * LOD.shell.step * 0.8) / (px * 1.5), 0.05, HAIR.length); // (half the spacing the one bee has, never under 0.03 cm: shorter than that and the coat is under a pixel from the usual distance)
  frames++;
  if (t - since < 1000) return;
  const [low, tiny, speck, hair] = hive!.counts;
  drawn.text = `${Math.round(px)} px/cm · ${hive!.count} bees${hive!.away() ? ` (${hive!.away()} away)` : ''}${hive!.layers > 1 ? ' on two balls' : ' on a ball'} · ${hair} hair, ${low} low, ${tiny} tiny, ${speck} speck · ${Math.round((frames * 1000) / (t - since))} fps`;
  frames = 0;
  since = t;
}

// ?fps: a meter in the corner, frames a second and the slowest frame of the last half second
let meter: HTMLElement | undefined, meterFrames = 0, meterSince = 0, meterWorst = 0;
if (query.has('fps') || query.has('gpu')) {
  meter = document.createElement('div');
  meter.className = 'fps';
  document.body.append(meter);
}
function fpsMeter(t: number, ms: number) {
  meterFrames++;
  meterWorst = Math.max(meterWorst, ms);
  if (t - meterSince < 500) return;
  const chip = Object.entries(gpuMs).map(([k, v]) => `${k} ${v.toFixed(1)}`).join(' · ');
  meter!.textContent = `${Math.round((meterFrames * 1000) / (t - meterSince))} fps · worst ${Math.round(meterWorst)} ms${chip ? ` · gpu ms: ${chip}` : ''}`;
  meterFrames = 0;
  meterWorst = 0;
  meterSince = t;
}

let last = performance.now();
function frame(t: number) {
  if (meter) fpsMeter(t, t - last);
  const dt = Math.min(0.05, (t - last) / 1000);
  last = t;
  if (hive) {
    // what each bee wears is by where the camera is, which has moved even if they have not
    hive.view.camera = camera;
    hive.view.height = canvas.clientHeight * Math.min(window.devicePixelRatio, 2); // (what a 2x screen shows: the levels do not change with the pixel ratio the hive is drawn at)
    hive.view.quality = 4; // (the crowd's bodies and coats are by size alone: at 2 the bees near the camera lost their fur. The quality is for the heroes)
    hive.view.force = held;
    // who is a hero is settled before the crowd is filled: a bee let go after it was filled would be in neither for a frame
    if (heroTick++ % 6 === 0) chooseHeroes();
    if (paused) hive.refresh();
    else hive.step(dt * slowNow); // (slowed, or held, in the dance's bullet time)
    lighting(dt);
    buzz?.update(THREE.MathUtils.clamp(1 - (camera.position.distanceTo(controls.target) / hive.radius - 1.06) / 1.4, 0, 1), lightOn.value, paused);
    placeHeroes();
  }
  else if (parts.length) step(paused ? 0 : dt); // held still, a slider still moves its target
  // the ball turns, not the camera (at 1, six degrees a second, as OrbitControls' turntable was)
  if (hive && !paused && TURN !== 0) hive.group.rotation.y += THREE.MathUtils.degToRad(6) * TURN * dt * slowNow;
  slowNow += (choreSlow - slowNow) * (1 - Math.exp(-dt * 10)); // (into and out of it in a tenth of a second or so)
  choreograph();
  controls.update();
  choreLookAt();
  if (hive) cost(t);
  else detail();
  anatomy();
  refZoom();
  scaleFollows();
  draw();
  tally();
  requestAnimationFrame(frame);
}

// Hovering a bee in the hive scares it: it takes off (and comes back to some other place, as the ones in the air do)
const hoverRay = new THREE.Raycaster(), hoverAt = new THREE.Vector2();
let hoverLast = 0;
canvas.addEventListener('pointermove', (e) => {
  if (!hive || e.buttons || paused) return; // (a drag is looking round, not a hand over them)
  const now = performance.now();
  if (now - hoverLast < 50) return;
  hoverLast = now;
  const r = canvas.getBoundingClientRect();
  hoverAt.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  hoverRay.setFromCamera(hoverAt, camera);
  hive.scare(hoverRay.ray.origin, hoverRay.ray.direction);
});

// The camera's dance, to the beat (?bpm, 120). A step is a bar, four beats (?step=), a round four steps, on one bee on the ground;
// the next round goes over to a bee near it. Its first two steps are a place each round the bee (above it, in front of its face, at its side, behind
// it; nearer or further), reached quick (a third of a step). Its last two are one of:
//   shots  two more places
//   scan   on, steadily, low over the ball, looking a little ahead (the next round on the bee under the camera)
//   orbit  round the bee, low, a third of a turn
//   push   down onto it from high above, in close
//   pull   up and away from it until the whole ball is seen
//   chase  close behind a bee in the air as it flies
//   crane  from low at its side up over it
//   bullet time: the bees all but still (and, now and then, quite still), the camera half way round the bee, low
//   globe  out and round the whole ball, a third of a turn, the bees slowed
// By the sound's clock once it plays, so it is on the beat heard; before, by the page's. A hand on the scene (a drag, a
// wheel) takes over, and it starts again after a while left alone. ?still for none.
const CHORE = !!crowd && !query.has('still');
const AT = Number(query.get('at')) || 0; // (?at=N: without the music, start N beats into the song: to look at a part of it)
const GLIDE = Number(query.get('glide')) || 1; // (how much of a step the camera takes to get to its next place)
const STEP = Number(query.get('step')) || 4; // beats to a step of the dance (a bar: half as many moves as at two)
/** the places round a bee: from where (0 above, 1 in front, 2 its left, 3 behind, 4 its right) and how near (a size) */
const SHOTS = [
  { view: 0, size: 4 }, { view: 1, size: 6 }, { view: 2, size: 5 }, { view: 0, size: 10 },
  { view: 3, size: 6 }, { view: 4, size: 5 }, { view: 1, size: 10 }, { view: 0, size: 2.5 },
];
const MOVES = ['shots', 'scan', 'orbit', 'push', 'pull', 'chase', 'crane', 'orbit', 'push', 'shots', 'bullet', 'bullet', 'globe', 'globe'] as const;
let choreSlow = 1, slowNow = 1; // (how fast the hive's time runs: the dance slows it, for bullet time)
const hash = (n: number, k: number) => (((Math.sin(n * k + 4.1) * 43758.5453) % 1) + 1) % 1;
// The dance begins with a long close up (the first 80 beats of the song): the one bee, circling just above its shoulders.
const shotOf = (beat: number) => SHOTS[Math.floor(hash(beat, 12.9898) * SHOTS.length)];
const moveOf = (round: number) => MOVES[Math.floor(hash(round, 39.346) * MOVES.length)];
let choreLeft = 0;
canvas.addEventListener('pointerdown', () => (choreLeft = performance.now() + 8000));
canvas.addEventListener('wheel', () => (choreLeft = performance.now() + 8000), { passive: true });
let choreHeard = false, ended = false;
let choreFirst: number | undefined; // (the round the dance began on: the intro counts from it)
let choreRound = -1, choreBee = -1, choreBeat = -1, choreOn = false, choreMoving = false, choreUnder = false, choreFlyer = -1;
let choreFocus: number | undefined; // (cm: where the lens is sharp: on the bee)
const choreFrom = new THREE.Vector3(), choreLookFrom = new THREE.Vector3(), choreLook = new THREE.Vector3();
const choreDir = new THREE.Vector3(), choreAt = new THREE.Vector3(), choreTo = new THREE.Vector3(), choreToLook = new THREE.Vector3(), choreWay = new THREE.Vector3();
const moveFrom = new THREE.Vector3(), moveAxis = new THREE.Vector3(), flyerWas = new THREE.Vector3(), flyerWay = new THREE.Vector3(0, 0, 1);
const smooth = (t: number) => t * t * (3 - 2 * t);
const choreHead = new THREE.Vector3(0, 0, 1), shake = new THREE.Vector3();
const WORLD_UP = new THREE.Vector3(0, 1, 0), choreUp = new THREE.Vector3(0, 1, 0), choreUpFrom = new THREE.Vector3(0, 1, 0);
function choreograph() {
  choreOn = false;
  choreFocus = undefined;
  choreSlow = 1;
  if (hive) (hive.view.hideAir = false), (hive.view.letter = null);
  if (!CHORE || !hive || paused || performance.now() < choreLeft) return;
  const bpm = Number(query.get('bpm') ?? 120) || 120;
  // (a step of the dance is a bar, four beats: ?step=2 for twice as many moves)
  const heard = buzz?.beats();
  if ((heard !== undefined) !== choreHeard) (choreHeard = heard !== undefined), (choreFirst = undefined); // (the song began: the dance starts over with it)
  const beats = (heard ?? ((performance.now() / 1000) * (bpm / 60) + AT) % 360) / STEP;
  const beat = Math.floor(beats), round = Math.floor(beat / 4);
  const song = beats * STEP;
  choreFirst ??= round;
  const intro = song < 80;
  // Calm, with bursts: mostly the camera takes a new place every other step, slowly, all the way there; now and then (a
  // round in five, after the close up and not while the letters are made) a burst, a new place on every beat, quick.
  const lettering0 = song >= 280 && song < 340;
  const burst = !intro && !lettering0 && hash(round, 3.31) < 0.2;
  const key = burst ? Math.floor(song) : Math.floor(beat / 2) * 2; // (the unit the camera's places change at: a beat, or two steps)
  const into = burst ? song - key : (beats - key) / 2, glide = burst ? 0.35 : GLIDE;
  hive.view.hideAir = intro; // (the long close up begins with the ground alone: no bees in the air until it is over)
  // The song, in beats (360 of them, three minutes): the close up (to 80), chaos that turns out to have an order in it (the
  // bees in the air come into a kaleidoscope from 80 to 160, those on the ground from 120 to 200), the kaleidoscope
  // (a new motif every 32 beats), CODEVEMBER 2026 a letter at a time in the air (280 to 340), and the end.
  hive.view.order = THREE.MathUtils.clamp((song - 80) / 80, 0, 1) ** 2;
  hive.view.groundOrder = THREE.MathUtils.clamp((song - 120) / 80, 0, 1) ** 2;
  hive.view.motif = Math.floor(Math.max(0, song - 200) / 32);
  const letterAt = Math.floor((song - 280) / 4), lettering = letterAt >= 0 && letterAt < WORDS.length;
  if (lettering) placeLetter(WORDS[letterAt]);
  if (song >= 360 && buzz?.beats() !== undefined && !ended) {
    ended = true;
    pause(true); // (the song is over: the hive holds still)
  }
  // no cuts: from one place to the next the camera moves, all the step long, easing in and out (?glide=0.35 for snaps)
  const k = Math.min(1, into / glide);
  let ease = smooth(k);
  const R = hive.radius;
  // a new round: over to a bee near the one it was on (the first time, one on the side it sees; after a scan, a chase or
  // a pull, the one most under the camera); it stays put while the camera is on it
  if (round !== choreRound || choreBee < 0 || !onGround(choreBee)) {
    choreRound = round;
    if (intro && choreBee >= 0 && onGround(choreBee)) {} // (the intro: the same bee)
    else choreBee = choreUnder ? pickBee(true) : choreBee >= 0 && onGround(choreBee) ? pickNear(choreBee) : pickBee();
    choreUnder = false;
    hive.hold(choreBee);
  }
  const move = moveOf(round), moving = !intro && !burst && move !== 'shots' && beat - round * 4 >= 2;
  const t = (beats - (round * 4 + 2)) / 2; // (0 to 1 through a move)
  // where the camera was, and what it looked at, as the beat began: it goes from there to this beat's place
  if (key !== choreBeat) {
    choreBeat = key;
    choreFrom.copy(camera.position);
    choreLookFrom.copy(choreLook);
    choreUpFrom.copy(choreUp);
  }
  if (moving && !choreMoving) {
    // as a move begins: what it needs to know of where it starts
    moveFrom.copy(camera.position).normalize();
    moveAxis.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).cross(moveFrom).normalize();
    if (move === 'chase') choreFlyer = pickFlyer();
    if (move === 'scan' || move === 'chase' || move === 'pull') choreUnder = true;
  }
  choreMoving = moving;
  let bee = choreBee >= 0;
  if (bee) {
    hive.where(choreBee, choreAt).applyMatrix4(hive.group.matrixWorld);
    choreWay.copy(hive.info(choreBee).f).transformDirection(hive.group.matrixWorld); // (its heading, in the world)
    choreHead.copy(choreWay);
  }
  const up = choreDir.copy(choreAt).normalize();
  if (lettering) {
    // wide, square on to the ball, the letters between
    choreTo.copy(camera.position).normalize().multiplyScalar(home * 1.05);
    choreToLook.set(0, 0, 0);
    choreFocus = home * 1.05 - R * 1.75;
    bee = false;
  } else if (intro && bee) {
    // The long close up it begins with: round and round the bee, just above its shoulders, a turn every eight steps,
    // looking down at its back and head. Steady: after the first step it is not re-aimed on each beat, it is on its way.
    const a = (beats - choreFirst * 4) * ((Math.PI * 2) / 8), d = 1.7, left = moveAxis.crossVectors(up, choreWay).normalize();
    choreTo.copy(choreAt).addScaledVector(choreWay, Math.cos(a) * d).addScaledVector(left, Math.sin(a) * d).addScaledVector(up, 1.1);
    if (beat > choreFirst * 4) ease = 1;
  } else if (moving && move === 'scan') {
    const SCAN = 9, HIGH = 3; // (cm along the ball, cm over it)
    choreTo.copy(moveFrom).applyAxisAngle(moveAxis, (t * SCAN) / R).multiplyScalar(R + HIGH);
    choreToLook.copy(moveFrom).applyAxisAngle(moveAxis, (t * SCAN + 2.5) / R).multiplyScalar(R);
    bee = false;
  } else if (moving && move === 'chase' && choreFlyer >= 0) {
    hive.where(choreFlyer, choreToLook).applyMatrix4(hive.group.matrixWorld);
    if (choreToLook.distanceToSquared(flyerWas) > 1e-6) flyerWay.subVectors(choreToLook, flyerWas).normalize();
    flyerWas.copy(choreToLook);
    choreTo.copy(choreToLook).addScaledVector(flyerWay, -3.5).addScaledVector(moveFrom.copy(choreToLook).normalize(), 1.2);
    choreFocus = choreTo.distanceTo(choreToLook);
    bee = false;
  } else if (bee && moving && move === 'orbit') {
    // round it a third of a turn, low (from in front, round by its left)
    const a = t * 2.1, d = 3.2, left = moveAxis.crossVectors(up, choreWay).normalize();
    choreTo.copy(choreAt).addScaledVector(choreWay, Math.cos(a) * d).addScaledVector(left, Math.sin(a) * d).addScaledVector(up, d * 0.35);
  } else if (bee && moving && move === 'push') {
    choreTo.copy(up).multiplyScalar(R + 12 + (1.6 - 12) * smooth(t)); // (from 12 cm over it to just over it)
  } else if (bee && moving && move === 'pull') {
    choreTo.copy(up).multiplyScalar(R + 1.8 + (home - R - 1.8) * t * t); // (up and away, faster as it goes)
  } else if (moving && move === 'globe') {
    // out to where the whole ball is seen, and round it a third of a turn about an axis across the picture, slowed
    choreSlow = 0.25;
    const out = home * 0.9;
    choreTo.copy(moveFrom).applyAxisAngle(moveAxis, smooth(t) * 2.1).multiplyScalar(out);
    choreToLook.set(0, 0, 0);
    choreFocus = out - (R + 0.8);
    choreUnder = true;
    bee = false;
  } else if (bee && moving && move === 'bullet') {
    // the hive held (a round in three quite still, the rest at a twentieth), the camera half way round the bee, low, as
    // in the films
    choreSlow = hash(round, 7.31) < 0.33 ? 0 : 0.05;
    const a = -Math.PI / 2 + smooth(t) * Math.PI, d = 2.8, left = moveAxis.crossVectors(up, choreWay).normalize();
    choreTo.copy(choreAt).addScaledVector(choreWay, Math.cos(a) * d).addScaledVector(left, Math.sin(a) * d).addScaledVector(up, d * 0.25);
  } else if (bee && moving && move === 'crane') {
    // from low at its side, up and over it
    const a = smooth(t) * 1.45, d = 3, left = moveAxis.crossVectors(up, choreWay).normalize();
    choreTo.copy(choreAt).addScaledVector(left, Math.cos(a) * d).addScaledVector(up, 0.3 + Math.sin(a) * d);
  } else if (bee) {
    const shot = shotOf(key), d = Math.max(1.5, (home - R) / shot.size);
    if (shot.view === 0) choreTo.copy(up).multiplyScalar(R + d);
    else {
      if (shot.view === 2 || shot.view === 4) choreWay.crossVectors(up, choreWay).normalize(); // (its left)
      if (shot.view === 3 || shot.view === 4) choreWay.negate(); // (behind it, its right)
      choreTo.copy(choreAt).addScaledVector(choreWay, d * 0.95).addScaledVector(up, d * 0.35);
    }
  } else {
    choreTo.copy(camera.position).normalize().multiplyScalar(home);
    choreToLook.set(0, 0, 0);
  }
  if (bee) {
    choreToLook.copy(choreAt);
    if (intro) choreToLook.addScaledVector(up, 0.3); // (its shoulders)
    choreFocus = choreTo.distanceTo(choreToLook);
  } else if (move === 'scan' && moving) choreFocus = choreTo.distanceTo(choreToLook);
  camera.position.lerpVectors(choreFrom, choreTo, ease);
  choreLook.lerpVectors(choreLookFrom, choreToLook, ease);
  // the picture's up: on a bee, the ball's up where it is (the ground level in the picture, wherever on the ball it is)
  // (looking straight down on it, the ball's up is the way the camera looks: then its heading is up, the bee pointing up the picture)
  const looking = choreAt.copy(choreToLook).sub(choreTo).normalize();
  const pictureUp = bee ? (Math.abs(looking.dot(up)) > 0.9 ? choreHead : up) : WORLD_UP;
  choreUp.lerpVectors(choreUpFrom, pictureUp, ease).normalize();
  if (choreUp.lengthSq() < 0.5) choreUp.copy(pictureUp);
  // close on a bee, the camera is held in a hand: a little shake, more the nearer (none from five centimetres out)
  const near = bee && choreFocus !== undefined ? THREE.MathUtils.clamp((5 - choreFocus) / 3.5, 0, 1) : 0;
  if (near > 0) {
    const tt = performance.now() / 1000, amp = 0.035 * near;
    shake.set(Math.sin(tt * 7.3) + 0.5 * Math.sin(tt * 13.1 + 1), Math.sin(tt * 6.1 + 2) + 0.5 * Math.sin(tt * 11.7), Math.sin(tt * 8.9 + 4) + 0.5 * Math.sin(tt * 15.3 + 3));
    camera.position.addScaledVector(shake, amp);
    choreLook.addScaledVector(shake.set(Math.sin(tt * 5.3 + 1), Math.sin(tt * 4.7 + 3), Math.sin(tt * 6.7)), amp * 0.6);
  }
  choreOn = true;
}
/** after the controls: the camera looks where the dance has it look (the bee) */
function choreLookAt() {
  if (!choreOn) return;
  camera.up.copy(choreUp);
  if (Math.abs(choreAt.copy(choreLook).sub(camera.position).normalize().dot(choreUp)) > 0.995) camera.up.copy(choreHead); // (never up along the look)
  camera.lookAt(choreLook);
  camera.up.copy(WORLD_UP); // (the controls keep to the world's)
}
function onGround(i: number) {
  const o = hive!.info(i);
  return o.air === 0 && !hive!.lofi(i);
}
/** a bee on the ground on the side of the ball the camera sees, at random; or (under) the one most under the camera */
function pickBee(under = false) {
  choreDir.copy(camera.position).normalize();
  const near: number[] = [];
  let best = -1, bestDot = -1;
  for (let i = 0; i < hive!.count; i++) {
    if (!onGround(i)) continue;
    const dot = hive!.where(i, choreAt).applyMatrix4(hive!.group.matrixWorld).normalize().dot(choreDir);
    if (dot > 0.85) near.push(i);
    if (dot > bestDot) (bestDot = dot), (best = i);
  }
  if (under) return best;
  return near.length ? near[Math.floor(Math.random() * near.length)] : -1;
}
/** a bee on the ground near this one (a bee's length to a few away), at random; or, none near, one anywhere it sees */
function pickNear(from: number) {
  hive!.where(from, choreDir).applyMatrix4(hive!.group.matrixWorld);
  const near: number[] = [];
  for (let i = 0; i < hive!.count; i++) {
    if (i === from || !onGround(i)) continue;
    const d = hive!.where(i, choreAt).applyMatrix4(hive!.group.matrixWorld).distanceTo(choreDir);
    if (d > 1.2 && d < 5) near.push(i);
  }
  return near.length ? near[Math.floor(Math.random() * near.length)] : pickBee();
}

/** a bee out on its round, on the camera's side of the ball and not far out, at random */
function pickFlyer() {
  choreDir.copy(camera.position).normalize();
  const near: number[] = [];
  for (let i = 0; i < hive!.count; i++) {
    if (hive!.info(i).air !== 1) continue;
    hive!.where(i, choreAt).applyMatrix4(hive!.group.matrixWorld);
    if (choreAt.length() < hive!.radius * 2.2 && choreAt.normalize().dot(choreDir) > 0.6) near.push(i);
  }
  const i = near.length ? near[Math.floor(Math.random() * near.length)] : -1;
  if (i >= 0) hive!.where(i, flyerWas).applyMatrix4(hive!.group.matrixWorld);
  return i;
}

// CODEVEMBER 2026, a letter at a time, made by the bees in the air: each letter a set of points (where a picture of it,
// in the title's face, is inked), on a plane between the camera and the ball, square on to the camera
const WORDS = 'CODEVEMBER 2026'.split('');
const glyphs = new Map<string, Float32Array<ArrayBufferLike>>();
function glyph(c: string) {
  let pts = glyphs.get(c);
  if (pts) return pts;
  const S = 96, ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
  ctx.canvas.width = ctx.canvas.height = S;
  ctx.fillStyle = '#fff';
  ctx.font = '700 84px "IBM Plex Sans", system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(c, S / 2, S / 2 + 4);
  const data = ctx.getImageData(0, 0, S, S).data, list: number[] = [];
  for (let y = 0; y < S; y += 3) for (let x = 0; x < S; x += 3) if (data[(y * S + x) * 4 + 3] > 128) list.push(x / S - 0.5, 0.5 - y / S);
  pts = new Float32Array(list);
  glyphs.set(c, pts);
  return pts;
}
const letterPlane = { points: new Float32Array() as Float32Array<ArrayBufferLike>, centre: new THREE.Vector3(), right: new THREE.Vector3(), up: new THREE.Vector3(), size: 1 };
const toBall = new THREE.Matrix4();
function placeLetter(c: string) {
  if (!hive) return;
  hive.group.updateMatrixWorld();
  toBall.copy(hive.group.matrixWorld).invert();
  letterPlane.points = glyph(c);
  letterPlane.size = hive.radius * 1.6;
  letterPlane.centre.copy(camera.position).normalize().multiplyScalar(hive.radius * 1.75).applyMatrix4(toBall);
  letterPlane.right.setFromMatrixColumn(camera.matrixWorld, 0).transformDirection(toBall);
  letterPlane.up.setFromMatrixColumn(camera.matrixWorld, 1).transformDirection(toBall);
  hive.view.letter = letterPlane;
}

// a window can change its size without saying so (a phone's tab coming to the front): the canvas itself is watched
window.addEventListener('resize', resize);
new ResizeObserver(resize).observe(canvas);
resize();
requestAnimationFrame(frame);

// for looking at it from a hidden tab, where frames barely tick: step and draw by hand
if (import.meta.env.DEV) {
  Object.assign(window, {
    bee: {
      pose,
      run(seconds: number, dt = 1 / 60) {
        for (let t = 0; t < seconds; t += dt) hive ? hive.step(dt) : step(dt);
        if (!hive) detail();
        draw();
        tally();
      },
      set(w: Weights) {
        mark('manual');
        for (const n of names) now[n] = goal[n] = w[n] ?? 0;
        step(0);
        draw();
      },
      names: () => names,
      /** what the anatomy card says with the pointer at (x, y) of the window */
      name(x: number, y: number) {
        nameAt(x, y);
        anatomy();
        return card.hidden ? '' : card.querySelector('b')!.textContent;
      },
      pause,
      /** ms for one step of the hive's own doings, nothing drawn */
      think(n = 100) {
        const t0 = performance.now();
        for (let i = 0; i < n; i++) hive?.step(1 / 60);
        return (performance.now() - t0) / n;
      },
      /** how many bees are heroes now (the nearest, with hair) */
      heroes: () => heroes.size,
      hive: () => hive,
      /** how many hairs, how many tufts, in how many meshes */
      hairs: () => {
        const count = (tuft: boolean) =>
          hairs.filter((h) => h.mesh.userData.tuft === tuft).reduce((n, h) => n + h.mesh.geometry.getAttribute('position').count / 8, 0);
        return [count(false), count(true), hairs.length];
      },
      /** look from `eye` at `at`, both [x, y, z] */
      view(eye: number[], at: number[]) {
        camera.position.fromArray(eye);
        controls.target.fromArray(at);
        controls.update();
        detail();
        draw();
      },
      /** ms a frame, over so many frames drawn and waited for (a hidden tab's own frames say nothing) */
      bench(n = 30) {
        const gl = renderer.getContext(), px = new Uint8Array(4), t0 = performance.now();
        for (let i = 0; i < n; i++) {
          if (!paused) hive ? hive.step(1 / 60) : step(1 / 60); // paused: what drawing alone costs
          draw();
          gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
        }
        return { ms: (performance.now() - t0) / n, calls: drew.calls, triangles: drew.tris };
      },
      /** hold the body at one level (0 whole to 3 speck; nothing: as the size says), and say how much of the
       * picture is not paper, as a list of 0s and 1s a row, to hold one level's outline against another's */
      level(n = -1, step = 4) {
        held = n;
        drawn.px = 0;
        detail();
        draw();
        const gl = renderer.getContext(), w = gl.drawingBufferWidth, h = gl.drawingBufferHeight, px = new Uint8Array(w * h * 4);
        gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
        const rows: string[] = [];
        for (let y = 0; y < h; y += step) {
          let row = '';
          for (let x = 0; x < w; x += step) {
            const i = (y * w + x) * 4;
            row += Math.abs(px[i] - 232) + Math.abs(px[i + 1] - 227) + Math.abs(px[i + 2] - 214) > 40 ? '1' : '0';
          }
          rows.push(row);
        }
        return rows;
      },
      /** the level of detail as if a cm of bee were `px` pixels (nothing: as it is); says what is drawn */
      lod(px?: number) {
        forced = px;
        detail();
        draw();
        tally();
        return { ...drawn, shells: shells?.visible ? shells.count : 0, tris: drew.tris, calls: drew.calls };
      },
    },
  });
}
