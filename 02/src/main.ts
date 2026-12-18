// 02 Shatter. Panes of 8 mm glass, one behind the other, and a gun.
//
// Two parts. First the cracks: each bullet grows a web from its impact (cracks.ts), drawn as the crack surfaces
// inside the glass. Then what the web has cut loose is cut into shards along those same cracks (shards.ts), a
// worker simulates their fall with rigid bodies as it is shown (sim.worker.ts) and the page draws each frame.
import { CRACKS, Pane, rng32, type Impact } from './cracks';
import { defaults, mountPanel, setValue } from './settings';
import { buildShardsSteps, limitHulls, mergeSets, type ShardSet } from './shards';
import { Renderer, lookAt, perspective } from './render';
import { Sound } from './audio';
import type { FramesMessage, SimConfig, SimRequest } from './sim.worker';

const params = new URLSearchParams(location.search);
// ?clean: no page furniture, the scene alone (screengrabs, clips)
if (params.has('clean')) document.body.classList.add('clean');

const canvas = document.querySelector<HTMLCanvasElement>('#c')!;
const hint = document.querySelector<HTMLElement>('#hint')!;
const simBar = document.querySelector<HTMLElement>('#sim')!;
const simFill = simBar.querySelector<HTMLElement>('i')!;
const simText = simBar.querySelector<HTMLElement>('span')!;
let simLabel = '';
const renderer = new Renderer(canvas);
const sound = new Sound();
// (a type-only import above: a value from the worker's file would pull Rapier into the page as well)
const CONTACT = 7, SPLIT = 5; // floats per contact, and per shard that broke again, as sim.worker.ts writes them
const worker = new Worker(new URL('./sim.worker.ts', import.meta.url), { type: 'module' });

// every number the workbench can turn (?debug): the scene at once, cracks from the next bullet, the sim from the next break
const V = defaults();
let settled = false; // the page is up: before that there is no pane to prepare anything for
function applyLook() {
  const L = renderer.look;
  for (const k of Object.keys(L) as (keyof typeof L)[]) L[k] = V[k];
  // two rooms: dark, where the glass, its dust and its glints are what is lit, or a studio with a bright wall behind
  const studio = V.studio >= 0.5;
  L.wall *= studio ? 2.4 : 0.1; L.floor *= studio ? 1.5 : 0.5;
  if (stacked) L.frost = 0; // the coloured panes are clear
  document.body.classList.toggle('studio', studio);
}
function applySettings() {
  for (const k of Object.keys(CRACKS) as (keyof typeof CRACKS)[]) CRACKS[k] = V[k];
  CRACKS.hole = V.hole / 1000;
  applyLook();
  if (settled) placeTargets();
  const again = stacked !== V.layered >= 0.5 || (!stacked && (V.panes !== layers.length || Math.abs(V.gap / 100 - gap) > 1e-6));
  if (settled && (again || layers[layers.length - 1].tempered !== V.temper >= 0.5)) reset(); // another set-up: new panes
}
const simCfg = (): SimConfig => ({ pace: V.pace, contacts: V.contacts, gravity: V.gravity, ballDensity: V.ballDensity, pushBack: V.pushBack, pushOut: V.pushOut, reach: V.reach, spin: V.spin, front: V.front, bounce: V.bounce, friction: V.friction, stuck: V.stuck, seconds: V.seconds, again: V.again });
// the painted panes in the studio's light, as it comes; ?wall is the frosted wall in its dark room
if (params.has('wall')) V.layered = V.studio = 0;
else if (params.has('layers')) V.layered = V.studio = 1;
if (params.has('debug') || params.has('settings') || location.hash === '#debug') mountPanel(V, applySettings);

// Window glass is green in its thickness: what a pane lets through seen from the front, and the colour its edges
// glow in, go by how thick it is. Plain: 8 mm of it, the whole wall.
interface Glass { T: number; x0: number; x1: number; h: number; z: number }
const glassTint = (T: number) => [0.93, 0.975, 0.955].map((c) => Math.pow(c, T / 0.008));
const glassEdge = (T: number) => [0.004, 0.04, 0.024].map((c) => c * Math.min(1.3, 0.5 + T / 0.016));
// Or eight clear panes with a painting on each (the colour is in the paint, not the glass), and none of them the
// whole wall: each has its own place along it (x0 to x1, of the wall's width), its own height (of the wall's),
// its own thickness and its own depth, `GAP` behind the one before.
// Those further back are larger, since they are seen smaller. They stand left and right of the middle by
// turns, so that the eye goes down a kind of avenue, and as seen they overlap in parts: one pane to look
// through here, three there, five in a few places, and the bare room between and over them. Nearest first.
const GAP = 0.12; // metres from one pane to the next behind it
const STACK: Glass[] = [
  { x0: 0.03, x1: 0.4, h: 0.5, z: 0, T: 0.004 },
  { x0: 0.63, x1: 0.99, h: 0.72, z: -1 * GAP, T: 0.006 },
  { x0: 0.28, x1: 0.7, h: 1.05, z: -2 * GAP, T: 0.012 },
  { x0: -0.18, x1: 0.34, h: 1.3, z: -3 * GAP, T: 0.006 },
  { x0: 0.68, x1: 1.3, h: 1.15, z: -4 * GAP, T: 0.008 },
  { x0: 0.18, x1: 0.8, h: 0.78, z: -5 * GAP, T: 0.005 },
  { x0: -0.5, x1: 0.32, h: 1.7, z: -6 * GAP, T: 0.01 },
  { x0: 0.58, x1: 1.6, h: 1.6, z: -7 * GAP, T: 0.008 },
];
let stacked = false; // the panes standing now are the painted ones

// What is painted on them: vertical bands with waving edges, some coloured, some left bare, so that a pane is
// not one plain colour. Every pane has its own undulation: fine quick ripples on the thin one in front, broad
// slow swells on the thick one, something between on the others (four kinds, taken in turn, and each pane
// its own measure of its kind). And its own family of colours, so that where bands of two panes cross what
// comes through is a third colour: paint lets through what it does not take, and what two take is gone.
// Sets of waves that never keep step make a pattern none of them has.
// One canvas, every pane's painting in its cell of the same grid as the mask; white is bare glass.
const paint = document.createElement('canvas');
const PAINTS = [
  ['#5fd4ee', '#8fc2ff', '#bfeaf7', '#5f9cf0'],
  ['#ff7fbb', '#ff8f80', '#ffc4da', '#ee62b0'],
  ['#ffe655', '#ffc866', '#fff3a0', '#c6ec78'],
  ['#b9a2ff', '#8f8cf0', '#dccfff', '#a678e8'],
  ['#6fe0b0', '#9be88a', '#c8f5dc', '#48c8a0'],
  ['#ffa060', '#ff7a66', '#ffd0a8', '#f08840'],
  ['#ff9ad0', '#e58cf0', '#ffd4ec', '#f070c0'],
  ['#7fb0ff', '#6fd0e8', '#c4dcff', '#5a8cf0'],
];
/** Per pane: how wide a band is, how far its edge swings, how long a wave is, all in metres, and how much later
 *  each edge is than the one before it (radians): with that the bands swell and pinch as they go up. */
const WAVES = [
  { w: 0.062, a: 0.011, l: 0.17, lag: 0.55 },
  { w: 0.17, a: 0.05, l: 0.62, lag: 0.3 },
  { w: 0.105, a: 0.026, l: 0.33, lag: -0.42 },
  { w: 0.135, a: 0.038, l: 0.46, lag: 0.7 },
];
function paintPanes() {
  const rand = rng32(seed ^ 0x51ed);
  const R = (a: number, b: number) => a + rand() * (b - a);
  const rows = Math.ceil(layers.length / mcols);
  const s = Math.min(1280, 4096 / Math.max(mcols, rows)) / Math.max(W, H);
  const pw = Math.round(W * s), ph = Math.round(H * s);
  paint.width = pw * mcols; paint.height = ph * rows;
  const c = paint.getContext('2d')!;
  c.fillStyle = '#fff'; c.fillRect(0, 0, paint.width, paint.height);
  for (const L of layers) {
    const cols = PAINTS[L.i % PAINTS.length], wave = WAVES[L.i % WAVES.length];
    // (a little of its own from the seed: no two walls wave alike)
    const w = wave.w * R(0.9, 1.15), a = wave.a * R(0.85, 1.2), l = wave.l * R(0.85, 1.2), p0 = R(0, 6.283);
    // a slower swell under the wave, so that it is not a ruler's sine
    const a2 = a * R(0.35, 0.6), l2 = l * R(2.1, 3.2), p2 = R(0, 6.283);
    const edge = (k: number, y: number) => k * w + a * Math.sin((y / l) * 6.283 + p0 + k * wave.lag) + a2 * Math.sin((y / l2) * 6.283 + p2 + k * 0.17);
    c.save();
    const cx = (L.i % mcols) * pw, cy = Math.floor(L.i / mcols) * ph;
    c.beginPath(); c.rect(cx, cy, pw, ph); c.clip();
    // metres, y up, as the pane has them
    const PW = L.pane.W, PH = L.pane.H;
    c.translate(cx, cy + ph); c.scale(pw / PW, -ph / PH);
    const steps = 96;
    let last = -1;
    for (let k = -2, off = R(0, w); k * w < PW + 3 * w; k++) {
      // about half the bands are coloured, never two alike side by side: three panes of them must not add up to dark
      if (rand() < 0.48) { last = -1; continue; }
      let ci = Math.floor(rand() * cols.length);
      if (ci === last) ci = (ci + 1) % cols.length;
      last = ci;
      c.fillStyle = cols[ci];
      c.beginPath();
      for (let i = 0; i <= steps; i++) { const y = (i / steps) * PH; const x = edge(k, y) - off; if (i) c.lineTo(x, y); else c.moveTo(x, y); }
      for (let i = steps; i >= 0; i--) { const y = (i / steps) * PH; c.lineTo(edge(k + 1, y) - off, y); }
      c.closePath(); c.fill();
    }
    c.restore();
  }
  renderer.setPaint(paint);
}
const Y0 = 0.03; // and stands in a channel this high
// The lens. One wall is seen from a little way off through a long lens: flat, like a target. Panes that stand
// far behind each other are seen from nearer through a wider one, from a little above, so that the far ones are
// smaller and the floor between them shows. (With `Camera sway` up they slide past each other.)
const LENS = { wall: { fov: 30, dist: 1.9, at: 0.47, pivot: 0, pitch: 0.04, sway: 1 }, deep: { fov: 46, dist: 1.2, at: 0.36, pivot: -0.9, pitch: 0.17, sway: 3 } };
let lens = LENS.wall;
let FOV = (lens.fov * Math.PI) / 180;
let DIST = lens.dist; // how far the camera stands from the nearest glass
const EYE_AT = 0.47; // the height the wall's camera looks at: the wall is sized by it

