import * as THREE from 'three/webgpu';
import {
  Fn, Loop, abs, attribute, mx_noise_float, asin, atan, clamp, color, cos, cross, dot, exp, float, floor, fract, frontFacing, fwidth, int, interleavedGradientNoise, length, max, min, mix, normalLocal, normalView, normalWorld, positionLocal,
  positionViewDirection, positionWorld, pow, reflect, screenCoordinate, sin, smoothstep, step as edge0, transformNormalToView, triNoise3D, uniform, uniformArray, uv, vec2, vec3, vec4, vertexIndex,
  select, normalize, cameraPosition, renderOutput, screenUV,
} from 'three/tsl';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import {
  BALL, BALL_AT, CLOTHS, DECK, DRUM, FANS, FLOOR, GRID, HALF, N, NET, PARK, ROOM_X, ROOM_Y, SIZE, STACK, STEP, SWING, SWING_AT, SWING_BAR, SWING_HALF, SWING_LENGTH, SWING_ROD, SWING_MOST, TUBE_FLOW, TUB_LOW, TUB_RIM, fanAt, fanLevel, fanPuff, headFrame, mood,
  letGo, params, positions, probe, reset, roomOf, step, swingAngle, swingHand, tubes,
} from './sim';
import { music } from './music';
import { makeBalloons } from './balloons';
import { makeHud, type Part } from './hud';

const query = new URLSearchParams(location.search);
/** A number from the query, or `otherwise` when it is not there or is not one: a NaN in a uniform is a cloth gone. */
const asked = (name: string, otherwise: number) => {
  const raw = query.get(name);
  const n = raw === null || raw.trim() === '' ? NaN : Number(raw);
  return Number.isFinite(n) ? n : otherwise;
};
// ?debug: what a phone has no console for, written at the bottom of the page: how far it got and when, the GPU it
// got, and whatever went wrong on the way. Folded to its last line, which a press unfolds; red once something went wrong
const foot = query.has('debug') ? document.body.appendChild(Object.assign(document.createElement('div'), { className: 'debug' })) : null;
const latest = foot ? foot.appendChild(Object.assign(document.createElement('button'), { type: 'button' })) : null;
const log = foot ? foot.appendChild(document.createElement('pre')) : null;
const say = (line: string) => {
  if (!log || !latest || !foot) return;
  const stamped = `${(performance.now() / 1000).toFixed(1)}s ${line}`;
  log.textContent += `${stamped}\n`;
  latest.textContent = stamped;
  if (/^(error|warn|rejected|device lost|no WebGPU)/.test(line)) foot.classList.add('bad');
};
if (log && latest && foot) {
  latest.addEventListener('click', () => { foot.classList.toggle('open'); log.scrollTop = log.scrollHeight; });
  for (const type of ['pointerdown', 'pointerup', 'click'] as const) foot.addEventListener(type, (e) => e.stopPropagation());
  say(`page, ${navigator.userAgent.replace(/^.*?\) /, '')}`);
  window.addEventListener('error', (e) => say(`error: ${e.message} (${String(e.filename).split('/').pop()}:${e.lineno})`));
  window.addEventListener('unhandledrejection', (e) => say(`rejected: ${e.reason?.message ?? e.reason}`));
  for (const level of ['error', 'warn'] as const) {
    const was = console[level];
    console[level] = (...said: unknown[]) => { say(`${level}: ${said.map(String).join(' ').slice(0, 500)}`); was.apply(console, said); };
  }
}
// ?clean: no page furniture, the scene alone (screengrabs, clips)
if (query.has('clean')) document.body.classList.add('clean');

// ?ball sews a small ball into the middle of the cloth and makes a ghost of it, ?ball=0.09 with that radius
if (query.has('ball')) params.head.value = Number(query.get('ball')) || 0.065;
const ghost = params.head.value > 0;

const canvas = document.querySelector<HTMLCanvasElement>('#c')!;

/** No WebGPU: say so on the page, and why, small under it. A phone has no console to look in. */
function without(why: string): never {
  document.body.classList.add('nogpu');
  const small = document.createElement('small');
  small.textContent = why;
  document.querySelector('.nogpu-note')!.append(small);
  throw new Error(`WebGPU is not available: ${why}`);
}
if (!('gpu' in navigator)) without(window.isSecureContext ? 'This browser has none.' : 'The page is on plain http, and a browser hands WebGPU out over https only.');

// the cloth is drawn straight from the simulation's storage buffer, read in the vertex stage
const renderer = new THREE.WebGPURenderer({ canvas, antialias: true, requiredLimits: { maxStorageBuffersInVertexStage: 1 } });
let pixels = Math.min(window.devicePixelRatio, 2); // dots of the picture to a pixel of the page: `=` has it at 1, and at 2 again
renderer.setPixelRatio(pixels);
renderer.toneMapping = THREE.NeutralToneMapping;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0b0b0d);

// no perspective, from the front, a little from the right and above: it opens on a view framed by hand (`VIEWS`)
const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 60);
// For trying it with perspective (?debug has a switch and the degrees, ?fov=35 starts with it): a second camera
// that looks the same way at the same point from as far off as shows the same of it there, so the first one, which
// the pointer turns and zooms, stays what is steered. Few degrees are far away and all but the same picture
const lens = new THREE.PerspectiveCamera(30, 1, 0.1, 200);
let degrees = THREE.MathUtils.clamp(asked('fov', 30), 2, 120);
let lensOn = query.has('fov');
/** The camera the picture is seen through. */
const seen = () => (lensOn ? lens : camera);
const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
// two fingers move the view as well as zoom it (and the right button of a mouse): zoomed in, there is more machine
// than page. What it turns about stays in the machine, though, so the picture is never lost off the page
controls.enablePan = true;
controls.minZoom = 0.6;
controls.maxZoom = 5;
// what has to be in frame is the rooms and the plinths they stand on: the tubes may run out of it
const PLINTH = 0.34; // how high a plinth is: the dials are on its front
const V3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const FRAME = PARK
  ? new THREE.Box3(V3(-HALF, ROOM_Y + FLOOR - PLINTH, -HALF), V3(ROOM_X + HALF, HALF, HALF))
  : DRUM
    ? new THREE.Box3(V3(-HALF - 0.2, -HALF, -HALF), V3(HALF, HALF + (tubes.length ? 0.5 : 0), HALF))
    : new THREE.Box3(V3(-HALF, FLOOR - PLINTH, -HALF), V3(HALF, HALF, HALF));
// The views that have been framed, as *copy camera* in ?debug gives them: ?view=1 opens on the first. The page
// opens on `START`; how much is in frame is still reckoned from the corner view it began with, which is what a
// view's zoom is a zoom of
const VIEWS: View[] = [
  { azimuth: 24, polar: 70.22, zoom: 1.209, target: [1.256, 0.03, 0.176] },
  { azimuth: 21.46, polar: 65.81, zoom: 1.15, target: [0.936, -0.122, -0.06] },
];
const START = 1;
// stacked, for a screen that stands on end, it opens on a view of its own, framed on a phone
const STACKED: View = { azimuth: 19.95, polar: 63.64, zoom: 1, target: [0.361, -1.095, -0.282] };
const OPENING = STACK ? STACKED : VIEWS[START];
FRAME.getCenter(controls.target);
camera.position.copy(controls.target).add(V3(1, 1, 1).setLength(20));
camera.lookAt(controls.target);
camera.updateMatrixWorld();
// how far the frame reaches to the sides and up and down, seen from there
let FIT_WIDE = 0;
let FIT_HIGH = 0;
for (let k = 0; k < 8; k++) {
  const corner = V3(k & 1 ? FRAME.max.x : FRAME.min.x, k & 2 ? FRAME.max.y : FRAME.min.y, k & 4 ? FRAME.max.z : FRAME.min.z).sub(controls.target);
  FIT_WIDE = Math.max(FIT_WIDE, Math.abs(corner.dot(V3(0, 0, 0).setFromMatrixColumn(camera.matrixWorld, 0))));
  FIT_HIGH = Math.max(FIT_HIGH, Math.abs(corner.dot(V3(0, 0, 0).setFromMatrixColumn(camera.matrixWorld, 1))));
}

scene.add(new THREE.HemisphereLight(0xdfe8ff, 0x16110e, 0.7));
const key = new THREE.DirectionalLight(0xfff1e0, 3.2);
key.position.set(3, 4, 2.5);
scene.add(key);
const rim = new THREE.DirectionalLight(0x9db8ff, 1.6);
rim.position.set(-3, 1, -3.5);
scene.add(rim);

// ---- the second room is a discotheque, and kept dark

const flash = uniform(0); // the stroboscope in it: 1 while it is lit
// in it the cloths dance, a little: down on the beat and up between, and a step to the side and back every two.
// Only how they are drawn: the simulation does not know
const bob = uniform(0);
const sway = uniform(0);
// how much a point is in it: 1 inside, 0 outside, with a soft edge at the lid and the walls where the cloth comes and goes
const inDisco = (p: any) => {
  const q = p.sub(vec3(ROOM_X, ROOM_Y, 0));
  return float(1).sub(smoothstep(HALF - 0.08, HALF + 0.02, max(max(abs(q.x), abs(q.z)), q.y)));
};
// The mirror ball's light: a spot for every facet, thrown out from the ball and going round with it. Seen from the
// ball the room is a grid of longitudes and latitudes, and there is a dot in the middle of every cell
const ballTurn = uniform(0);
const sparkle = Fn(([p]: [any]) => {
  const d = p.sub(vec3(BALL_AT.x, BALL_AT.y, BALL_AT.z)).toVar();
  const far = max(length(d), 1e-4).toVar();
  const g = vec2(atan(d.z, d.x).sub(ballTurn).mul(10 / (Math.PI * 2)), asin(d.y.div(far)).mul(5 / Math.PI)).toVar();
  const cell = floor(g);
  // big and soft: a pool of light with no edge to it, not a dot
  const dot_ = float(1).sub(smoothstep(0.04, 0.5, length(fract(g).sub(0.5)))).pow(1.5);
  // each facet its own tint, most of them near white
  const pick = fract(sin(dot(cell, vec2(12.9898, 78.233))).mul(43758.5453));
  const tint = cos(pick.mul(6.283).add(vec3(0, 2.094, 4.189))).mul(0.42).add(0.7);
  // not every facet throws one: the room stays dark between them
  const thrown = smoothstep(0.5, 0.56, fract(pick.mul(7.31)));
  return tint.mul(dot_).mul(thrown).mul(float(3).div(far.mul(far).mul(0.25).add(1)));
});

// ---- the cloth

// dark for the one face, light for the other
const DYES = [
  [0xb8321f, 0xe9502f], // red
  [0xc08a10, 0xf0b72e], // saffron
  [0x1f4fae, 0x4a7fe6], // cobalt
  [0xcfc9c0, 0xf3f0ea], // cream
  [0x157a6c, 0x34b09c], // teal
  [0xb23a72, 0xea6fa3], // pink
  [0x5a3aa6, 0x8b6be0], // violet
  [0x4f7d1c, 0x86b63a], // moss
];
// the border round each: cream, and on the cream one red
const TRIMS = [0xfff1dc, 0xfff1dc, 0xfff1dc, 0xe9502f, 0xfff1dc, 0xfff1dc, 0xfff1dc, 0xfff1dc];

// A face on every cloth, in the middle of it and on both sides: two eyes, a mouth, a blush. Drawn as distances, in
// metres from the middle of the cloth, so one face can be eased into the next. It smiles; on a ride it laughs, shot
// up it is startled, going round too fast it is dizzy, and left lying for three seconds it is sorry for itself.
// ?face=0 takes them off, ?face=laugh (wow, sorry, dizzy, smile) holds them all in one
const FACE = new URLSearchParams(location.search).get('face');
const FACES = !ghost && FACE !== '0';
const FRINGE = new URLSearchParams(location.search).get('fringe') !== '0';
const HELD = ({ smile: [0, 0, 0, 0], laugh: [1, 0, 0, 0], dizzy: [0, 1, 0, 0], sorry: [0, 0, 1, 0], wow: [0, 0, 0, 1] } as Record<string, number[]>)[FACE ?? ''];
const faceOn = (c: number, dye: any) => Fn(() => {
  const m = HELD ? vec4(HELD[0], HELD[1], HELD[2], HELD[3]) : (mood.element(int(c)) as any).toVarying();
  const ride = m.x;
  const dizzy = m.y;
  const sorry = smoothstep(0.75, 1, m.z);
  const startled = m.w;
  const P = uv().sub(0.5).mul(SIZE / 1.7).toVar(); // the face is drawn 1.7 times the size its numbers say
  const Q = vec2(abs(P.x), P.y).toVar(); // folded down the middle: both eyes at once
  const EX = 0.085;
  const circle = (p: any, x: number, y: any, r: number) => length(p.sub(vec2(x, y))).sub(r);
  const oval = (p: any, x: number, y: any, rx: number, ry: any) => length(p.sub(vec2(x, y)).div(vec2(rx, ry))).sub(1).mul(min(float(rx), float(ry)));
  // half a ring: the lower half is a smile, the upper a frown or a shut eye
  const arc = (p: any, x: number, y: number, r: number, w: number, upper: boolean) =>
    max(abs(length(p.sub(vec2(x, y))).sub(r)).sub(w), upper ? p.y.sub(y - 0.008) : float(y + 0.008).sub(p.y));
  // it blinks, each cloth in its own time: every two and a half seconds or so, and every other time twice. The eyes
  // close in every face that has them open
  const count = params.time.mul(0.4).add(c * 0.618);
  const beat = fract(count);
  const lid = (b: any) => smoothstep(0, 0.02, b).mul(float(1).sub(smoothstep(0.05, 0.075, b)));
  const blink = max(lid(beat), lid(beat.sub(0.11)).mul(floor(count).mod(2)));
  const open = float(1).sub(blink.mul(0.9));

  const grin = max(circle(P, 0, 0.04, 0.052), float(0.04).sub(P.y)); // an open mouth, laughing
  const smiling = min(oval(Q, EX, -0.02, 0.03, float(0.036).mul(open)), arc(P, 0, 0.03, 0.036, 0.0085, false));
  const laughing = min(arc(Q, EX, -0.002, 0.03, 0.0085, true), grin);
  const agape = min(oval(Q, EX, -0.025, 0.04, float(0.04).mul(open)), oval(P, 0, 0.078, 0.02, 0.027));
  const pouting = min(oval(Q, EX, -0.008, 0.027, float(0.027).mul(open)), arc(P, 0, 0.105, 0.034, 0.008, true));
  // dizzy: a spiral for an eye, the two going round opposite ways, and a mouth that wavers
  const from = Q.sub(vec2(EX, -0.02)).toVar();
  const out = length(from).toVar();
  const PITCH = 0.024;
  const coil = abs(fract(out.div(PITCH).sub(atan(from.y, from.x).div(Math.PI * 2)).add(params.time.mul(1.4))).sub(0.5)).mul(PITCH).sub(0.0062);
  const reeling = min(max(coil, out.sub(0.047)), max(abs(P.y.sub(0.072).sub(sin(P.x.mul(85)).mul(0.009))).sub(0.0075), abs(P.x).sub(0.06)));

  const d = mix(mix(mix(mix(smiling, laughing, ride), agape, startled), pouting, sorry), reeling, dizzy).toVar();
  const aa = fwidth(P.x).add(fwidth(P.y)).mul(0.6).add(0.0008).toVar();
  const fill = (dist: any) => float(1).sub(smoothstep(aa.negate(), aa, dist));
  const calm = float(1).sub(dizzy).mul(float(1).sub(sorry)).toVar();
  // a light rim round the ink, so a face shows on the dark side of a dark cloth too
  const shade = (mix as any)(dye, color(0xfff6ea), fill(d.sub(0.007)).mul(0.85)).toVar();
  shade.assign((mix as any)(shade, color(0xff7f9c), float(1).sub(smoothstep(-0.01, 0.006, oval(Q, 0.143, 0.036, 0.032, 0.018))).mul(0.6).mul(calm)));
  shade.assign((mix as any)(shade, color(0x1a1720), fill(d)));
  // a tongue in the laugh, a light in each eye, and a tear when it is sorry for itself
  shade.assign((mix as any)(shade, color(0xff6f8e), fill(max(circle(P, 0, 0.097, 0.034), grin.add(0.006))).mul(ride).mul(float(1).sub(startled)).mul(calm)));
  const light = min(circle(P, -EX - 0.011, -0.033, 0.011), circle(P, EX - 0.011, -0.033, 0.011));
  shade.assign((mix as any)(shade, color(0xffffff), fill(light).mul(float(1).sub(ride)).mul(float(1).sub(dizzy)).mul(float(1).sub(blink))));
  const drop = fract(params.time.mul(0.6).add(c * 0.37));
  shade.assign((mix as any)(shade, color(0x9fdcff), fill(oval(Q, EX + 0.014, drop.mul(0.05).add(0.03), 0.009, 0.015)).mul(sorry).mul(float(1).sub(dizzy)).mul(float(1).sub(drop.pow(3)))));
  return shade;
})();

// The cloth is woven: threads over and under, 64 each way, which fade out before they are too fine to draw, with
// a border round it in `trim` and a hem sewn down the middle of that
const woven = (dye: any, trim: number, print: number) => Fn(() => {
  const THREADS = 64;
  const st = uv();
  const fine = float(1).sub(smoothstep(0.12, 0.45, fwidth(st.x).add(fwidth(st.y)).mul(THREADS)));
  const weave = sin(st.x.mul(THREADS * Math.PI * 2)).mul(sin(st.y.mul(THREADS * Math.PI * 2))).mul(fine).mul(0.09).add(1);
  const inward = min(min(st.x, float(1).sub(st.x)), min(st.y, float(1).sub(st.y))).mul(SIZE).toVar();
  // a border: a band of another colour round the edge, 3 cm of it, and a pinstripe of the same just inside
  const soft = fwidth(inward).add(0.0008);
  const band = float(1).sub(smoothstep(float(0.03).sub(soft), float(0.03).add(soft), inward));
  const stripe = float(1).sub(smoothstep(float(0.0022).sub(soft), float(0.0022).add(soft), abs(inward.sub(0.041))));
  const thread = color(trim).mul(mix(float(0.86), float(1), float(frontFacing)));
  // Stitches. `run` is metres along whichever edge is nearest. The band is sewn on with a blanket stitch in the
  // cloth's own colour: a tick across it every 18 mm, and a line joining them a third of the way in. Inside the
  // pinstripe a running stitch in the border's colour, and inside that a row of small crosses
  const run = mix(st.x, st.y, edge0(min(st.x, float(1).sub(st.x)), min(st.y, float(1).sub(st.y)))).mul(SIZE).toVar();
  const line = (at: number, half: number) => float(1).sub(smoothstep(float(half).sub(soft), float(half).add(soft), abs(inward.sub(at))));
  const every = (pitch: number) => abs(fract(run.div(pitch)).sub(0.5)).mul(pitch); // metres from the middle of a gap
  const tick = float(1).sub(smoothstep(float(0.0075).sub(soft), float(0.0075).add(soft), every(0.018))).mul(band).mul(edge0(0.004, inward));
  const blanket = max(tick, line(0.011, 0.0016));
  const running = line(0.052, 0.0018).mul(smoothstep(float(0.003).sub(soft), float(0.003).add(soft), every(0.016)));
  // a cross is two short diagonals round a point 6.5 cm in, one every 24 mm
  const cell = vec2(fract(run.div(0.024)).sub(0.5).mul(0.024), inward.sub(0.065));
  const arm = (way: number) => float(1).sub(smoothstep(float(0.0013).sub(soft), float(0.0013).add(soft), abs(cell.x.add(cell.y.mul(way))).mul(0.707)));
  const crosses = max(arm(1), arm(-1)).mul(float(1).sub(smoothstep(0.0055, 0.0065, length(cell))));
  // And a print on the field inside all that, each cloth its own, in the border's colour and faint: fainter still
  // under the face. `q` is metres from the middle of the cloth, `tile` the same folded into a repeat
  const q = st.sub(0.5).mul(SIZE).toVar();
  const tile = (pitch: number, staggered = false) => {
    const shift = staggered ? fract(floor(q.y.div(pitch)).mul(0.5)).mul(pitch) : float(0);
    return vec2(fract(q.x.add(shift).div(pitch)).sub(0.5), fract(q.y.div(pitch)).sub(0.5)).mul(pitch);
  };
  const within = (d: any, r: number) => float(1).sub(smoothstep(float(r).sub(soft), float(r).add(soft), d));
  const prints = [
    () => within(length(tile(0.06, true)), 0.011), // dots
    () => within(abs(tile(0.04).x), 0.004), // stripes
    () => within(abs(tile(0.08).x), 0.02).add(within(abs(tile(0.08).y), 0.02)).mul(0.5), // gingham
    () => { const t = tile(0.06, true); return max(within(abs(t.x), 0.0022).mul(within(abs(t.y), 0.011)), within(abs(t.y), 0.0022).mul(within(abs(t.x), 0.011))); }, // plus signs
    () => within(abs(fract(q.y.add(abs(tile(0.05).x)).div(0.045)).sub(0.5)).mul(0.045), 0.0035), // chevrons
    () => within(abs(length(tile(0.075, true)).sub(0.017)), 0.0028), // rings
    () => { const t = tile(0.065, true); return within(abs(t.x).add(abs(t.y)), 0.014); }, // diamonds
    () => { const t = tile(0.09); return max(within(abs(abs(t.x).sub(0.008)), 0.0022), within(abs(abs(t.y).sub(0.008)), 0.0022)); }, // plaid
  ];
  const field = smoothstep(0.072, 0.08, inward).mul(mix(float(0.4), float(1), smoothstep(0.16, 0.3, length(q))));
  const printed = (mix as any)(dye, thread, prints[print % prints.length]().mul(field).mul(0.42));
  const edged = (mix as any)(printed, thread, max(max(band, stripe), max(running, crosses.mul(0.8))));
  return (mix as any)(edged, dye, blanket.mul(0.9)).mul(weave);
})();

