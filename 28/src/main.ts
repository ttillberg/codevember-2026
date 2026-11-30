// A honeybee (model/bee.py -> public/bee.glb) with no skeleton: every pose is a morph target, and the page only
// mixes them. This is the bench for looking at them: a slider per target, a few poses, and two loops (fly, walk)
// that drive the targets the way an animation would. The fur is made here, in three layers: a painted ground, quads
// wearing painted tufts, and hairs (?nofur for the ground alone), fewer of the last two the smaller the bee is seen.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { makeHive, type Hive } from './hive';

const query = new URLSearchParams(location.search);
// ?hive or ?hive=N: not the one bee on its bench but so many on a floor (hive.ts)
const crowd = query.has('hive') ? Number(query.get('hive')) || 200 : 0;
let hive: Hive | undefined;
// ?pause, the space bar, or the bench's button: everything holds still, and can still be looked round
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
  if (e.code !== 'Space' || e.target instanceof HTMLInputElement) return;
  e.preventDefault();
  pause();
});
// ?clean: no page furniture, the scene alone (screengrabs, clips)
if (query.has('clean')) document.body.classList.add('clean');

const canvas = document.querySelector<HTMLCanvasElement>('#c')!;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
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
const HOME = camera.position.distanceTo(controls.target);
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
const HAIR = { length: 0.17, plush: 2600, fine: 1800, tufts: 1500 }; // cm at _FUR 1 in plush; hairs, and tufts, per cm2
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
let quality = [1, 2, 4].includes(Number(query.get('q'))) ? Number(query.get('q')) : Number(stored('bee-q')) || 4;
const FILES = ['bee.glb', 'bee-low.glb', 'bee-tiny.glb', 'bee-speck.glb'];
const BODY_LOD = [240, 90, 28]; // pixels to a cm under which the next sparser is enough
const BODY_NAME = ['whole', 'low', 'tiny', 'speck'];
const levels: Record<string, THREE.BufferGeometry>[] = [{}, {}, {}, {}];
const part: Record<string, THREE.Mesh> = {};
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
const shellU = { uShells: { value: 8 }, uLong: { value: 0.2 }, uCell: { value: 0.012 }, uShow: { value: 0 } }; // uLong: cm, the longest
let shells: THREE.InstancedMesh | undefined;
const HIVE_SHELLS = 3; // to a bee in the crowd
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
    shells.count = Math.max(1, layers);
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
          float len = uLong * _fur * mix(0.55, 1.0, _soft);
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
          float even = 1.0 - smoothstep(0.5, 0.9, vCoat.x);       // short hair is a pile, all of a length
          float reach = vUp / mix(mix(0.45, 0.82, even), 1.0, r2);  // 0 at this hair's root, 1 at its tip
          if (r3 > uShow || reach > 1.0) discard;
          float across = length(fract(c) - 0.5 - (vec3(r1, r2, r4) - 0.5) * 0.4);
          float thick = 0.5 * (1.0 - 0.8 * reach * reach);
          diffuseColor.a = 0.5 + (thick - across) * 2.0;
          vec3 tone = vTone * vec3(0.93 + 0.19 * r1, 0.74 + 0.38 * r1, 0.5 + 0.5 * r1);
          if (r4 > 0.875) tone = mix(tone, vec3(1.2, 1.15, 1.0) * (tone.r + tone.g + tone.b) * 0.45, 0.65);
          float k = smoothstep(0.0, 0.5, reach), pale = vCoat.y * reach * reach;
          diffuseColor.rgb = mix(tone * vec3(0.2, 0.11, 0.045), tone * (1.0 + vec3(0.15, 0.25, 0.5) * pale) + 0.04 * pale, k);
          diffuseColor.rgb = beeGrade(diffuseColor.rgb) * mix(vAo, 1.0, 0.5 * reach);   // a tip sees more light than its root
        }`)
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * 0.14 + beeRim(diffuseColor.rgb, normal, vViewPosition);')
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
      const even = 1 - THREE.MathUtils.smoothstep(furHere, 0.5, 0.9);
      // a painted tuft is the body of the coat: shorter than the longest hairs, and it keeps its line
      const length = HAIR.length * furHere * THREE.MathUtils.lerp(0.55, 1, softHere) * THREE.MathUtils.lerp(tuft ? 0.5 + 0.35 * long : 0.55 + 0.75 * long * long, 0.85 + 0.25 * long, even);
      // its own way, and the way of its tuft: the hairs of a tuft draw together towards their tips
      const wander = new THREE.Vector3(rand() - 0.5, rand() - 0.5, rand() - 0.5).multiplyScalar((0.5 + 1.1 * softHere) * (tuft ? 0.5 : 1) * (1 - 0.6 * even));
      const cx = Math.floor(P.x / 0.06), cy = Math.floor(P.y / 0.06), cz = Math.floor(P.z / 0.06);
      const mid = new THREE.Vector3(cx + 0.25 + 0.5 * cellRand(cx, cy, cz, 1), cy + 0.25 + 0.5 * cellRand(cx, cy, cz, 2), cz + 0.25 + 0.5 * cellRand(cx, cy, cz, 3))
        .multiplyScalar(0.06).sub(P);
      mid.addScaledVector(N, -mid.dot(N)).multiplyScalar(softHere * (0.4 + 0.45 * cellRand(cx, cy, cz, 4)));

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
      const base = group.pos.length / 3;
      const lit = N.clone().addScaledVector(wander, 0.4).normalize();
      TS.forEach((t, i) => {
        const along = pts[Math.min(i + 1, 3)].clone().sub(pts[Math.max(i - 1, 0)]).normalize();
        const U = along.clone().cross(side).normalize(), V = along.clone().cross(U);
        const out = U.multiplyScalar(Math.cos(spin + twist * t)).addScaledVector(V, Math.sin(spin + twist * t)).multiplyScalar(half * (tuft ? 1 : WIDTH[i]));
        // a hair carries the scale from root to tip in its own colours; a tuft's is in its picture
        const k = tuft ? 1 : THREE.MathUtils.smoothstep(t, 0, 0.5), pale = softHere * t * t;
        const cr = THREE.MathUtils.lerp(tone.x * 0.2, tone.x * (1 + 0.15 * pale) + 0.04 * pale, k);
        const cg = THREE.MathUtils.lerp(tone.y * 0.11, tone.y * (1 + 0.25 * pale) + 0.04 * pale, k);
        const cb = THREE.MathUtils.lerp(tone.z * 0.045, tone.z * (1 + 0.5 * pale) + 0.04 * pale, k);
        for (const sgn of [-1, 1]) {
          const p = pts[i].clone().addScaledVector(out, sgn);
          group.pos.push(p.x, p.y, p.z);
          group.out.push(out.x * sgn, out.y * sgn, out.z * sgn);
          group.nor.push(lit.x, lit.y, lit.z);
          const sky = THREE.MathUtils.lerp(aoHere, 1, 0.6 * t); // its tip sees more light than its root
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
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * 0.14 + beeRim(diffuseColor.rgb, normal, vViewPosition);')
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
    if (i <= first) return;
    const gltf = await new GLTFLoader().loadAsync(`${import.meta.env.BASE_URL}${file}`);
    gltf.scene.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh) levels[i][(mesh.material as THREE.Material).name] = mesh.geometry;
    });
    plushFirst(levels[i].body);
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
        transmission: 1, transmissionMap: mix, roughness: 1, roughnessMap: mix, thickness: 0, ior: 1.3,
        iridescence: 0.7, iridescenceMap: mix, iridescenceIOR: 1.35, iridescenceThicknessRange: [100, 1300], iridescenceThicknessMap: mix,
      });
      // and from far (the level of detail) the same picture as plain see-through film: clear where the third
      // picture says, the veins solid
      const film = new THREE.MeshStandardMaterial({
        map: (mesh.material as THREE.MeshPhysicalMaterial).map, side: THREE.DoubleSide, roughness: 0.6, transparent: true, depthWrite: false,
      });
      film.onBeforeCompile = (shader) => {
        shader.uniforms.uMix = { value: mix };
        shader.fragmentShader = shader.fragmentShader
          .replace('#include <common>', '#include <common>\nuniform sampler2D uMix;')
          .replace('#include <map_fragment>', '#include <map_fragment>\ndiffuseColor.a *= mix(1.0, 0.42, texture2D(uMix, vMapUv).r);');
      };
      wing.mesh = mesh;
      wing.near = mesh.material as THREE.Material;
      wing.far = film;
    } else if (was.name === 'eye') {
      eyes = mesh;
      mesh.material = new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.18, clearcoat: 1, clearcoatRoughness: 0.1 });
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
        shader.uniforms.uGrade = grade;
        shader.uniforms.uGlow = glow;
        shader.fragmentShader = shader.fragmentShader
          .replace('#include <common>', `#include <common>
            varying float vHairy, vAo;
            varying vec2 vPlate, vCoat;
            varying vec3 vRest0, vTone;
            uniform sampler2D uCoat, uPlush;${GRADE}
            uniform float uBare;
            float beeRelief = 0.0, beeHair = 0.0, beeDust = 0.0, beeGlow = 0.0, beeGrain = 0.5;
            float bh1(float n) { return fract(sin(n * 91.345) * 47453.5453); }
            float bh2(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
            float bn1(float x) { float i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f); return mix(bh1(i), bh1(i + 1.0), f); }
            float bn3(vec3 p) {
              vec3 i = floor(p), f = fract(p);
              f = f * f * (3.0 - 2.0 * f);
              float n = i.x + i.y * 57.0 + i.z * 113.0;
              return mix(mix(mix(bh1(n), bh1(n + 1.0), f.x), mix(bh1(n + 57.0), bh1(n + 58.0), f.x), f.y),
                         mix(mix(bh1(n + 113.0), bh1(n + 114.0), f.x), mix(bh1(n + 170.0), bh1(n + 171.0), f.x), f.y), f.z);
            }`)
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
              beeHair = coated * mix(0.6, 1.0, ground.a);
              beeRelief = ground.a * coated * 0.0012;
              beeGlow = coated;
              if (vPlate.x < 2.5 && vRest0.y > 0.1 && abs(vRest0.z) < 0.28) {
                vec3 grain = floor(vRest0 * 330.0);
                float speck = bh2(grain.xy + grain.z * 17.0);
                beeDust = step(0.94, speck) * (1.0 - coated);
                diffuseColor.rgb += beeDust * mix(vec3(0.5, 0.42, 0.08), vec3(0.1, 0.36, 0.18), bh1(speck * 91.0)) * 0.6;
              }
            }
            diffuseColor.rgb *= vAo;      // the baked shade
            // Chitin is not glass. It is finely pitted, and that breaks its shine into a rough glitter: a grain in
            // the relief and in how rough it is, wherever hair does not cover it (and gone where a pit would be
            // smaller than a pixel).
            beeGrain = bn3(vRest0 * 85.0) * 0.6 + bn3(vRest0 * 210.0) * 0.4;
            beeRelief += (1.0 - beeHair) * (beeGrain - 0.5) * 0.0011 * (1.0 - clamp(length(fwidth(vRest0)) * 85.0, 0.0, 1.0));
            // and here and there a pit catches the light, green or gold, on the plates and the head as on the back
            if (vPlate.x > 0.5) {
              vec3 pitAt = floor(vRest0 * 300.0);
              float glint = bh2(pitAt.xy + pitAt.z * 23.0);
              float lit = step(0.965, glint) * (1.0 - beeHair) * (1.0 - clamp(length(fwidth(vRest0)) * 200.0, 0.0, 1.0));
              diffuseColor.rgb += lit * mix(vec3(0.5, 0.42, 0.08), vec3(0.1, 0.36, 0.18), bh1(glint * 57.0)) * 0.4;
              beeDust = max(beeDust, lit * 0.8);
            }`)
          // light gets in among hair from all round: the ground glows as the hairs over it do
          .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += (diffuseColor.rgb * 0.14 + beeRim(diffuseColor.rgb, normal, vViewPosition)) * beeGlow;')
          .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
            {
              vec3 spot = -vViewPosition, dpx = dFdx(spot), dpy = dFdy(spot);
              vec3 r1 = cross(dpy, normal), r2 = cross(normal, dpx);
              float det = dot(dpx, r1);
              normal = normalize(abs(det) * normal - sign(det) * (dFdx(beeRelief) * r1 + dFdy(beeRelief) * r2));
            }`)
          .replace('#include <lights_physical_fragment>', `#include <lights_physical_fragment>
            material.roughness = mix(mix(material.roughness + (beeGrain - 0.45) * 0.4, 1.0, max(vHairy, beeHair * 0.8)), 0.15, beeDust);
            material.clearcoat *= 1.0 - max(vHairy, beeHair);`)
          // for the fluff pass: the painted plush is fur as well, most of the way
          .replace('#include <dithering_fragment>', FLUFF > 0 ? '#include <dithering_fragment>\ngl_FragColor.a = 1.0 + 0.7 * beeGlow;' : '#include <dithering_fragment>');
      };
      mesh.material = chitin;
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
    const coat = body && !query.has('nofur') ? { geometry: body.geometry, material: shellMaterial(body), layers: HIVE_SHELLS } : undefined;
    shellU.uShells.value = HIVE_SHELLS;
    shellU.uShow.value = 1;
    bare.value = coat ? 0.5 : 1;
    hive = makeHive(Object.entries(part).map(([name, mesh]) => ({
      name, geometry: mesh.geometry, material: mesh === wing.mesh ? wing.far! : (mesh.material as THREE.Material), names,
    })), crowd, coat);
    scene.add(hive.group);
    // seen from straight above (a hair off it, so the camera knows which way is up), and that is its scale 1
    const span = Math.sqrt(crowd) * 1.1;
    camera.position.set(0, span * 1.66, span * 0.002);
    controls.target.set(0, 0, 0);
    home = camera.position.distanceTo(controls.target);
    controls.maxDistance = home / SCALES[SCALES.length - 1] + 1;
    if (query.has('scale')) seen(Number(query.get('scale')) || 1);
    renderer.setClearColor(0xffffff); // on white, no floor, no shadows: as a photograph on a light table
    paper.value.set(0xffffff);
    camera.far = controls.maxDistance * 1.5;
    camera.updateProjectionMatrix();
    if (bench) hiveBench();
    level = first;
    sparser();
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
  el.append(scaleSlider(), qualityButtons(), readout);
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
  many.onclick = () => (location.search = '?hive');
  poses.append(many, pauseButton());
  el.append(poses);
  if (refNames.length) {
    const row = document.createElement('div');
    row.className = 'poses refs';
    for (const name of refNames) {
      const b = document.createElement('button');
      b.textContent = `ref ${name}`;
      b.dataset.ref = name;
      b.onclick = () => showRef(shown === name ? '' : name);
      row.append(b);
    }
    el.append(row);
  }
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
  back.onclick = () => (location.search = '');
  readout = document.createElement('div');
  readout.className = 'lod';
  const hold = pauseButton();
  hold.className = 'fold';
  el.append(back, hold, scaleSlider(), qualityButtons(), readout);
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
  home = view ? camera.position.distanceTo(controls.target) : HOME;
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

// ---- the fluff -------------------------------------------------------------------------------------------------------------
// Fur is soft at its edge, and neither shells nor strands are. So the picture is drawn into a buffer first, and
// one pass over all of it (however many bees) lets fur spread onto whatever is beside it, and nothing else
// spread. The buffer's fourth number says what a pixel is: 0 nothing (the paper), 1 something, 2 fur. Being
// multisampled it is also how much of the pixel is covered, so the paper can be left out of the tone mapping and
// stay exactly its white. ?fluff=0 draws straight to the window, ?fluff=2 spreads twice as far.
const FLUFF = Number(query.get('fluff') ?? 1);
const buffer = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 });
const paper = { value: new THREE.Color(0xe8e3d6) };
const spread = { value: 3 }; // pixels
const lens = new THREE.Mesh(
  new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3)),
  new THREE.ShaderMaterial({
    uniforms: { tFrame: { value: buffer.texture }, uPixel: { value: new THREE.Vector2() }, uPaper: paper, uSpread: spread },
    depthTest: false,
    depthWrite: false,
    vertexShader: 'varying vec2 vUv;\nvoid main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: `
      uniform sampler2D tFrame;
      uniform vec2 uPixel;
      uniform vec3 uPaper;
      uniform float uSpread;
      varying vec2 vUv;
      // a pixel as it is shown: what is there tone mapped, the paper behind it not
      vec3 shown(vec4 s) {
        float there = min(s.a, 1.0);
        vec3 c = s.rgb / max(there, 0.001);
        #ifdef TONE_MAPPING
          c = toneMapping(c);
        #endif
        return c * there + uPaper * (1.0 - there);
      }
      void main() {
        vec4 here = texture2D(tFrame, vUv);
        vec3 sum = shown(here);
        // onto the paper it spreads freely, that is the soft edge; within the fur by half, or the coat is a smear;
        // onto an eye or a leg beside it only a little
        float take = max(0.2 + 0.3 * clamp(here.a - 1.0, 0.0, 1.0), 1.0 - min(here.a, 1.0));
        float n = 1.0, turn = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) * 6.2832;
        for (int i = 0; i < 14; i++) {
          float r = sqrt((float(i) + 0.5) / 14.0), a = float(i) * 2.39996 + turn;
          vec4 s = texture2D(tFrame, vUv + vec2(cos(a), sin(a)) * r * uSpread * uPixel);
          float w = clamp(s.a - 1.0, 0.0, 1.0) * (1.0 - 0.6 * r) * take;
          sum += shown(s) * w;
          n += w;
        }
        gl_FragColor = linearToOutputTexel(vec4(sum / n, 1.0));
      }`,
  }),
);
lens.frustumCulled = false;
const drew = { tris: 0, calls: 0 };

function draw() {
  if (FLUFF > 0) {
    renderer.setRenderTarget(buffer);
    renderer.setClearAlpha(0);
    renderer.render(scene, camera);
  } else renderer.render(scene, camera);
  drew.tris = renderer.info.render.triangles;
  drew.calls = renderer.info.render.calls;
  if (FLUFF > 0) {
    renderer.setRenderTarget(null);
    renderer.render(lens, camera);
  }
}

// ---- the frame -------------------------------------------------------------------------------------------------------------
function resize() {
  const w = canvas.clientWidth, h = canvas.clientHeight; // the canvas is half the window beside a reference
  if (!w || !h) return; // a window not shown yet has no size, and a camera with no aspect is lost for good
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(w, h, false);
  const size = renderer.getDrawingBufferSize(new THREE.Vector2());
  buffer.setSize(size.x, size.y);
  (lens.material as THREE.ShaderMaterial).uniforms.uPixel.value.set(1 / size.x, 1 / size.y);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}

/** the hive's readout: how many bees, and frames a second over the last second */
let frames = 0, since = 0;
function cost(t: number) {
  // a hair in the shells is never finer than a few pixels, however far the crowd is
  const px = canvas.height / (2 * camera.position.distanceTo(controls.target) * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)));
  shellU.uCell.value = Math.max(0.011, LOD.shell.cell / px);
  spread.value = FLUFF * THREE.MathUtils.clamp(0.016 * px, 1.5, 5);
  // and the whole crowd wears one level of body, by how large a bee in the middle of it is
  const want = levelFor((px * quality) / 4);
  if (want !== level && levels[want].body) {
    level = want;
    wear(hive!.meshes, level);
    since = 0;
  }
  frames++;
  if (t - since < 1000) return;
  drawn.text = `${Math.round(px)} px/cm · ${hive!.count} bees · ${BODY_NAME[level]} body · ${Math.round((frames * 1000) / (t - since))} fps`;
  frames = 0;
  since = t;
}

let last = performance.now();
function frame(t: number) {
  const dt = Math.min(0.05, (t - last) / 1000);
  last = t;
  if (hive) paused || hive.step(dt);
  else if (parts.length) step(paused ? 0 : dt); // held still, a slider still moves its target
  controls.update();
  if (hive) cost(t);
  else detail();
  anatomy();
  refZoom();
  scaleFollows();
  draw();
  tally();
  requestAnimationFrame(frame);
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
