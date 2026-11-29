// A honeybee (model/bee.py -> public/bee.glb) with no skeleton: every pose is a morph target, and the page only
// mixes them. This is the bench for looking at them: a slider per target, a few poses, and two loops (fly, walk)
// that drive the targets the way an animation would. The fur is made here, in three layers: a painted ground, quads
// wearing painted tufts, and hairs (?nofur for the ground alone), fewer of the last two the smaller the bee is seen.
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
controls.maxDistance = 80; // far enough to see the coat thin out (the level of detail)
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
}

let body: THREE.Mesh | undefined;
let root: THREE.Object3D | undefined;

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
  const BAND = [1, 0.5, 0.45, 0.4, 0.4, 0.4]; // how much of each plate its band covers
  type Hair = { x: number; y: number; dx: number; length: number; bend: number; wide: number; root: string; tip: string };
  const coat: Hair[] = [];

  for (let k = 0; k < 6; k++) {
    const top = k * strip, band = BAND[k] * strip;
    // the band, its rear edge a little uneven, paler where it starts
    const tone = paint.createLinearGradient(0, top, 0, top + band);
    tone.addColorStop(0, k < 3 ? '#b8731f' : '#7a5e2e');
    tone.addColorStop(1, k < 3 ? '#8f4f14' : '#4a3618');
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
    const thick = k ? 5200 : 2600;
    for (let i = 0; i < thick; i++) {
      const pale = rand(), light = rand() > 0.85;
      coat.push({
        x: rand() * W, y: top + rand() * band * 1.04, dx: (rand() - 0.5) * 16, length: 24 + rand() * 30, bend: (rand() - 0.5) * 10, wide: 0.9 + rand() * 0.8,
        root: 'rgba(96, 54, 16, 0.9)',
        tip: light ? 'rgba(250, 240, 210, 0.95)' : `rgba(${225 + pale * 25}, ${178 + pale * 40}, ${86 + pale * 60}, 0.95)`,
      });
    }
    for (let i = 0; k && i < 1700; i++) {
      coat.push({
        x: rand() * W, y: top + band + rand() * (strip - band - 12), dx: (rand() - 0.5) * 12, length: 10 + rand() * 18, bend: (rand() - 0.5) * 6, wide: 0.8 + rand() * 0.5,
        root: 'rgba(30, 18, 8, 0.9)', tip: `rgba(${150 + rand() * 50}, ${105 + rand() * 40}, 50, 0.8)`,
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
const LOD = { hair: 1.5, tuft: 7, most: 3, grown: { hair: 0.0045, tuft: 0.042 } }; // pixels; times; cm across as grown
const wide = { hair: { value: 1 }, tuft: { value: 1 } };
const bare = { value: 0 }; // how much of the coat over the ground is gone: the ground then takes its colour
const drawn = { px: 0, hair: 0, tuft: 0 };
let forced: number | undefined; // pixels to a cm, when the bench says (?lod=, bee.lod())
if (query.has('lod')) forced = Number(query.get('lod'));
let readout: HTMLElement | undefined;

function detail() {
  // how many pixels a cm of bee is
  const far = camera.position.distanceTo(root ? root.position : controls.target);
  const px = forced ?? canvas.height / (2 * far * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)));
  if (Math.abs(px - drawn.px) < 0.5) return;
  drawn.px = px;
  drawn.hair = drawn.tuft = 0;
  const keep = { hair: 0, tuft: 0 };
  for (const kind of ['hair', 'tuft'] as const) {
    const across = LOD.grown[kind] * px;
    const grow = THREE.MathUtils.clamp(LOD[kind] / across, 1, LOD.most);
    wide[kind].value = grow;
    const left = THREE.MathUtils.smoothstep((across * LOD.most) / LOD[kind], 0.4, 1);
    keep[kind] = left / grow;
    bare.value = (kind === 'hair' ? 1 : bare.value) - left * (kind === 'hair' ? 0.35 : 0.65);
  }
  for (const { mesh, strands } of hairs) {
    const kind = mesh.userData.tuft ? 'tuft' : 'hair';
    const count = Math.round(strands * keep[kind]);
    mesh.geometry.setDrawRange(0, count * PER);
    mesh.visible = count > 0;
    drawn[kind] += count;
  }
  if (readout) readout.textContent = `${Math.round(px)} px/cm · ${drawn.hair} hairs · ${drawn.tuft} tufts`;
}

function hairOn(skin: THREE.Mesh) {
  const g = skin.geometry;
  const index = g.index!.array, pos = g.getAttribute('position'), nor = g.getAttribute('normal');
  const furA = g.getAttribute('_fur'), softA = g.getAttribute('_soft'), toneA = g.getAttribute('_furcol'), combA = g.getAttribute('_comb');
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
      const comb = mix3(cA, cB, cC, u, w).multiplyScalar(THREE.MathUtils.lerp(1, 0.4, softHere));
      comb.addScaledVector(N, -comb.dot(N));
      const long = rand();
      // a painted tuft is the body of the coat: shorter than the longest hairs, and it keeps its line
      const length = HAIR.length * furHere * THREE.MathUtils.lerp(0.55, 1, softHere) * (tuft ? 0.5 + 0.35 * long : 0.55 + 0.75 * long * long);
      // its own way, and the way of its tuft: the hairs of a tuft draw together towards their tips
      const wander = new THREE.Vector3(rand() - 0.5, rand() - 0.5, rand() - 0.5).multiplyScalar((0.5 + 1.1 * softHere) * (tuft ? 0.5 : 1));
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
          group.col.push(cr, cg, cb);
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
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 aOut;\nuniform float uWide;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\ntransformed += aOut * (uWide - 1.0);');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal = normalize(vNormal);')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * 0.14;');
  };
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, side: THREE.DoubleSide });
  const tuftMat = new THREE.MeshStandardMaterial({
    map: tuftSheet(), vertexColors: true, roughness: 0.85, side: THREE.DoubleSide, alphaTest: 0.3, alphaToCoverage: true,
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

new GLTFLoader().loadAsync(`${import.meta.env.BASE_URL}bee.glb`).then(async (gltf) => {
  gltf.scene.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const was = mesh.material as THREE.MeshStandardMaterial;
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
    } else if (was.name === 'eye') {
      mesh.material = new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.18, clearcoat: 1, clearcoatRoughness: 0.1 });
    } else {
      // chitin: dark, and polished where the hair leaves it bare (the legs, the rear of each plate)
      const chitin = new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.32, clearcoat: 0.8, clearcoatRoughness: 0.18 });
      chitin.onBeforeCompile = (shader) => {
        // under plush it is matt: a highlight shining up through thick fur looks like a wet patch. Under the
        // fine hair of the back and the abdomen it keeps its polish, and that is what shows.
        shader.vertexShader = shader.vertexShader
          .replace('#include <common>', '#include <common>\nattribute float _fur, _soft;\nattribute vec3 _furcol;\nvarying float vHairy;\nvarying vec2 vPlate, vCoat;\nvarying vec3 vRest0, vTone;')
          .replace('#include <begin_vertex>', '#include <begin_vertex>\nvHairy = _soft * smoothstep(0.15, 0.55, _fur); vPlate = uv; vRest0 = position; vCoat = vec2(_fur, _soft); vTone = _furcol;');
        // And where the camera looks straight at it, the detail is drawn, not grown: no hair standing on end
        // reads from above. The abdomen wears a picture of its coat (abdomenCoat), laid on by where on which
        // plate a point is (the file says, in uv), with the hairs' relief. The back of the thorax gets its
        // dusting of glints.
        // The thorax and the head wear the plush's ground the same way, in the tone of the hair that grows there.
        shader.uniforms.uCoat = { value: abdomenCoat() };
        shader.uniforms.uPlush = { value: plushGround() };
        shader.uniforms.uBare = bare;
        shader.fragmentShader = shader.fragmentShader
          .replace('#include <common>', `#include <common>
            varying float vHairy;
            varying vec2 vPlate, vCoat;
            varying vec3 vRest0, vTone;
            uniform sampler2D uCoat, uPlush;
            uniform float uBare;
            float beeRelief = 0.0, beeHair = 0.0, beeDust = 0.0, beeGlow = 0.0;
            float bh1(float n) { return fract(sin(n * 91.345) * 47453.5453); }
            float bh2(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
            float bn1(float x) { float i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f); return mix(bh1(i), bh1(i + 1.0), f); }`)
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
              diffuseColor.rgb = coat.rgb * (1.0 - 0.45 * belly);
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
              diffuseColor.rgb = mix(diffuseColor.rgb, vTone * lit, coated);
              beeHair = coated * mix(0.6, 1.0, ground.a);
              beeRelief = ground.a * coated * 0.0012;
              beeGlow = coated;
              if (vPlate.x < 2.5 && vRest0.y > 0.1 && abs(vRest0.z) < 0.28) {
                vec3 grain = floor(vRest0 * 330.0);
                float speck = bh2(grain.xy + grain.z * 17.0);
                beeDust = step(0.94, speck) * (1.0 - coated);
                diffuseColor.rgb += beeDust * mix(vec3(0.5, 0.42, 0.08), vec3(0.1, 0.36, 0.18), bh1(speck * 91.0)) * 0.6;
              }
            }`)
          // light gets in among hair from all round: the ground glows as the hairs over it do
          .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * 0.14 * beeGlow;')
          .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
            {
              vec3 spot = -vViewPosition, dpx = dFdx(spot), dpy = dFdy(spot);
              vec3 r1 = cross(dpy, normal), r2 = cross(normal, dpx);
              float det = dot(dpx, r1);
              normal = normalize(abs(det) * normal - sign(det) * (dFdx(beeRelief) * r1 + dFdy(beeRelief) * r2));
            }`)
          .replace('#include <lights_physical_fragment>', `#include <lights_physical_fragment>
            material.roughness = mix(mix(material.roughness, 1.0, max(vHairy, beeHair * 0.8)), 0.15, beeDust);
            material.clearcoat *= 1.0 - max(vHairy, beeHair);`);
      };
      mesh.material = chitin;
      body = mesh;
    }
    parts.push(mesh);
  });
  if (body && !query.has('nofur')) {
    hairOn(body);
  }
  names = Object.keys(parts[0].morphTargetDictionary!);
  for (const n of names) now[n] = goal[n] = 0;
  root = gltf.scene;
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
  el.append(readout);
  drawn.px = 0;
  const poses = document.createElement('div');
  poses.className = 'poses';
  for (const name of Object.keys(POSES)) {
    const b = document.createElement('button');
    b.textContent = b.dataset.pose = name;
    b.onclick = () => pose(name);
    poses.append(b);
  }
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
}

// ---- the frame -------------------------------------------------------------------------------------------------------------
function resize() {
  const w = canvas.clientWidth, h = canvas.clientHeight; // the canvas is half the window beside a reference
  if (!w || !h) return; // a window not shown yet has no size, and a camera with no aspect is lost for good
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}

let last = performance.now();
function frame(t: number) {
  const dt = Math.min(0.05, (t - last) / 1000);
  last = t;
  if (parts.length) step(dt);
  controls.update();
  detail();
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
        detail();
        renderer.render(scene, camera);
      },
      set(w: Weights) {
        mark('manual');
        for (const n of names) now[n] = goal[n] = w[n] ?? 0;
        step(0);
        renderer.render(scene, camera);
      },
      names: () => names,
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
        renderer.render(scene, camera);
      },
      /** the level of detail as if a cm of bee were `px` pixels (nothing: as it is); says what is drawn */
      lod(px?: number) {
        forced = px;
        detail();
        renderer.render(scene, camera);
        return { ...drawn, wide: [wide.hair.value, wide.tuft.value] };
      },
    },
  });
}