// Fringes: loose threads along two of its sides, and a tuft of longer ones at each corner. A thread is one line,
// from a stitch on the edge straight out of the cloth, sagging a little. It only follows: it is not simulated
function fringeGeometry() {
  const roots: number[] = [], inner: number[] = [], along: number[] = [], tip: number[] = [], long: number[] = [], fan: number[] = [];
  const id = (x: number, y: number) => y * N + x;
  const thread = (root: number, inside: number, beside: number, length: number, splay: number) => {
    for (const end of [0, 1]) { roots.push(root); inner.push(inside); along.push(beside); tip.push(end); long.push(length); fan.push(splay); }
  };
  for (let i = 1; i < N - 1; i += 2) {
    const wild = 0.75 + 0.5 * Math.abs(Math.sin(i * 12.9898) * 43758.5453 % 1);
    thread(id(i, 0), id(i, 3), id(i + 1, 0), 0.022 * wild, Math.sin(i * 7.1) * 0.25);
    thread(id(i, N - 1), id(i, N - 4), id(i + 1, N - 1), 0.022 * wild, Math.sin(i * 5.3) * 0.25);
  }
  for (const [x, y] of [[0, 0], [N - 1, 0], [0, N - 1], [N - 1, N - 1]]) {
    const ax = x ? N - 4 : 3, ay = y ? N - 4 : 3;
    for (let k = -3; k <= 3; k++) thread(id(x, y), id(ax, ay), id(x ? N - 4 : 3, y), 0.05 - Math.abs(k) * 0.004, k * 0.2);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(roots.length * 3), 3));
  const set = (name: string, a: number[]) => g.setAttribute(name, new THREE.BufferAttribute(new Float32Array(a), 1));
  set('root', roots); set('inner', inner); set('beside', along); set('tip', tip); set('long', long); set('fan', fan);
  return g;
}
const fringes = fringeGeometry();

function clothGeometry() {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(N * N * 3), 3));
  const uvs = new Float32Array(N * N * 2);
  for (let i = 0; i < N * N; i++) uvs.set([(i % N) / (N - 1), Math.floor(i / N) / (N - 1)], i * 2);
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  const index: number[] = [];
  for (let y = 0; y < N - 1; y++) {
    for (let x = 0; x < N - 1; x++) {
      const a = y * N + x, b = a + 1, c = a + N, d = c + 1;
      // alternate the diagonal so folds have no favourite direction
      if ((x + y) % 2) index.push(a, c, b, b, c, d);
      else index.push(a, c, d, a, d, b);
    }
  }
  geometry.setIndex(index);
  return geometry;
}
const geometry = clothGeometry();

/** Cloth c: the same grid, drawn from its own stretch of the buffer in its own dye. */
function makeCloth(c: number) {
  const [dark, light] = DYES[c % DYES.length];
  const NI = int(N);
  const vi = int(vertexIndex);
  const ix = vi.mod(NI);
  const iy = vi.div(NI);
  const at = (x: any, y: any) => positions.element(y.mul(NI).add(x).add(int(c * N * N))).xyz;
  const lo = int(0);
  const hi = int(N - 1);
  const edge = (v: any) => (clamp as any)(v, lo, hi); // the typings only know float clamps
  const du = at(edge(ix.add(1)), iy).sub(at(edge(ix.sub(1)), iy));
  const dv = at(ix, edge(iy.add(1))).sub(at(ix, edge(iy.sub(1))));

  const material = new THREE.MeshPhysicalNodeMaterial({ side: THREE.DoubleSide, roughness: 0.7, sheen: 0.35, sheenRoughness: 0.5 });
  material.sheenColor = new THREE.Color(light).lerp(new THREE.Color(0xffffff), 0.35);
  const dance = (p: any) => (PARK ? p.add(vec3(sway.mul(c % 2 ? 1 : -1), bob, 0).mul(inDisco(p))) : p);
  material.positionNode = dance(at(ix, iy));
  // the triangles wind the other way round from du × dv, so that is the back face's normal
  const side = float(1).sub(float(frontFacing).mul(2));
  material.normalNode = transformNormalToView(cross(du, dv).normalize()).toVarying().normalize().mul(side);
  if (ghost) {
    // a ghost: a white sheet, and a face on the side of the ball, in metres from the middle of the cloth
    material.sheen = 0.15;
    material.sheenColor = new THREE.Color(0xffffff);
    const at2 = uv().sub(0.5).mul(SIZE);
    const r = params.head.value;
    // the face looks out sideways, 75° down from the pole. The wrap squeezes the cloth sideways there, by sin θ / θ,
    // so everything is drawn that much wider than it should end up
    const down = 1.3;
    const wide = down / Math.sin(down);
    const face = vec2(0, r * down);
    const blob = (x: number, y: number, rx: number, ry: number) =>
      float(1).sub(smoothstep(0.8, 1, length(at2.sub(face).sub(vec2(x * wide, y)).div(vec2(rx * wide, ry)))));
    const eyes = max(blob(-r * 0.38, 0, r * 0.17, r * 0.23), blob(r * 0.38, 0, r * 0.17, r * 0.23));
    const glint = max(blob(-r * 0.43, -r * 0.08, r * 0.06, r * 0.06), blob(r * 0.33, -r * 0.08, r * 0.06, r * 0.06));
    const mouth = blob(0, r * 0.3, r * 0.08, r * 0.05);
    const ink = max(eyes.mul(float(1).sub(glint)), mouth);
    // a ghost is white, with a breath of its dye to tell it from the next one
    const tint = (white: number, dye: number) => color(new THREE.Color(white).lerp(new THREE.Color(dye), CLOTHS > 1 ? 0.22 : 0));
    material.colorNode = mix(mix(tint(0xf3f0ea, light), tint(0xcfc9c0, dark), float(frontFacing)), color(0x17151c), ink); // the ball is on the front face's side: the back is the outside
  } else {
    const dye = woven(mix(color(dark), color(light), float(frontFacing)), TRIMS[c % TRIMS.length], c);
    material.colorNode = FACES ? faceOn(c, dye) : dye;
  }

  if (PARK) {
    // in the dark room the cloth is in the dark too, and the mirror ball's dots run over it
    const dim = mix(float(1), flash.mul(1.25).add(0.32), inDisco(positionWorld)); // and in the stroboscope's flash it is lit, all of it
    material.colorNode = material.colorNode!.mul(dim);
    material.emissiveNode = sparkle(positionWorld).mul(inDisco(positionWorld)).mul(0.3);
  }

  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  if (!ghost && FRINGE) {
    const yarn = new THREE.LineBasicNodeMaterial({ color: new THREE.Color(light).lerp(new THREE.Color(0xffffff), 0.3) });
    const stitch = (name: string) => positions.element(int(attribute(name, 'float')).add(int(c * N * N))).xyz;
    yarn.positionNode = Fn(() => {
      const root = dance(stitch('root')).toVar();
      const out = stitch('root').sub(stitch('inner')).normalize();
      const side = stitch('beside').sub(stitch('root')).normalize();
      const reach = attribute('long', 'float').mul(attribute('tip', 'float'));
      return root.add(out.add(side.mul(attribute('fan', 'float'))).add(vec3(0, -0.45, 0)).mul(reach));
    })();
    if (PARK) yarn.colorNode = color(yarn.color).mul(mix(float(1), flash.mul(1.25).add(0.32), inDisco(positionWorld)));
    const threads = new THREE.LineSegments(fringes, yarn);
    threads.frustumCulled = false;
    mesh.add(threads);
  }
  return mesh;
}
for (let c = 0; c < CLOTHS; c++) scene.add(makeCloth(c));

// the balls themselves, for when the cloth lets one show: drawn where its cloth says it is
if (ghost) {
  const sphere = new THREE.SphereGeometry(1, 40, 24);
  for (let c = 0; c < CLOTHS; c++) {
    const material = new THREE.MeshStandardNodeMaterial({ color: 0xe9e5de, roughness: 0.85 });
    material.positionNode = Fn(() => {
      const NI = int(N);
      const { centre } = headFrame((x, y) => positions.element(y.mul(NI).add(x).add(int(c * N * N))).xyz);
      return centre.add(positionLocal.mul(params.head.mul(0.95)));
    })();
    const ball = new THREE.Mesh(sphere, material);
    ball.frustumCulled = false;
    scene.add(ball);
  }
}

// ---- what holds it: a glass box, and a plate with nine fans in it

const metal = new THREE.MeshStandardNodeMaterial({ color: 0x1b1c20, roughness: 0.45, metalness: 0.7 });
// white, for the walls that face this way and for the plate the fans sit in. A wall has one face only: seen from
// behind it is not there, as in a doll's house
const white = new THREE.MeshStandardNodeMaterial({ color: 0xf1efea, roughness: 0.85 });
const plastic = new THREE.MeshStandardNodeMaterial({ color: 0xf1efea, roughness: 0.6, side: THREE.DoubleSide });
const steel = new THREE.MeshStandardNodeMaterial({ color: 0xc9ccd4, roughness: 0.28, metalness: 1, side: THREE.DoubleSide });
// A grid of round dots across a flat face, `at` in metres along its two axes: 1 on a dot, 0 between them. They are
// the studs of the floor and the holes of the walls, and `lean` is which way the face slopes for them, per axis
const dots = (at: any, pitch: number, r: number, soft: number) => float(1).sub(smoothstep(r - soft, r, length(fract(at.div(pitch)).sub(0.5)).mul(pitch)));
const lean = (at: any, pitch: number, r: number, soft: number, rise: number) => {
  const e = 0.002;
  const here = dots(at, pitch, r, soft);
  return vec2(dots(at.add(vec2(e, 0)), pitch, r, soft).sub(here), dots(at.add(vec2(0, e)), pitch, r, soft).sub(here)).mul(rise / e);
};
// Wood, for the floor and for the box under it: boards 17 cm wide, each cut from somewhere else along the plank and
// a little lighter or darker than the next, the grain a sine across the board bent by a slow noise. `along` and
// `across` are metres on the face, along the boards and across them
const wood = (along: any, across: any) => Fn(() => {
  const WIDE = 0.17;
  const LONG = 1.3;
  const row = floor(across.div(WIDE));
  const run = along.add(fract(sin(row.mul(127.1)).mul(43758.5453)).mul(7.3)).toVar();
  const tone = fract(sin(row.mul(311.7).add(floor(run.div(LONG)).mul(74.7))).mul(43758.5453)).toVar();
  const bend = mx_noise_float(vec3(run.mul(1.1), across.mul(14), tone.mul(10)));
  const rings = sin(across.mul(230).add(bend.mul(10)).add(tone.mul(40))).mul(0.5).add(0.5);
  const fine = mx_noise_float(vec3(run.mul(5), across.mul(280), tone.mul(3))).mul(0.5).add(0.5);
  const oak = (mix as any)(color(0xc7955c), color(0xe6c595), rings.mul(0.65).add(fine.mul(0.35))).mul(tone.mul(0.2).add(0.9));
  // and the joints between them, a dark hairline
  const side = min(fract(across.div(WIDE)), float(1).sub(fract(across.div(WIDE)))).mul(WIDE);
  const end = min(fract(run.div(LONG)), float(1).sub(fract(run.div(LONG)))).mul(LONG);
  return oak.mul(mix(float(0.5), float(1), smoothstep(0.001, 0.005, min(side, end))));
})();
const timber = new THREE.MeshPhysicalNodeMaterial({ roughness: 0.5, clearcoat: 0.35, clearcoatRoughness: 0.3, side: THREE.DoubleSide });
timber.colorNode = wood(positionWorld.x, positionWorld.z);
// the box's sides: two boards high, running round it
const planking = new THREE.MeshPhysicalNodeMaterial({ roughness: 0.5, clearcoat: 0.35, clearcoatRoughness: 0.3, side: THREE.DoubleSide });
planking.colorNode = wood(positionWorld.x.add(positionWorld.z), positionWorld.y.sub(FLOOR - 0.004 - PLINTH));
// a wall: a board a hand thick with a hole every ten centimetres, across the face whose normal is along `axis`.
// `hole` is how big: its radius, and how wide its edge is
/** A round opening where a tube's mouth is: within the tube there, nothing of the wall is drawn. */
type Mouth = [at: THREE.Vector3, radius: number];
const opened = <M extends THREE.NodeMaterial>(wall: M, mouths: Mouth[]) => {
  // how far outside the nearest mouth's bore: each is as wide as its own tube
  if (mouths.length) wall.maskNode = mouths.reduce((far: any, [m, wide]) => min(far, length(positionWorld.sub(vec3(m.x, m.y, m.z))).sub(wide)), float(9)).greaterThan(0.004);
  return wall;
};
const board = (axis: 'x' | 'z', paint: number, bore: number, gloss: number, grain?: any, hole: [number, number] = [0.013, 0.005]) => {
  const m = new THREE.MeshPhysicalNodeMaterial({ color: paint, roughness: 0.62 - gloss * 0.3, clearcoat: gloss, clearcoatRoughness: 0.25 });
  const at = axis === 'x' ? positionWorld.zy : positionWorld.xy;
  const face = abs(normalWorld[axis]);
  const HOLE = [0.1, ...hole] as const;
  const slope = lean(at, ...HOLE, 0.006).mul(face);
  m.normalNode = transformNormalToView(normalWorld.add(axis === 'x' ? vec3(0, slope.y, slope.x) : vec3(slope.x, slope.y, 0)).normalize());
  m.colorNode = (mix as any)(grain ?? color(paint), color(bore), dots(at, ...HOLE).mul(face));
  return m;
};
/** A ventilation grid, `cols` by `rows` small holes pierced in a wall: a sheet to lay on the wall, clear but for the
 * holes, each black with the light catching the lower edge of its bore. */
function vent(cols: number, rows: number, pitch = 1 / 30, r = 0.0105) {
  const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
  const from = fract(uv().mul(vec2(cols, rows))).sub(0.5).mul(pitch); // metres from the middle of the nearest hole
  const disc = (c: any) => float(1).sub(smoothstep(float(r).sub(fwidth(c.x).mul(1.5)), r, length(c)));
  const hole = disc(from);
  m.colorNode = mix(color(0x000000), color(0xa4a6b0), float(1).sub(disc(from.sub(vec2(0, r * 0.6)))));
  m.opacityNode = hole;
  return new THREE.Mesh(new THREE.PlaneGeometry(cols * pitch, rows * pitch), m);
}
const FAN_RADIUS = 0.27;
const WELL = 0.16; // how deep a fan sits under the plate