// intact: there is glass to shoot. fallen: no glass is left standing.
// Falls play on their own whatever the state: a pane can lose pieces while it is being shot.
type State = 'intact' | 'fallen';
let state: State = 'intact';
let seed = Number(params.get('seed')) || (Math.random() * 1e9) | 0;
let shots = 0;

/** One pane. They stand one behind the other, the first nearest: a bullet goes through all in its way. A pane
 *  has its own size (pane.W, pane.H) and everything about it is in its own space, x 0…W, y 0…H. */
interface Layer {
  i: number;
  x: number; y: number; // where its lower left corner stands in the world
  z: number; // where its front stands
  pane: Pane;
  standing: boolean;
  tapes: { ax: number; ay: number; bx: number; by: number; w: number; fell: boolean }[]; // strips across it, in pane space: what is under one stays up
  tempered: boolean; // it does not crack: the first hit turns all of it to dice
  maskData: Uint8ClampedArray | null; // its part of the mask as it was when pieces last left: blue is gone
}
let layers: Layer[] = [];
let W = 1.2, H = 0.8; // the size of a pane
let gap = 0.25; // between two panes
let blocks: number[][] = []; // what the panes stand in: x0, x1, z0, z1 each

/** What the worker sends back for one request: the frames of one fall, as they come. */
interface Sim {
  run: number; count: number; frames: Float32Array[]; contacts: number[]; done: boolean; total: number;
  left: number; // pieces not at rest yet, where the worker has got to
  freeAt: Float32Array; // per piece, the frame at which the larger shard it is of breaks again: from then it is on its own
  splits: number[]; // those breaks, SPLIT floats each: frame, which shard, where
  parts: Map<number, number[]>; // the pieces of each larger shard
}
/** One fall: a set of shards, the frames of its simulation as they come, and where the playback is. Several can play at once. */
interface Fall {
  sim: Sim; set: ShardSet; base: number; // id of its first shard in the renderer
  at: number; // when it starts, on the scene's clock
  started: boolean; over: boolean;
  playhead: number; lastHit: number; lastSplit: number; speed: number;
  near: [number, number, number][]; // where it was hit, for the dust
}
const sims = new Map<number, Sim>();
const falls: Fall[] = [];
let run = 0;
let slow = false;
let held = -1; // a playhead to hold, for stills
const active = () => falls.some((f) => !f.over);

function simulate(set: ShardSet, req: Pick<SimRequest, 'impacts' | 'balls' | 'standing'>): Sim {
  const parts = new Map<number, number[]>();
  set.bodies.forEach((b, i) => { if (b.parent !== undefined && b.group === undefined) { const m = parts.get(b.parent); if (m) m.push(i); else parts.set(b.parent, [i]); } });
  const sim: Sim = { run: ++run, count: set.count, frames: [], contacts: [], done: false, total: 1, left: set.count, freeAt: new Float32Array(set.count).fill(1e9), splits: [], parts };
  sims.set(sim.run, sim);
  worker.postMessage({ type: 'sim', run: sim.run, bodies: set.bodies, blocks, y0: Y0, seed, cfg: simCfg(), zs: layers.map((l) => l.z), ...req } satisfies SimRequest);
  return sim;
}
function dropSim(sim: Sim) {
  sims.delete(sim.run);
  if (!sim.done) worker.postMessage({ type: 'cancel', run: sim.run });
}

let now = 0; // seconds, the clock of the scene
let flash = 0;
let recoil = 0;
let fade = 0;
let fadeTo = 1;
let resetAt = -1;

// the mask: holes, crushed glass and what has left, every pane's one under the other
const mask = document.createElement('canvas');
const maskCtx = mask.getContext('2d', { willReadFrequently: true })!;
const mctx = maskCtx;
const maskDirty: number[][] = []; // the parts drawn on since the renderer last had them (x y w h): sent once a frame, and only they
let mw = 1, mh = 1; // one pane's part of it, in pixels
let mcols = 1; // the parts lie in a grid this many wide: with many panes, one column would be too tall a canvas

// glass dust
const DUST = Renderer.DUST;
const dPos = new Float32Array(DUST * 4);
const dVel = new Float32Array(DUST * 3);
const dLife = new Float32Array(DUST);
const dWait = new Float32Array(DUST);
const dDrag = new Float32Array(DUST); // how soon the air stops it: a splinter falls, powder hangs
let dNext = 0;
let dUsed = 0;
// and glass ground to powder: puffs that hang in the air. x, y, z, thickness, radius, seed each
const HAZE = Renderer.HAZE;
const hBuf = new Float32Array(HAZE * 6);
const hVel = new Float32Array(HAZE * 3);
const hAge = new Float32Array(HAZE), hLife = new Float32Array(HAZE), hSize = new Float32Array(HAZE), hWait = new Float32Array(HAZE);
let hNext = 0;
let hUsed = 0;

function newPane() {
  const aspect = innerWidth / innerHeight;
  stacked = V.layered >= 0.5;
  lens = stacked ? LENS.deep : LENS.wall;
  FOV = (lens.fov * Math.PI) / 180; DIST = lens.dist;
  // a wall of glass: wider than the view at the distance the camera stands, and taller than its top
  const tan = Math.tan(FOV / 2);
  W = Math.min(2.6, 2 * DIST * tan * aspect * 1.1);
  H = (EYE_AT + DIST * tan) * 1.06 - Y0;
  seed = (seed * 1664525 + 1013904223) >>> 0;
  gap = V.gap / 100;
  const glass: Glass[] = stacked ? STACK : Array.from({ length: Math.round(V.panes) }, (_, i) => ({ T: 0.008, x0: 0, x1: 1, h: 1, z: -i * gap }));
  layers = glass.map((g, i) => ({ i, x: (g.x0 - 0.5) * W, y: Y0, z: g.z, pane: new Pane((g.x1 - g.x0) * W, g.h * H, g.T, (seed + i * 7919) >>> 0), standing: true, tapes: [], tempered: i === glass.length - 1 && V.temper >= 0.5, maskData: null }));
  // what they stand in: a channel each, or, when two stand close, one plinth under them all (in the slot
  // between two channels glass would wedge and never lie still)
  blocks = layers.some((l, i) => i > 0 && layers[i - 1].z - l.z < 0.1)
    ? [[Math.min(...layers.map((l) => l.x)) - 0.03, Math.max(...layers.map((l) => l.x + l.pane.W)) + 0.03, Math.min(...layers.map((l) => l.z)) - 0.03, 0.022]]
    : layers.map((l) => [l.x - 0.03, l.x + l.pane.W + 0.03, l.z - 0.026, l.z + 0.018]);
  renderer.tints.fill(1); renderer.edges.fill(0);
  glass.forEach((g, i) => { renderer.tints.set(glassTint(g.T), i * 3); renderer.edges.set(glassEdge(g.T), i * 3); });
  applyLook();
  shots = 0;
  state = 'intact';
  burst = false; job = null; ready = null; plan = null; pellets.length = 0; pelletHit = false;
  if (replay.on) setReplay(false);
  for (const b of [...sims.values()]) dropSim(b);
  falls.length = 0;
  mcols = layers.length > 4 ? 2 : 1;
  const mrows = Math.ceil(layers.length / mcols);
  const s = Math.min(2048, 4096 / Math.max(mcols, mrows)) / Math.max(W, H);
  mw = Math.round(W * s); mh = Math.round(H * s);
  mask.width = mw * mcols; mask.height = mh * mrows;
  mctx.globalCompositeOperation = 'source-over';
  mctx.fillStyle = '#000'; mctx.fillRect(0, 0, mask.width, mask.height);
  renderer.setPanes(layers.map((l) => ({ W: l.pane.W, H: l.pane.H, T: l.pane.T, x: l.x, y: l.y, z: l.z })), blocks, Y0, mcols);
  renderer.setMask(mask); maskDirty.length = 0;
  if (stacked) paintPanes(); else renderer.setPaint(null);
  placeTargets();
  glassBtn.classList.toggle('tempered', V.temper >= 0.5);
  stackBtn.classList.toggle('on', stacked);
  dPos.fill(0); dLife.fill(0); dUsed = 0;
  hBuf.fill(0); hLife.fill(0); hUsed = 0;
  setHint();
}

/** Three targets on the glass: side by side on a wide wall, one over the other on a tall one. */
function placeTargets() {
  const wide = W > H * 0.9;
  const r = stacked ? 0 : Math.min(V.targets / 100, wide ? W * 0.14 : 0.13); // (they must not reach each other; the painted panes have none)
  for (let i = 0; i < 3; i++) {
    const k = (i - 1) * 0.29;
    renderer.targets.set(wide ? [W * (0.5 + k), EYE_AT - Y0 + (i === 1 ? 0.08 : 0.02), r] : [W * 0.5, EYE_AT - Y0 + k * 1.05, r], i * 3);
  }
}
// classic glass, which cracks, or tempered, which goes to dice: a new pane either way
const glassBtn = document.querySelector<HTMLButtonElement>('#glass')!;
function toggleGlass() {
  V.temper = V.temper >= 0.5 ? 0 : 1;
  setValue('temper', V.temper);
  modeTag.textContent = V.temper >= 0.5 ? 'Glass: tempered' : 'Glass: classic';
  modeTag.hidden = false;
  clearTimeout(modeTimer);
  modeTimer = window.setTimeout(() => { modeTag.hidden = true; }, 1600);
  reset();
}
glassBtn.addEventListener('click', () => { sound.wake(); toggleGlass(); });
// the room: dark, or a studio. Nothing about the glass changes
function toggleLight() {
  V.studio = V.studio >= 0.5 ? 0 : 1;
  setValue('studio', V.studio);
  applyLook();
  modeTag.textContent = V.studio >= 0.5 ? 'Light: studio' : 'Light: dark';
  modeTag.hidden = false;
  clearTimeout(modeTimer);
  modeTimer = window.setTimeout(() => { modeTag.hidden = true; }, 1600);
}
document.querySelector<HTMLButtonElement>('#light')!.addEventListener('click', toggleLight);
// one wall of frosted glass, or eight clear painted panes standing free, one behind the other: new panes either way
const stackBtn = document.querySelector<HTMLButtonElement>('#stack')!;
function toggleStack() {
  V.layered = V.layered >= 0.5 ? 0 : 1;
  setValue('layered', V.layered);
  // (clear glass in a dark room is hardly there: the coloured panes come with the studio's light, L for the dark)
  if (V.layered >= 0.5 && V.studio < 0.5) { V.studio = 1; setValue('studio', 1); }
  modeTag.textContent = V.layered >= 0.5 ? 'Glass: painted panes' : 'Glass: frosted';
  modeTag.hidden = false;
  clearTimeout(modeTimer);
  modeTimer = window.setTimeout(() => { modeTag.hidden = true; }, 1600);
  reset();
}
stackBtn.addEventListener('click', () => { sound.wake(); toggleStack(); });