const box = new THREE.BoxGeometry(2 * HALF, 2 * HALF, 2 * HALF);
const glass = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
glass.colorNode = color(0xbfd4ff);
glass.opacityNode = pow(float(1).sub(abs(dot(normalView, positionViewDirection))), 3).mul(0.2).add(0.012);
const line = new THREE.LineBasicNodeMaterial({ color: 0x9db4e8, transparent: true, opacity: 0.5 });
// A room is a showcase: panes of glass with a thickness to them, standing outside the room they close. A pane's two
// big faces are all but clear, at any angle; what is seen of it is its edge, the green of thick glass, and its outline
const T = 0.05;
const OUTER = HALF + T + 0.02; // half a plinth's side: the showcase stands on it with a little to spare
const outline = new THREE.LineBasicNodeMaterial({ color: 0xb9d8e6, transparent: true, opacity: 0.32 });
const paneOf = (thin: 'x' | 'y' | 'z', prism: boolean) => {
  const pane = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
  const face = abs(normalLocal[thin]); // 1 on the two big faces, 0 on the four narrow ones
  const graze = pow(float(1).sub(abs(dot(normalView, positionViewDirection))), 3);
  // Reflections: streaks of light lying slantwise across the glass, which slide over it as it is turned. Where a
  // streak is depends on where on the pane and on which way the pane throws the eye's ray back. Red, green and blue
  // each have theirs a little apart, as a prism would put them: white in the middle of a streak, colours at its edges
  const back = reflect(positionViewDirection.negate(), normalView);
  const where = dot(positionWorld, vec3(0.7, 0.9, -0.5)).mul(1.1).add(back.x.mul(2.6)).add(back.y.mul(1.7));
  const streak = (c: any) => pow(sin(c.mul(2.2)).mul(0.5).add(0.5), 18).mul(0.6).add(pow(sin(c.mul(5.3).add(1.3)).mul(0.5).add(0.5), 50).mul(0.22));
  // the discotheque's glass only: in the first room a streak is plain white, and faint
  const glint = prism ? vec3(streak(where.sub(0.07)), streak(where), streak(where.add(0.07))) : vec3(streak(where)).mul(0.45);
  // and the narrow faces, the cut edge of the glass, split the light outright
  const rainbow = cos(where.mul(1.6).add(back.x.mul(3)).add(vec3(0, 2.094, 4.189))).mul(0.5).add(0.5);
  pane.colorNode = (mix as any)(prism ? (mix as any)(color(0x8fdcd0), rainbow, 0.45) : color(0x8fdcd0), (color(0xcfe0ff) as any).add(glint.mul(1.3)), face); // the typings want a float here
  pane.opacityNode = mix(float(0.46), graze.mul(0.07).add(0.03).add(max(max(glint.x, glint.y), glint.z).mul(0.17)), face);
  return pane;
};
const plainPanes = { x: paneOf('x', false), y: paneOf('y', false), z: paneOf('z', false) };
const prismPanes = { x: paneOf('x', true), y: paneOf('y', true), z: paneOf('z', true) };
/** Panes as [x, y, z, wide, high, deep], in the frame of what they are added to. */
function showcase(to: THREE.Object3D, slabs: number[][], panes = plainPanes) {
  for (const [x, y, z, w, h, d] of slabs) {
    const shape = new THREE.BoxGeometry(w, h, d);
    const slab = new THREE.Mesh(shape, panes[w <= T ? 'x' : h <= T ? 'y' : 'z']);
    slab.position.set(x, y, z);
    slab.renderOrder = 2;
    to.add(slab);
    const edges = new THREE.LineSegments(new THREE.EdgesGeometry(shape), outline);
    edges.position.copy(slab.position);
    edges.renderOrder = 2;
    to.add(edges);
  }
}
const farWalls: { wall: THREE.Mesh; axis: 'x' | 'z' }[] = [];
const WALL_HUES = [0xff5a4f, 0xffb020, 0x2fb7a3, 0x4f7df0, 0xff7fb0, 0x8a6cf0, 0x7ccf4a, 0x33b5e5];
const looking = new THREE.Vector3();
const drum = new THREE.Group(); // what turns
if (DRUM) {
  // the drum: glass, lying along z, a hoop at each end; and turning in it three ribs and the seams of its wall
  const shell = new THREE.Mesh(new THREE.CylinderGeometry(HALF, HALF, 2 * HALF, 96, 1, false).rotateX(Math.PI / 2), glass);
  shell.renderOrder = 2;
  scene.add(shell);
  const circle = new THREE.BufferGeometry().setFromPoints(
    Array.from({ length: 129 }, (_, i) => new THREE.Vector3(Math.cos((i / 128) * Math.PI * 2) * HALF, Math.sin((i / 128) * Math.PI * 2) * HALF, 0)),
  );
  for (const z of [-HALF, HALF]) {
    const hoop = new THREE.Line(circle, line);
    hoop.position.z = z;
    hoop.renderOrder = 2;
    scene.add(hoop);
  }
  const seams: THREE.Vector3[] = [];
  for (let i = 0; i < 12; i++) {
    const a = ((i + 0.5) / 12) * Math.PI * 2;
    seams.push(new THREE.Vector3(Math.cos(a) * HALF, Math.sin(a) * HALF, -HALF), new THREE.Vector3(Math.cos(a) * HALF, Math.sin(a) * HALF, HALF));
  }
  const seamLines = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(seams), new THREE.LineBasicNodeMaterial({ color: 0x9db4e8, transparent: true, opacity: 0.22 }));
  seamLines.renderOrder = 2;
  drum.add(seamLines);
  // a rib has the section the simulation gives it: the wall, less a smooth step of cos 3φ
  const rise = (a: number) => params.lifter.value * THREE.MathUtils.smoothstep(Math.cos(3 * a), 0.75, 1);
  const section = new THREE.Shape();
  const SPAN = 0.3;
  for (let k = 0; k <= 24; k++) {
    const a = -SPAN + (2 * SPAN * k) / 24;
    const r = HALF - rise(a);
    if (k === 0) section.moveTo(Math.cos(a) * r, Math.sin(a) * r);
    else section.lineTo(Math.cos(a) * r, Math.sin(a) * r);
  }
  section.absarc(0, 0, HALF, SPAN, -SPAN, true);
  const LENGTH = 2 * HALF - 0.04;
  const ribShape = new THREE.ExtrudeGeometry(section, { depth: LENGTH, bevelEnabled: false }).translate(0, 0, -LENGTH / 2);
  const ribMaterial = new THREE.MeshStandardNodeMaterial({ color: 0x3a3d47, roughness: 0.5, metalness: 0.6, side: THREE.DoubleSide });
  for (let k = 0; k < 3; k++) {
    const rib = new THREE.Mesh(ribShape, ribMaterial);
    rib.rotation.z = (k / 3) * Math.PI * 2;
    drum.add(rib);
  }
  scene.add(drum);
} else {
  // the first room: glass at the front, the back, the right and on top; the left wall is white
  showcase(scene, [
    [T / 2, 0, HALF + T / 2, 2 * HALF + T, 2 * HALF, T],
    [HALF + T / 2, 0, 0, T, 2 * HALF, 2 * HALF],
    [T / 2, HALF + T / 2, 0, 2 * HALF + T, T, 2 * HALF + 2 * T],
  ]);
  // the first room's left wall is white and its back wall black, boards as thick as the glass; the front, the right
  // and the lid are glass. A wall is there only while it is the far side of the room: turned to face away it is gone
  // the left one is a climbing wall: dark wood, the floor's boards stained walnut, a bolt hole every ten centimetres,
  // and holds in the fans' colours on some of them. Nothing climbs it and the cloth does not feel the holds: they
  // are there to be looked at. ?wall=pale is the plywood it was
  const pale = query.get('wall') === 'pale';
  const ply = pale ? (mix as any)(wood(positionWorld.z, positionWorld.y), color(0xf3e6cf), 0.45) : wood(positionWorld.z, positionWorld.y).mul(vec3(0.3, 0.24, 0.22));
  const leftWall = new THREE.Mesh(new THREE.BoxGeometry(T, 2 * HALF + T, 2 * HALF + 2 * T), board('x', 0xf1efea, pale ? 0x4a3a28 : 0x0c0806, pale ? 0.2 : 0.4, ply));
  leftWall.position.set(-HALF - T / 2, T / 2, 0);
  {
    let seed = 7;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const shapes = [new THREE.IcosahedronGeometry(1, 0), new THREE.DodecahedronGeometry(1, 0), new THREE.SphereGeometry(1, 7, 4), new THREE.OctahedronGeometry(1, 1)];
    const grips = WALL_HUES.map((hue) => new THREE.MeshStandardNodeMaterial({ color: hue, roughness: 0.55, flatShading: true }));
    const taken = new Set<number>();
    for (let n = 0; n < 34; n++) {
      // on a bolt hole, and not two on the same one
      const col = Math.floor(rnd() * 18) + 1, row = Math.floor(rnd() * 17) + 2;
      if (taken.has(col * 100 + row)) continue;
      taken.add(col * 100 + row);
      const hold = new THREE.Mesh(shapes[Math.floor(rnd() * shapes.length)], grips[Math.floor(rnd() * grips.length)]);
      const size = 0.035 + rnd() * 0.04;
      hold.scale.set(0.028 + rnd() * 0.012, size * (0.7 + rnd() * 0.5), size * (0.8 + rnd() * 0.7));
      hold.rotation.x = rnd() * Math.PI;
      // in the wall's own frame: its inner face is at T / 2
      hold.position.set(T / 2 + 0.004, -HALF + (row + 0.5) * 0.1 - T / 2, -HALF + (col + 0.5) * 0.1);
      leftWall.add(hold);
    }
  }
  // the long tube comes in through it
  const backWall = new THREE.Mesh(new THREE.BoxGeometry(2 * HALF + T, 2 * HALF, T), opened(board('z', 0x17171b, 0x010102, 0.7, undefined, [0.03, 0.006]), tubes.slice(1).map((tube): Mouth => [tube.to, tube.radius])));
  backWall.position.set(T / 2, 0, -HALF - T / 2);
  // the back wall is pierced for air all over: its holes are 6 cm across, more hole than a peg would want
  scene.add(leftWall, backWall);
  farWalls.push({ wall: leftWall, axis: 'x' }, { wall: backWall, axis: 'z' });
}
const second = new THREE.Group(); // the second room: everything in it is drawn in its own frame
second.position.set(ROOM_X, ROOM_Y, 0);
scene.add(second);
// glass all round, over the deck: under it the room is a closed block, and the tub in it is seen from above only
if (PARK) {
  const mid = (HALF + DECK) / 2;
  const high = HALF - DECK;
  showcase(second, [
    [0, mid, HALF + T / 2, 2 * HALF + 2 * T, high, T],
    [0, mid, -HALF - T / 2, 2 * HALF + 2 * T, high, T],
    [HALF + T / 2, mid, 0, T, high, 2 * HALF],
    [-HALF - T / 2, mid, 0, T, high, 2 * HALF],
    [0, HALF + T / 2, 0, 2 * HALF + 2 * T, T, 2 * HALF + 2 * T],
  ], prismPanes);
}
const tub = new THREE.Group(); // what turns in the second room
const geyserGlow = new THREE.MeshBasicNodeMaterial({ color: 0x2b2d35 });
const GEYSER = 7; // m/s at the grille when it goes off
const SURGE_EVERY = 7; // every so many seconds the tub runs away for a moment, and its fan goes off: what was riding is thrown out over the rim
const SURGE_FOR = 1.8;
const SURGE = 3.5; // rad/s on top of the dial's
const spots: { light: THREE.SpotLight; lamp: THREE.MeshBasicNodeMaterial; hue: THREE.Color; phase: number; aim: any; shine: { value: number } }[] = [];
const speakers: THREE.Group[] = [];
const flare = uniform(0); // the spots flare when the tub's fan goes off
const strobeLight = new THREE.PointLight(0xffffff, 0, 6, 1.4);
const eye = uniform(new THREE.Vector3(-1, -1, -1).normalize()); // the way the camera looks: without perspective, the same for every pixel
const lensed = uniform(0); // 1 with perspective: then every pixel looks its own way, from where the camera is
const mirrorBall = new THREE.Group();
if (PARK) {
  // the room is dark: a black back wall and a black ceiling, each with one face, and everything else in it charcoal
  const gloom = new THREE.MeshStandardNodeMaterial({ color: 0x1d1e25, roughness: 0.75 });
  // open where the slide comes in through the back wall and the long tube leaves by the outer one
  const night = opened(new THREE.MeshStandardNodeMaterial({ color: 0x08080b, roughness: 0.9 }), [[tubes[0].to, tubes[0].radius], [tubes[1].from, tubes[1].funnel?.wide ?? tubes[1].radius]]);
  night.emissiveNode = sparkle(positionWorld).add(flash.mul(0.1));
  const backWall = new THREE.Mesh(new THREE.PlaneGeometry(2 * HALF, HALF - DECK), night);
  backWall.position.set(0, (HALF + DECK) / 2, -HALF - 0.003);
  second.add(backWall);
  // the outer wall too, the one the long tube leaves by. Like every wall here it has one face: from this side of it,
  // outside, it is not there, or it would stand in front of the room
  const outerWall = new THREE.Mesh(new THREE.PlaneGeometry(2 * HALF, HALF - DECK), night);
  outerWall.rotation.y = -Math.PI / 2;
  outerWall.position.set(HALF + 0.003, (HALF + DECK) / 2, 0);
  second.add(outerWall);
  // from outside this one is black too, plain, and stands outside its glass: the long tube coils in front of it, and
  // against the room's lights the tube could not be made out
  const outerFace = new THREE.Mesh(new THREE.PlaneGeometry(2 * HALF + 2 * T, HALF - DECK + T), opened(new THREE.MeshStandardNodeMaterial({ color: 0x121215, roughness: 0.45 }), [[tubes[1].from, tubes[1].funnel?.wide ?? tubes[1].radius]]));
  outerFace.rotation.y = Math.PI / 2;
  outerFace.position.set(HALF + T + 0.003, (HALF + DECK + T) / 2, 0);
  second.add(outerFace);
  // pierced for air in one place, high on the near side of it, clear of the tube: seven holes by five
  const grid = vent(7, 5, 0.08, 0.024);
  grid.position.set(-0.55, 0.24, 0.002);
  outerFace.add(grid);
  // and the other two the same: all four are black from inside the room and not there from outside it, so which
  // two are walls and which two are glass is a matter of where it is seen from. From the front the one towards the
  // first room stands before a third of that room's fans
  const frontWall = new THREE.Mesh(new THREE.PlaneGeometry(2 * HALF, HALF - DECK), night);
  frontWall.rotation.y = Math.PI;
  frontWall.position.set(0, (HALF + DECK) / 2, HALF + 0.003);
  second.add(frontWall);
  const innerWall = new THREE.Mesh(new THREE.PlaneGeometry(2 * HALF, HALF - DECK), night);
  innerWall.rotation.y = Math.PI / 2;
  innerWall.position.set(-HALF - 0.003, (HALF + DECK) / 2, 0);
  second.add(innerWall);
  const ceiling = new THREE.Mesh(new THREE.PlaneGeometry(2 * HALF, 2 * HALF), night);
  ceiling.rotation.x = Math.PI / 2;
  ceiling.position.y = HALF + 0.003;
  second.add(ceiling);
  // the deck: across the room, with a round hole in it and the tub hanging under the hole
  const floorboards = gloom.clone();
  floorboards.emissiveNode = sparkle(positionWorld).add(flash.mul(0.13));
  const deckShape = new THREE.Shape([new THREE.Vector2(-OUTER, -OUTER), new THREE.Vector2(OUTER, -OUTER), new THREE.Vector2(OUTER, OUTER), new THREE.Vector2(-OUTER, OUTER)]);
  deckShape.holes.push(new THREE.Path().absarc(0, 0, TUB_RIM, 0, Math.PI * 2, true));
  const deck = new THREE.Mesh(new THREE.ShapeGeometry(deckShape, 64), floorboards);
  deck.rotation.x = -Math.PI / 2;
  deck.position.y = DECK - 0.004;
  second.add(deck);
  // under the deck the room is one closed block, down to the ground: the plinth and all that is round the tub
  const tall = DECK - FLOOR + PLINTH;
  const ebony = new THREE.MeshStandardNodeMaterial({ color: 0x121215, roughness: 0.45, side: THREE.DoubleSide }); // black, as the room on it is
  const block = new THREE.Mesh(new THREE.CylinderGeometry(OUTER * Math.SQRT2, OUTER * Math.SQRT2, tall, 4, 1, true), ebony);
  block.rotation.y = Math.PI / 4;
  block.position.y = DECK - 0.005 - tall / 2;
  second.add(block);
  const sole = new THREE.Mesh(new THREE.PlaneGeometry(2 * OUTER, 2 * OUTER), ebony);
  sole.rotation.x = -Math.PI / 2;
  sole.position.y = DECK - 0.005 - tall;
  second.add(sole);

  // the tub: a steel cone on its small end, sunk in the block. Only its inside is ever seen, down through the hole in the deck
  const bowl = steel.clone();
  bowl.side = THREE.BackSide;
  bowl.envMapIntensity = 0.16;
  bowl.color.multiplyScalar(0.5); // the room is dark: the tub shows by what light falls in it
  // two rows of holes round the top of its wall, as a washing machine's drum has, to see it turn by: twelve to a row
  // and no more, or at speed they would stand still, or go backwards. Metres round the wall and up it, from the uv
  const HOLES = 12;
  const slant = Math.hypot(TUB_RIM - TUB_LOW, DECK - FLOOR);
  const holed = Fn(() => {
    const round = mix(float(TUB_LOW), float(TUB_RIM), uv().y).mul((Math.PI * 2) / HOLES); // a hole's share of the way round, here
    const hole = (row: number, shift: number) => {
      const across = fract(uv().x.mul(HOLES).add(shift)).sub(0.5).mul(round);
      const up = uv().y.sub(row).mul(slant);
      const far = length(vec2(across, up));
      return float(1).sub(smoothstep(float(0.042).sub(fwidth(far)), 0.042, far));
    };
    return max(hole(0.9, 0), hole(0.78, 0.5));
  })().toVar();
  bowl.colorNode = color(bowl.color).mul(mix(float(1), float(0.04), holed));
  bowl.emissiveNode = sparkle(positionWorld).mul(0.25).add(flash.mul(0.22)).mul(float(1).sub(holed));
  tub.add(new THREE.Mesh(new THREE.CylinderGeometry(TUB_RIM, TUB_LOW, DECK - FLOOR, 96, 1, true).translate(0, (DECK + FLOOR) / 2, 0), bowl));
  // seams up its wall and spokes on its floor, to see it turn by
  const marks: THREE.Vector3[] = [];
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    marks.push(new THREE.Vector3(Math.cos(a) * (TUB_LOW - 0.003), FLOOR, Math.sin(a) * (TUB_LOW - 0.003)), new THREE.Vector3(Math.cos(a) * (TUB_RIM - 0.003), DECK, Math.sin(a) * (TUB_RIM - 0.003)));
    marks.push(new THREE.Vector3(0, FLOOR + 0.004, 0), new THREE.Vector3(Math.cos(a) * TUB_LOW, FLOOR + 0.004, Math.sin(a) * TUB_LOW));
  }
  tub.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(marks), new THREE.LineBasicNodeMaterial({ color: 0x23262e, transparent: true, opacity: 0.55 })));
  const turntable = new THREE.Mesh(new THREE.CircleGeometry(TUB_LOW, 48), steel);
  turntable.rotation.x = -Math.PI / 2;
  turntable.position.y = FLOOR - 0.002;
  tub.add(turntable);
  const lip = new THREE.Mesh(new THREE.TorusGeometry(TUB_RIM, 0.014, 10, 96), steel);
  lip.rotation.x = Math.PI / 2;
  lip.position.y = DECK;
  tub.add(lip);
  second.add(tub);
  // the fan in the tub's floor does not turn with it: its rim lights when it goes off
  const geyserRim = new THREE.Mesh(new THREE.TorusGeometry(0.22, 0.011, 8, 64), geyserGlow);
  geyserRim.rotation.x = Math.PI / 2;
  geyserRim.position.y = FLOOR + 0.008;
  second.add(geyserRim);

  // a speaker in each corner of the deck, beside the tub: a surround, a cone and a cap, flat in the deck and seen from
  // above. The cones go with the kick of the music (./music.ts), as far as its dial is turned up, and harder when the
  // tub's fan goes off
  {
    const surround = new THREE.MeshPhysicalNodeMaterial({ color: 0x17181c, roughness: 0.35, clearcoat: 0.8, clearcoatRoughness: 0.2 });
    const paper = new THREE.MeshStandardNodeMaterial({ color: 0x2a2b31, roughness: 0.8 });
    // the cone is flat, and shaded as if it went down to the middle
    paper.colorNode = color(0x34353c).mul(smoothstep(0.1, 1, length(uv().sub(0.5)).mul(2)).mul(0.75).add(0.25));
    paper.emissiveNode = sparkle(positionWorld).mul(0.25);
    const cap = new THREE.MeshPhysicalNodeMaterial({ color: 0x0d0d10, roughness: 0.2, clearcoat: 1, clearcoatRoughness: 0.1 });
    for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      const speaker = new THREE.Group();
      speaker.position.set(x * 0.8, DECK, z * 0.8);
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.125, 0.016, 10, 48).rotateX(Math.PI / 2), surround);
      ring.position.y = 0.006;
      const cone = new THREE.Group();
      const skin = new THREE.Mesh(new THREE.CircleGeometry(0.118, 40).rotateX(-Math.PI / 2), paper);
      const dome = new THREE.Mesh(new THREE.SphereGeometry(0.045, 20, 10, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.55, 1), cap);
      cone.add(skin, dome);
      speaker.add(ring, cone);
      second.add(speaker);
      speakers.push(cone);
    }
  }

  // a discotheque: four coloured spots in the corners of the lid, each sweeping its own round over the tub
  const HUES = [0xff2d95, 0x22d3ee, 0xffd60a, 0x8b5cf6];
  HUES.forEach((hue, k) => {
    const corner = V3(k & 1 ? 0.78 : -0.78, HALF - 0.05, k & 2 ? 0.78 : -0.78);
    const light = new THREE.SpotLight(hue, 0, 4.5, 0.34, 0.6, 1.6);
    light.position.copy(corner);
    second.add(light, light.target);
    const lamp = new THREE.MeshBasicNodeMaterial({ color: hue });
    const can = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.07, 0.07, 20), lamp);
    can.position.copy(corner);
    second.add(can);
    spots.push({ light, lamp, hue: new THREE.Color(hue), phase: (k / HUES.length) * Math.PI * 2, aim: uniform(new THREE.Vector3()), shine: uniform(1) });
  });

  // and a stroboscope, high on the back wall: a lamp behind a pane, white, and off until its button is pressed
  const STROBE_AT = V3(0, HALF - 0.14, -HALF + 0.06);
  {
    const housing = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.16, 0.09), new THREE.MeshStandardNodeMaterial({ color: 0x17181c, roughness: 0.4 }));
    housing.position.copy(STROBE_AT);
    const pane = new THREE.MeshBasicNodeMaterial();
    pane.colorNode = mix(color(0x2a2b31), color(0xffffff), flash);
    const lens = new THREE.Mesh(new THREE.PlaneGeometry(0.36, 0.1), pane);
    lens.position.copy(STROBE_AT).z += 0.047;
    strobeLight.position.copy(STROBE_AT).z += 0.1;
    second.add(housing, lens, strobeLight);
  }

  // Smoke. The room over the deck is a box of it, and the eye's ray is walked through the box in 24 steps: at each,
  // how much smoke there is (a slow noise) and how much light falls on it there, from the four spots, each a cone
  // from its lamp to where it points, and from the mirror ball, whose facets throw the same beams they throw on the
  // walls. So the light has a shape in the air. Nothing is in anything's shadow, and it lies over the cloth as well
  // as behind it
  // It is in the way as well: the more of it the eye looks through, the less of what is behind it comes through, and
  // what does not is the smoke's own grey. So it is laid over the room as light that is already weighed by how much
  // smoke there is, with that much taken off what is under it
  const smoke = new THREE.MeshBasicNodeMaterial({
    transparent: true, depthWrite: false, blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
  });
  const low = vec3(ROOM_X - HALF, ROOM_Y + DECK, -HALF);
  const top = vec3(ROOM_X + HALF, ROOM_Y + HALF, HALF);
  const STEPS = 24;
  const FOG = Math.max(0, asked('fog', 0.8)); // how much a metre of it hides: ?fog=0 is light only
  smoke.colorNode = Fn(() => {
    // how far it is through the box from here: to the first of the three far sides
    const way = select(lensed.greaterThan(0.5), normalize(positionWorld.sub(cameraPosition)).add(1e-4), eye).toVar();
    const reach = max(low.sub(positionWorld).div(way), top.sub(positionWorld).div(way));
    const stride = min(min(reach.x, reach.y), reach.z).div(STEPS).toVar();
    const at = positionWorld.add(way.mul(stride.mul(interleavedGradientNoise(screenCoordinate.xy)))).toVar();
    const sum = vec3(0).toVar();
    const through = float(0).toVar(); // how much smoke the eye looks through
    Loop(STEPS, () => {
      const lit = vec3(0).toVar();
      for (const spot of spots) {
        const lamp = vec3(ROOM_X + spot.light.position.x, ROOM_Y + spot.light.position.y, spot.light.position.z);
        const axis = spot.aim.sub(lamp).normalize();
        const from = at.sub(lamp);
        const along = dot(from, axis);
        const wide = along.mul(0.27).add(0.035);
        const beam = float(1).sub(smoothstep(wide.mul(0.3), wide, length(from.sub(axis.mul(along)))));
        lit.addAssign(color(spot.hue).mul(beam.div(along.mul(along).mul(0.9).add(1))).mul(spot.shine as any));
      }
      lit.mulAssign(flare.mul(1.6).add(0.9));
      lit.addAssign(sparkle(at).mul(0.3));
      // the stroboscope lights all of the smoke at once, most by its lamp
      const off = at.sub(vec3(ROOM_X + STROBE_AT.x, ROOM_Y + STROBE_AT.y, STROBE_AT.z));
      lit.addAssign(flash.mul(0.5).div(dot(off, off).mul(0.7).add(1)));
      const thick = triNoise3D(at.mul(0.55), 0.35, params.time).mul(1.5).add(0.3);
      sum.addAssign(lit.mul(thick));
      through.addAssign(thick);
      at.addAssign(way.mul(stride));
    });
    const veil = float(1).sub(exp(through.mul(stride).mul(-FOG)));
    return vec4(sum.mul(stride).mul(1.5).add(vec3(0.075, 0.07, 0.1).mul(veil)), veil);
  })();
  const air = new THREE.Mesh(new THREE.BoxGeometry(2 * HALF - 0.01, HALF - DECK - 0.01, 2 * HALF - 0.01), smoke);
  air.position.y = (HALF + DECK) / 2;
  air.renderOrder = 1;
  if (new URLSearchParams(location.search).get('smoke') !== '0') second.add(air);

  // and a mirror ball. Its facets are mirrors to the room, and each flashes in a spot's colour as it turns past it
  const facets = new THREE.MeshStandardNodeMaterial({ color: 0xdfe3ea, roughness: 0.08, metalness: 1, flatShading: true });
  const glints = HUES.map((hue, k) => {
    const a = (k / HUES.length) * Math.PI * 2 + 0.6;
    return pow(max(dot(normalWorld, vec3(Math.cos(a) * 0.8, 0.35, Math.sin(a) * 0.8).normalize()), 0), 90).mul(color(hue)).mul(6);
  });
  facets.emissiveNode = glints.reduce((sum: any, g) => sum.add(g));
  mirrorBall.add(new THREE.Mesh(new THREE.IcosahedronGeometry(BALL, 3), facets));
  mirrorBall.position.copy(BALL_AT);
  scene.add(mirrorBall);
  const cord = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.004, 1, 6), metal);
  cord.scale.y = ROOM_Y + HALF - BALL_AT.y - BALL;
  cord.position.set(BALL_AT.x, (ROOM_Y + HALF + BALL_AT.y + BALL) / 2, BALL_AT.z);
  scene.add(cord);
}

// the swing: an axle under the lid, two rods, a bar
const swing = new THREE.Group();
if (SWING) {
  // dark rods and a wooden bar: it hangs in front of a white wall
  const rods = new THREE.MeshStandardNodeMaterial({ color: 0x2b2f3a, roughness: 0.4, metalness: 0.8 });
  const bar = new THREE.Mesh(new THREE.CapsuleGeometry(SWING_BAR - 0.004, 2 * SWING_HALF, 6, 20).rotateX(Math.PI / 2), new THREE.MeshStandardNodeMaterial({ color: 0xc98f55, roughness: 0.6 }));
  bar.position.y = -SWING_LENGTH;
  swing.add(bar);
  for (const z of [-SWING_HALF, SWING_HALF]) {
    const rod = new THREE.Mesh(new THREE.CylinderGeometry(SWING_ROD - 0.004, SWING_ROD - 0.004, SWING_LENGTH, 10), rods);
    rod.position.set(0, -SWING_LENGTH / 2, z);
    swing.add(rod);
  }
  const axle = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 2 * SWING_HALF + 0.12, 12).rotateX(Math.PI / 2), metal);
  axle.position.copy(SWING_AT).y -= 0.016;
  scene.add(axle);
  swing.position.copy(axle.position);
  scene.add(swing);
}

// the tubes: clear plastic from mouth to mouth, shiny, each in its colour, with a collar of that colour at each
// mouth and a few turns of tape round it that say which way it goes
const TUBE_TINTS = [0xc9b8ff, 0xa4f0c2]; // the slide violet, the long one green
const collars = tubes.map((_, k) => {
  const lit = new THREE.Color(DRUM ? 0xffb37a : [0xb39cff, 0x7fe3ad][k % 2]);
  return { rim: new THREE.MeshBasicNodeMaterial({ color: lit }), bore: new THREE.MeshBasicNodeMaterial({ color: lit.clone().multiplyScalar(0.6), side: THREE.BackSide }), lit, dull: lit.clone().multiplyScalar(0.3) };
});
// The tape is a strip of clear tape stuck along the tube, on the side the eye is on, with one arrow printed on it. Of
// the tape itself there is nothing to see but its edge: a line that is light on one side and dark on the other, as
// the edge of something a few tenths of a millimetre thick is, with the teeth a dispenser cuts at its two ends
const TAPE_TURN = 1.5; // how far round the tube a strip goes, radians: its width follows the tube's
const TAPE_WIDEST = 0.22;
const TAPE_THICK = 0.004;
const TAPED = [[0.53], [0.06, 0.52]]; // how far along each tube its strips are
const tape = new THREE.MeshStandardNodeMaterial({ roughness: 0.25, transparent: true, depthWrite: false, side: THREE.DoubleSide });
{
  const W = 512;
  const H = 256;
  const IN = 10; // the strip stops this far short of the sheet's edge, so its edge is drawn whole
  const TEETH = 9;
  const sheet = (draw: (g: CanvasRenderingContext2D) => void, colour: boolean) => {
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    draw(canvas.getContext('2d')!);
    const print = new THREE.CanvasTexture(canvas);
    if (colour) print.colorSpace = THREE.SRGBColorSpace;
    print.anisotropy = 8;
    return print;
  };
  /** The strip's outline: straight along its two sides, toothed at its ends. */
  const outline = (g: CanvasRenderingContext2D, dx = 0, dy = 0) => {
    const tooth = (H - 2 * IN) / TEETH;
    g.beginPath();
    g.moveTo(IN + dx, IN + dy);
    g.lineTo(W - IN + dx, IN + dy);
    for (let n = 0; n < TEETH; n++) {
      g.lineTo(W - IN - 7 + dx, IN + (n + 0.5) * tooth + dy);
      g.lineTo(W - IN + dx, IN + (n + 1) * tooth + dy);
    }
    g.lineTo(IN + dx, H - IN + dy);
    for (let n = TEETH - 1; n >= 0; n--) {
      g.lineTo(IN + 7 + dx, IN + (n + 0.5) * tooth + dy);
      g.lineTo(IN + dx, IN + n * tooth + dy);
    }
    g.closePath();
  };
  // along the tube is across the sheet: the arrow points right
  const arrow = (g: CanvasRenderingContext2D) => {
    g.beginPath();
    for (const [x, y] of [[120, 104], [300, 104], [300, 62], [398, 128], [300, 194], [300, 152], [120, 152]]) g.lineTo(x, y);
    g.closePath();
  };
  tape.map = sheet((g) => {
    g.lineJoin = 'round';
    g.lineWidth = 4;
    for (const [d, ink] of [[2, 'rgba(0, 0, 0, 0.5)'], [-2, 'rgba(255, 255, 255, 0.7)']] as const) {
      g.strokeStyle = ink;
      outline(g, d, d);
      g.stroke();
    }
    g.fillStyle = '#1b1c20';
    arrow(g);
    g.fill();
  }, true);
  tape.bumpMap = sheet((g) => {
    g.fillStyle = '#000';
    g.fillRect(0, 0, W, H);
    g.fillStyle = g.strokeStyle = '#8a8a8a'; // the tape stands up from the tube
    g.lineJoin = 'round';
    g.lineWidth = 4;
    outline(g);
    g.fill();
    g.fillStyle = '#b0b0b0'; // and the ink from the tape
    arrow(g);
    g.fill();
  }, false);
  tape.bumpScale = 2;
}
/** A strip of the tube's skin, `wide` across and standing `radius` off its line, from a to b of the tube's own run,
 * on the side of the tube that faces `eyeward`. */
function strip(path: THREE.Curve<THREE.Vector3>, a: number, b: number, radius: number, wide: number, eyeward: THREE.Vector3) {
  const ALONG = 24;
  const ACROSS = 12;
  const points: number[] = [];
  const uvs: number[] = [];
  const index: number[] = [];
  const side = new THREE.Vector3();
  const out = new THREE.Vector3();
  for (let i = 0; i <= ALONG; i++) {
    const t = a + ((b - a) * i) / ALONG;
    const at = path.getPointAt(t);
    const run = path.getTangentAt(t);
    out.copy(eyeward).addScaledVector(run, -eyeward.dot(run)).normalize();
    side.crossVectors(run, out);
    for (let j = 0; j <= ACROSS; j++) {
      const turn = ((j / ACROSS - 0.5) * wide) / radius;
      points.push(...at.clone().addScaledVector(out, radius * Math.cos(turn)).addScaledVector(side, radius * Math.sin(turn)).toArray());
      uvs.push(i / ALONG, j / ACROSS);
      if (i < ALONG && j < ACROSS) {
        const n = i * (ACROSS + 1) + j;
        index.push(n, n + ACROSS + 1, n + 1, n + 1, n + ACROSS + 1, n + ACROSS + 2);
      }
    }
  }
  const shape = new THREE.BufferGeometry();
  shape.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
  shape.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  shape.setIndex(index);
  shape.computeVertexNormals();
  return shape;
}
{
  const SLEEVE = 0.16;
  const ahead = new THREE.Vector3(0, 0, 1);
  const up = new THREE.Vector3(0, 1, 0);
  const eyeward = new THREE.Vector3().setFromSphericalCoords(1, THREE.MathUtils.degToRad(OPENING.polar), THREE.MathUtils.degToRad(OPENING.azimuth)); // where the page first looks from
  tubes.forEach((tube, k) => {
    const collarShape = new THREE.TorusGeometry(tube.radius + 0.012, 0.014, 10, 64);
    const sleeveShape = new THREE.CylinderGeometry(tube.radius + 0.004, tube.radius + 0.004, SLEEVE, 40, 1, true);
    // a path runs on a little inside the rooms at both ends: draw only what is outside them
    let from = 0;
    let to = 1;
    for (let i = 0; i <= 800; i++) {
      const at = tube.path.getPointAt(i / 800);
      const out = roomOf(at.x, at.y, at.z, 0) < 0;
      if (out && from === 0) from = (i - 1) / 800;
      if (out) to = (i + 1) / 800;
    }
    class Outside extends THREE.Curve<THREE.Vector3> {
      constructor() { super(); }
      getPoint(t: number, target = new THREE.Vector3()) { return target.copy(tube.path.getPointAt(from + (to - from) * t)); }
    }
    const length = tube.path.getLength() * (to - from);
    // Nothing of it but its edges and what it throws back: a hard light from over the eye's left shoulder that lies
    // along it as a white line. By the drum the one tube is glass, lightly frosted
    const pane = DRUM
      ? new THREE.MeshStandardNodeMaterial({ color: 0xeef3ff, roughness: 0.5, transparent: true, depthWrite: false, side: THREE.DoubleSide })
      : new THREE.MeshPhysicalNodeMaterial({ color: TUBE_TINTS[k % TUBE_TINTS.length], roughness: 0.08, clearcoat: 1, clearcoatRoughness: 0.04, transparent: true, depthWrite: false, side: THREE.DoubleSide });
    const edge = pow(float(1).sub(abs(dot(normalView, positionViewDirection))), 3);
    if (DRUM) pane.opacityNode = edge.mul(0.4).add(0.13);
    else {
      const shine = pow(max(dot(normalView, normalize(positionViewDirection.add(vec3(-0.45, 0.7, 0.55).normalize()))), 0), 120);
      pane.emissiveNode = vec3(shine);
      pane.opacityNode = edge.mul(0.55).add(0.07).add(shine);
    }
    const pipe = new THREE.Mesh(new THREE.TubeGeometry(new Outside(), Math.ceil(length * 40), tube.radius + 0.008, 32, false), pane);
    pipe.renderOrder = 2;
    scene.add(pipe);
    // a strip or two of tape on it, where it is seen, the arrow the way the cloth goes
    const skin = tube.radius + 0.008 + TAPE_THICK;
    const wide = Math.min(TAPE_TURN * skin, TAPE_WIDEST);
    const half = wide / tube.path.getLength(); // twice as long as it is wide
    for (const along of TAPED[k % TAPED.length]) {
      const mid = from + (to - from) * along;
      const stuck = new THREE.Mesh(strip(tube.path, mid - half, mid + half, skin, wide, eyeward), tape);
      stuck.renderOrder = 3; // over the tube it is on
      scene.add(stuck);
    }
    for (const [at, facing, out] of [[tube.from, tube.fromDir, 1], [tube.to, tube.toDir, -1]] as const) {
      if (out === 1 && tube.funnel) {
        // a funnel stands on the wall here, of the tube's colour and not to be seen through: its wide end on the
        // wall with a lip round it, a cone up to the tube, and a cuff the tube goes into
        const { wide, high } = tube.funnel;
        const neck = tube.radius + 0.016;
        const turned = new THREE.LatheGeometry(
          [[wide + 0.022, 0], [wide + 0.022, 0.014], [wide + 0.008, 0.02], [(wide + neck) / 2 - 0.012, high * 0.55], [neck, high], [neck, high + 0.05], [neck - 0.008, high + 0.05]]
            .map(([r, y]) => new THREE.Vector2(r, y)),
          56,
        );
        const funnel = new THREE.Mesh(turned, new THREE.MeshPhysicalNodeMaterial({ color: collars[k].lit.clone().multiplyScalar(0.8), roughness: 0.35, clearcoat: 0.7, clearcoatRoughness: 0.2, side: THREE.DoubleSide }));
        funnel.position.copy(at);
        funnel.quaternion.setFromUnitVectors(up, facing);
        scene.add(funnel);
        // And the tube does not begin where the funnel ends: it comes out of the cuff as the funnel is, of its colour
        // and not to be seen through, and is clear a metre and a half on. A skin of the funnel's stuff over the tube's
        // first stretch, thinning out along it
        const FADE = 1.5;
        const reach = high + 0.05 + FADE;
        class Start extends THREE.Curve<THREE.Vector3> {
          constructor() { super(); }
          getPoint(t: number, target = new THREE.Vector3()) { return target.copy(tube.path.getPointAt(from + ((to - from) * t * reach) / length)); }
        }
        const stuff = new THREE.MeshPhysicalNodeMaterial({ color: collars[k].lit.clone().multiplyScalar(0.8), roughness: 0.35, clearcoat: 0.7, clearcoatRoughness: 0.2, transparent: true, depthWrite: false });
        stuff.opacityNode = float(1).sub(smoothstep((high + 0.05) / reach, 1, uv().x));
        const skinned = new THREE.Mesh(new THREE.TubeGeometry(new Start(), Math.ceil(reach * 60), tube.radius + 0.012, 32, false), stuff);
        skinned.renderOrder = 2.5; // over the tube, under its tape
        scene.add(skinned);
        continue;
      }
      const ring = new THREE.Mesh(collarShape, collars[k].rim);
      ring.position.copy(at);
      ring.quaternion.setFromUnitVectors(ahead, facing);
      scene.add(ring);
      // and a sleeve of its colour just outside the wall, seen from inside it: what an opening in a dark wall shows
      const sleeve = new THREE.Mesh(sleeveShape, collars[k].bore);
      sleeve.position.copy(at).addScaledVector(facing, out * (SLEEVE / 2 + 0.01));
      sleeve.quaternion.setFromUnitVectors(up, facing);
      scene.add(sleeve);
    }
  });
}

// the plate and its fans: under the box, or stood on its edge to the left of the drum
const base = new THREE.Group();
if (DRUM) base.rotation.z = -Math.PI / 2;
scene.add(base);

// the plate: a square with a hole over every fan
const outer = OUTER;
const plateShape = new THREE.Shape([
  new THREE.Vector2(-outer, -outer), new THREE.Vector2(outer, -outer), new THREE.Vector2(outer, outer), new THREE.Vector2(-outer, outer),
]);
for (let i = 0; i < FANS; i++) {
  const [cx, cz] = fanAt(i);
  plateShape.holes.push(new THREE.Path().absarc(cx, -cz, FAN_RADIUS, 0, Math.PI * 2, true));
}
const plate = new THREE.Mesh(new THREE.ShapeGeometry(plateShape, 40), DRUM ? plastic : timber);
plate.rotation.x = -Math.PI / 2;
plate.position.y = FLOOR - 0.004;
base.add(plate);
const skirt = new THREE.Mesh(new THREE.CylinderGeometry(outer * Math.SQRT2, outer * Math.SQRT2, PLINTH, 4, 1, true), DRUM ? plastic : planking);
skirt.rotation.y = Math.PI / 4;
skirt.position.y = FLOOR - 0.004 - PLINTH / 2;
base.add(skirt);
const under = new THREE.Mesh(new THREE.PlaneGeometry(2 * outer, 2 * outer), plastic);
under.rotation.x = -Math.PI / 2;
under.position.y = FLOOR - 0.004 - PLINTH;
base.add(under);

// the fans: black plastic all through, glossy, in a well of dark grey
const FAN_HUES = [0xff5a4f, 0xffb020, 0x2fb7a3, 0x4f7df0, 0xff7fb0, 0x8a6cf0, 0x7ccf4a, 0xff8a3d, 0x33b5e5];
const housingShape = new THREE.CylinderGeometry(FAN_RADIUS, FAN_RADIUS, WELL, 40, 1, true);
const wellFloor = new THREE.CircleGeometry(FAN_RADIUS, 40).rotateX(-Math.PI / 2);
const rimShape = new THREE.TorusGeometry(FAN_RADIUS, 0.013, 8, 64);
const bladeShape = new THREE.BoxGeometry(FAN_RADIUS * 0.72, 0.012, 0.11);
bladeShape.translate(FAN_RADIUS * 0.52, 0, 0);
const hubShape = new THREE.SphereGeometry(0.055, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2);
// a lip round each fan, standing a little over the plate
const lipShape = new THREE.TorusGeometry(FAN_RADIUS + 0.02, 0.024, 12, 64).rotateX(Math.PI / 2).scale(1, 0.5, 1);
const gloss = new THREE.MeshPhysicalNodeMaterial({ color: 0xf4f1ea, roughness: 0.25, clearcoat: 1, clearcoatRoughness: 0.1 });
const ringBlack = new THREE.MeshPhysicalNodeMaterial({ color: 0x1b1c20, roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.12 });
const sweepShape = new THREE.RingGeometry(FAN_RADIUS * 0.12, FAN_RADIUS * 0.9, 64).rotateX(-Math.PI / 2);
const rimOff = new THREE.Color(0x2b2d35);
const rimOn = new THREE.Color(0xffb37a);

const fans = Array.from({ length: FANS }, (_, i) => {
  const [cx, cz] = fanAt(i);
  const group = new THREE.Group();
  group.position.set(cx, FLOOR, cz);
  const well = new THREE.MeshPhysicalNodeMaterial({ color: 0x3d3e45, roughness: 0.5, clearcoat: 0.4, clearcoatRoughness: 0.25, side: THREE.DoubleSide });
  const lip = new THREE.Mesh(lipShape, ringBlack);
  lip.position.y = 0.002;
  group.add(lip);
  const housing = new THREE.Mesh(housingShape, well);
  housing.position.y = -WELL / 2;
  group.add(housing);
  const bottom = new THREE.Mesh(wellFloor, well);
  bottom.position.y = -WELL + 0.002;
  group.add(bottom);
  // the rim inside it is black when the fan is off and lit when it runs, so a still frame says which ones are running
  const glow = new THREE.MeshBasicNodeMaterial({ color: 0x1b1c20 });
  const ringRim = new THREE.Mesh(rimShape, glow);
  ringRim.rotation.x = Math.PI / 2;
  group.add(ringRim);
  const blades = new THREE.Group();
  blades.position.y = -WELL * 0.55;
  // Going fast the blades are a blur. The five blades themselves fade out, and in their place a flat disc is drawn
  // whose opacity at each point is how much of the last frame a blade was over it: a train of pulses round the
  // hub, one a blade, averaged over the angle the fan turned in that frame. Exact, and it cannot strobe: as the
  // angle nears the gap between two blades the disc goes even
  const vane = new THREE.MeshPhysicalNodeMaterial({ color: 0x17181c, roughness: 0.25, clearcoat: 1, clearcoatRoughness: 0.1, transparent: true });
  const turn = uniform(0);
  const smear = uniform(0); // radians turned in the last frame
  const blurred = uniform(0); // 0 the blades, 1 the disc
  const sweep = new THREE.MeshStandardNodeMaterial({ color: 0x17181c, roughness: 0.35, transparent: true, depthWrite: false, side: THREE.DoubleSide });
  sweep.opacityNode = Fn(() => {
    const GAP = (Math.PI * 2) / 5;
    const r = length(positionLocal.xz);
    // a blade is a strip 10 cm wide: nearer the hub it takes more of the round
    const share = min(asin(min(float(0.05).div(r), 1)).mul(2 / GAP), 0.98).toVar();
    const x = atan(positionLocal.z, positionLocal.x).add(turn).div(GAP).add(share.mul(0.5)).toVar();
    const span = max(smear.div(GAP), 1e-3).toVar();
    const swept = (t: any) => floor(t).mul(share).add(min(fract(t), share));
    const cover = swept(x.add(span)).sub(swept(x)).div(span);
    const reach = smoothstep(FAN_RADIUS * 0.15, FAN_RADIUS * 0.18, r).mul(float(1).sub(smoothstep(FAN_RADIUS * 0.85, FAN_RADIUS * 0.89, r)));
    return cover.mul(reach).mul(blurred);
  })();
  const disc = new THREE.Mesh(sweepShape, sweep);
  disc.position.y = -WELL * 0.55;
  disc.renderOrder = 1;
  group.add(disc);
  for (let b = 0; b < 5; b++) {
    const blade = new THREE.Mesh(bladeShape, vane);
    blade.rotation.x = 0.45;
    const arm = new THREE.Group();
    arm.rotation.y = (b / 5) * Math.PI * 2;
    arm.add(blade);
    blades.add(arm);
  }
  blades.add(new THREE.Mesh(hubShape, ringBlack));
  blades.rotation.y = i * 1.3;
  group.add(blades);
  base.add(group);
  return { blades, glow, dull: new THREE.Color(0x1b1c20), lit: new THREE.Color(0xf6efe2), vane, turn, smear, blurred, vanes: blades.children.slice(0, 5) };
});