function setHint() {
  const touch = matchMedia('(pointer: coarse)').matches;
  hint.textContent =
    replay.on ? 'Replay'
    : taping ? (touch ? 'Tape: drag across the glass, or tap' : 'Tape: drag across the glass, or click for one straight across')
    : state === 'fallen' ? (active() ? 'Hold to slow it down' : touch ? 'Tap for a new pane' : 'Click for a new pane')
    : shots === 0 ? (touch ? 'Tap the glass to shoot' : 'Click the glass to shoot')
    : '';
}

// pane space to the pixels of that pane's part of the mask: every pane has a part of the same size, whatever
// its own, so a pixel is not as wide as it is high
const CX = (L: Layer) => (L.i % mcols) * mw, CY = (L: Layer) => Math.floor(L.i / mcols) * mh; // where its part starts
const LX = (L: Layer, x: number) => (x / L.pane.W) * mw, LY = (L: Layer, y: number) => (1 - y / L.pane.H) * mh; // within its part
const MX = (L: Layer, x: number) => CX(L) + LX(L, x);
const MY = (L: Layer, y: number) => CY(L) + LY(L, y);
/** Where the ray through a point of the page meets a pane, in that pane's own space. */
function local(L: Layer, px: number, py: number): [number, number] {
  const p = pick(px, py, L.z);
  return [p[0] - W / 2 - L.x, p[1] + Y0 - L.y];
}

/** `crush`: how wide the crushed glass is, as a hole of that radius would have it. A blunt blow crushes and
 *  leaves no hole. */
function drawMask(L: Layer, im: Impact, crush = im.r, hole = true, pane = L.pane, mctx = maskCtx, ox = CX(L), oy = CY(L)): number[] | null {
  mctx.save();
  mctx.beginPath(); mctx.rect(ox, oy, mw, mh); mctx.clip();
  // in metres, y up, as the pane has them: a hole is round on the glass, whatever shape its pixels are
  mctx.translate(ox, oy + mh); mctx.scale(mw / pane.W, -mh / pane.H);
  mctx.globalCompositeOperation = 'lighter';
  // crushed glass: dense by the hole, in ragged petals
  const rand = pane.rand;
  const petals = 9 + Math.floor(rand() * 6);
  for (let i = 0; i < petals; i++) {
    const a = rand() * Math.PI * 2, r = crush * (2 + rand() * rand() * 5.5);
    const g = mctx.createRadialGradient(im.x, im.y, crush * 0.8, im.x, im.y, r);
    g.addColorStop(0, 'rgba(0,255,0,0.75)'); g.addColorStop(0.45, 'rgba(0,255,0,0.3)'); g.addColorStop(1, 'rgba(0,255,0,0)');
    mctx.fillStyle = g;
    mctx.beginPath(); mctx.moveTo(im.x, im.y);
    mctx.arc(im.x, im.y, r, a, a + 0.5 + rand() * 1.2);
    mctx.closePath(); mctx.fill();
  }
  // the hole, a little inside its rim so the rim keeps a lip of glass
  if (hole) {
    mctx.fillStyle = 'rgb(255,0,0)';
    mctx.beginPath();
    im.rim.forEach((n, k) => {
      const x = im.x + (pane.nx[n] - im.x) * 0.9, y = im.y + (pane.ny[n] - im.y) * 0.9;
      if (k) mctx.lineTo(x, y); else mctx.moveTo(x, y);
    });
    mctx.closePath(); mctx.fill();
  }
  mctx.restore();
  // no more of the mask than this was drawn on: the petals reach 7.5 times the crush, the hole to its rim
  let reach = crush * 7.5;
  if (hole) for (const n of im.rim) reach = Math.max(reach, Math.hypot(pane.nx[n] - im.x, pane.ny[n] - im.y));
  const rx = (reach / pane.W) * mw + 2, ry = (reach / pane.H) * mh + 2;
  const x0 = Math.max(0, Math.floor(LX(L, im.x) - rx)), x1 = Math.min(mw, Math.ceil(LX(L, im.x) + rx));
  const y0 = Math.max(0, Math.floor(LY(L, im.y) - ry)), y1 = Math.min(mh, Math.ceil(LY(L, im.y) + ry));
  if (x1 <= x0 || y1 <= y0) return null;
  if (mctx === maskCtx) maskDirty.push([ox + x0, oy + y0, x1 - x0, y1 - y0]);
  return [x0, y0, x1 - x0, y1 - y0]; // (within the pane's part)
}

function dust(x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number, wait = 0) {
  const i = dNext; dNext = (dNext + 1) % DUST; dUsed = Math.max(dUsed, i + 1);
  dPos[i * 4] = x; dPos[i * 4 + 1] = y; dPos[i * 4 + 2] = z; dPos[i * 4 + 3] = 0;
  dVel[i * 3] = vx; dVel[i * 3 + 1] = vy; dVel[i * 3 + 2] = vz;
  dLife[i] = life; dWait[i] = wait;
  const r = Math.random();
  dDrag[i] = 1.4 + 9 * r * r;
}
/** A puff of powder: thrown, stopped by the air within a few tenths of a second, then it hangs, spreads and thins. */
function haze(x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number, size: number, wait = 0) {
  const i = hNext; hNext = (hNext + 1) % HAZE; hUsed = Math.max(hUsed, i + 1);
  hBuf[i * 6] = x; hBuf[i * 6 + 1] = y; hBuf[i * 6 + 2] = z; hBuf[i * 6 + 3] = 0; hBuf[i * 6 + 4] = size; hBuf[i * 6 + 5] = Math.random();
  hVel[i * 3] = vx; hVel[i * 3 + 1] = vy; hVel[i * 3 + 2] = vz;
  hAge[i] = 0; hLife[i] = life; hSize[i] = size; hWait[i] = wait;
}
function stepHaze(dt: number) {
  const k = Math.max(0, 1 - 4.5 * dt);
  for (let i = 0; i < hUsed; i++) {
    const p = i * 6, v = i * 3;
    if (hAge[i] >= hLife[i]) { hBuf[p + 3] = 0; continue; }
    if (hWait[i] > 0) { hWait[i] -= dt; continue; }
    const age = (hAge[i] += dt), s = hBuf[p + 5] * 40;
    hVel[v] *= k; hVel[v + 1] *= k; hVel[v + 2] *= k;
    // once it has stopped it only wanders, and sinks a little
    hBuf[p] += (hVel[v] + Math.sin(age * 0.6 + s) * 0.018) * dt;
    hBuf[p + 1] = Math.max(0.02, hBuf[p + 1] + (hVel[v + 1] + Math.sin(age * 0.45 + s * 1.7) * 0.012 - 0.012) * dt);
    hBuf[p + 2] += (hVel[v + 2] + Math.cos(age * 0.5 + s * 0.6) * 0.018) * dt;
    const r = hSize[i] * (1 + 2.6 * (1 - Math.exp(-age * 1.3))) + 0.025 * age;
    hBuf[p + 4] = r;
    // as it spreads there is less of it in any one place
    const t = Math.min(1, age / hLife[i]);
    hBuf[p + 3] = Math.min(1, age / 0.05) * Math.pow(1 - t, 1.4) * 0.6 * Math.pow(hSize[i] / r, 0.5);
  }
}
const gauss = () => (Math.random() + Math.random() + Math.random() + Math.random() - 2) * 1.73;

function stepDust(dt: number) {
  for (let i = 0; i < dUsed; i++) {
    if (dLife[i] <= 0) { dPos[i * 4 + 3] = 0; continue; }
    if (dWait[i] > 0) { dWait[i] -= dt; continue; }
    const p = i * 4, v = i * 3;
    dLife[i] -= dt * (dPos[p + 1] <= 0.003 ? 0.1 : 1); // what lies on the floor glitters there a good while
    const drag = Math.max(0, 1 - dDrag[i] * dt);
    dVel[v] *= drag; dVel[v + 1] = dVel[v + 1] * drag - 6.5 * dt; dVel[v + 2] *= drag;
    dPos[p] += dVel[v] * dt; dPos[p + 1] += dVel[v + 1] * dt; dPos[p + 2] += dVel[v + 2] * dt;
    if (dPos[p + 1] < 0.003) { dPos[p + 1] = 0.003; dVel[v] = dVel[v + 1] = dVel[v + 2] = 0; }
    dPos[p + 3] = Math.min(1, dLife[i] * 1.5);
  }
}

/** Is there glass of this pane at x, y? Not in a bullet hole, not where pieces left. */
function glassAt(L: Layer, x: number, y: number) {
  return L.standing && x >= 0 && y >= 0 && x <= L.pane.W && y <= L.pane.H && !L.pane.inHole(x, y) && !goneAt(L, x, y);
}

// What is in the hand. A bullet goes through every pane in its way. A load of shot is eight small pellets
// spread over a hand's width, each through every pane. A sledge is one blunt blow: a star of long cracks and no
// hole, and it stops at the first pane it meets, so panes one behind the other go one at a time.
type Tool = 'bullet' | 'shot' | 'sledge';
const TOOLS: Tool[] = ['bullet', 'shot', 'sledge'];
let tool: Tool = 'bullet';

/** One blow to the panes, along the ray through a point of the page and (dx, dy) metres aside on the glass.
 *  `energy` is how far its cracks run, `share` how much of a bullet's dust it gives. Blunt, it leaves no hole
 *  and goes no further than the first pane it meets. */