// A net over the fans, in place of a guard on each: a trampoline that nothing lands on. It only shows the air:
// over a fan that runs it stands up and shivers, and over one that is off it lies flat
{
  // Cord 5 mm thick, in pale rope to show over the black fans and the wood alike, and a mesh of 7 cm. A line is one
  // pixel whatever it is asked for, so the net is a sheet, and the cords are drawn on it: how far it is to the
  // nearest one each way, in the sheet's own squares
  const CELLS = 28;
  const CORD = 0.005;
  const cord = new THREE.MeshBasicNodeMaterial({ color: 0xefe9dc, transparent: true, depthWrite: false, side: THREE.DoubleSide });
  cord.opacityNode = Fn(() => {
    const cell = uv().mul(CELLS);
    const off = abs(fract(cell.sub(0.5)).sub(0.5)); // 0 on a cord, 0.5 in the middle of a hole
    const half = (CORD / 2) * (CELLS / (2 * HALF));
    const thread = (d: any) => float(1).sub(smoothstep(half, fwidth(d).add(half), d));
    return max(thread(off.x), thread(off.y)).mul(0.85);
  })();
  const at = positionLocal;
  cord.positionNode = Fn(() => {
    const rise = float(0).toVar();
    for (let i = 0; i < FANS; i++) {
      const [cx, cz] = fanAt(i);
      const d2 = at.x.sub(cx).pow2().add(at.z.sub(cz).pow2());
      const shiver = sin(params.time.mul(23 + i * 1.3).add(d2.sqrt().mul(34))).mul(0.22).add(1);
      rise.addAssign(fanLevel[i].mul(0.04).add(fanPuff[i].mul(0.009)).mul(exp(d2.div(-0.055))).mul(shiver));
    }
    // made fast along the plate's edges
    const pinned = float(1).sub(pow(abs(at.x.div(HALF)), 8)).mul(float(1).sub(pow(abs(at.z.div(HALF)), 8)));
    return vec3(at.x, at.y.add(rise.mul(pinned)), at.z);
  })();
  const net = new THREE.Mesh(new THREE.PlaneGeometry(2 * HALF, 2 * HALF, 56, 56).rotateX(-Math.PI / 2), cord);
  net.position.y = FLOOR + NET + 0.003;
  net.frustumCulled = false;
  base.add(net);
  if (NET > 0) {
    // stood off the plate in a frame, on a leg at every corner and one midway along each side
    const frame = new THREE.MeshStandardNodeMaterial({ color: 0x2b2d35, roughness: 0.4, metalness: 0.6 });
    const rail = new THREE.BoxGeometry(2 * HALF, 0.014, 0.014);
    const leg = new THREE.CylinderGeometry(0.008, 0.008, NET, 8);
    const far = HALF - 0.007;
    for (let side = 0; side < 4; side++) {
      const turned = new THREE.Group();
      turned.rotation.y = (side * Math.PI) / 2;
      const bar = new THREE.Mesh(rail, frame);
      bar.position.set(0, FLOOR + NET, far);
      turned.add(bar);
      for (const x of [-far, 0]) {
        const post = new THREE.Mesh(leg, frame);
        post.position.set(x, FLOOR + NET / 2, far);
        turned.add(post);
      }
      base.add(turned);
    }
  }
}

// ---- controls on the front of the plinths, after Braun: a dial for how hard on each, and on the fans' nine small
// lamps, one a fan and in its colour, that say which ones run and turn them on and off

const DIAL_SWEEP = Math.PI * 1.5; // from seven o'clock round to five
type Panel = 'fans' | 'tub' | 'volume';
type Control = 'dial' | 'lamp' | 'puff' | 'strobe' | 'spot' | 'prev' | 'play' | 'next';
const hot: { mesh: THREE.Object3D; panel: Panel; what: Control; fan: number }[] = [];
const unseen = new THREE.MeshBasicNodeMaterial();
/** A dial on the front of a plinth, at x, y, z of `room`: black on a white plinth, pale on a black one. It goes to
 * `top`, and with a `cap` of its own colour it has its numbers round it. */
function makeDial(name: Panel, room: THREE.Object3D, x: number, y: number, z: number, onBlack: boolean, top = 10, cap?: number) {
  // built lying down, and stood up against the plinth: its up is out of the plinth, its far side is up
  const group = new THREE.Group();
  group.position.set(x, y, z);
  group.rotation.x = Math.PI / 2;
  const black = new THREE.MeshStandardNodeMaterial({ color: 0x25262b, roughness: 0.5 });
  const pale = new THREE.MeshStandardNodeMaterial({ color: 0xd8d5ce, roughness: 0.5 });
  // with a line on it, and eleven dots round it to read the line against
  const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.118, 0.118, 0.012, 48), onBlack ? black : pale);
  collar.position.y = 0.006;
  group.add(collar);
  const dial = new THREE.Group();
  const knob = new THREE.Mesh(new THREE.CylinderGeometry(0.092, 0.1, 0.07, 48), cap === undefined ? (onBlack ? pale : black) : new THREE.MeshPhysicalNodeMaterial({ color: cap, roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.15 }));
  knob.position.y = 0.047;
  dial.add(knob);
  const mark = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.006, 0.062), new THREE.MeshBasicNodeMaterial({ color: onBlack ? 0x17181c : 0xf4f2ec }));
  mark.position.set(0, 0.084, -0.055);
  dial.add(mark);
  group.add(dial);
  const numbered = cap !== undefined;
  for (let k = 0; k <= top; k++) {
    const a = (0.5 - k / top) * DIAL_SWEEP;
    const big = numbered ? k === top : k % 5 === 0;
    const dot = new THREE.Mesh(new THREE.CylinderGeometry(big ? 0.01 : 0.006, big ? 0.01 : 0.006, 0.004, 12), numbered && big ? new THREE.MeshBasicNodeMaterial({ color: cap }) : onBlack ? pale : black);
    dot.position.set(-Math.sin(a) * 0.145, 0.002, -Math.cos(a) * 0.145);
    group.add(dot);
  }
  if (numbered) {
    // 0 … top round it, printed on the plinth: small, for whoever comes close
    const PX = 512;
    const HALF_M = 0.24; // the print is that far each way
    const sheet = document.createElement('canvas');
    sheet.width = sheet.height = PX;
    const print = new THREE.CanvasTexture(sheet);
    print.colorSpace = THREE.SRGBColorSpace;
    print.anisotropy = 8;
    const draw = () => {
      const g = sheet.getContext('2d')!;
      g.clearRect(0, 0, PX, PX);
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      for (let k = 0; k <= top; k++) {
        const a = (0.5 - k / top) * DIAL_SWEEP;
        g.font = `600 ${k === top ? 46 : 36}px Inter, "Helvetica Neue", Helvetica, Arial, sans-serif`;
        g.fillStyle = k === top ? `#${new THREE.Color(cap).getHexString()}` : '#d8d5ce';
        g.fillText(String(k), PX / 2 - Math.sin(a) * (0.193 / HALF_M) * (PX / 2), PX / 2 - Math.cos(a) * (0.193 / HALF_M) * (PX / 2));
      }
      print.needsUpdate = true;
    };
    draw();
    void document.fonts.load('600 36px Inter').then(draw);
    const scale = new THREE.Mesh(new THREE.PlaneGeometry(2 * HALF_M, 2 * HALF_M).rotateX(-Math.PI / 2), new THREE.MeshBasicNodeMaterial({ map: print, transparent: true, depthWrite: false }));
    scale.position.y = 0.002;
    group.add(scale);
  }
  // easier to hit than it is to see
  const reach = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.17, 0.14, 16), unseen);
  reach.position.y = 0.05;
  reach.visible = false;
  group.add(reach);
  hot.push({ mesh: reach, panel: name, what: 'dial', fan: -1 });
  room.add(group);
  return { group, dial };
}
const fanDial = DRUM ? null : makeDial('fans', scene, -0.6, FLOOR - 0.004 - PLINTH / 2, OUTER, false);
// the black block's are the room's own, and shake with it: the tub's under the lights' buttons, and top right
// the music's, with a meter beside it
const tubDial = PARK ? makeDial('tub', second, -0.56, DECK - 0.95, OUTER, true) : null;
const MUSIC = PARK && query.get('music') !== '0'; // ?music=0: none, and no dial for it
const volumeDial = MUSIC ? makeDial('volume', second, 0.78, DECK - 0.32, OUTER, true, 11, 0xff5a1f) : null; // this one goes to eleven
// the meter: twelve thin bars, the bass on the left, cream and orange over four fifths. Under it the tracks' buttons
const levels = uniformArray(new Array<number>(music.BANDS).fill(0), 'float');
if (MUSIC) {
  const face = new THREE.MeshBasicNodeMaterial();
  face.colorNode = Fn(() => {
    const u = uv().x.mul(music.BANDS);
    const reading = float(levels.element(int(floor(u))) as any).mul(0.94).add(0.03);
    const inBar = smoothstep(0.17, fwidth(u).add(0.17), abs(fract(u).sub(0.5)).oneMinus().sub(0.5));
    const up = smoothstep(reading, reading.sub(fwidth(uv().y)), uv().y);
    const hue = mix(color(0xf3ead8), color(0xff5a1f), edge0(0.8, uv().y));
    return mix(color(0x060607), hue.mul(mix(0.07, 1.2, up)), inBar);
  })();
  const meter = new THREE.Mesh(new THREE.PlaneGeometry(0.36, 0.16), face);
  meter.position.set(0.32, DECK - 0.25, OUTER + 0.004);
  second.add(meter);
}

// the nine lamps, laid out as the fans are seen from the front: the far row on top
const lamps: { lamp: THREE.MeshBasicNodeMaterial; glow: { value: number }; dull: THREE.Color; lit: THREE.Color; key: THREE.Group }[] = [];
if (fanDial) {
  const SPACE = 0.1;
  // each lamp is in the middle of a small metal button, in a metal collar: the button goes in under a press
  const bulb = new THREE.CylinderGeometry(0.011, 0.011, 0.004, 16);
  const capShape = new THREE.CylinderGeometry(0.027, 0.03, 0.024, 28);
  const collarShape = new THREE.CylinderGeometry(0.037, 0.039, 0.008, 28);
  const brushed = new THREE.MeshStandardNodeMaterial({ color: 0xd4d6dc, roughness: 0.32, metalness: 1 });
  const glowShape = new THREE.CircleGeometry(0.056, 24).rotateX(-Math.PI / 2);
  for (let i = 0; i < FANS; i++) {
    const hue = new THREE.Color(FAN_HUES[i % FAN_HUES.length]);
    // a little above the middle: under them is their name
    const at = V3(0.385 + ((i % GRID) - 1) * SPACE, 0, (Math.floor(i / GRID) - 1) * SPACE - 0.02);
    const lamp = new THREE.MeshBasicNodeMaterial({ color: hue });
    const key = new THREE.Group();
    key.position.copy(at);
    const cap = new THREE.Mesh(capShape, brushed);
    cap.position.y = 0.014;
    const diode = new THREE.Mesh(bulb, lamp);
    diode.position.y = 0.0275;
    key.add(cap, diode);
    const collarRing = new THREE.Mesh(collarShape, brushed);
    collarRing.position.copy(at).y = 0.004;
    fanDial.group.add(collarRing, key);
    // its glow on the plinth round it: soft, and only when it is lit
    const halo = new THREE.MeshBasicNodeMaterial({ color: hue, transparent: true, depthWrite: false });
    const shine = uniform(0);
    halo.opacityNode = float(1).sub(smoothstep(0.35, 1, length(uv().sub(0.5)).mul(2))).mul(shine);
    const glow = new THREE.Mesh(glowShape, halo);
    glow.position.copy(at).y = 0.002;
    fanDial.group.add(glow);
    const press = new THREE.Mesh(new THREE.BoxGeometry(SPACE, 0.06, SPACE), unseen);
    press.position.copy(at).y = 0.02;
    press.visible = false;
    fanDial.group.add(press);
    hot.push({ mesh: press, panel: 'fans', what: 'lamp', fan: i });
    lamps.push({ lamp, glow: shine, dull: hue.clone().multiplyScalar(0.22), lit: hue.clone().lerp(new THREE.Color(0xffffff), 0.3), key });
  }
}
// and a button for a puff, the one thing here in colour: pressed, it goes in
const puffCap = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.076, 0.05, 40), new THREE.MeshPhysicalNodeMaterial({ color: 0xff5a1f, roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.15 }));
let pushed = 0; // how far in it is, 0 … 1
if (fanDial) {
  const X = 0.7;
  const seat = new THREE.Mesh(new THREE.CylinderGeometry(0.092, 0.092, 0.012, 40), new THREE.MeshStandardNodeMaterial({ color: 0x25262b, roughness: 0.5 }));
  seat.position.set(X, 0.006, 0);
  puffCap.position.set(X, 0.035, 0);
  const press = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 0.1, 16), unseen);
  press.position.set(X, 0.04, 0);
  press.visible = false;
  fanDial.group.add(seat, puffCap, press);
  hot.push({ mesh: press, panel: 'fans', what: 'puff', fan: -1 });
}
// The wooden plinth's front is a desk too, and says what is on it, printed on the wood in a dark ink: at the left a
// fan, and the section's name in English and in Japanese, then under each control what it is. One sheet for all of it
if (fanDial) {
  const PER_M = 1600; // the print's pixels to a metre
  const X0 = -1.05;
  const X1 = 0.25;
  const Y1 = FLOOR;
  const sheet = document.createElement('canvas');
  sheet.width = Math.round((X1 - X0) * PER_M);
  sheet.height = Math.round(PLINTH * PER_M);
  const print = new THREE.CanvasTexture(sheet);
  print.colorSpace = THREE.SRGBColorSpace;
  print.anisotropy = 8;
  const px = (x: number) => (x - X0) * PER_M;
  const py = (y: number) => (Y1 - y) * PER_M;
  const MID = fanDial.group.position.y; // the controls' height
  const draw = () => {
    const g = sheet.getContext('2d')!;
    g.clearRect(0, 0, sheet.width, sheet.height);
    g.fillStyle = g.strokeStyle = '#2b2119';
    g.globalAlpha = 0.86;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    // the fan: a ring, a hub, and three blades leaning the way it turns
    const TITLE = -0.915;
    const R = 0.056 * PER_M;
    g.save();
    g.translate(px(TITLE), py(FLOOR - 0.092));
    g.lineWidth = 6;
    g.beginPath();
    g.arc(0, 0, R, 0, Math.PI * 2);
    g.stroke();
    g.beginPath();
    g.arc(0, 0, R * 0.14, 0, Math.PI * 2);
    g.fill();
    for (let k = 0; k < 3; k++) {
      g.rotate((Math.PI * 2) / 3);
      g.beginPath();
      g.moveTo(-R * 0.06, -R * 0.2);
      g.bezierCurveTo(-R * 0.5, -R * 0.5, -R * 0.3, -R * 0.84, R * 0.12, -R * 0.8);
      g.bezierCurveTo(R * 0.5, -R * 0.7, R * 0.42, -R * 0.3, R * 0.1, -R * 0.18);
      g.closePath();
      g.fill();
    }
    g.restore();
    g.font = '700 84px Inter, "Helvetica Neue", Helvetica, Arial, sans-serif';
    (g as any).letterSpacing = '9px';
    g.fillText('FANS', px(TITLE) + 4, py(FLOOR - 0.212));
    g.font = '600 62px "Hiragino Sans", "Hiragino Kaku Gothic ProN", "Noto Sans JP", "Yu Gothic", sans-serif';
    (g as any).letterSpacing = '6px';
    g.fillText('送風', px(TITLE) + 3, py(FLOOR - 0.288));
    // a thin rule between the name and what it names
    g.fillRect(px(-0.782), py(FLOOR - 0.035), 3, (PLINTH - 0.07) * PER_M);
    // and the three of them: the dial is all nine's, the lamps one fan's each, the button a burst from them all
    g.font = '600 46px Inter, "Helvetica Neue", Helvetica, Arial, sans-serif';
    (g as any).letterSpacing = '7px';
    const names: [string, number][] = [['MAIN', 0], ['EACH', 0.385], ['BURST', 0.7]];
    for (const [name, x] of names) g.fillText(name, px(fanDial.group.position.x + x) + 3, py(MID - 0.142));
    print.needsUpdate = true;
  };
  draw();
  void Promise.all([document.fonts.load('700 84px Inter'), document.fonts.load('600 46px Inter')]).then(draw);
  const printed = new THREE.Mesh(new THREE.PlaneGeometry(X1 - X0, PLINTH), new THREE.MeshBasicNodeMaterial({ map: print, transparent: true, depthWrite: false }));
  printed.position.set((X0 + X1) / 2, FLOOR - PLINTH / 2, OUTER + 0.0015);
  scene.add(printed);
}

// and top left on the black block the lights' buttons: a white one for the stroboscope, and beside it four small
// ones, one a spot and in its colour. Each is in while its light is on, and lit then
// ?strobe: on from the start where a script drives the page, for a clip or a grab. For whoever follows a link it
// waits for their first press or key: nothing flashes at someone who has not touched it
let strobing = query.has('strobe') && navigator.webdriver;
if (query.has('strobe') && !navigator.webdriver) {
  const arm = () => { strobing = true; window.removeEventListener('pointerup', arm); window.removeEventListener('keyup', arm); };
  window.addEventListener('pointerup', arm);
  window.addEventListener('keyup', arm);
}
const spotOn = [true, true, true, true];
function makeButton(x: number, y: number, r: number, hue: number, what: Control, k: number) {
  const group = new THREE.Group();
  group.position.set(x, y, OUTER);
  group.rotation.x = Math.PI / 2;
  const plastic = new THREE.MeshPhysicalNodeMaterial({ color: hue, roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.15 });
  const glow = uniform(0);
  plastic.emissiveNode = color(hue).mul(glow);
  const cap = new THREE.Mesh(new THREE.CylinderGeometry(r, r * 1.08, 0.05, 40), plastic);
  const seat = new THREE.Mesh(new THREE.CylinderGeometry(r * 1.3, r * 1.3, 0.012, 40), new THREE.MeshStandardNodeMaterial({ color: 0x25262b, roughness: 0.5 }));
  seat.position.y = 0.006;
  cap.position.y = 0.035;
  const press = new THREE.Mesh(new THREE.CylinderGeometry(r * 1.45, r * 1.45, 0.1, 16), unseen);
  press.position.y = 0.04;
  press.visible = false;
  group.add(seat, cap, press);
  second.add(group);
  hot.push({ mesh: press, panel: 'tub', what, fan: k });
  /** In as far as it is on, and all the way under a finger. */
  if (what === 'strobe') {
    // a flash on it, in black
    const bolt = new THREE.Shape([[0.16, 0.5], [-0.26, -0.06], [-0.02, -0.06], [-0.16, -0.5], [0.26, 0.09], [0.02, 0.09]].map(([bx, by]) => new THREE.Vector2(bx * r * 1.25, by * r * 1.25)));
    const sign = new THREE.Mesh(new THREE.ShapeGeometry(bolt).rotateX(-Math.PI / 2), new THREE.MeshBasicNodeMaterial({ color: 0x17181c }));
    sign.position.y = 0.0256;
    cap.add(sign);
  }
  const set = (isOn: boolean, held: boolean, lit: number) => {
    cap.position.y += (0.035 - (held ? 0.022 : isOn ? 0.012 : 0) - cap.position.y) * 0.4;
    glow.value = lit;
  };
  return { set };
}
const strobeButton = PARK ? makeButton(-0.82, DECK - 0.32, 0.07, 0xe9e6df, 'strobe', -1) : null;
const spotButtons = PARK ? [0xff2d95, 0x22d3ee, 0xffd60a, 0x8b5cf6].map((hue, k) => makeButton(-0.62 + k * 0.125, DECK - 0.32, 0.04, hue, 'spot', k)) : [];
// Under the meter the music's keys, as a stereo has them: back a track, play or pause, on a track. Metal, each with
// its sign on it in black; the middle one's is lit orange while it plays. Over them the track's number and name
const TRI = 0.011; // half a sign's height
const arrow = (cx: number, way: number) => new THREE.Shape([new THREE.Vector2(cx - way * 0.009, TRI), new THREE.Vector2(cx - way * 0.009, -TRI), new THREE.Vector2(cx + way * 0.01, 0)]);
const bar = (cx: number) => new THREE.Shape([new THREE.Vector2(cx - 0.0026, TRI), new THREE.Vector2(cx - 0.0026, -TRI), new THREE.Vector2(cx + 0.0026, -TRI), new THREE.Vector2(cx + 0.0026, TRI)]);
const keyMetal = new THREE.MeshStandardNodeMaterial({ color: 0xc9ccd3, roughness: 0.34, metalness: 1 });
function makeKey(x: number, what: Control, sign: THREE.Shape[]) {
  const group = new THREE.Group();
  group.position.set(x, DECK - 0.455, OUTER);
  group.rotation.x = Math.PI / 2;
  const cap = new THREE.Mesh(new RoundedBoxGeometry(0.092, 0.03, 0.056, 4, 0.007), keyMetal);
  const seat = new THREE.Mesh(new THREE.BoxGeometry(0.102, 0.008, 0.066), new THREE.MeshStandardNodeMaterial({ color: 0x25262b, roughness: 0.5 }));
  seat.position.y = 0.004;
  const glow = uniform(0);
  const ink = new THREE.MeshBasicNodeMaterial();
  ink.colorNode = mix(color(0x17181c), color(0xff5a1f).mul(1.6), glow);
  const mark = new THREE.Mesh(new THREE.ShapeGeometry(sign).rotateX(-Math.PI / 2), ink);
  mark.position.y = 0.0153;
  cap.add(mark);
  const press = new THREE.Mesh(new THREE.BoxGeometry(0.108, 0.09, 0.08), unseen);
  press.position.y = 0.03;
  press.visible = false;
  group.add(seat, cap, press);
  second.add(group);
  hot.push({ mesh: press, panel: 'tub', what, fan: -1 });
  /** In while it is on, further under a finger; its sign lit as far as `lit`. */
  return { set(isOn: boolean, held: boolean, lit: number) {
    cap.position.y += (0.021 - (held ? 0.011 : isOn ? 0.005 : 0) - cap.position.y) * 0.4;
    glow.value = lit;
  } };
}
const prevKey = MUSIC ? makeKey(0.21, 'prev', [bar(-0.0125), arrow(0.003, -1)]) : null;
const playKey = MUSIC ? makeKey(0.32, 'play', [arrow(-0.0125, 1), bar(0.008), bar(0.0165)]) : null;
const nextKey = MUSIC ? makeKey(0.43, 'next', [arrow(-0.003, 1), bar(0.0125)]) : null;
/** The readout between the meter and the keys: which track, redrawn when it is another. */
let readTrack = () => {};
if (MUSIC) {
  const sheet = document.createElement('canvas');
  sheet.width = 576;
  sheet.height = 64;
  const print = new THREE.CanvasTexture(sheet);
  print.colorSpace = THREE.SRGBColorSpace;
  print.anisotropy = 8;
  const readout = new THREE.Mesh(new THREE.PlaneGeometry(0.36, 0.04), new THREE.MeshBasicNodeMaterial({ map: print, transparent: true, depthWrite: false }));
  readout.position.set(0.32, DECK - 0.372, OUTER + 0.004);
  second.add(readout);
  let shown = -1;
  const draw = () => {
    const g = sheet.getContext('2d')!;
    g.clearRect(0, 0, sheet.width, sheet.height);
    g.textBaseline = 'middle';
    g.font = '600 40px Inter, "Helvetica Neue", Helvetica, Arial, sans-serif';
    g.letterSpacing = '6px';
    g.fillStyle = '#ff5a1f';
    g.fillText(String(shown + 1).padStart(2, '0'), 2, 34);
    g.fillStyle = '#f4f2ec';
    g.fillText(music.tracks[shown].toUpperCase(), 84, 34);
    print.needsUpdate = true;
  };
  readTrack = () => { if (shown !== music.track) { shown = music.track; draw(); } };
  readTrack();
  void document.fonts.load('600 40px Inter').then(draw);
}
// The block's front is laid out as a mixing desk's is: a thin white line round each group of controls, open where
// its name is printed, in English and in Japanese
if (PARK) {
  const ink = new THREE.LineBasicNodeMaterial({ color: 0xf4f2ec, transparent: true, opacity: 0.7 });
  const PER_M = 1600; // the print's pixels to a metre
  const WIDE = 832;
  const HIGH = 112;
  const ROUND = 0.035;
  const section = (name: string, ja: string, x0: number, x1: number, y0: number, y1: number) => {
    const sheet = document.createElement('canvas');
    sheet.width = WIDE;
    sheet.height = HIGH;
    const print = new THREE.CanvasTexture(sheet);
    print.colorSpace = THREE.SRGBColorSpace;
    print.anisotropy = 8;
    const from = x0 + 0.07; // where the name starts
    const label = new THREE.Mesh(new THREE.PlaneGeometry(WIDE / PER_M, HIGH / PER_M), new THREE.MeshBasicNodeMaterial({ map: print, transparent: true, depthWrite: false }));
    label.position.set(from + WIDE / PER_M / 2, y1, OUTER + 0.003);
    const line = new THREE.Line(new THREE.BufferGeometry(), ink);
    line.position.z = OUTER + 0.003;
    second.add(label, line);
    const draw = () => {
      const g = sheet.getContext('2d')!;
      g.clearRect(0, 0, WIDE, HIGH);
      g.textBaseline = 'middle';
      g.fillStyle = '#f4f2ec';
      g.font = '600 62px Inter, "Helvetica Neue", Helvetica, Arial, sans-serif';
      (g as any).letterSpacing = '7px';
      const latin = g.measureText(name).width;
      g.fillText(name, 0, HIGH / 2 + 3);
      g.font = '600 58px "Hiragino Sans", "Hiragino Kaku Gothic ProN", "Noto Sans JP", "Yu Gothic", sans-serif';
      (g as any).letterSpacing = '3px';
      const kana = g.measureText(ja).width;
      g.fillText(ja, latin + 20, HIGH / 2 + 3);
      print.needsUpdate = true;
      // the line: from after the name, round the four corners, and back to just before it
      const points: THREE.Vector3[] = [V3(from + (latin + 20 + kana) / PER_M + 0.03, y1, 0)];
      const corners: [number, number, number][] = [[x1 - ROUND, y1 - ROUND, 0.5], [x1 - ROUND, y0 + ROUND, 0], [x0 + ROUND, y0 + ROUND, -0.5], [x0 + ROUND, y1 - ROUND, -1]];
      for (const [cx, cy, turn] of corners) {
        for (let k = 0; k <= 6; k++) {
          const a = (turn - k / 12) * Math.PI;
          points.push(V3(cx + Math.cos(a) * ROUND, cy + Math.sin(a) * ROUND, 0));
        }
      }
      points.push(V3(from - 0.03, y1, 0));
      line.geometry.dispose();
      line.geometry = new THREE.BufferGeometry().setFromPoints(points);
    };
    draw();
    void document.fonts.load('600 62px Inter').then(draw);
  };
  section('LIGHT', '照明', -1.0, -0.12, DECK - 0.57, DECK - 0.07);
  // the four spots' buttons are joined by a line under them, and the line goes down to a lamp: a bulb, its cap, and
  // three rays
  {
    const Y = DECK - 0.32;
    const xs = [0, 1, 2, 3].map((k) => -0.62 + k * 0.125);
    const mid = (xs[0] + xs[3]) / 2;
    const marks: THREE.Vector3[] = [V3(xs[0], Y - 0.105, 0), V3(xs[3], Y - 0.105, 0), V3(mid, Y - 0.105, 0), V3(mid, Y - 0.13, 0)];
    for (const x of xs) marks.push(V3(x, Y - 0.07, 0), V3(x, Y - 0.105, 0));
    const bulb = V3(mid, Y - 0.165, 0);
    const R = 0.024;
    // the bulb, open at the top where its cap is (it hangs from the line), and the cap
    for (let k = 0; k < 16; k++) {
      const a = (0.5 + 0.16 + (k / 16) * 1.68) * Math.PI;
      const b = (0.5 + 0.16 + ((k + 1) / 16) * 1.68) * Math.PI;
      marks.push(V3(bulb.x + Math.cos(a) * R, bulb.y + Math.sin(a) * R, 0), V3(bulb.x + Math.cos(b) * R, bulb.y + Math.sin(b) * R, 0));
    }
    marks.push(V3(mid - 0.012, Y - 0.137, 0), V3(mid + 0.012, Y - 0.137, 0), V3(mid - 0.012, Y - 0.13, 0), V3(mid + 0.012, Y - 0.13, 0));
    for (const a of [-0.25, -0.5, -0.75]) marks.push(V3(bulb.x + Math.cos(a * Math.PI) * (R + 0.012), bulb.y + Math.sin(a * Math.PI) * (R + 0.012), 0), V3(bulb.x + Math.cos(a * Math.PI) * (R + 0.03), bulb.y + Math.sin(a * Math.PI) * (R + 0.03), 0));
    const drawn = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(marks), ink);
    drawn.position.z = OUTER + 0.003;
    second.add(drawn);
  }
  if (MUSIC) section('SOUND', '音響', 0.05, 1.03, DECK - 0.57, DECK - 0.07);
  section('CAROUSEL', '回転木馬', -1.0, -0.12, DECK - 1.19, DECK - 0.72);
  // and what it is and who made it, printed low on the block's other side, under the long tube
  {
    const sheet = document.createElement('canvas');
    sheet.width = 1600;
    sheet.height = 330;
    const print = new THREE.CanvasTexture(sheet);
    print.colorSpace = THREE.SRGBColorSpace;
    print.anisotropy = 8;
    const draw = () => {
      const g = sheet.getContext('2d')!;
      g.clearRect(0, 0, sheet.width, sheet.height);
      g.fillStyle = '#f4f2ec';
      g.textBaseline = 'alphabetic';
      g.font = '700 150px "IBM Plex Sans", Inter, "Helvetica Neue", Helvetica, Arial, sans-serif';
      (g as any).letterSpacing = '3px';
      g.fillText('PARTY MACHINE', 0, 170);
      const wide = g.measureText('PARTY MACHINE').width;
      // the mark, small and up at the top of the capitals
      g.font = '700 50px "IBM Plex Sans", Inter, "Helvetica Neue", Helvetica, Arial, sans-serif';
      (g as any).letterSpacing = '2px';
      g.fillText('TM', wide + 12, 100);
      g.font = '600 38px Inter, "Helvetica Neue", Helvetica, Arial, sans-serif';
      (g as any).letterSpacing = '9px';
      g.fillText('THEO TILLBERG 2026', 5, 252);
      print.needsUpdate = true;
    };
    draw();
    void Promise.all([document.fonts.load('700 150px "IBM Plex Sans"'), document.fonts.load('600 38px Inter')]).then(draw);
    const plate = new THREE.Mesh(new THREE.PlaneGeometry(1, 330 / 1600), new THREE.MeshBasicNodeMaterial({ map: print, transparent: true, depthWrite: false, opacity: 0.9 }));
    plate.rotation.y = Math.PI / 2;
    plate.position.set(OUTER + 0.003, DECK - 1.08, 0.47);
    second.add(plate);
  }
}
// someone who has asked for less motion gets the flash on the beats only, two a second, and a room that does not
// shake or go soft. It is asked every frame: the setting can change while the page is open
const calm = window.matchMedia('(prefers-reduced-motion: reduce)');

// Helium balloons: five of rubber in the first room, tied to the two near rails of the net's frame and clear of the
// swing, and three of foil in the discotheque, tied to its deck. ?balloons=0 is without, ?balloons=play or
// ?balloons=disco the one room's only
const balloonSets: ReturnType<typeof makeBalloons>[] = [];
{
  const wanted = query.get('balloons');
  const RAIL = HALF - 0.007;
  const fanJets = Array.from({ length: FANS }, (_, f) => ({ x: fanAt(f)[0], z: fanAt(f)[1], wide: 0.33, power: 0 }));
  const tubJet = [{ x: 0, z: 0, wide: 0.45, power: 0 }];
  // every balloon is foil, gold or silver
  const GOLD = 0xf0c14a;
  const SILVER = 0xd9dce3;
  if (!DRUM && !ghost && NET > 0 && wanted !== '0' && wanted !== 'disco') {
    balloonSets.push(makeBalloons({
      room: scene, origin: V3(0, 0, 0), slot: 0, floor: FLOOR + NET, knot: 'rail', mouth: [0.3, 0],
      tied: [[-RAIL, -0.7, 1.05, GOLD], [-RAIL, -0.2, 0.7, SILVER], [-RAIL, 0.88, 1.15, GOLD], [0.5, RAIL, 0.85, SILVER], [0.9, RAIL, 1.1, GOLD]],
      jets: () => { fanJets.forEach((jet, f) => { jet.power = fanLevel[f].value + fanPuff[f].value * 0.25; }); return fanJets; },
      // foil here too: in a lit room it is the room it shows
      skin: (hue) => new THREE.MeshPhysicalNodeMaterial({ color: hue, roughness: 0.14, metalness: 1, envMapIntensity: 1.5 }),
    }));
  }
  if (PARK && !ghost && wanted !== '0' && wanted !== 'play') {
    balloonSets.push(makeBalloons({
      room: second, origin: V3(ROOM_X, ROOM_Y, 0), slot: 5, floor: DECK, knot: 'eye',
      tied: [[-0.92, 0.35, 0.42, SILVER], [0.68, -0.92, 0.55, GOLD], [0.92, 0.62, 0.36, SILVER]],
      // the tub's fan, when it goes off
      jets: () => { tubJet[0].power = (params.geyser.value / GEYSER) * 2.5; return tubJet; },
      hung: [{ at: V3(BALL_AT.x - ROOM_X, BALL_AT.y - ROOM_Y, BALL_AT.z), r: BALL }],
      // foil, to throw the room's lights back
      skin: (hue) => {
        const foil = new THREE.MeshPhysicalNodeMaterial({ color: hue, roughness: 0.16, metalness: 1, envMapIntensity: 0.4 });
        foil.emissiveNode = sparkle(positionWorld).mul(0.35).add(color(hue).mul(flash).mul(0.5));
        return foil;
      },
    }));
  }
}

// ---- the page

const on = new Array<boolean>(FANS).fill(true);
const TUBE = tubes.length > 0;
let piping = TUBE; // are the tubes drawing air
// the drum, rad/s: under about 3.1 it tumbles, over it it is a centrifuge. The tub: at 4.5 the cloth rides round in it, faster and it climbs the wall and is thrown out over the rim
let spin = DRUM ? 2.6 : 4.5;
let level = ghost ? 0.5 : 1; // the dial: how hard a running fan blows, 0 … 2 of the usual. The ball is light: a ghost needs less

const LEVEL_MAX = 2;
const SPIN_MAX = 10;
function setTube(run: boolean) {
  piping = run && TUBE;
}
function setSpin(v: number) {
  spin = THREE.MathUtils.clamp(v, 0, SPIN_MAX);
}
// ?spin=5 the drum's speed
setSpin(asked('spin', spin));
// the number row and the number pad both, laid out as the number pad is: 7 8 9 the far row, 1 2 3 the near one
function fanOfKey(k: number) { return (GRID - 1 - Math.floor((k - 1) / GRID)) * GRID + ((k - 1) % GRID); }
function setFan(i: number, run: boolean) {
  on[i] = run;
}
/** '101010101', in pad order, or one boolean for all of them. */
function setFans(pattern: string | boolean) {
  for (let i = 0; i < FANS; i++) on[i] = typeof pattern === 'boolean' ? pattern : pattern[i] === '1';
}
function setLevel(v: number) {
  level = THREE.MathUtils.clamp(v, 0, LEVEL_MAX);
}
let burst = 0; // a puff from the tub's fan, asked for by hand
// a burst from one fan, or from all of them, running or not
function puff(i?: number, strength = 9) {
  if (i === undefined) { burst = GEYSER; pushed = 1; }
  for (let f = 0; f < FANS; f++) if (i === undefined || i === f) fanPuff[f].value = Math.max(fanPuff[f].value, strength);
}
// a blast of air along the ray under the pointer, away from the eye
const ray = new THREE.Raycaster();
// The controls again, large, bottom left on the page (./hud.ts): for a finger, which is wider than a dial here is.
// A tap on a group's part of the desk brings that group up, and so does a finger that finds a control; ?hud has it
// for a mouse too. Each group's part of a front face is where a tap brings it up, and what is then shown of it: the
// fans' are on the left of a long plinth. The faces are all at z = OUTER
const PARTS: Record<string, { tap: Part; view: Part }> = {};
if (!DRUM) PARTS.fans = { tap: [-OUTER, OUTER, FLOOR - PLINTH, FLOOR], view: [-1.05, 0.25, FLOOR - PLINTH, FLOOR] };
if (PARK) {
  PARTS.light = { tap: [ROOM_X - 1.0, ROOM_X - 0.12, ROOM_Y + DECK - 0.57, ROOM_Y + DECK - 0.07], view: [ROOM_X - 1.03, ROOM_X - 0.09, ROOM_Y + DECK - 0.6, ROOM_Y + DECK - 0.04] };
  PARTS.carousel = { tap: [ROOM_X - 1.0, ROOM_X - 0.12, ROOM_Y + DECK - 1.19, ROOM_Y + DECK - 0.72], view: [ROOM_X - 1.03, ROOM_X - 0.09, ROOM_Y + DECK - 1.22, ROOM_Y + DECK - 0.69] };
}
if (MUSIC) PARTS.sound = { tap: [ROOM_X + 0.05, ROOM_X + 1.03, ROOM_Y + DECK - 0.57, ROOM_Y + DECK - 0.07], view: [ROOM_X + 0.02, ROOM_X + 1.06, ROOM_Y + DECK - 0.6, ROOM_Y + DECK - 0.04] };
// stacked, the picture fills the page and what is brought up stands on the second room: a little over half the size
// there, which leaves the tub in sight over it
const hud = makeHud(Object.fromEntries(Object.entries(PARTS).map(([id, part]) => [id, part.view])), OUTER, STACK ? 0.55 : 1);
const HUD_ALWAYS = query.has('hud');
const at = new THREE.Vector2();
/** The ray under a point of the page: the eye's, or where the controls are up large, the one that sees those. */
function aim(clientX: number, clientY: number) {
  if (hud.aim(clientX, clientY, at)) ray.setFromCamera(at, hud.camera);
  else ray.setFromCamera(at.set((clientX / window.innerWidth) * 2 - 1, 1 - (clientY / window.innerHeight) * 2), seen());
  return ray.ray;
}
/** The group whose part of the desk is under the pointer: its name, or null. */
function groupUnder(clientX: number, clientY: number) {
  const { origin, direction } = aim(clientX, clientY);
  if (direction.z > -1e-3) return null;
  const far = (OUTER - origin.z) / direction.z;
  const x = origin.x + direction.x * far;
  const y = origin.y + direction.y * far;
  for (const [id, { tap: [x0, x1, y0, y1] }] of Object.entries(PARTS)) if (x > x0 && x < x1 && y > y0 && y < y1) return id;
  return null;
}
function poke(clientX: number, clientY: number, strength = 10) {
  aim(clientX, clientY);
  params.pokeFrom.value.copy(ray.ray.origin);
  params.pokeDir.value.copy(ray.ray.direction);
  params.poke.value = strength;
}