function strike(px: number, py: number, dx: number, dy: number, energy: number, share: number, blunt: boolean): boolean {
  let hit = false;
  for (const L of layers) {
    const p = local(L, px, py), x = p[0] + dx, y = p[1] + dy;
    if (!glassAt(L, x, y)) continue; // through a hole, or wide
    const at = now + L.i * 0.012;
    if (L.tempered) {
      // tempered: all of it goes to dice at the first hit; after that a bullet only takes a die with it
      if (!L.pane.diced) {
        const res = L.pane.dice(x, y, at, V.dice / 100);
        renderer.addCracks(L.i, L.pane, res.segs);
        drawMask(L, res.impact);
        sound.give(0.01, 0.3);
      } else {
        const im = L.pane.punch(x, y, at);
        if (im) drawMask(L, im);
      }
    } else {
      const res = L.pane.shoot(x, y, at, energy, blunt);
      renderer.addCracks(L.i, L.pane, res.segs);
      if (blunt) { res.impact.r = 0; drawMask(L, res.impact, 0.016, false); } else drawMask(L, res.impact);
      for (const t of res.ticks) sound.tick(t - now);
    }
    hit = true;
    job = null; ready = null; plan = null; // (worked out on copies of the panes as they were)
    puff(L, x, y, share);
    if (blunt) break;
  }
  return hit;
}
/** What a blow throws off a pane: splinters, and powder. */
function puff(L: Layer, x: number, y: number, share: number) {
  const wx = x + L.x, wy = y + L.y;
  for (let i = 0; i < (420 * V.dust * share) / layers.length; i++) {
    const back = Math.random() < 0.72;
    const sp = back ? 1.5 + Math.random() * Math.random() * 11 : 0.5 + Math.random() * 3.5;
    const cone = back ? 0.32 : 0.6;
    dust(wx + gauss() * 0.004, wy + gauss() * 0.004, L.z + (back ? -L.pane.T : 0), gauss() * sp * cone, gauss() * sp * cone + 0.3, back ? -sp : sp, 0.7 + Math.random() * 2.2);
  }
  // and the powder: a plume out the back along the bullet's way, a smaller one towards the gun
  for (let i = 0; i < (16 * V.dust * share) / layers.length; i++) {
    const back = i % 4 > 0;
    const sp = back ? 1 + Math.random() * 9 : 0.4 + Math.random() * 2.2;
    haze(wx, wy, L.z + (back ? -L.pane.T : 0), gauss() * sp * 0.13, gauss() * sp * 0.13 + 0.05, back ? -sp : sp, 3.5 + Math.random() * 4, 0.018 + Math.random() * 0.03, Math.random() * 0.03);
  }
}

/** The tool in hand, at a point of the page. What it cuts loose is blown out: in the next frame, so that the
 *  holes and their cracks are seen first. */
let burst = false;
function shoot(px: number, py: number) {
  if (state !== 'intact') return;
  const p = plan;
  if (p && p.laid && !p.off && p.tool === tool && Math.hypot(px - p.px, py - p.py) <= 3) { fire(p); return; }
  voidPlan();
  let hit = false;
  if (tool === 'sledge') {
    sound.blow();
    flash = 0.2; recoil = 2.2;
    hit = strike(px, py, 0, 0, 2.2, 1.6, true);
  } else if (tool === 'shot') {
    sound.shot();
    flash = 1; recoil = 1.5;
    // the pellets arrive one to a frame (see `pellet`): seven webs in every pane at once would hold the page up
    for (let i = 0; i < 7; i++) pellets.push([px, py, gauss() * 0.045, gauss() * 0.045]);
    return;
  } else {
    sound.shot();
    flash = 1; recoil = 1;
    hit = strike(px, py, 0, 0, 0.75 + Math.random() * 0.6, 1, false);
  }
  if (!hit) return;
  shots++;
  setHint();
  burst = true;
}
// ---------------------------------------------------------------- the shot before it is fired
// A mouse that has stood still for `AIM_MS` is taking aim. The bullet that would go from there is
// worked out then: its cracks on copies of the panes, and what they cut loose. A click at that place has only
// to show it, and the glass gives in the frame of the shot and not a tenth of a second after. A finger gives
// no such warning, and a load of shot is seven dice thrown over seven frames: those are worked out as before.
interface Hit { L: Layer; pane: Pane; x: number; y: number; res: ReturnType<Pane['shoot']>; patch: { x: number; y: number; w: number; h: number; data: Uint8ClampedArray } | null }
interface Plan { px: number; py: number; tool: Tool; at: number; aims: [number, number][]; hits: Hit[]; laid: boolean; off: boolean }
let plan: Plan | null = null; // while there is one, `job` and `ready` are its own
const AIM_MS = 40; // (milliseconds)
const rest = { x: -1, y: -1, since: 0, on: false, stale: 0 };
function voidPlan() {
  if (plan) { plan = null; job = null; ready = null; }
}
/** The blow on copies of the panes, then what it cuts loose (`loosenSteps`). Nothing of it is seen. */
function* planSteps(p: Plan): Generator<void, Loose | null> {
  const blunt = p.tool === 'sledge';
  const energy = blunt ? 2.2 : 0.75 + Math.random() * 0.6;
  for (const L of layers) {
    const [x, y] = p.aims[L.i];
    if (!glassAt(L, x, y)) continue;
    if (L.tempered) { p.off = true; break; } // (dice: quick enough at the click)
    const pane = L.pane.clone();
    const res = pane.shoot(x, y, p.at + L.i * 0.012, energy, blunt);
    yield;
    // its hole and crushed glass, on that pane's part of the mask as it is now: kept as a patch of it
    if (aside.width !== mw || aside.height !== mh) { aside.width = mw; aside.height = mh; }
    actx.globalCompositeOperation = 'copy';
    actx.drawImage(mask, CX(L), CY(L), mw, mh, 0, 0, mw, mh);
    if (blunt) res.impact.r = 0;
    const r = blunt ? drawMask(L, res.impact, 0.016, false, pane, actx, 0, 0) : drawMask(L, res.impact, res.impact.r, true, pane, actx, 0, 0);
    p.hits.push({ L, pane, x, y, res, patch: r && { x: r[0], y: r[1], w: r[2], h: r[3], data: actx.getImageData(r[0], r[1], r[2], r[3]).data } });
    yield;
    if (blunt) break;
  }
  p.laid = true;
  if (p.off || !p.hits.length) return null;
  return yield* loosenSteps(new Map(p.hits.map((h) => [h.L, h])));
}
/** The click: what was worked out is put where it belongs. If what it cuts loose is ready it goes in this
 *  frame; if not, as soon as it is. */
function fire(p: Plan) {
  plan = null;
  rest.stale = 0;
  const blunt = p.tool === 'sledge';
  if (blunt) { sound.blow(); flash = 0.2; recoil = 2.2; } else { sound.shot(); flash = 1; recoil = 1; }
  if (!p.hits.length) return; // (wide, or through a hole)
  const late = now - p.at; // the cracks start to run now, not when they were worked out
  for (const h of p.hits) {
    const L = h.L;
    L.pane = h.pane;
    h.res.impact.time += late;
    for (const s of h.res.segs) { s.ta += late; s.tb += late; }
    renderer.addCracks(L.i, L.pane, h.res.segs);
    if (h.patch) {
      const q = h.patch;
      mctx.putImageData(new ImageData(q.data as Uint8ClampedArray<ArrayBuffer>, q.w, q.h), CX(L) + q.x, CY(L) + q.y);
      renderer.setMaskPart(CX(L) + q.x, CY(L) + q.y, q.w, q.h, q.data);
    }
    for (const t of h.res.ticks) sound.tick(t + late - now);
    puff(L, h.x, h.y, blunt ? 1.6 : 1);
  }
  shots++;
  setHint();
}
/** Once a frame: is the mouse taking aim, and is what was worked out for it still where the mouse points?
 *  With `Camera sway` up the camera moves, and the ray through a point of the page with it. When a hole would be four pixels from
 *  the pointer it is worked out again, four times at most: a mouse that rests longer than that is not about
 *  to shoot. */
function aim() {
  if (plan) {
    let ok = true;
    for (const L of plan.laid ? plan.hits.map((q) => q.L) : layers) {
      const a = plan.aims[L.i], b = local(L, plan.px, plan.py);
      const pixel = (2 * Math.tan(FOV / 2) * Math.abs(cam.eye[2] - L.z)) / h; // metres, on that pane
      if (Math.hypot(a[0] - b[0], a[1] - b[1]) > 4 * pixel) ok = false;
    }
    if (ok) return;
    voidPlan();
    rest.stale++;
  }
  if (!rest.on || down || taping || replay.on || state !== 'intact' || tool === 'shot' || job || ready || burst || pellets.length || rest.stale >= 4) return;
  if (performance.now() - rest.since < AIM_MS) return;
  plan = { px: rest.x, py: rest.y, tool, at: now, aims: layers.map((L) => local(L, rest.x, rest.y)), hits: [], laid: false, off: false };
  job = planSteps(plan);
  pump();
}

/** The next pellet of a load of shot: a smaller hole and shorter cracks than a bullet's, and many of them, so
 *  the webs run into each other. After the last, what they cut loose goes. */
const pellets: number[][] = [];
let pelletHit = false;
function pellet() {
  const [px, py, dx, dy] = pellets.shift()!;
  if (state === 'intact') {
    const hole = CRACKS.hole;
    CRACKS.hole = hole * 0.55;
    pelletHit = strike(px, py, dx, dy, 0.3 + Math.random() * 0.3, 0.3, false) || pelletHit;
    CRACKS.hole = hole;
  }
  if (pellets.length) return;
  if (pelletHit) { shots++; setHint(); burst = true; }
  pelletHit = false;
}
function setTool(t: Tool) {
  if (t !== tool) voidPlan();
  tool = t;
  toolBtn.dataset.tool = t;
  modeTag.textContent = t === 'bullet' ? 'Tool: bullet' : t === 'shot' ? 'Tool: shot' : 'Tool: sledge';
  modeTag.hidden = false;
  clearTimeout(modeTimer);
  modeTimer = window.setTimeout(() => { modeTag.hidden = true; }, 1600);
}