// It begins when there is a picture and nothing over it: then the cloths are let go of, one at a time
let carded = false; // the card that asks for sound is up, or is to come up
let whenDrawn = () => {}; // what waits for the picture: the card
let drawn = false;
let begun = false;
music.hold(true); // until the picture is up and has run a little: the page is held up building it
function begin() {
  if (begun || carded || !drawn) return;
  begun = true;
  letGo();
}
// the music starts with the first press or key: a browser plays nothing before one
let showMute = () => {}; // the page's sound button, kept as the dial is
let fresh = false; // it began with this very press: a press on the play key is then not also a pause
if (MUSIC) {
  // When a gesture did not open the sound (a browser that wants a plain tap, a phone after a call or the lock screen),
  // a button in the middle of the page says so: one tap on it and it plays. As on days 14 and 18
  const soundButton = document.createElement('button');
  soundButton.type = 'button';
  soundButton.className = 'start';
  soundButton.innerHTML =
    '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z"/><path d="M15.5 9a4 4 0 0 1 0 6M18.5 6.5a7.5 7.5 0 0 1 0 11"/></svg>Tap for sound';
  document.body.append(soundButton);
  let asking = 0;
  const ask = () => {
    clearTimeout(asking);
    // a moment after the gesture: is it playing? Playing, the button goes at once
    // nor while the card is up: that asks already, and a finger put down on it that ends in no click (a drag, a long
    // press) has made the sound and not opened it
    if (!music.locked || carded) soundButton.classList.remove('show');
    else asking = window.setTimeout(() => soundButton.classList.toggle('show', music.locked && !carded), 500);
  };
  music.watch(() => { say(`audio ${music.state}`); ask(); });
  document.addEventListener('visibilitychange', ask);

  // Before anything else a frosted card in the middle: this one is with sound. A click or a tap anywhere, or a key,
  // takes it away and, being a press, starts the music; that press does nothing else (but on Mute, see below). Every visit, since every visit
  // starts silent (days 14 and 18). ?nocard leaves it out, and a script that drives the page never gets it: grabs
  const SPEAKER = '<path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z"/>';
  const WAVES = '<path d="M15.5 9a4 4 0 0 1 0 6M18.5 6.5a7.5 7.5 0 0 1 0 11"/>';
  if (!query.has('clean') && !query.has('nocard') && !navigator.webdriver) {
    const card = document.createElement('div');
    card.className = 'soundcard';
    card.innerHTML = `<div class="card"><svg width="72" height="72" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="0.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${SPEAKER}${WAVES}</svg><b>Party needs sound</b><i lang="ja">パーティーには音が必要</i><span class="choice"><button type="button" class="ok">OK</button><button type="button" class="mute">Mute</button></span></div>`;
    carded = true;
    // Two ways out of it: OK, which is also anywhere else on the page and any key, and Mute, which goes on without
    // the sound: turned off as the button top right turns it off, to be turned on there. It is off from the moment
    // the finger is on Mute, before a note is played; a finger that then goes elsewhere has it back
    const onMute = (e: Event) => e.target instanceof Element && e.target.closest('.mute') !== null;
    let hushed = false;
    let did = false; // it was on, and this turned it off
    const hush = (on: boolean) => {
      if (on === hushed) return;
      hushed = on;
      if (on) did = music.volume > 0;
      if (did) music.mute();
      showMute();
    };
    const lift = (e: Event) => {
      hush(onMute(e));
      carded = false;
      begin();
      ask();
      card.classList.add('gone');
      window.removeEventListener('keydown', lift);
      card.removeEventListener('click', lift);
      window.setTimeout(() => card.remove(), 500);
    };
    card.addEventListener('pointerdown', (e) => { hush(onMute(e)); e.stopPropagation(); });
    card.addEventListener('click', lift);
    // It comes with the picture and not before: over a drawing that is still warming up it asked for a tap that
    // started the music a long while before there was anything to dance to
    whenDrawn = () => {
      window.addEventListener('keydown', lift);
      document.body.append(card);
    };
  }

  // and top right on the page a button for the sound: off, and on again where the dial was
  const muteButton = document.createElement('button');
  muteButton.type = 'button';
  muteButton.id = 'mute';
  muteButton.className = 'round';
  muteButton.title = 'Sound on or off';
  document.body.append(muteButton);
  let quiet: boolean | null = null;
  showMute = () => {
    if (quiet === (music.volume === 0)) return;
    quiet = music.volume === 0;
    muteButton.setAttribute('aria-pressed', String(!quiet));
    muteButton.classList.toggle('off', quiet);
    muteButton.innerHTML = `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${SPEAKER}${quiet ? '<path d="M16 9.5l5 5M21 9.5l-5 5"/>' : WAVES}</svg>`;
  };
  showMute();
  muteButton.addEventListener('click', () => { music.mute(); showMute(); });
  // a finger coming down is not a gesture to a phone's browser: one lifted is, and a click. All of them are tried
  for (const first of ['pointerdown', 'pointerup', 'keydown', 'touchend', 'click'] as const) {
    window.addEventListener(first, () => {
      if (!drawn) return; // nothing plays before there is a picture
      if (music.start()) { fresh = true; setTimeout(() => { fresh = false; }, 0); }
      ask();
    }, { capture: true, passive: true });
  }
}
// ?volume=1 the music's dial, 0 … 1; ?track=2 which track, 1 … 3 (1 … 5 with ?tracks=all)
music.setVolume(asked('volume', music.volume));
if (asked('track', 0) >= 1) music.setTrack(asked('track', 1) - 1);
window.addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return; // the browser's own: back, save, reload
  const digit = e.code.match(/^(?:Digit|Numpad)([1-9])$/);
  if (digit) {
    const i = fanOfKey(Number(digit[1]));
    if (e.shiftKey) setFan(i, !on[i]);
    else if (!e.repeat) puff(i);
  }
  if (e.code === 'Space') { e.preventDefault(); if (!e.repeat) puff(); }
  if (e.code === 'ArrowUp') { e.preventDefault(); setLevel(level + 0.1); }
  if (e.code === 'ArrowDown') { e.preventDefault(); setLevel(level - 0.1); }
  if (e.code === 'KeyR') { reset(); letGo(); for (const set of balloonSets) set.reset(); }
  if (e.code === 'KeyM' && !e.repeat) music.mute();
  if (e.code === 'KeyN' && !e.repeat && MUSIC) music.setTrack(music.track + 1);
  if (e.code === 'KeyB' && !e.repeat && MUSIC) music.setTrack(music.track - 1);
  if (e.code === 'KeyP' && !e.repeat && MUSIC && !fresh) music.pause();
  if (e.code === 'KeyS' && !e.repeat && PARK) strobing = !strobing;
  if (e.code === 'KeyT' && !e.repeat) setTube(!piping);
  // `=`: one dot of the picture to a pixel of the page, or two. Never more than two: a phone's three are not seen, and are paid for
  if (e.key === '=' && !e.repeat) {
    pixels = pixels > 1 ? 1 : 2;
    renderer.setPixelRatio(pixels);
    resize();
    say(`pixel ratio ${pixels}`);
  }
  if ((DRUM || PARK) && e.code === 'ArrowRight') { e.preventDefault(); setSpin(spin + 0.2); }
  if ((DRUM || PARK) && e.code === 'ArrowLeft') { e.preventDefault(); setSpin(spin - 0.2); }
});
// Which fan is under the pointer: its number, `FANS` for the one in the tub's floor, -1 for none. Whatever is in the
// air over it is looked through: the fans are what is there to press
const plateAt = new THREE.Plane();
const hit = new THREE.Vector3();
function fanUnder(clientX: number, clientY: number) {
  aim(clientX, clientY);
  // by the drum the plate stands on its edge, to the left
  if (ray.ray.intersectPlane(plateAt.set(DRUM ? V3(1, 0, 0) : V3(0, 1, 0), -FLOOR), hit)) {
    for (let i = 0; i < FANS; i++) {
      const [cx, cz] = fanAt(i);
      if (Math.hypot((DRUM ? -hit.y : hit.x) - cx, hit.z - cz) < FAN_RADIUS + 0.02) return i;
    }
  }
  // the tub's is down in the block: a press anywhere in the tub's mouth is a press on it
  if (PARK && ray.ray.intersectPlane(plateAt.set(V3(0, 1, 0), -(ROOM_Y + DECK)), hit) && Math.hypot(hit.x - ROOM_X, hit.z) < TUB_RIM - 0.03) return FANS;
  return -1;
}
/** The balloon under the pointer, the nearest of either room's: a press on it, or null. */
function balloonUnder(clientX: number, clientY: number) {
  aim(clientX, clientY);
  let best: { press: () => void; along: number } | null = null;
  for (const set of balloonSets) {
    const found = set.under(ray.ray);
    if (found && (!best || found.along < best.along)) best = { press: () => set.press(found.i), along: found.along };
  }
  return best;
}
// a press that does not turn into a drag: on a fan it turns it on or off (the tub's goes off once), anywhere else
// it is a poke. A drag stays the camera's
let down: { x: number; y: number; t: number } | null = null;
// A press on a dial, a lamp or the button on the plinths is theirs, and not the camera's: a dial is turned by
// dragging up or to the right, a lamp turns its fan on or off, the button is a puff as it goes down
let grab: { panel: Panel; what: Control; fan: number; id: number; x: number; y: number; from: number; moved: boolean; far: boolean; touch: boolean } | null = null;
const panelUnder = (clientX: number, clientY: number) => {
  aim(clientX, clientY);
  const found = ray.intersectObjects(hot.map((h) => h.mesh), false)[0];
  return found ? hot.find((h) => h.mesh === found.object)! : null;
};
canvas.addEventListener('pointerdown', (e) => {
  const on = panelUnder(e.clientX, e.clientY);
  if (!on) return;
  grab = { ...on, id: e.pointerId, x: e.clientX, y: e.clientY, from: on.panel === 'fans' ? level : on.panel === 'tub' ? spin : music.volume, moved: false, far: false, touch: e.pointerType === 'touch' };
  if (on.what === 'puff') puff();
  if (on.what === 'strobe') strobing = !strobing;
  if (on.what === 'spot') spotOn[on.fan] = !spotOn[on.fan];
  if (on.what === 'play' && !fresh) music.pause();
  if (on.what === 'prev') music.setTrack(music.track - 1);
  if (on.what === 'next') music.setTrack(music.track + 1);
  controls.enabled = false;
  // and that is all: what was hit is what was meant. The group comes up large for a tap beside its controls, not on one
  // the pointer is the control's until it is let go of, wherever that is: over a button of the page, or off it
  canvas.setPointerCapture(e.pointerId);
}, { capture: true });
canvas.addEventListener('pointermove', (e) => {
  if (!grab || e.pointerId !== grab.id) return;
  const by = e.clientX - grab.x + grab.y - e.clientY;
  if (Math.abs(by) > 4) grab.moved = true;
  // a finger on a lamp is not as still as a mouse: it has to go somewhere to have meant something else
  if (Math.hypot(e.clientX - grab.x, e.clientY - grab.y) > (grab.touch ? 16 : 4)) grab.far = true;
  if (grab.what !== 'dial' || !grab.moved) return;
  if (grab.panel === 'fans') setLevel(grab.from + (by / 150) * LEVEL_MAX);
  else if (grab.panel === 'tub') setSpin(grab.from + (by / 150) * SPIN_MAX);
  else music.setVolume(grab.from + by / 150);
});
/** Let go of the control. `done` is a finger lifted; a press that was taken away (cancelled, the capture lost) does nothing. */
function release(done: boolean) {
  if (!grab) return false;
  if (done && grab.what === 'lamp' && !grab.far) setFan(grab.fan, !on[grab.fan]);
  if (canvas.hasPointerCapture(grab.id)) canvas.releasePointerCapture(grab.id);
  grab = null;
  controls.enabled = true;
  return true;
}
canvas.addEventListener('pointercancel', () => release(false));
canvas.addEventListener('lostpointercapture', () => release(false));
// The swing can be taken hold of, by its bar or a rod: it goes where the pointer does, round its axle, and is let go
// with the speed it had. So it can be swung higher, or stopped; left alone it finds its own swing again
const swingEnds = [V3(0, 0, 0), V3(0, 0, 0), V3(0, 0, 0), V3(0, 0, 0)]; // the axle's two ends, the bar's two
const nearest = V3(0, 0, 0);
/** Where on the swing the pointer is: the z of that point, or null when it is not on it. */
function swingUnder(clientX: number, clientY: number) {
  if (!SWING || hud.has(clientX, clientY)) return null;
  const line = aim(clientX, clientY);
  const a = swingAngle();
  for (const [k, z] of [-SWING_HALF, SWING_HALF].entries()) {
    swingEnds[k].set(SWING_AT.x, SWING_AT.y, SWING_AT.z + z);
    swingEnds[k + 2].set(SWING_AT.x + SWING_LENGTH * Math.sin(a), SWING_AT.y - SWING_LENGTH * Math.cos(a), SWING_AT.z + z);
  }
  // the bar is a hand wide to the pointer, a rod half that
  for (const [from, to, reach] of [[2, 3, 0.09], [0, 2, 0.05], [1, 3, 0.05]]) {
    if (line.distanceSqToSegment(swingEnds[from], swingEnds[to], undefined, nearest) < reach * reach) return nearest.z;
  }
  return null;
}
let swingHeld: { id: number; z: number } | null = null;
/** Where the pointer has the swing: the angle at which it is under it, in the plane it was taken in. */
function swingTo(clientX: number, clientY: number) {
  const { origin, direction } = aim(clientX, clientY);
  if (!swingHeld || Math.abs(direction.z) < 0.08) return; // seen from the side there is no telling
  const far = (swingHeld.z - origin.z) / direction.z;
  const angle = Math.atan2(origin.x + direction.x * far - SWING_AT.x, SWING_AT.y - (origin.y + direction.y * far));
  swingHand.aim = THREE.MathUtils.clamp(angle, SWING_MOST[0], SWING_MOST[1]);
}
canvas.addEventListener('pointerdown', (e) => {
  if (grab || swingHeld) return;
  const z = swingUnder(e.clientX, e.clientY);
  if (z === null) return;
  swingHeld = { id: e.pointerId, z };
  swingHand.aim = swingAngle();
  swingHand.held = true;
  controls.enabled = false;
  canvas.style.cursor = 'grabbing';
  canvas.setPointerCapture(e.pointerId);
}, { capture: true });
canvas.addEventListener('pointermove', (e) => { if (swingHeld && e.pointerId === swingHeld.id) swingTo(e.clientX, e.clientY); });
for (const lifted of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) {
  canvas.addEventListener(lifted, (e) => {
    if (!swingHeld || e.pointerId !== swingHeld.id) return;
    if (canvas.hasPointerCapture(swingHeld.id)) canvas.releasePointerCapture(swingHeld.id);
    swingHeld = null;
    swingHand.held = false;
    controls.enabled = true;
    canvas.style.cursor = '';
  });
}
// The machine is there to be pressed, poked, swung and turned up: a finger or a mouse that comes down on the rooms
// or their plinths does not turn the view, one on the black round them does. Two fingers zoom wherever they are
const BODIES = PARK
  ? [new THREE.Box3(V3(-OUTER, FLOOR - PLINTH, -OUTER), V3(OUTER, HALF, OUTER)), new THREE.Box3(V3(ROOM_X - OUTER, ROOM_Y + FLOOR - PLINTH, -OUTER), V3(ROOM_X + OUTER, ROOM_Y + HALF, OUTER))]
  : [FRAME];
const onMachine = (clientX: number, clientY: number) => {
  aim(clientX, clientY);
  return BODIES.some((body) => ray.ray.intersectsBox(body));
};
const fingers = new Set<number>(); // down on the machine
canvas.addEventListener('pointerdown', (e) => {
  // nor does anything that comes down on the controls where they are up large
  if (!hud.has(e.clientX, e.clientY) && !onMachine(e.clientX, e.clientY)) return;
  fingers.add(e.pointerId);
  controls.enableRotate = false;
}, { capture: true });
for (const lifted of ['pointerup', 'pointercancel'] as const) {
  window.addEventListener(lifted, (e) => { if (fingers.delete(e.pointerId) && !fingers.size) controls.enableRotate = true; });
}
canvas.addEventListener('pointerdown', (e) => { down = grab || swingHeld ? null : { x: e.clientX, y: e.clientY, t: performance.now() }; });
canvas.addEventListener('pointerup', (e) => {
  if (grab && e.pointerId !== grab.id) return; // another finger
  if (release(true)) return;
  // a finger is not as still as a mouse, nor as quick
  const touch = e.pointerType === 'touch';
  if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) < (touch ? 16 : 6) && performance.now() - down.t < (touch ? 600 : 350)) {
    const fan = fanUnder(e.clientX, e.clientY);
    const balloon = balloonUnder(e.clientX, e.clientY);
    // beside a control, on its group's part of the desk: the group comes up large, and beside one where it is up
    // already it stays. Anywhere else puts it away
    const group = hud.has(e.clientX, e.clientY) ? hud.open : touch || HUD_ALWAYS ? groupUnder(e.clientX, e.clientY) : null;
    if (group) hud.show(group);
    else hud.hide();
    if (group) { /* that was all */ }
    // a balloon is let go of, and goes up under the lid
    else if (balloon) balloon.press();
    else if (fan === FANS) burst = GEYSER;
    else if (fan >= 0) setFan(fan, !on[fan]);
    else poke(e.clientX, e.clientY);
  }
  down = null;
});
canvas.addEventListener('pointermove', (e) => {
  if (e.pointerType !== 'mouse' || e.buttons) return;
  const panel = panelUnder(e.clientX, e.clientY);
  canvas.style.cursor = panel ? (panel.what === 'dial' ? 'ns-resize' : 'pointer') : swingUnder(e.clientX, e.clientY) !== null ? 'grab' : balloonUnder(e.clientX, e.clientY) || fanUnder(e.clientX, e.clientY) >= 0 ? 'pointer' : '';
});

// ?fan=0.6 the level, ?fans=101010101 which ones run (pad order), ?puff=2 a puff from all every 2 s:
// for clips, where nobody is there to press
setLevel(asked('fan', level));
if (query.has('fans')) setFans(query.get('fans')!);
if (asked('puff', 0) > 0) setInterval(() => puff(), Math.max(0.2, asked('puff', 0)) * 1000);

function resize() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  renderer.setSize(w, h, false);
  // keep the rooms in frame, on a phone held upright too, with some air round them
  const half = Math.max(FIT_HIGH * 1.25, (FIT_WIDE * 1.1) / (w / h));
  camera.top = half;
  camera.bottom = -half;
  camera.left = (-half * w) / h;
  camera.right = (half * w) / h;
  camera.updateProjectionMatrix();
  focus();
}
/** The lens where the first camera is, as far off as frames what that one frames at the point it looks at. */
let roam = false; // ?debug: the view may be moved anywhere
const kept = new THREE.Vector3();
/** What the view turns about is held in the machine's box, and the eye moved with it: a view moved, not turned. */
function keepIn() {
  if (roam) return;
  kept.copy(controls.target).clamp(FRAME.min, FRAME.max).sub(controls.target);
  if (kept.lengthSq() === 0) return;
  controls.target.add(kept);
  camera.position.add(kept);
}
function focus() {
  lensed.value = lensOn ? 1 : 0;
  if (!lensOn) return;
  const far = (camera.top - camera.bottom) / 2 / camera.zoom / Math.tan(THREE.MathUtils.degToRad(degrees) / 2);
  lens.quaternion.copy(camera.quaternion);
  lens.position.copy(controls.target).addScaledVector(camera.getWorldDirection(hit), -far);
  lens.fov = degrees;
  lens.aspect = window.innerWidth / window.innerHeight;
  lens.near = Math.max(0.1, far - 12);
  lens.far = far + 40;
  lens.updateProjectionMatrix();
  lens.updateMatrixWorld();
}
window.addEventListener('resize', resize);
resize();
// with perspective or without: ?debug has the switch, and ?fov starts with it
let showDebugLens = () => {}; // the switch in ?debug, kept as the view is
function showLens() { showDebugLens(); }
// After it is drawn the picture is graded. The scene goes into a picture of its own first; what is bright in it is
// bled out round itself (bloom, threshold and radius), and the whole made lighter or darker (exposure). Then, once
// it is the colours a screen shows: contrast, how much colour, warmer or colder, the blacks lifted, the corners
// darkened, and a little grain, which also keeps the smoke from showing in bands. `POST` is how it comes; ?debug has
// a slider for each and *copy post* for a line to put here. ?post=0 is the picture as it is drawn
type Post = { exposure: number; contrast: number; saturation: number; warmth: number; lift: number; vignette: number; bloom: number; threshold: number; radius: number; grain: number };
const POST: Post = { exposure: 1, contrast: 1.06, saturation: 1.08, warmth: 0, lift: 0, vignette: 0, bloom: 0.2, threshold: 1, radius: 0.63, grain: 0.02 };
/** From, to and by how much each of them is set in ?debug. */
const POST_RANGE: Record<keyof Post, [number, number, number]> = {
  exposure: [0.4, 2, 0.01], contrast: [0.7, 1.6, 0.01], saturation: [0, 2, 0.01], warmth: [-0.25, 0.25, 0.005], lift: [-0.1, 0.25, 0.005],
  vignette: [0, 1, 0.01], bloom: [0, 2, 0.01], threshold: [0, 2, 0.01], radius: [0, 1, 0.01], grain: [0, 0.15, 0.005],
};
const POST_KEYS = Object.keys(POST) as (keyof Post)[];
const graded = Object.fromEntries(POST_KEYS.map((key) => [key, uniform(POST[key])])) as Record<keyof Post, any>;
let postOn = query.get('post') !== '0';
const grainAt = uniform(0); // the grain is moved every frame, or it is dirt on the glass
// The large controls (hud.ts) are drawn over a corner of the scene's picture before it is graded: drawn after, the way
// they are without grading, they would come by way of the renderer's own picture, and that one is empty here
class ScenePass extends THREE.PassNode {
  updateBefore(frame: THREE.NodeFrame) {
    const done = super.updateBefore(frame);
    hud.draw(renderer, scene, this.renderTarget);
    return done;
  }
}
const scenePass = new ScenePass(THREE.PassNode.COLOR, scene, camera);
const lit = scenePass.getTextureNode();
// One pixel brighter than the picture can hold (a glint will do: past what a half float goes to it is infinite), or
// one that is no number at all, and the bloom bleeds it over all of the picture: a whole frame of one colour, now
// and then. Which colour says what ran over: blue alone infinite is a frame of yellow, and a frame of blue, as a
// phone showed, is red and green. So what the scene drew is capped, and what is still no number is black, before
// anything is made of it
const CAP = 32;
const capped = Fn(() => {
  const c = min(lit.rgb, CAP).toVar();
  return vec4(select(abs(c.r.add(c.g).add(c.b)).lessThanEqual(CAP * 3), c, vec3(0)), 1);
})();
const glow = bloom(capped, graded.bloom, graded.radius, graded.threshold);
/** The picture weighed, with the bloom in it or not: the bloom is twelve small pictures a frame, so at 0 it is left out. */
const weighed = (bled: boolean) => Fn(() => {
  const shown = renderOutput((bled ? capped.add(glow) : capped).mul(graded.exposure));
  const c = max(shown.rgb.sub(0.5).mul(graded.contrast).add(0.5), 0).toVar();
  c.assign(mix(vec3(dot(c, vec3(0.2126, 0.7152, 0.0722))), c, graded.saturation));
  c.mulAssign(vec3(float(1).add(graded.warmth), 1, float(1).sub(graded.warmth)));
  c.assign(c.mul(float(1).sub(graded.lift)).add(graded.lift));
  // the corners: nothing within a third of the way out to one, all of it at the corner
  c.mulAssign(float(1).sub(graded.vignette.mul(smoothstep(0.35, 1, length(screenUV.sub(0.5)).mul(1.414)))));
  c.addAssign(interleavedGradientNoise(screenCoordinate.xy.add(grainAt)).sub(0.5).mul(graded.grain));
  return vec4(clamp(c, 0, 1), 1);
})();
const withBloom = weighed(true);
const withoutBloom = weighed(false);
const pipeline = new THREE.RenderPipeline(renderer, POST.bloom > 0 ? withBloom : withoutBloom);
pipeline.outputColorTransform = false; // the screen's colours are made above, before the weighing
/** The picture, and the large controls over their corner of it: graded, or as it is drawn. */
function draw() {
  if (!postOn) { renderer.render(scene, seen()); hud.draw(renderer, scene); return; }
  scenePass.camera = seen();
  grainAt.value = (grainAt.value + 5.588238) % 512;
  pipeline.render();
}
/** How it is graded now, as a line for `POST`. */
const postNow = () => Object.fromEntries(POST_KEYS.map((key) => [key, +graded[key].value.toFixed(3)])) as Post;
let showPost = () => {}; // the sliders in ?debug, kept as it is
/** Grade it as such a line has it; what the line leaves out stays. `on` is with it or without. */
function setPost(to: Partial<Post> & { on?: boolean }) {
  for (const key of POST_KEYS) if (Number.isFinite(to[key])) graded[key].value = to[key];
  if (typeof to.on === 'boolean') postOn = to.on;
  const output = graded.bloom.value > 0 ? withBloom : withoutBloom;
  if (pipeline.outputNode !== output) { pipeline.outputNode = output; pipeline.needsUpdate = true; }
  showPost();
}
// ?debug: under the camera's bar, a switch for it, a slider for each and the line they make
if (log) {
  const panel = document.createElement('div');
  panel.className = 'debugpost';
  panel.innerHTML = `<div><label><input type="checkbox"> post</label><button type="button">sliders</button><button type="button">reset</button><button type="button">copy post</button></div><ul hidden>${
    POST_KEYS.map((key) => `<li><span>${key}</span><input type="range" min="${POST_RANGE[key][0]}" max="${POST_RANGE[key][1]}" step="${POST_RANGE[key][2]}"><output></output></li>`).join('')}</ul>`;
  const box = panel.querySelector<HTMLInputElement>('input[type=checkbox]')!;
  const [fold, back, copy] = panel.querySelectorAll('button');
  const list = panel.querySelector('ul')!;
  const slides = [...panel.querySelectorAll<HTMLInputElement>('input[type=range]')];
  const outs = [...panel.querySelectorAll('output')];
  showPost = () => {
    box.checked = postOn;
    POST_KEYS.forEach((key, i) => { slides[i].value = String(graded[key].value); outs[i].textContent = String(+graded[key].value.toFixed(3)); });
  };
  box.addEventListener('change', () => setPost({ on: box.checked }));
  fold.addEventListener('click', () => { list.hidden = !list.hidden; });
  back.addEventListener('click', () => setPost(POST));
  slides.forEach((slide, i) => slide.addEventListener('input', () => setPost({ [POST_KEYS[i]]: Number(slide.value) })));
  copy.addEventListener('click', () => {
    const text = JSON.stringify(postNow());
    say(`post ${text}`);
    void (navigator.clipboard?.writeText(text) ?? Promise.reject()).then(() => 'copied', () => 'in the log').then((where) => {
      copy.textContent = where;
      setTimeout(() => { copy.textContent = 'copy post'; }, 1200);
    });
  });
  for (const type of ['pointerdown', 'pointerup', 'click'] as const) panel.addEventListener(type, (e) => e.stopPropagation());
  showPost();
  document.body.append(panel);
}
// ?debug: a switch for it over the log, and how many degrees it sees from top to bottom
if (log) {
  const bar = document.createElement('div');
  bar.className = 'debugcam';
  bar.innerHTML = '<label><input type="checkbox"> perspective</label><input type="range" min="2" max="120" step="1"><output></output><button type="button">copy camera</button>';
  const [box, slide] = bar.querySelectorAll('input');
  const out = bar.querySelector('output')!;
  const copy = bar.querySelector('button')!;
  const show = () => { box.checked = lensOn; slide.value = String(degrees); out.textContent = `${degrees}°`; };
  showDebugLens = show;
  box.addEventListener('change', () => { lensOn = box.checked; focus(); showLens(); });
  slide.addEventListener('input', () => { degrees = Number(slide.value); focus(); show(); });
  // the view as it stands, for a preset: on the clipboard, and in the log for where a page may not write there
  copy.addEventListener('click', () => {
    const text = JSON.stringify(cameraNow());
    say(`camera ${text}`);
    void (navigator.clipboard?.writeText(text) ?? Promise.reject()).then(() => 'copied', () => 'in the log').then((where) => {
      copy.textContent = where;
      setTimeout(() => { copy.textContent = 'copy camera'; }, 1200);
    });
  });
  for (const type of ['pointerdown', 'pointerup', 'click'] as const) bar.addEventListener(type, (e) => e.stopPropagation());
  show();
  document.body.append(bar);
  // And the view can be moved anywhere, to frame a preset, and with two fingers on a trackpad too, where a pinch
  // is still the zoom. The picture goes with the fingers
  roam = true;
  window.addEventListener('wheel', (e) => {
    if (e.target !== canvas || e.ctrlKey) return;
    e.preventDefault();
    e.stopPropagation();
    const perPixel = (camera.top - camera.bottom) / camera.zoom / window.innerHeight;
    const by = V3(0, 0, 0).setFromMatrixColumn(camera.matrixWorld, 0).multiplyScalar(e.deltaX * perPixel)
      .addScaledVector(V3(0, 0, 0).setFromMatrixColumn(camera.matrixWorld, 1), -e.deltaY * perPixel);
    controls.target.add(by);
    camera.position.add(by);
  }, { capture: true, passive: false });
}
const HOME = controls.target.clone(); // what the view turns about, until it is moved
type View = { perspective?: boolean; fov?: number; azimuth: number; polar: number; zoom?: number; target?: number[] };
/** The view as it stands. What sets it is the first five and the target, the point it turns about; where the camera
 * then is and how it is turned (degrees, about y, then x, then z) follow from them, and are there to be read. */
function cameraNow() {
  focus();
  const through = seen();
  const turned = new THREE.Euler().setFromQuaternion(through.quaternion, 'YXZ');
  const deg = (rad: number) => +THREE.MathUtils.radToDeg(rad).toFixed(2);
  const m = (n: number) => +n.toFixed(3);
  return {
    perspective: lensOn, fov: degrees, azimuth: deg(controls.getAzimuthalAngle()), polar: deg(controls.getPolarAngle()), zoom: m(camera.zoom),
    position: through.position.toArray().map(m), rotation: [deg(turned.x), deg(turned.y), deg(turned.z)], target: controls.target.toArray().map(m),
  };
}
/** Put the view where a preset has it. */
function setCamera(view: View) {
  // what is left of the last drag's swing is spent first, or it would carry the view on from where it is put
  controls.enableDamping = false;
  controls.update();
  controls.target.copy(view.target?.length === 3 ? V3(view.target[0], view.target[1], view.target[2]) : HOME);
  const from = new THREE.Spherical(20, THREE.MathUtils.degToRad(view.polar), THREE.MathUtils.degToRad(view.azimuth));
  camera.position.setFromSpherical(from).add(controls.target);
  camera.zoom = view.zoom ?? 1;
  camera.updateProjectionMatrix();
  controls.update();
  controls.enableDamping = true;
  lensOn = view.perspective ?? false;
  if (view.fov) degrees = THREE.MathUtils.clamp(view.fov, 2, 120);
  focus();
  showLens();
}
// The page opens on the view that was framed for it, or on the one ?view asks for. They were framed on a wide
// screen: on a narrow one the view backs off until the rooms are in it from side to side
{
  resize();
  setCamera(VIEWS[asked('view', 0) - 1] ?? OPENING);
  camera.updateMatrixWorld();
  const side = V3(0, 0, 0).setFromMatrixColumn(camera.matrixWorld, 0);
  let wide = 0;
  for (let k = 0; k < 8; k++) {
    wide = Math.max(wide, Math.abs(V3(k & 1 ? FRAME.max.x : FRAME.min.x, k & 2 ? FRAME.max.y : FRAME.min.y, k & 4 ? FRAME.max.z : FRAME.min.z).sub(controls.target).dot(side)));
  }
  camera.zoom = Math.min(camera.zoom, camera.right / (wide * 1.04));
  camera.updateProjectionMatrix();
  focus();
}

// one frame's worth of everything but the drawing: used by the loop, and by run() below
const tint = new THREE.Color();
let fuzzed = ''; // the canvas's filter, as it was last set
function tick() {
  fans.forEach((fan, i) => {
    const l = fanLevel[i];
    const p = fanPuff[i];
    l.value += ((on[i] ? level : 0) - l.value) * 0.05;
    p.value *= 0.93;
    const turned = l.value * 0.55 + p.value * 0.04;
    fan.blades.rotation.y -= turned;
    // slow, the blades; fast, their blur
    const blur = THREE.MathUtils.smoothstep(turned, 0.05, 0.22);
    fan.turn.value = fan.blades.rotation.y;
    fan.smear.value = turned;
    fan.blurred.value = blur;
    fan.vane.opacity = 1 - blur;
    for (const v of fan.vanes) v.visible = blur < 0.995;
    fan.glow.color.copy(tint.lerpColors(fan.dull, fan.lit, Math.min(1, l.value / 1.2 + p.value / 9)));
  });
  params.poke.value *= 0.9;
  params.tube.value += ((piping ? TUBE_FLOW : 0) - params.tube.value) * 0.05;
  for (const c of collars) c.rim.color.lerpColors(c.dull, c.lit, params.tube.value / TUBE_FLOW);
  if (DRUM || PARK) {
    const surging = PARK && spin > 0.1 && params.time.value % SURGE_EVERY < SURGE_FOR; // turned right down, the tub is off
    params.spin.value += (spin + (surging ? SURGE : 0) - params.spin.value) * 0.03;
    params.turn.value += params.spin.value * STEP;
    drum.rotation.z = params.turn.value;
    tub.rotation.y = params.turn.value;
  }
  if (PARK) {
    const due = spin > 0.1 && params.time.value % SURGE_EVERY < SURGE_FOR ? GEYSER * level : 0;
    params.geyser.value += (Math.max(due, burst) - params.geyser.value) * 0.08;
    burst *= 0.93;
    const shot = Math.min(1, params.geyser.value / GEYSER);
    geyserGlow.color.copy(tint.lerpColors(rimOff, rimOn, shot));
    // the spots go round, each a little out of step, and flare when the tub's fan goes off
    const t = params.time.value;
    for (const spot of spots) {
      spot.light.target.position.set(Math.cos(t * 0.9 + spot.phase) * 0.55, DECK - 0.4, Math.sin(t * 1.3 + spot.phase) * 0.55);
      spot.aim.value.copy(spot.light.target.position).add(second.position);
      // each has its button: off, it fades out, in the smoke too
      const k = spots.indexOf(spot);
      spot.shine.value += ((spotOn[k] ? 1 : 0) - spot.shine.value) * 0.15;
      spot.light.intensity = (30 + 50 * shot) * spot.shine.value;
      spot.lamp.color.copy(spot.hue).multiplyScalar((0.7 + 0.6 * shot) * (0.12 + 0.88 * spot.shine.value));
      spotButtons[k]?.set(spotOn[k], grab?.what === 'spot' && grab.fan === k, spot.shine.value * (0.45 + 0.4 * shot));
    }
    flare.value = shot;
    // the speakers go with the kick, as far as the dial is up. In the dial's last stretch the sound breaks up, and
    // on every beat the room shakes on its block and the picture goes soft
    const kick = MUSIC ? music.beat(t) : 0;
    const thump = kick * (0.15 + music.volume * 1.5) * (0.7 + 0.3 * shot);
    for (const cone of speakers) cone.position.y = 0.004 + Math.min(thump, 1.6) * 0.012;
    const rattle = calm.matches ? 0 : kick * music.over * (music.playing ? 1 : 0);
    second.position.set(ROOM_X + (Math.random() - 0.5) * 0.03 * rattle, ROOM_Y + (Math.random() - 0.5) * 0.03 * rattle, (Math.random() - 0.5) * 0.03 * rattle);
    const soft = rattle > 0.08 ? `blur(${(rattle * 2.4).toFixed(1)}px)` : '';
    if (soft !== fuzzed) canvas.style.filter = fuzzed = soft;
    // the stroboscope: a flash on every sixteenth of the music, two frames long, with a little afterglow
    const sixteenth = music.sixteenths(t);
    // the cloths in here dance, as far as there is something to dance to
    const lively = MUSIC && !music.paused ? Math.min(1, music.volume * 2) : 0;
    bob.value = Math.abs(Math.sin((Math.PI * sixteenth) / 4)) * 0.03 * lively;
    sway.value = Math.sin((Math.PI * sixteenth) / 8) * 0.014 * lively;
    const lit = strobing && sixteenth >= 0 && (calm.matches ? (sixteenth / 4) % 1 < 0.075 : sixteenth % 1 < 0.3);
    flash.value = lit ? 1 : flash.value * 0.3;
    strobeLight.intensity = flash.value * 45;
    strobeButton?.set(strobing, grab?.what === 'strobe', strobing ? 0.35 + flash.value * 0.65 : 0);
    playKey?.set(music.playing, grab?.what === 'play', music.playing ? 0.7 + kick * 0.3 : 0);
    prevKey?.set(false, grab?.what === 'prev', grab?.what === 'prev' ? 1 : 0);
    nextKey?.set(false, grab?.what === 'next', grab?.what === 'next' ? 1 : 0);
    readTrack();
    showMute();
    const loud = music.bands();
    for (let b = 0; b < music.BANDS; b++) levels.array[b] = Math.max(loud[b], (levels.array[b] as number) - 0.05);
    // never quite along an axis: the smoke divides by this
    camera.getWorldDirection(eye.value);
    for (const k of ['x', 'y', 'z'] as const) if (Math.abs(eye.value[k]) < 1e-3) eye.value[k] = 1e-3;
    mirrorBall.rotation.y = t * 0.5;
    ballTurn.value = mirrorBall.rotation.y;
  }
  if (fanDial) fanDial.dial.rotation.y = (0.5 - level / LEVEL_MAX) * DIAL_SWEEP;
  camera.getWorldDirection(looking);
  for (const far of farWalls) far.wall.visible = looking[far.axis] < 0;
  if (tubDial) tubDial.dial.rotation.y = (0.5 - spin / SPIN_MAX) * DIAL_SWEEP;
  if (volumeDial) volumeDial.dial.rotation.y = (0.5 - music.volume) * DIAL_SWEEP;
  // held down while it is pressed, and let up after
  pushed = grab?.what === 'puff' ? 1 : pushed * 0.8;
  puffCap.position.y = 0.035 - pushed * 0.022;
  lamps.forEach((l, i) => {
    l.key.position.y += ((grab?.what === 'lamp' && grab.fan === i ? -0.012 : 0) - l.key.position.y) * 0.4;
    const lit = Math.min(1, fanLevel[i].value / 0.6);
    l.lamp.color.copy(tint.lerpColors(l.dull, l.lit, lit));
    l.glow.value = lit * 0.75;
  });
  for (const set of balloonSets) set.tick();
  step(renderer);
  swing.rotation.z = swingAngle();
}

// with no adapter, or none that has what is asked for, three goes on under WebGL 2, where none of this runs: say so
await renderer.init().catch(() => {});
if (!(renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend) {
  // ask again, as three did, for what there is to tell
  const adapter: { limits: Record<string, number> } | null = await (navigator as any).gpu.requestAdapter({ featureLevel: 'compatibility' }).catch(() => null);
  const has = adapter?.limits.maxStorageBuffersInVertexStage ?? 0;
  say(`no WebGPU backend: adapter ${adapter ? 'yes' : 'no'}, vertex stage storage buffers ${has}`);
  without(!adapter ? 'The browser has it, and no adapter for this GPU.' : has < 1 ? 'This GPU gives the vertex stage no storage buffer, and the cloth is drawn from one.' : 'The GPU gave no device.');
}
if (log) {
  const backend = renderer.backend as any;
  const info = backend.device?.adapterInfo ?? {};
  say(`device: ${[info.vendor, info.architecture, info.device, info.description].filter(Boolean).join(' / ') || 'unnamed'}${backend.compatibilityMode ? ', compatibility mode' : ''}, canvas ${canvas.width}x${canvas.height}`);
  void backend.device?.lost.then((lost: { reason: string; message: string }) => say(`device lost: ${lost.reason} ${lost.message}`));
}
// Before the picture, a drawing of it: the whole scene in one thin wire material, a handful of small shaders where
// the picture is a hundred. It is on the page at once and stands there while the rest is built, which on a phone
// takes its time; then the picture fades in under it. ?loader stays on the drawing
const drawing = document.createElement('canvas');
drawing.className = 'drawing';
{
  const wire = new THREE.MeshBasicNodeMaterial({ color: 0xf4f2ec, wireframe: true, transparent: true, opacity: 0.16, depthWrite: false });
  // what is a line already stays out of it: a wire material makes an index for a line strip, and that is not drawn
  const lines: THREE.Object3D[] = [];
  scene.traverse((thing) => { if ((thing as THREE.Line).isLine && thing.visible) lines.push(thing); });
  for (const line of lines) line.visible = false;
  scene.overrideMaterial = wire;
  renderer.render(scene, seen());
  scene.overrideMaterial = null;
  for (const line of lines) line.visible = true;
  wire.dispose();
  // the canvas keeps the drawing until the picture is drawn on it; a copy on top is what fades
  drawing.width = canvas.width;
  drawing.height = canvas.height;
  drawing.getContext('2d')!.drawImage(canvas, 0, 0);
  document.body.append(drawing);
  say('drawing up');
}
if (query.has('loader')) await new Promise(() => {});
// something for the steel and the mirror ball to reflect, and a soft light for the rest
scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.55;

let last = performance.now();
let owed = 0;
let frames = 0; // drawn so far, for ?debug
let spent = 0; // and how long the script took over them, of late
let since = 0;
// the pipelines are built off the main thread, so the page is not frozen while a phone takes its time over them
// Graded, the scene is only ever drawn into the picture the grading is made from: another kind of surface than the
// canvas, with pipelines of its own, and those are the ones to build. Both would be twice the wait
if (postOn) { scenePass.camera = seen(); await scenePass.compileAsync(renderer); }
else await renderer.compileAsync(scene, seen());
say('set up, first frame next');
// The first frame through the GPU is not yet a picture that moves. A phone that has never seen these shaders goes on
// building them for a good while after it, twenty seconds of a frame now and then, and that was what a first visit
// saw: the cloths thrown in at three frames a second. So the drawing stays up, with the scene drawn and stepped under
// it, until the frames come as they will go on coming: two dozen in a row in good time. A phone that never does that
// well is not kept waiting for it: after a while, frames that have stopped getting quicker will do, and after
// half a minute any
const GOOD = 40, ROW = 24, PATIENCE = 6000, ENOUGH = 30000; // ms a frame, frames, ms, ms
let through = 0; // when the first frame was through the GPU, by the page's clock
let row = 0; // frames in a row that came in good time
let lot = 0, lotTook = 0, lotBefore = 0; // the frames of this lot, how long they took, and how long the lot before did
function settle(gap: number) {
  row = gap < GOOD ? row + 1 : 0;
  lot++;
  lotTook += gap;
  const waited = performance.now() - through;
  let slow = false; // no quicker than the lot before: this is what the phone does
  if (lot === ROW) {
    slow = waited > PATIENCE && lotBefore > 0 && lotTook > lotBefore * 0.9;
    lotBefore = lotTook;
    lot = lotTook = 0;
  }
  if (row < ROW && !slow && waited < ENOUGH) return;
  say(`frames flow after ${(waited / 1000).toFixed(1)} s${row < ROW ? (slow ? ', as well as they will' : ', waited long enough') : ''}`);
  document.body.classList.add('ready');
  drawn = true;
  whenDrawn();
  begin();
  setTimeout(() => music.hold(false), 3000);
  setTimeout(() => drawing.remove(), 1600);
}
renderer.setAnimationLoop((now: number) => {
  // the page says it is warming up until the first frame is through the GPU, and then until the frames flow
  if (frames === 1) void (renderer.backend as any).device.queue.onSubmittedWorkDone().then(() => { say('first frame on the GPU'); through = performance.now(); });
  if (through && !drawn) settle(now - last);
  if (log) {
    if (frames === 0) since = now;
    if (frames === 1) say('first frame drawn');
    if (frames > 0 && frames % 120 === 0 && frames <= 600) { say(`${frames} frames, ${(120000 / (now - since)).toFixed(0)} fps, ${(spent / 120).toFixed(1)} ms of script each`); since = now; spent = 0; }
  }
  frames++;
  owed += Math.min((now - last) / 1000, 0.05);
  last = now;
  let n = 0;
  const t0 = performance.now();
  while (owed >= STEP && n++ < 2) { owed -= STEP; tick(); }
  owed = Math.min(owed, STEP); // a slow frame drops time, it does not queue it
  controls.update();
  keepIn();
  focus();
  draw();
  spent += performance.now() - t0;
});

// dev: step the scene without waiting for frames (the preview pane throttles them when hidden), and read the cloth back
Object.assign(window, {
  veil: {
    params,
    fanLevel,
    scene,
    camera,
    seen,
    setLens: (on: boolean, fov = degrees) => { lensOn = on; degrees = fov; focus(); showLens(); },
    cameraNow,
    setCamera,
    reset,
    setFan,
    setFans,
    setLevel,
    setTube,
    setSpin,
    puff,
    music,
    hud,
    setStrobe: (run: boolean) => { strobing = run; },
    balloons: balloonSets,
    spotOn,
    swing: () => ({ angle: +swingAngle().toFixed(3), rate: +params.swingRate.value.toFixed(3), held: swingHand.held }),
    state: () => ({ on: on.map(Number).join(''), level, spin, volume: music.volume, track: music.track, paused: music.paused, strobing, flash: flash.value, puff: Math.max(...fanPuff.map((p) => p.value)) }),
    poke,
    probe: (deep = false) => probe(renderer, deep),
    postNow,
    setPost,
    run(seconds: number) {
      for (let i = 0, n = Math.round(seconds / STEP); i < n; i++) tick();
      focus();
      // not a frame of the loop's, so the count of them stands still: and the scene is drawn for the grading once a frame
      (renderer as any)._nodes.nodeFrame.update();
      draw();
    },
  },
});