// what has left a pane in an earlier fall, read off its part of the mask (blue)
function goneAt(L: Layer, x: number, y: number) {
  if (!L.maskData) return false;
  const px = Math.floor(LX(L, x)), py = Math.floor(LY(L, y));
  if (px < 0 || py < 0 || px >= mw || py >= mh) return true;
  return L.maskData[(py * mw + px) * 4 + 2] > 127;
}
/** Is this face of a pane's crack graph one that already fell? Asked just inside a few of its edges. */
function loopGone(L: Layer, loop: number[], p: Pane = L.pane) {
  if (!L.maskData) return false;
  const n = loop.length, step = Math.max(1, Math.floor(n / 7));
  let yes = 0, all = 0;
  for (let i = 0; i < n; i += step) {
    const a = loop[i], b = loop[(i + 1) % n];
    const ax = p.nx[a], ay = p.ny[a], bx = p.nx[b], by = p.ny[b];
    const l = Math.hypot(bx - ax, by - ay);
    if (l < 1e-5) continue;
    // the inside of a counter-clockwise loop is on the left
    if (goneAt(L, (ax + bx) / 2 - ((by - ay) / l) * 0.0015, (ay + by) / 2 + ((bx - ax) / l) * 0.0015)) yes++;
    all++;
  }
  return all > 0 && yes * 2 > all;
}

/** Which strip of tape is this face under, if any? Under one it is held: with the pane, or with the strip. */
function taped(L: Layer, loop: number[], p: Pane = L.pane) {
  if (!L.tapes.length) return -1;
  let cx = 0, cy = 0;
  for (const n of loop) { cx += p.nx[n]; cy += p.ny[n]; }
  cx /= loop.length; cy /= loop.length;
  for (let k = 0; k < L.tapes.length; k++) {
    const t = L.tapes[k];
    if (t.fell) continue;
    const dx = t.bx - t.ax, dy = t.by - t.ay;
    if (Math.abs((cx - t.ax) * dy - (cy - t.ay) * dx) / Math.hypot(dx, dy) < t.w / 2) return k;
  }
  return -1;
}
/** The four corners of a strip, in the world and in pane space: its line, cut to the pane. */
function tapeQuad(L: Layer, t: Layer['tapes'][number]) {
  const dx = t.bx - t.ax, dy = t.by - t.ay, l = Math.hypot(dx, dy), ux = dx / l, uy = dy / l;
  let t0 = -1e9, t1 = 1e9;
  if (Math.abs(ux) > 1e-6) { const a = (0 - t.ax) / ux, b = (L.pane.W - t.ax) / ux; t0 = Math.max(t0, Math.min(a, b)); t1 = Math.min(t1, Math.max(a, b)); }
  if (Math.abs(uy) > 1e-6) { const a = (0 - t.ay) / uy, b = (L.pane.H - t.ay) / uy; t0 = Math.max(t0, Math.min(a, b)); t1 = Math.min(t1, Math.max(a, b)); }
  if (t1 <= t0) return null;
  const nx = (-uy * t.w) / 2, ny = (ux * t.w) / 2;
  const q: number[] = [], uv: number[] = [];
  for (const [k, s] of [[t0, -1], [t1, -1], [t1, 1], [t0, 1]]) {
    const x = t.ax + ux * k + nx * s, y = t.ay + uy * k + ny * s;
    q.push(x + L.x, y + L.y, L.z + 0.0008); uv.push(x, y);
  }
  return { q, uv };
}
function showTapes() {
  const strips: { q: number[]; uv: number[] }[] = [];
  for (const L of layers) for (const t of L.tapes) { const s = t.fell ? null : tapeQuad(L, t); if (s) strips.push(s); }
  renderer.setTapes(strips);
}
/** The strips that go down in a fall: from now on each rides one of its shards. */
function dropTapes(set: ShardSet, base: number) {
  for (const g of set.groups) {
    const L = layers[Math.floor(g.group / 100)], t = L?.tapes[g.group % 100];
    if (!t || t.fell) continue;
    const s = tapeQuad(L, t);
    t.fell = true;
    if (s) renderer.addFallenTape(s.q.map((v, i) => v - g.c[i % 3]), s.uv, base + g.id);
  }
  showTapes();
}
/** A strip of tape straight across every pane that stands, along the line through two points of the glass. */
function layTape(ax: number, ay: number, bx: number, by: number) {
  if (state !== 'intact' || Math.hypot(bx - ax, by - ay) < 1e-4) return;
  voidPlan(); // (what the tape holds is not what was worked out)
  // (the line is given along the wall: each pane keeps it in its own space)
  for (const L of layers) if (L.standing && L.tapes.length < 99) { const ox = W / 2 + L.x, oy = L.y - Y0; L.tapes.push({ ax: ax - ox, ay: ay - oy, bx: bx - ox, by: by - oy, w: V.tape / 100, fell: false }); }
  showTapes();
  sound.tick(0);
}

/** What the cracks have cut loose, worked out on copies of the panes: the pieces, cut smaller, and where the
 *  blows were. Nothing of it is seen until the shock makes the copies the panes. */
interface Cut { cell: Uint8ClampedArray; x: number; y: number; w: number; h: number; part: Uint8ClampedArray }
interface Loose { parts: { L: Layer; pane: Pane; set: ShardSet; cut?: Cut; cracks?: number[] }[]; set: ShardSet; impacts: [number, number, number][] }
/** It is a tenth of a second of work for one pane and two for three, so it comes in steps: after a bullet a few
 *  milliseconds of it at a time, with the page's turn in between (`pump`), and the picture never stops for it. */
function* loosenSteps(over?: Map<Layer, Hit>): Generator<void, Loose | null> {
  if (state !== 'intact') return null;
  const paneOf = (l: Layer) => over?.get(l)?.pane ?? l.pane; // (a plan's panes are not the panes yet)
  const parts: Loose['parts'] = [];
  const impacts: [number, number, number][] = [];
  const never = 1e9; // the new cuts are inside pieces that leave: they are only ever seen as shard edges
  for (const L of layers) {
    const src = paneOf(L);
    if (!L.standing || !src.impacts.length) continue;
    const copy = src.clone();
    yield;
    const gone = (loop: number[]) => loopGone(L, loop, copy);
    const held = (loop: number[]) => taped(L, loop, copy);
    const fixed = (loop: number[]) => gone(loop) || held(loop) >= 0;
    let parentOf: ((x: number, y: number) => number) | undefined;
    if (!L.tempered) { // (dice are small enough as they are)
      yield* copy.finishSteps(never, V.shardArea / 1e4, 0, true, fixed);
      if (V.again > 0) {
        // a second and finer cut inside the first: what each shard will break into where it lands hard.
        // Which shard a piece is of is asked of the first cut's outlines, the smallest that holds it
        const polys = copy.faces().filter((loop) => !fixed(loop)).map((loop) => {
          const p = loop.flatMap((u) => [copy.nx[u], copy.ny[u]]);
          let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
          for (let i = 0; i < p.length; i += 2) { x0 = Math.min(x0, p[i]); x1 = Math.max(x1, p[i]); y0 = Math.min(y0, p[i + 1]); y1 = Math.max(y1, p[i + 1]); }
          return { a: copy.area(loop), p, x0, y0, x1, y1 };
        }).sort((u, v) => u.a - v.a);
        polys.pop(); // (the largest is the pane that stays)
        // what a simulation costs goes by how many pieces there are, far more than by anything else: with a lot
        // of glass loose the pieces are larger, so that there are never more than the worker keeps up with
        let loose = 0;
        for (const q of polys) loose += q.a;
        const budget = V.most / Math.max(1, layers.filter((l) => l.standing && !l.tempered && paneOf(l).impacts.length).length); // (shared by the panes that were hit)
        yield;
        yield* copy.finishSteps(never, Math.max(V.pieces / 1e4, (2 * loose) / Math.max(1, budget - polys.length)), 0, true, fixed);
        parentOf = (x, y) => {
          for (let k = 0; k < polys.length; k++) {
            const q = polys[k], p = q.p;
            if (x < q.x0 || x > q.x1 || y < q.y0 || y > q.y1) continue;
            let inside = false;
            for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) if ((p[i + 1] > y) !== (p[j + 1] > y) && x < ((p[j] - p[i]) * (y - p[i + 1])) / (p[j + 1] - p[i + 1]) + p[i]) inside = !inside;
            if (inside) return k;
          }
          return -1;
        };
      }
    }
    yield;
    const set = yield* buildShardsSteps(copy, L.x, L.y, true, gone, L.i, L.z, L.tempered, held, L.i * 100, parentOf);
    yield;
    if (!set.count) continue;
    // and the pane that stays, as it will be: its part of the mask with the pieces cut out, and its cracks
    // without the ones between two pieces that leave. (A pane with nothing left has neither to keep)
    let cut: Cut | undefined, cracks: number[] | undefined;
    if (set.kept) {
      cut = cutCell(L, set, over?.get(L)?.patch);
      yield;
      cracks = renderer.buildCracks(L.i, copy, lostCracks(L, copy, cut.cell));
      yield;
    }
    parts.push({ L, pane: copy, set, cut, cracks });
    for (const im of src.impacts) impacts.push([im.x + L.x, im.y + L.y, L.z]);
  }
  if (!parts.length) return null;
  const set = mergeSets(parts.map((p) => p.set));
  limitHulls(set, V.hulls);
  yield;
  renderer.stageShards(set); // (sent now, drawn from the shock on)
  yield;
  return { parts, set, impacts };
}
/** All of it at once, for a swipe or space. */
function loosen(): Loose | null {
  const steps = loosenSteps();
  let r = steps.next();
  while (!r.done) r = steps.next();
  return r.value;
}
let job: Generator<void, Loose | null> | null = null; // what the last bullet cut loose, being worked out
let ready: Loose | null = null; // worked out, and going at the start of the next frame
/** A few milliseconds of the job, and then the page gets its turn before the next few: by the clock and not by
 *  the frame, so the glass gives as soon as the work is done, however fast the picture is drawn. What comes
 *  of it goes at the start of a frame, which then has all of its time for it. */
const turn = new MessageChannel();
let pumping = false;
function pump() {
  if (pumping || !job) return;
  pumping = true;
  turn.port2.postMessage(0);
}
turn.port1.onmessage = () => {
  pumping = false;
  if (!job) return;
  const t0 = performance.now();
  let r = job.next();
  while (!r.done && performance.now() - t0 < 5) r = job.next();
  if (r.done) { job = null; ready = r.value; } else pump();
};

/** The shock. Only what is already broken goes: the pieces the cracks have cut out of the panes are cut smaller
 *  and blown out the back, as if a ball nobody sees went through every bullet hole at the same instant. The
 *  glass around them, cracked or not, stays standing. Every bullet sets one off; a swipe or space, another. */
function shock(r: Loose | null = loosen()): boolean {
  if (!r) return false; // nothing is broken
  job = null; ready = null; plan = null;
  sound.smash(0);
  const base = renderer.addShards(r.set);
  renderer.shards = true;
  dropTapes(r.set, base);
  for (const part of r.parts) {
    // the copy, with its pieces cut, is the pane from here on
    part.L.pane = part.pane;
    if (part.cut && part.cracks) {
      const L = part.L, c = part.cut;
      mctx.putImageData(new ImageData(c.cell as Uint8ClampedArray<ArrayBuffer>, mw, mh), CX(L), CY(L), c.x, c.y, c.w, c.h);
      L.maskData = c.cell;
      renderer.setMaskPart(CX(L) + c.x, CY(L) + c.y, c.w, c.h, c.part);
      renderer.setCracks(L.i, part.cracks);
    }
    part.L.standing = part.set.kept;
    renderer.setStanding(part.L.i, part.set.kept);
  }
  // with glass still standing it can all be done again at once: more bullets, another shock
  state = layers.some((l) => l.standing) ? 'intact' : 'fallen';
  setReplay(false);
  const ball = V.ballSize / 100;
  const balls = r.impacts.map(([x, y, z]) => ({ p: [x, y, z + ball + 0.012], v: [(Math.random() - 0.5) * 3, (Math.random() - 0.5) * 3, -V.kick], w: [0, 0, 0], r: ball }));
  falls.push({ sim: simulate(r.set, { impacts: r.impacts, balls, standing: true }), set: r.set, base, at: now, started: false, over: false, playhead: 0, lastHit: 0, lastSplit: 0, speed: V.pace, near: r.impacts });
  trimFrames();
  setHint();
  return true;
}

/** A pane's part of the mask as it will be when the pieces have left: they are cut out of it (blue). Drawn
 *  aside and not on the mask, which is the glass as it stands until the shock. */
const aside = document.createElement('canvas');
const actx = aside.getContext('2d', { willReadFrequently: true })!;
function cutCell(L: Layer, set: ShardSet, patch?: Hit['patch']): Cut {
  if (aside.width !== mw || aside.height !== mh) { aside.width = mw; aside.height = mh; }
  actx.globalCompositeOperation = 'copy';
  actx.drawImage(mask, CX(L), CY(L), mw, mh, 0, 0, mw, mh);
  if (patch) actx.putImageData(new ImageData(patch.data as Uint8ClampedArray<ArrayBuffer>, patch.w, patch.h), patch.x, patch.y); // (a plan's hole is not on the mask yet)
  actx.globalCompositeOperation = 'lighter';
  actx.fillStyle = 'rgb(0,0,255)';
  let x0 = mw, y0 = mh, x1 = 0, y1 = 0; // no more of it changes than this
  for (const loop of set.cut) {
    actx.beginPath();
    for (let i = 0; i < loop.length; i += 2) {
      const x = LX(L, loop[i]), y = LY(L, loop[i + 1]);
      if (i) actx.lineTo(x, y); else actx.moveTo(x, y);
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    }
    actx.closePath(); actx.fill();
  }
  x0 = Math.max(0, Math.floor(x0) - 2); y0 = Math.max(0, Math.floor(y0) - 2);
  const w = Math.max(1, Math.min(mw, Math.ceil(x1) + 2) - x0), h = Math.max(1, Math.min(mh, Math.ceil(y1) + 2) - y0);
  return { cell: actx.getImageData(0, 0, mw, mh).data, x: x0, y: y0, w, h, part: actx.getImageData(x0, y0, w, h).data };
}
/** Which cracks go with the pieces. A crack stays only if there is standing glass on one side of it at least.
 *  Asked of the mask itself, a millimetre and a half to each side: that also takes the cracks that ended
 *  inside a piece that left. */
function lostCracks(L: Layer, p: Pane, img: Uint8ClampedArray) {
  const left = (x: number, y: number) => {
    const px = Math.floor(LX(L, x)), py = Math.floor(LY(L, y));
    if (px < 0 || py < 0 || px >= mw || py >= mh) return true;
    const i = (py * mw + px) * 4;
    return img[i] > 127 || img[i + 2] > 127;
  };
  return (a: number, b: number) => {
    const ax = p.nx[a], ay = p.ny[a], bx = p.nx[b], by = p.ny[b];
    const l = Math.hypot(bx - ax, by - ay) || 1;
    const ox = (-(by - ay) / l) * 0.0015, oy = ((bx - ax) / l) * 0.0015;
    for (const k of [0.5, 0.2, 0.8]) {
      const mx = ax + (bx - ax) * k, my = ay + (by - ay) * k;
      if (!left(mx + ox, my + oy) || !left(mx - ox, my - oy)) return false;
    }
    return true;
  };
}

worker.onmessage = (e: MessageEvent<FramesMessage>) => {
  const m = e.data;
  const sim = sims.get(m.run);
  if (m.type !== 'frames' || !sim) return;
  sim.frames.push(m.data);
  for (let i = 0; i < m.contacts.length; i++) sim.contacts.push(m.contacts[i]);
  for (let i = 0; i < m.splits.length; i += SPLIT) {
    for (const k of sim.parts.get(m.splits[i + 1]) ?? []) sim.freeAt[k] = m.splits[i];
    for (let k = 0; k < SPLIT; k++) sim.splits.push(m.splits[i + k]);
  }
  sim.total = m.total; sim.left = m.left;
  if (m.done) sim.done = true;
};

function startFall(f: Fall) {
  f.started = true;
  recoil = 1.6;
  flash = 0.35;
  // dust comes off every crack as the glass lets go
  const much = V.dust * Math.min(1, f.set.count / 400);
  for (let i = 0; i < 90 * much; i++) {
    // powder off the cracks, most of it where the blow was
    const b = f.set.bodies[(Math.random() * f.set.count) | 0];
    let d = Infinity;
    for (const [ix, iy] of f.near) d = Math.min(d, Math.hypot(b.c[0] - ix, b.c[1] - iy));
    const push = Math.exp(-d / 0.25);
    haze(b.c[0], b.c[1], b.c[2], gauss() * 0.35, gauss() * 0.3 + 0.1, -0.4 - Math.random() * (1 + 6 * push), 4 + Math.random() * 5, 0.03 + Math.random() * 0.05, d / 7 + Math.random() * 0.12);
  }
  for (let i = 0; i < 4600 * much; i++) {
    const b = f.set.bodies[(Math.random() * f.set.count) | 0];
    let d = Infinity;
    for (const [ix, iy] of f.near) d = Math.min(d, Math.hypot(b.c[0] - ix, b.c[1] - iy));
    dust(b.c[0] + gauss() * 0.02, b.c[1] + gauss() * 0.02, b.c[2], gauss() * 0.5, gauss() * 0.5, gauss() * 0.8 - 1.2 * Math.exp(-d / 0.25) * 4, 1 + Math.random() * 2.5, d / 7 + Math.random() * 0.1);
  }
}

/** A fall that rests needs its frames no more, but for the latest one: that is the one a replay plays. */
function trimFrames() {
  for (let i = 0; i < falls.length - 1; i++) if (falls[i].over) falls[i].sim.frames = [];
}

// ---------------------------------------------------------------- replay
// On demand: the latest fall again, slowly, seen from the side, with its contacts over time as a chart and
// the playhead on it to drag.
const SPEEDS = [0.05, 0.1, 0.2, 0.5, 1];
const replay = { on: false, t: 0, playing: true, speed: 0.2, scrub: false, next: 0, side: 0, bins: 0, drawn: -1 };
const rpBox = document.querySelector<HTMLElement>('#replay')!;
const rpTrack = document.querySelector<HTMLElement>('#rp-track')!;
const rpChart = document.querySelector<HTMLCanvasElement>('#rp-chart')!;
const rpHead = document.querySelector<HTMLElement>('#rp-head')!;
const rpPlay = document.querySelector<HTMLButtonElement>('#rp-play')!;
const rpSpeed = document.querySelector<HTMLButtonElement>('#rp-speed')!;
const rpTime = document.querySelector<HTMLElement>('#rp-time')!;
const filmBtn = document.querySelector<HTMLButtonElement>('#film')!;

/** The fall a replay shows: the latest one that has started and still has its frames. */
function replayFall(): Fall | null {
  for (let i = falls.length - 1; i >= 0; i--) if (falls[i].started && falls[i].sim.frames.length > 1) return falls[i];
  return null;
}
function setReplay(on: boolean) {
  const f = replayFall(), was = replay.on;
  if (on && !f) return;
  replay.on = on;
  filmBtn.classList.toggle('on', on);
  rpBox.hidden = !on;
  if (on) { replay.t = 0; replay.next = 0; replay.playing = true; replay.drawn = -1; rpPlay.classList.remove('paused'); }
  else if (f && was) {
    // back to where it was: at rest if it had come to rest, else on with the fall from here. (Only out of a
    // replay: a fall in the air that was never replayed is left alone)
    const frames = f.sim.frames, last = frames.length - 1;
    if (f.over) { renderer.setPose(frames[last], frames[last], 0, f.base, f.set.count, f.sim.freeAt, last); }
    else { f.playhead = replay.t; f.lastHit = contactAt(f, replay.t * 60); f.lastSplit = 0; while (f.lastSplit < f.sim.splits.length && f.sim.splits[f.lastSplit] < replay.t * 60) f.lastSplit += SPLIT; }
  }
  setHint();
}
/** Index of the first contact at or after a frame. */
function contactAt(f: Fall, frame: number) {
  const c = f.sim.contacts;
  let i = 0;
  while (i < c.length && c[i] < frame) i += CONTACT;
  return i;
}
/** The contacts of a fall as bars over time: how much glass met something, how hard. Floor light, glass on glass lighter. */
function drawChart(f: Fall) {
  const frames = f.sim.frames.length, c = f.sim.contacts;
  const dpr = Math.min(window.devicePixelRatio, 2);
  const cw = Math.max(1, Math.round(rpTrack.clientWidth * dpr)), ch = Math.max(1, Math.round(rpTrack.clientHeight * dpr));
  if (rpChart.width !== cw || rpChart.height !== ch) { rpChart.width = cw; rpChart.height = ch; }
  const g = rpChart.getContext('2d')!;
  g.clearRect(0, 0, cw, ch);
  const bw = Math.max(2, Math.round(3 * dpr)), n = Math.floor(cw / bw);
  const floor = new Float32Array(n), glass = new Float32Array(n);
  let max = 1e-6;
  for (let i = 0; i < c.length; i += CONTACT) {
    const b = Math.min(n - 1, Math.floor((c[i] / Math.max(1, frames)) * n));
    const v = c[i + 5] * Math.sqrt(c[i + 4]);
    if (c[i + 6] === 1) glass[b] += v; else floor[b] += v;
  }
  for (let b = 0; b < n; b++) max = Math.max(max, floor[b] + glass[b]);
  g.fillStyle = 'rgba(244,244,242,0.14)';
  g.fillRect(0, ch - Math.max(1, dpr), cw, Math.max(1, dpr));
  for (let b = 0; b < n; b++) {
    // (a root: one loud frame must not flatten the rest of the chart)
    const hf = Math.sqrt(floor[b] / max) * (ch - 2), hg = Math.sqrt((floor[b] + glass[b]) / max) * (ch - 2) - hf;
    g.fillStyle = 'rgba(244,244,242,0.85)';
    g.fillRect(b * bw, ch - hf, bw - Math.max(1, dpr * 0.75), hf);
    g.fillStyle = 'rgba(244,244,242,0.4)';
    g.fillRect(b * bw, ch - hf - hg, bw - Math.max(1, dpr * 0.75), hg);
  }
  replay.drawn = c.length + frames * 1e-6;
}
/** The replay drives its fall: time runs at the chosen speed, or goes where the playhead is dragged. */
function stepReplay(f: Fall, dt: number) {
  const frames = f.sim.frames, contacts = f.sim.contacts;
  const last = frames.length - 1, dur = last / 60;
  const before = replay.t;
  if (replay.playing && !replay.scrub) { replay.t += dt * replay.speed; if (replay.t > dur) { replay.t = 0; replay.next = 0; } }
  replay.t = Math.max(0, Math.min(dur, replay.t));
  const fr = replay.t * 60, i = Math.min(last, Math.floor(fr));
  const fa = frames[i], fb = frames[Math.min(last, i + 1)], k = fr - i;
  renderer.setPose(fa, fb, k, f.base, f.set.count, f.sim.freeAt, fr);
  // its sounds, as time passes them forwards; a jump is silent
  if (replay.t < before || replay.t - before > 0.2) replay.next = contactAt(f, fr);
  let played = 0;
  for (; replay.next < contacts.length && contacts[replay.next] <= i; replay.next += CONTACT) {
    if (played++ >= 12) continue;
    const c = replay.next;
    sound.clink(contacts[c + 4], contacts[c + 5], contacts[c + 6], contacts[c + 1] / (W * 0.6), Math.max(0.25, replay.speed));
  }
  if (replay.drawn !== contacts.length + frames.length * 1e-6) drawChart(f);
  rpHead.style.left = `${(replay.t / Math.max(1e-6, dur)) * 100}%`;
  rpTime.textContent = `${replay.t.toFixed(2)} s`;
}
const scrubTo = (e: PointerEvent) => {
  const f = replayFall();
  if (!f) return;
  const r = rpTrack.getBoundingClientRect();
  replay.t = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * ((f.sim.frames.length - 1) / 60);
};
rpTrack.addEventListener('pointerdown', (e) => { sound.wake(); replay.scrub = true; rpTrack.setPointerCapture(e.pointerId); scrubTo(e); });
rpTrack.addEventListener('pointermove', (e) => { if (replay.scrub) scrubTo(e); });
rpTrack.addEventListener('pointerup', () => { replay.scrub = false; });
rpTrack.addEventListener('pointercancel', () => { replay.scrub = false; });
rpPlay.addEventListener('click', () => { replay.playing = !replay.playing; rpPlay.classList.toggle('paused', !replay.playing); });
rpSpeed.addEventListener('click', () => {
  replay.speed = SPEEDS[(SPEEDS.indexOf(replay.speed) + 1) % SPEEDS.length];
  rpSpeed.textContent = `${replay.speed}×`;
});
filmBtn.addEventListener('click', () => { sound.wake(); setReplay(!replay.on); });

/** Every fall that is under way, one step on. */
function stepFalls(dt: number) {
  const shown = replay.on ? replayFall() : null;
  if (replay.on && !shown) setReplay(false);
  for (const f of falls) {
    if (f === shown) { stepReplay(f, dt); continue; }
    if (f.over) continue;
    const { frames, contacts } = f.sim;
    if (!f.started) { if (now >= f.at && frames.length > 0) startFall(f); else continue; }
    f.speed += ((slow ? V.slow : V.pace) - f.speed) * Math.min(1, dt * 10);
    f.playhead += dt * f.speed;
    if (held >= 0 && f === falls[falls.length - 1]) f.playhead = held;
    const last = frames.length - 1;
    let fr = f.playhead * 60;
    if (fr > last) { fr = last; f.playhead = last / 60; }
    const i = Math.floor(fr);
    const fa = frames[i], fb = frames[Math.min(last, i + 1)], k = fr - i;
    renderer.setPose(fa, fb, k, f.base, f.set.count, f.sim.freeAt, fr);
    // where a shard breaks again: a spray of grains off it, and now and then a little powder
    const sp = f.sim.splits;
    for (let burst = 0; f.lastSplit < sp.length && sp[f.lastSplit] <= i; f.lastSplit += SPLIT) {
      if (burst++ >= 8) continue;
      const x = sp[f.lastSplit + 2], y = sp[f.lastSplit + 3], z = sp[f.lastSplit + 4];
      for (let j = 0; j < 9 * V.dust; j++) dust(x + gauss() * 0.012, y + 0.004, z + gauss() * 0.012, gauss() * 0.9, 0.3 + Math.random() * 1.7, gauss() * 0.9, 0.5 + Math.random() * 1.6);
      if (Math.random() < 0.4) haze(x, y + 0.02, z, gauss() * 0.2, 0.1 + Math.random() * 0.3, gauss() * 0.2, 2 + Math.random() * 2.5, 0.02 + Math.random() * 0.03);
    }
    // the contacts the simulation noted, as the playhead passes them: each is a sound of its own size, strength and place
    let played = 0;
    for (; f.lastHit < contacts.length && contacts[f.lastHit] <= i; f.lastHit += CONTACT) {
      if (played++ >= 12) continue; // (a jump of the playhead: do not play a second's worth at once)
      const c = f.lastHit;
      sound.clink(contacts[c + 4], contacts[c + 5], contacts[c + 6], contacts[c + 1] / (W * 0.6), Math.max(0.25, f.speed / V.pace));
    }
    if (f.sim.done && i >= last && held < 0) { f.over = true; sims.delete(f.sim.run); trimFrames(); setHint(); }
  }
}

// ---------------------------------------------------------------- camera
let w = 0, h = 0;
let zoom = 1, zoomTo = 1;
const focus = [0, 0.4, 0];
const cam: { eye: number[]; view: Float32Array; proj: Float32Array } = { eye: [0, 0.5, 2], view: new Float32Array(16), proj: new Float32Array(16) };

function updateCamera(t: number, dt: number) {
  const aspect = w / h;
  const tan = Math.tan(FOV / 2);
  const home = [0, lens.at, 0];
  const k = 1 - 1 / zoom;
  // (it turns about a point among the panes: with panes far behind each other the near ones then go one way
  // and the far ones the other)
  const target = [home[0] + (focus[0] - home[0]) * k, home[1] + (focus[1] - home[1]) * k, lens.pivot * (1 - k)];
  const d = (DIST - target[2]) / zoom;
  // the pointer never moves the camera: only the wheel, and a slow sway of its own if it is given one
  // (`Camera sway`, none as it comes: it stands still, and a shot worked out ahead stays where the mouse points)
  const yaw = Math.sin(t * 0.21) * 0.035 * V.sway * lens.sway;
  const pitch = lens.pitch + Math.sin(t * 0.17 + 1) * 0.012 * V.sway + recoil * recoil * 0.012;
  cam.eye = [target[0] + Math.sin(yaw) * Math.cos(pitch) * d, Math.max(0.04, target[1] + Math.sin(pitch) * d), target[2] + Math.cos(yaw) * Math.cos(pitch) * d];
  // the replay is watched from the side: the panes edge on, and the room behind them where the glass goes
  replay.side += ((replay.on ? 1 : 0) - replay.side) * Math.min(1, dt * 5);
  if (replay.side > 0.001) {
    const e = replay.side * replay.side * (3 - 2 * replay.side);
    const back = layers.length ? layers[layers.length - 1].z : 0;
    const st = [0, Y0 + H * 0.42, back - 0.55];
    // far enough to see the glass land, but inside the room: on a tall screen the view is cropped instead
    const sd = Math.min(4.2, Math.max((H * 1.5) / (2 * tan), 2.9 / (2 * tan * aspect)));
    const se = [sd, Y0 + H * 0.5, st[2] + 0.25];
    for (let c = 0; c < 3; c++) { cam.eye[c] += (se[c] - cam.eye[c]) * e; target[c] += (st[c] - target[c]) * e; }
  }
  cam.view = lookAt(cam.eye, target, [recoil * 0.004, 1, 0]);
  cam.proj = perspective(FOV, aspect, 0.03, 40);
}

/** Where the ray through a point of the page meets a pane standing at z, in pane space. */
function pick(px: number, py: number, z = 0): [number, number] {
  const v = cam.view;
  const tan = Math.tan(FOV / 2);
  const nx = ((px / w) * 2 - 1) * tan * (w / h), ny = (1 - (py / h) * 2) * tan;
  const dx = v[0] * nx + v[1] * ny - v[2], dy = v[4] * nx + v[5] * ny - v[6], dz = v[8] * nx + v[9] * ny - v[10];
  const t = (z - cam.eye[2]) / dz;
  return [cam.eye[0] + dx * t + W / 2, cam.eye[1] + dy * t - Y0];
}

/** A point of the front pane, in pane space, to where it is on the page. */
function toPage(x: number, y: number): [number, number] {
  const m = cam.view, p = cam.proj;
  const wx = x - W / 2, wy = y + Y0;
  const vx = m[0] * wx + m[4] * wy + m[12], vy = m[1] * wx + m[5] * wy + m[13], vz = m[2] * wx + m[6] * wy + m[14];
  return [((p[0] * vx) / -vz * 0.5 + 0.5) * w, (0.5 - (p[5] * vy) / -vz * 0.5) * h];
}

function resize() {
  const dpr = Math.min(window.devicePixelRatio, matchMedia('(pointer: coarse)').matches ? 1.5 : 2);
  w = window.innerWidth; h = window.innerHeight;
  canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
  renderer.resize(canvas.width, canvas.height);
}

// ---------------------------------------------------------------- input
function reset() {
  if (resetAt >= 0) return;
  fadeTo = 0; resetAt = now + 0.28;
}

// which glass, which light: said in a line at the top for a moment
const modeTag = document.querySelector<HTMLElement>('#mode')!;
let modeTimer = 0;

let taping = false; // the next press on the glass lays tape
const tapeBtn = document.querySelector<HTMLButtonElement>('#tape')!;
function setTaping(on: boolean) { taping = on && state === 'intact'; tapeBtn.classList.toggle('on', taping); canvas.style.cursor = taping ? 'cell' : ''; setHint(); }
tapeBtn.addEventListener('click', () => { sound.wake(); setTaping(!taping); });
const toolBtn = document.querySelector<HTMLButtonElement>('#tool')!;
toolBtn.addEventListener('click', () => { sound.wake(); setTool(TOOLS[(TOOLS.indexOf(tool) + 1) % TOOLS.length]); });

// A press that stays put is a bullet, one that travels is another shock. While glass is falling, a press that is
// held, without moving, slows it down instead.
let down: { x: number; y: number; id: number; far: number; held: boolean; timer: number } | null = null;
canvas.addEventListener('pointerdown', (e) => {
  sound.wake();
  if (replay.on) return;
  if (state === 'fallen' && !active()) { reset(); return; }
  canvas.setPointerCapture(e.pointerId);
  const d: NonNullable<typeof down> = { x: e.clientX, y: e.clientY, id: e.pointerId, far: 0, held: false, timer: 0 };
  down = d;
  if (state === 'fallen') { d.held = true; slow = true; }
  else if (active()) d.timer = window.setTimeout(() => { if (down === d && d.far < 14 && active()) { d.held = true; slow = true; } }, 240);
});
canvas.addEventListener('pointermove', (e) => {
  if (down && down.id === e.pointerId) down.far = Math.max(down.far, Math.hypot(e.clientX - down.x, e.clientY - down.y));
});
// where the mouse is, and since when it has been there (`aim`)
canvas.addEventListener('pointermove', (e) => {
  if (e.pointerType !== 'mouse') return;
  rest.on = true;
  if (Math.hypot(e.clientX - rest.x, e.clientY - rest.y) <= 3) return;
  rest.x = e.clientX; rest.y = e.clientY; rest.since = performance.now(); rest.stale = 0;
  if (!down) voidPlan();
});
canvas.addEventListener('pointerleave', () => { rest.on = false; if (!down) voidPlan(); });
const release = (e: PointerEvent) => {
  if (!down || down.id !== e.pointerId) return;
  const d = down;
  down = null;
  clearTimeout(d.timer);
  slow = false;
  if (e.type !== 'pointerup' || state !== 'intact') return;
  const far = Math.max(d.far, Math.hypot(e.clientX - d.x, e.clientY - d.y));
  if (taping) {
    // a drag is a strip along it; a tap, one straight across at that height
    const [ax, ay] = pick(d.x, d.y);
    const [bx, by] = far < 14 ? [ax + 1, ay] : pick(e.clientX, e.clientY);
    layTape(ax, ay, bx, by);
    setTaping(false);
    return;
  }
  if (d.held && far < 40) return; // it was a hold. (A slow start to a swipe is still a swipe.)
  if (far < 14) shoot(d.x, d.y);
  else if (far > 40) shock();
};
canvas.addEventListener('pointerup', release);
canvas.addEventListener('pointercancel', release);
window.addEventListener('pointermove', (e) => {
  // (the pointer only says where a zoom will go)
  if (e.pointerType !== 'mouse' || down) return;
  if (zoom < 1.02) { const [x, y] = pick(e.clientX, e.clientY); focus[0] = x - W / 2; focus[1] = y + Y0; }
});
canvas.addEventListener('wheel', (e) => {
  e.preventDefault();
  if (zoomTo <= 1.001 && e.deltaY < 0) { const [x, y] = pick(e.clientX, e.clientY); focus[0] = Math.max(-W / 2, Math.min(W / 2, x - W / 2)); focus[1] = Math.max(0, Math.min(H + Y0, y + Y0)); }
  zoomTo = Math.max(1, Math.min(7, zoomTo * Math.exp(-e.deltaY * 0.0015)));
}, { passive: false });
window.addEventListener('keydown', (e) => {
  if (e.repeat || e.metaKey || e.ctrlKey) return;
  if (e.code === 'Space') {
    e.preventDefault();
    sound.wake();
    // space is the swipe; with nothing to break, it slows what is falling
    if (replay.on) { rpPlay.click(); return; }
    if (state === 'intact') { if (!shock() && active()) slow = true; }
    else if (state === 'fallen') { if (active()) slow = true; else reset(); }
  } else if (e.code === 'KeyR') reset();
  else if (e.code === 'KeyS') setReplay(!replay.on);
  else if (e.code === 'KeyT') setTaping(!taping);
  else if (e.code === 'KeyG') toggleGlass();
  else if (e.code === 'KeyL') toggleLight();
  else if (e.code === 'KeyK') toggleStack();
  else if (e.code === 'Digit1') setTool('bullet');
  else if (e.code === 'Digit2') setTool('shot');
  else if (e.code === 'Digit3') setTool('sledge');
  else if (e.code === 'Escape') setReplay(false);
  else if (e.code === 'KeyM') toggleSound();
});
window.addEventListener('keyup', (e) => { if (e.code === 'Space') slow = false; });

const soundBtn = document.querySelector<HTMLButtonElement>('#sound')!;
function toggleSound() {
  sound.wake();
  sound.setMuted(!sound.muted);
  soundBtn.classList.toggle('off', sound.muted);
}
soundBtn.addEventListener('click', toggleSound);
document.querySelector<HTMLButtonElement>('#again')!.addEventListener('click', () => { sound.wake(); reset(); });

// ---------------------------------------------------------------- frame
let prev = 0;
function frame(ms: number) {
  const dt = Math.min(0.05, (ms - prev) / 1000 || 0.016);
  prev = ms;
  now += dt;
  flash *= Math.exp(-dt / 0.045);
  recoil *= Math.exp(-dt / 0.09);
  zoom += (zoomTo - zoom) * Math.min(1, dt * 9);
  fade += (fadeTo - fade) * Math.min(1, dt * 12);
  if (resetAt >= 0 && now > resetAt) { resetAt = -1; newPane(); fadeTo = 1; zoomTo = 1; }

  // the bullets of the last frame: what they cut loose is worked out between the frames (`pump`), and then it
  // goes. Another bullet meanwhile, and it starts again from the panes as they are now
  if (burst) { burst = false; ready = null; job = loosenSteps(); pump(); }
  else if (ready && !plan) shock(ready); // (a plan's waits for the click)
  aim();
  if (pellets.length) pellet();
  stepFalls(dt);
  const airDt = slow && active() ? dt * (V.slow / V.pace) : dt;
  stepDust(airDt); stepHaze(airDt);
  renderer.setDust(dPos, dUsed); renderer.setHaze(hBuf, hUsed);

  // how far the sim is, while it runs
  const running = [...sims.values()].find((b) => !b.done);
  simBar.hidden = !running || replay.on;
  if (running) {
    simFill.style.transform = `scaleX(${Math.min(1, running.frames.length / running.total)})`;
    // and how many pieces have still to come to rest before it is done
    const label = `${running.left} ${running.left === 1 ? 'piece' : 'pieces'} still moving`;
    if (label !== simLabel) simText.textContent = simLabel = label;
  }

  updateCamera(now, dt);
  for (const [x, y, w, h] of maskDirty) renderer.setMaskPart(x, y, w, h, mctx.getImageData(x, y, w, h).data);
  maskDirty.length = 0;
  renderer.draw(cam.view, cam.proj, cam.eye, now, now, flash, fade, dUsed, hUsed);
  requestAnimationFrame(frame);
}

window.addEventListener('resize', resize);
newPane();
applyLook();
settled = true;
resize();
requestAnimationFrame(frame);

// for the console, and for whoever films it
Object.assign(window, {
  shatter: {
    /** a bullet through a point of the front pane, 0…1 across and up */
    shoot: (u: number, v: number) => { const p = toPage(u * W, v * H); shoot(p[0], p[1]); },
    /** the mouse at rest on that point, as if it had been for a while; and how far the shot from there is worked out */
    aim: (u: number, v: number) => { const p = toPage(u * W, v * H); voidPlan(); Object.assign(rest, { x: p[0], y: p[1], since: -1e9, on: true, stale: 0 }); },
    get planned() { return !plan ? 'none' : ready ? 'ready' : plan.laid && !job ? 'nothing' : 'working'; },
    reset,
    /** the three targets, each 0…1 across and up, and its radius in metres */
    get targets() { const t = renderer.targets; return [0, 3, 6].map((k) => [t[k] / W, t[k + 1] / H, t[k + 2]]); },
    get size() { return [W, H]; },
    shock,
    replay: (on = true) => setReplay(on),
    get replayAt() { return replay.t; }, set replayAt(t: number) { replay.t = t; replay.playing = false; },
    seek: (t: number) => { held = t; },
    get state() { return state; },
    get tool() { return tool; }, set tool(t: Tool) { setTool(t); },
    /** slow motion, as a held press gives it, but at once: for a film of a burst */
    get slow() { return slow; }, set slow(on: boolean) { slow = on; },
    get info() {
      const b = falls[falls.length - 1]?.sim;
      return { state, shots, panes: layers.map((l) => (l.standing ? l.pane.impacts.length : -1)), falls: falls.length, active: falls.filter((f) => !f.over).length, shards: b?.count, frames: b?.frames.length, simDone: b?.done, contacts: (b?.contacts.length ?? 0) / CONTACT };
    },
    /** the contacts of the latest sim, for a look: [frame, x, y, z, size, strength, kind] each */
    get contacts() {
      const c = falls[falls.length - 1]?.sim.contacts ?? [];
      const out: number[][] = [];
      for (let i = 0; i < c.length; i += CONTACT) out.push(c.slice(i, i + CONTACT));
      return out;
    },
  },
});
