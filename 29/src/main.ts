import * as THREE from 'three';
import { AXIS_YAW, CLOS_BOUNDS, EAST_BOUNDS, GARDEN_BOUNDS, GROUP, gardenGround, PATH_BOUNDS, closEarth, closGround, closLawn, closPath, onPathBed, WILLOW_STAND, fromPond, onEastWater, groundAt, lineOf, onAxis, ontoDeck, paintGarden, placeOf, useCanvas1899, VANTAGE, walkable, yearOfPlace } from './garden';
import footbridgeThumb from './thumbs/japanese-footbridge-1899-nga.jpg';
import wallPhoto from './photo/japanese-footbridge-1899-nga.jpg';
import { strokeMeshes } from './strokes';
import { createLens } from './lens';
import { BENCH, buildRoom, CANVAS_C, CANVAS_H, CANVAS_W, floatingFrame, HIS_C, ROOM } from './room';
import { createGait, type Stride } from './walk';
import { createTimeline, lineAt } from './timeline';
import { createPreview } from './preview';
import { createSmudge } from './smudge';
import { kindOfGroupTexture, type KindUniforms } from './kinds';
import { createClosBeds, createGroundBed, createPathBed, createSky, createWaterBed } from './sky';
import { createJuxtapose } from './juxtapose';
import { createMusic } from './music';

const query = new URLSearchParams(location.search);
// ?clean: no page furniture, the scene alone (screengrabs, clips)
if (query.has('clean')) document.body.classList.add('clean');
// ?garden (and the workbench's ?ref): the garden alone, framed as the canvas, no room round it
const studio = query.has('garden') || query.has('ref');

const canvas = document.querySelector<HTMLCanvasElement>('#c')!;
// (with the smudge pass on, the screen gets one quad drawn over it, and samples there are wasted: a hundred
// megabytes at twice the resolution. Only ?dry and the workbench draw the garden to the screen itself.)
// The smudge pass draws the garden into a multisampled half-float target: some phones cannot. Asked of a
// throwaway context before the real one, since whether the screen wants samples depends on it.
function canDrawHalfFloats() {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) return false;
    const yes = !!(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return yes;
  } catch {
    return false;
  }
}
const dry = query.has('dry') || !canDrawHalfFloats();
const renderer = new THREE.WebGLRenderer({ canvas, antialias: studio || dry, powerPreference: 'high-performance' });
renderer.autoClear = false;
// the counts of a whole frame, not of its last pass (the smudge and the lens are passes of their own): reset in render()
renderer.info.autoReset = false;
// The toned ground of the canvas, where no stroke lands. Three takes a clear colour for sRGB and writes it
// linear into a render target; the strokes write what is to be seen. So for a target it is given as stored.
const GROUND_SEEN = new THREE.Color(0x4b5236), GROUND_STORED = new THREE.Color().setHex(0x4b5236, THREE.LinearSRGBColorSpace);
const ground = (target: THREE.WebGLRenderTarget | null) => (target ? GROUND_STORED : GROUND_SEEN);
const camera = new THREE.PerspectiveCamera(VANTAGE.fov, 1, 0.05, 200);
camera.rotation.order = 'YXZ';

const vantage = new THREE.Vector3(...VANTAGE.eye);
// the 1899 canvas's photograph, read before the garden is painted: the water and the pads take their colour from it
async function pixelsOf(url: string) {
  const img = new Image();
  img.src = url;
  await img.decode();
  const c = document.createElement('canvas');
  c.width = img.naturalWidth;
  c.height = img.naturalHeight;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(img, 0, 0);
  return { w: c.width, h: c.height, px: ctx.getImageData(0, 0, c.width, c.height).data };
}
useCanvas1899(await pixelsOf(footbridgeThumb));
// (the garden's arrays are let go of once they are laid into the meshes: only the count is kept)
const { strokes, kindOf, mapDots } = (() => {
  const painted = paintGarden();
  // ?debug: the garden from above, one stroke in eight, each a dot in the colour of its kind (debug.ts)
  let mapDots: Float32Array | null = null;
  if (query.has('debug')) {
    const every = 8, m = Math.floor(painted.count / every);
    mapDots = new Float32Array(m * 3);
    for (let i = 0; i < m; i++) {
      const k = i * every;
      mapDots[i * 3] = painted.pos[k * 3];
      mapDots[i * 3 + 1] = painted.pos[k * 3 + 2];
      mapDots[i * 3 + 2] = painted.kind[k];
    }
  }
  // (the strokes' arrays are let go once laid into the meshes: only the kinds of the groups are kept, for the smudge)
  return { strokes: strokeMeshes(painted, vantage), kindOf: kindOfGroupTexture(painted.groupKind), mapDots };
})();
const gardenScene = new THREE.Scene();
gardenScene.add(strokes.group);
// behind every stroke: the dark of the ground below the eye, white and light blue above it (sky.ts)
gardenScene.add(createSky(strokes.uniforms.uNoise.value));
// (under the east of the pond and the neck to his; not where he stood, nor under his own water)
gardenScene.add(createWaterBed(strokes.uniforms.uNoise.value, EAST_BOUNDS, onEastWater, GROUP.water));
gardenScene.add(createGroundBed(strokes.uniforms.uNoise.value, GARDEN_BOUNDS, gardenGround, GROUP.banks));
gardenScene.add(createPathBed(strokes.uniforms.uNoise.value, PATH_BOUNDS, onPathBed, GROUP.banks));
gardenScene.add(createClosBeds(strokes.uniforms.uNoise.value, CLOS_BOUNDS, { ground: closGround, lawn: closLawn, earth: closEarth, path: closPath }, GROUP.banks));
const uniforms = strokes.uniforms;

// (the museum's photograph, 1200 px wide: it is a photograph only from across the room, at most a third of the
// height of the screen before it turns to paint. ref/ keeps the full one, 1920 px, 1.5 MB, for the workbench)
const photo = new THREE.TextureLoader().load(wallPhoto);
photo.colorSpace = THREE.SRGBColorSpace;
photo.anisotropy = renderer.capabilities.getMaxAnisotropy();
const room = buildRoom(photo, uniforms.uNoise.value);
// turn round in the garden: the canvas you came through hangs in the air in its frame (room.ts)
const canvasFrame = floatingFrame(uniforms.uNoise.value, photo);
if (!studio) gardenScene.add(canvasFrame);
const roomScene = new THREE.Scene();
roomScene.add(room.group);

// ---- the walk. In the room you are a visitor; through the frame you are where he stood.

const WALK_FOV = studio ? 58 : 50;
const start = studio ? { x: vantage.x, z: vantage.z, yaw: 0, pitch: THREE.MathUtils.degToRad(VANTAGE.pitch) } : { x: 0.7, z: CANVAS_C.z + 5.4, yaw: 0.13, pitch: -0.04 };
const pose = { ...start };
// ?at=x,z,yaw[,pitch,rise] (workbench): start out in the garden, there (yaw 0 looks the way he did); in ?debug
// the button by the map copies where you are in this form, and how high you fly
// ?debug without ?at: where you were when you left (remembered below), so a reload keeps you where you are
const PLACE = '29-debug-place';
let left: number[] | null = null;
if (query.has('debug') && !studio) try { left = JSON.parse(localStorage.getItem(PLACE) ?? 'null'); } catch { /* no storage */ }
const at = query.has('at') ? query.get('at')!.split(',').map(Number) : Array.isArray(left) && left.length === 5 && left.every(Number.isFinite) ? left : null;
if (at) {
  const [x, z, yaw = 0, pitch = 0] = at;
  Object.assign(pose, { x, z, yaw, pitch });
}
const keys = new Set<string>();
const gait = createGait();
let stride: Stride = { forward: 0, right: 0, up: 0, sway: 0, nod: 0, roll: 0 };
let lift = 0; // the ground under you over the level of the banks: the deck of the bridge
// ?debug: you fly. Nothing in the garden stops you, W goes where you look (up or down with it), A D aside, E (or
// Space) takes you up, Q (or C) down, the eye still.
const fly = query.has('debug');
let rise = fly ? at?.[4] ?? 0 : 0; // metres over the walk's eye height
if (fly && !studio) {
  const keep = () => { try { localStorage.setItem(PLACE, JSON.stringify([pose.x, pose.z, pose.yaw, pose.pitch, rise].map((v) => +v.toFixed(3)))); } catch { /* not remembered then */ } };
  setInterval(keep, 500);
  addEventListener('pagehide', keep);
  // (an ?at= is where to start, once: taken off the address, so that a reload keeps you where you got to)
  if (query.has('at')) {
    const u = new URL(location.href);
    u.searchParams.delete('at');
    history.replaceState(history.state, '', u.toString().replace('debug=&', 'debug&').replace(/debug=$/, 'debug'));
  }
}
let year = Number(query.get('year') ?? 0); // 0 = 1899 … 1 = 1922, added to the year of the place
let smudge = Number(query.get('smudge') ?? 2); // wet into wet, 0…2
const sweep = query.has('sweep'); // workbench: run the years back and forth, for a clip
const wade = query.has('wade'); // stepping into the canvas holds you back until it has opened

// J: the canvas and the garden from his eye, side by side (juxtapose.ts). You are put where he stood while
// it is on, and back where you were after.
const jux = studio ? null : createJuxtapose(VANTAGE.aspect);
let beforeJux = { ...start };
function juxtapose() {
  if (!jux) return;
  if (!jux.on) { beforeJux = { ...pose }; toVantage(); } else Object.assign(pose, beforeJux);
  carried.on = false;
  wheel = 0;
  jux.toggle();
}

function toVantage() {
  pose.x = vantage.x;
  pose.z = vantage.z;
  pose.yaw = 0;
  pose.pitch = THREE.MathUtils.degToRad(VANTAGE.pitch);
}

// The only way out of the room is through the canvas, and the only way back is the way you came.
const DOOR = CANVAS_W / 2 - 0.14;
const SILL = { room: CANVAS_C.z + 0.35, garden: CANVAS_C.z - 0.25 };
// The room stands in the garden's own coordinates, where the garden goes on behind the canvas (there is no wall
// round it): which of the two you are in is not where you stand but the way you came. In the room you are
// until you are through the canvas; in the garden until you walk into the canvas from the pond.
let inRoom = !studio && !at && !fly; // (?debug: never in the room, the garden all round, no portal to go through)
/** How far through the canvas you are, in metres: negative in the room, no end to it out in the garden past it. */
const through = (at: { x: number; z: number }) => (inRoom || (Math.abs(at.x) < 8 && at.z < CANVAS_C.z) ? CANVAS_C.z - at.z : Infinity);
function keepIn(from: { x: number; z: number }) {
  if (studio || fly) return;
  // from the pond into the canvas: into the room. Its frame, and the canvas from behind, are in the way.
  const by = Math.abs(pose.x - CANVAS_C.x);
  if (!inRoom && from.z <= SILL.garden && pose.z > SILL.garden && by < CANVAS_W / 2 + 0.2) {
    if (by < DOOR) inRoom = true;
    else pose.z = SILL.garden;
  } else if (!inRoom && by < CANVAS_W / 2 + 0.2 && from.z >= CANVAS_C.z + 0.1 && pose.z < CANVAS_C.z + 0.1) pose.z = CANVAS_C.z + 0.1;
  if (inRoom && pose.z <= SILL.garden && from.z <= SILL.garden) inRoom = false;
  if (!inRoom) {
    // in the garden: inside the trees, round the bridge, and out by the path. Along an edge you slide.
    // beside an end of the bridge, or on it, and going in: up onto it, drawn in toward the middle, instead of
    // on past it along the bank or stopped at its rails
    if (Math.abs(pose.x) < Math.abs(from.x) && (groundAt(from.x, from.z) > 0 || Math.abs(from.x) > 3.6)) pose.z = ontoDeck(pose.x, pose.z);
    if (!walkable(from.x, from.z) || walkable(pose.x, pose.z)) return;
    if (walkable(pose.x, from.z)) pose.z = from.z;
    else if (walkable(from.x, pose.z)) pose.x = from.x;
    else Object.assign(pose, from);
    return;
  }
  const door = Math.abs(pose.x) < DOOR;
  if (from.z >= SILL.room && !door) pose.z = Math.max(pose.z, SILL.room);
  if (from.z <= SILL.garden && !door) pose.z = Math.min(pose.z, SILL.garden);
  if (pose.z > SILL.garden && pose.z < SILL.room) pose.x = THREE.MathUtils.clamp(pose.x, -DOOR, DOOR);
  if (pose.z >= SILL.room) {
    pose.x = THREE.MathUtils.clamp(pose.x, ROOM.min.x + 0.4, ROOM.max.x - 0.4);
    pose.z = Math.min(pose.z, ROOM.max.z - 0.4);
    // round the bench, not through it
    const bx = BENCH.hx + 0.3 - Math.abs(pose.x - BENCH.x), bz = BENCH.hz + 0.3 - Math.abs(pose.z - BENCH.z);
    if (bx > 0 && bz > 0) {
      if (bx < bz) pose.x += Math.sign(pose.x - BENCH.x || 1) * bx;
      else pose.z += Math.sign(pose.z - BENCH.z || 1) * bz;
    }
  }
}

function placeCamera() {
  const aspect = canvas.clientWidth / canvas.clientHeight;
  if (jux?.on) {
    // his eye, as he framed it: the whole canvas in the window, as the photograph is laid beside it
    const half = Math.tan(THREE.MathUtils.degToRad(VANTAGE.fov / 2));
    camera.fov = THREE.MathUtils.radToDeg(2 * Math.atan(aspect >= VANTAGE.aspect ? half : (half * VANTAGE.aspect) / aspect));
    camera.aspect = aspect;
    camera.position.copy(vantage);
    camera.rotation.set(THREE.MathUtils.degToRad(VANTAGE.pitch), 0, 0);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    return;
  }
  if (studio) {
    // as painted: the whole canvas fits the window, whatever its shape
    const half = Math.tan(THREE.MathUtils.degToRad(VANTAGE.fov / 2));
    const fit = THREE.MathUtils.radToDeg(2 * Math.atan(aspect >= VANTAGE.aspect ? half : (half * VANTAGE.aspect) / aspect));
    const inside = THREE.MathUtils.smoothstep(Math.hypot(pose.x - vantage.x, pose.z - vantage.z), 0, 2.5);
    camera.fov = THREE.MathUtils.lerp(fit, WALK_FOV, inside);
  } else {
    camera.fov = WALK_FOV;
  }
  camera.aspect = aspect;
  // the walk carries the eye: up over each step, toward the foot it stands on, the head down late
  const g = stride;
  camera.position.set(pose.x + Math.cos(pose.yaw) * g.sway, vantage.y + lift + rise + g.up, pose.z - Math.sin(pose.yaw) * g.sway);
  camera.rotation.set(THREE.MathUtils.clamp(pose.pitch - g.nod, -1.25, 1.25), pose.yaw, -g.roll);
  if (portal.active) {
    // stepping in: from his eye, his view as narrow as the canvas fills the screen (and narrowing as you come
    // on, as the canvas grows), to yours. Eased, so that it leaves the picture as gently as it arrives at you.
    const k = THREE.MathUtils.smootherstep(portal.step, 0, 1);
    // (as much of his picture as the screen holds of the canvas: the screen's half height at that distance,
    // over the canvas's)
    const tanIn = Math.tan(THREE.MathUtils.degToRad(VANTAGE.fov / 2)) * (portal.near * Math.tan(THREE.MathUtils.degToRad(WALK_FOV / 2))) / (CANVAS_H / 2);
    camera.fov = THREE.MathUtils.lerp(THREE.MathUtils.radToDeg(2 * Math.atan(tanIn)), camera.fov, k);
    morphTo.copy(camera.quaternion);
    camera.quaternion.slerpQuaternions(morphFrom, morphTo, k);
    camera.position.lerpVectors(vantage, camera.position, k);
  }
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
}

// ---- the portal
//
// Across the room the canvas is a painting: the garden painted from where he stood, in the room's light (C
// swaps in the museum's photograph of it; ?vantage: the photograph, giving way to the paint as you come). Once you are
// inside its frame, the canvas over the whole screen, the eye it is drawn from slides over to yours: the
// picture opens, and by the time you are at it it is a hole in the wall.

const IMMERSED = 0.8; // how much of the screen the canvas covers when the photograph has given way to the paint (about)
const OPEN_AT = 0.12; // metres from the canvas: a hole in the wall, whatever else
const OPENING = 3; // seconds the picture takes to open round you, once you are in it
/** How far the photograph has given way to the strokes, how far the picture has opened, and how much it holds you back. */
const portal = { fade: 0, open: 0, timed: 0, hold: 1, enterAt: 0.7, step: 0, active: false, near: 0.7, daylight: 0, out: true, lastZ: 0 };
/** Being carried in, or back out: how far (0 … 1 of CARRY), from where to where, and which way. */
const carried = { on: false, t: 0, x0: 0, z0: 0, x1: 0, z1: 0, back: false };
// The photograph gives way to the paint as you come up to it, done a little before the canvas covers four
// fifths of the screen. It stays his, flat, until you are inside its frame: the canvas over all the screen,
// no frame to be seen. From there it opens round you, in its own time if you stand, sooner if you walk on:
// the eye it is drawn from slides over to yours. It is a hole in the wall a hand short of the canvas, however
// fast you came.
// At a distance r it covers min(1, h/r) × min(1, w/r) of the screen, h and w the distances at which it just
// fills the screen's height and its width.
function approach(dt: number) {
  const eye = camera.position;
  const d = eye.z - CANVAS_C.z;
  const reach = eye.distanceTo(CANVAS_C);
  const tanV = Math.tan(THREE.MathUtils.degToRad((studio ? camera.fov : WALK_FOV) / 2));
  const fillH = CANVAS_H / (2 * tanV), fillW = CANVAS_W / (2 * tanV * camera.aspect);
  const lo = Math.min(fillH, fillW), hi = Math.max(fillH, fillW);
  const inside = lo / IMMERSED <= hi ? lo / IMMERSED : Math.sqrt((fillH * fillW) / IMMERSED);
  const strokesAt = Math.max(2.7, inside + 0.2); // and the photograph has given way to the strokes before that
  portal.fade = 1 - THREE.MathUtils.smoothstep(reach, strokesAt, strokesAt + 1.6);
  const near = inRoom && d > 0;
  const into = near && reach < lo; // only once you are inside its frame: the canvas covers the whole screen
  portal.timed = THREE.MathUtils.clamp(portal.timed + (into ? dt : -dt) / OPENING, 0, 1);
  // Walking on, it opens with the way still to go, so that it is open at the hole however fast you came.
  // (?wade: you are held back instead, as if wading in, and it opens in its own time.)
  // (d, not reach: the eye is above the middle of the canvas, never that near it)
  portal.enterAt = Math.max(OPEN_AT + 0.2, lo * 0.95);
  if (!fromHim) {
    // The photograph, until it fills the screen; from there to a little way past it, the move from his eye to
    // yours, as far along as you have walked: stop and it stops, step back and it goes back. Only looking into
    // the garden: turned to the room you see the room, through the hole.
    portal.fade = photoFirst ? 0 : 1;
    const dP = pose.z - CANVAS_C.z; // (where you are, not the eye: that is on its way from his)
    const facing = Math.cos(pose.yaw) > 0.3 && inRoom && Math.abs(pose.x) < DOOR + 0.3;
    // Once it fills the screen, walking in from the room, you are carried the rest of the way, in its own time
    // and coming to rest 0.9 m in, while the strokes are thrown about and settle (carry, below). Backing out of
    // it, still looking in, the same move the other way: carried back to where it began, the canvas on the wall.
    const vz = (pose.z - portal.lastZ) / Math.max(dt, 1e-3);
    portal.lastZ = pose.z;
    if (!near || dP > portal.enterAt + 0.1) portal.out = dP > 0;
    if (!carried.on && portal.out && facing && dP < portal.enterAt && dP > 0 && vz < -0.05) {
      portal.out = false;
      Object.assign(carried, { on: true, t: 0, x0: pose.x, z0: pose.z, x1: THREE.MathUtils.clamp(pose.x, -DOOR * 0.8, DOOR * 0.8), z1: CANVAS_C.z - PAST, back: false });
      wheel = 0;
    }
    const lookingIn = Math.cos(pose.yaw) > 0.3 && Math.abs(pose.x) < DOOR + 0.3;
    if (!carried.on && !portal.out && lookingIn && dP < 0 && dP > -PAST - 0.6 && vz > 0.05) {
      const z1 = CANVAS_C.z + portal.enterAt + 0.05; // (where it begins, a hair out: walking on in, it begins again)
      Object.assign(carried, { on: true, t: 0, x0: pose.x, z0: pose.z, x1: THREE.MathUtils.clamp(pose.x, -DOOR * 0.8, DOOR * 0.8), z1, back: true });
      portal.near = Math.max(z1 - CANVAS_C.z, portal.enterAt * 0.7); // (his view as narrow as the canvas will fill the screen there)
      wheel = 0;
    }
    portal.step = carried.on ? (carried.back ? 1 - carried.t : carried.t) : THREE.MathUtils.clamp((portal.enterAt - dP) / (portal.enterAt + PAST), 0, 1);
    // (carried, it is the move until it is done: crossing the sill on the way, you were no longer facing it, and
    // for a frame the open garden flashed up)
    portal.active = carried.on || (facing && portal.step > 0 && portal.step < 1);
    // how far off the canvas is, while it is still ahead: the photograph and his view grow with it, a little (going
    // right up to it they dived into the water at its middle before the move drew back). Held while carried.
    if (!carried.on) portal.near = Math.max(dP, portal.enterAt * 0.7);
    portal.open = d > 0 ? 0 : 1;
    // the last metre before you step in it stops being paint in the room's light: it is the garden in its own
    // daylight, as it is once you are in it
    portal.daylight = 1 - THREE.MathUtils.smoothstep(d, portal.enterAt, portal.enterAt + 1.0);
    portal.hold = 1;
    return;
  }
  const floor = 1 - THREE.MathUtils.smoothstep(d, OPEN_AT, wade ? OPEN_AT + 0.2 : portal.enterAt);
  portal.open = d > 0 ? Math.max(THREE.MathUtils.smoothstep(portal.timed, 0, 1), floor) : 1;
  // wading: you cannot get to the canvas before it has opened. What is left of the way, over what is left of
  // the time, is as fast as you may go.
  const left = (1 - portal.timed) * OPENING;
  const may = Math.max(0, d - OPEN_AT) / Math.max(left, 1e-3);
  portal.hold = wade && into && left > 0 ? THREE.MathUtils.clamp(may / gait.topSpeed, 0.06, 1) : 1;
}
const hw = CANVAS_W / 2, hh = CANVAS_H / 2;
const easel = new THREE.PerspectiveCamera();
easel.matrixAutoUpdate = false;
const painted = new THREE.WebGLRenderTarget(512, Math.round(512 / VANTAGE.aspect), { samples: 4 });
painted.texture.generateMipmaps = false;
room.uniforms.uGarden.value = painted.texture;

const tmp = { r: new THREE.Vector3(1, 0, 0), u: new THREE.Vector3(), n: new THREE.Vector3(), eye: new THREE.Vector3(), to: new THREE.Vector3() };
// Stepping in. On the wall the canvas is the garden painted from his eye (C: the photograph), in the room's
// light, until it fills your screen. Then in one go it turns into the garden: the photograph, if it was up,
// gives way to the paint while the eye it is seen
// with moves from his, where he stood, looking down at his picture through as narrow a view as the canvas
// fills, to yours, where you are and the way you look. A camera move, a dolly and a zoom out: nothing bends.
// (?vantage: the old way, the canvas painted as he saw it from across the room, opening round you as the eye
// it is drawn from slides over to yours.)
const fromHim = query.has('vantage');
/** On the wall the canvas is the garden painted from his eye, from across the room; C (or ?photo) swaps in the
 * museum's photograph of it, to hold the two against each other. */
let photoFirst = query.has('photo');
const PAST = 0.9; // metres past the canvas where the move in is done (it starts where the canvas fills the screen; the water is 1.2 m in)
const CARRY = 5; // seconds you are carried in, once the canvas fills the screen: the whole of the step in
const morphFrom = new THREE.Quaternion().setFromEuler(new THREE.Euler(THREE.MathUtils.degToRad(VANTAGE.pitch), 0, 0, 'YXZ'));
const morphTo = new THREE.Quaternion();
/** The view through the canvas from an eye part of the way from where it is drawn from (0) to where you are (1). */
function aimEasel(you: THREE.Vector3, open: number) {
  // his picture plane leaned back with his gaze; a canvas on a wall is upright. It stands up as it opens.
  const lean = (1 - open) * THREE.MathUtils.degToRad(-VANTAGE.pitch);
  tmp.n.set(0, Math.sin(lean), Math.cos(lean));
  tmp.u.set(0, Math.cos(lean), -Math.sin(lean));
  tmp.eye.lerpVectors(vantage, you, open);
  // (aimed at his picture plane, not at the canvas on the wall, which hangs at your eye: the picture is his)
  tmp.to.lerpVectors(HIS_C, CANVAS_C, open).sub(tmp.eye);
  // (nothing nearer than the canvas: what is between the eye and it is the room, not the garden)
  const plane = -tmp.to.dot(tmp.n), near = Math.max(0.05, plane * 0.97), k = near / plane;
  const cx = tmp.to.dot(tmp.r), cy = tmp.to.dot(tmp.u);
  easel.projectionMatrix.makePerspective((cx - hw) * k, (cx + hw) * k, (cy + hh) * k, (cy - hh) * k, near, 200);
  easel.projectionMatrixInverse.copy(easel.projectionMatrix).invert();
  easel.matrix.makeBasis(tmp.r, tmp.u, tmp.n).setPosition(tmp.eye);
  easel.matrixWorldNeedsUpdate = true;
}

// At the frame the garden is drawn straight to the screen, and no stencil says where (a stencil buffer
// on the canvas cost the strokes a quarter of their speed). From the room: the garden first, in the
// rectangle of the screen the opening takes, then the room over it with a hole in the wall behind the
// frame. From the garden: the room first, each fragment kept only if the eye sees it through the canvas,
// then the opening itself as depth alone, so that nothing of the garden behind it is drawn over the room.
// The opening is the canvas seen from the eye; close up it is drawn a little way off, grown to cover the
// same of the view, so that stepping through it never cuts it against the near plane.
const opening = new THREE.BufferGeometry();
opening.setAttribute('position', new THREE.BufferAttribute(new Float32Array(12), 3));
opening.setIndex([0, 1, 2, 0, 2, 3]);
const lid = new THREE.Mesh(
  opening,
  new THREE.ShaderMaterial({
    vertexShader: 'void main() { gl_Position = projectionMatrix * (viewMatrix * vec4(position, 1.0)); }',
    fragmentShader: 'void main() { gl_FragColor = vec4(0.0); }',
    colorWrite: false,
    depthFunc: THREE.AlwaysDepth,
    side: THREE.DoubleSide,
  }),
);
lid.frustumCulled = false;
const lidScene = new THREE.Scene();
lidScene.add(lid);
const corner = new THREE.Vector4();
const viewProjection = new THREE.Matrix4();
const size = new THREE.Vector2();
/** Put the opening where the eye sees the canvas; give back the rectangle of the screen it takes, or null for all of it. */
function placeOpening(eye: THREE.Vector3, d: number) {
  const push = Math.max(0, 0.12 - Math.abs(d));
  const grow = push > 0 ? (Math.abs(d) + push) / Math.max(Math.abs(d), 1e-3) : 1;
  const p = opening.getAttribute('position') as THREE.BufferAttribute;
  viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  renderer.getSize(size);
  let x0 = 1, x1 = -1, y0 = 1, y1 = -1, whole = false;
  [[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]].forEach(([x, y], i) => {
    p.setXYZ(i, eye.x + (CANVAS_C.x + x - eye.x) * grow, eye.y + (CANVAS_C.y + y - eye.y) * grow, eye.z + (CANVAS_C.z - eye.z) * grow);
    corner.set(p.getX(i), p.getY(i), p.getZ(i), 1).applyMatrix4(viewProjection);
    if (corner.w < camera.near) whole = true; // a corner beside or behind the eye: no rectangle bounds it
    x0 = Math.min(x0, corner.x / corner.w), x1 = Math.max(x1, corner.x / corner.w);
    y0 = Math.min(y0, corner.y / corner.w), y1 = Math.max(y1, corner.y / corner.w);
  });
  p.needsUpdate = true;
  if (whole) return null;
  const px = (v: number, n: number) => THREE.MathUtils.clamp((v * 0.5 + 0.5) * n, 0, n);
  const x = Math.floor(px(x0, size.x)) - 2, y = Math.floor(px(y0, size.y)) - 2;
  return { x, y, w: Math.ceil(px(x1, size.x)) + 2 - x, h: Math.ceil(px(y1, size.y)) + 2 - y };
}

// ---- the years. The further in, the later (RESEARCH.md, "The walk"): the strokes of a place are of its
// year, and the eye you look through is of the year of the place you stand in.
const lens = createLens(renderer);
let here = 0; // the year where you stand, 0 = 1899 … 1 = 1922
function years() {
  // none of it from the room: there the canvas is the canvas of 1899. It comes over the first three metres in.
  const inside = studio ? 0 : THREE.MathUtils.smoothstep(through(pose), 0, 3);
  const place = yearOfPlace(pose.x, pose.z) * inside;
  uniforms.uIn.value = inside;
  uniforms.uAhead.value = place + 5 / 23; // five years ahead, no more: the bridge turns as you come up to it
  here = THREE.MathUtils.clamp(year + place, 0, 1);
  const behind = through(pose) <= 0; // (in the room, short of the canvas)
  // (the line goes by canvas, not by year: over the bridge to the willow, and at the first arch the arches)
  const line = lineOf(pose.x, pose.z);
  const onLine = line === null ? here : THREE.MathUtils.clamp(year + line, 0, 1);
  timeline?.update(onLine, behind);
  // (in the room, none: the canvas is on the wall in front of you)
  // top right the canvas of the station you are nearest on the line, once you are on the way (over the bridge
  // it turns to the willow halfway); round the pond the canvas of the place
  const station = ['bank', 'water', 'willow', 'allee', 'house'][Math.round(lineAt(onLine))];
  music?.years(here); // (the further into the years, the darker the music)
  preview?.update(behind ? 'none' : line === null ? placeOf(pose.x, pose.z).at : station);
}
// His sight: nothing wrong until 1907–08, diagnosed 1912, the left eye at 1/10 in 1922.
// ?lens=0.6 fixes it, whatever the year: the garden of 1899 through the eye of a later year
let fixedLens: number | null = query.has('lens') ? Number(query.get('lens')) : null;
// It did not come evenly: he worked on for ten years after the diagnosis and gave in to surgery only when
// he no longer could (the cube is that, by eye: no source gives his sight year by year from 1912 to 1922).
// And only a quarter of it at most (set by eye in ?debug): the walk is to be seen, the lens is felt.
const LENS_MAX = 0.27;
// Stepping in (or out), the eye goes the way his went, for the length of the move: through the middle of it
// the garden old, blurred, smudged, yellowed, clearing as you come to rest (set by eye).
const PASSING_LENS = 0.55, PASSING_WET = 2.5;
/** How far into the move through the canvas: 0 at either end, 1 at its middle. */
const passing = () => (portal.active ? Math.sin(Math.PI * portal.step) ** 2 : 0);
const clouded = () => Math.max(fixedLens ?? LENS_MAX * Math.max(0, (here - 0.3) / 0.7) ** 3, PASSING_LENS * passing());

// The timeline: his canvases as the stations of a line, and you on it (not in the workbench's ?garden). M hides it, and it stays hidden next time.
// A station clicked: you are where that canvas was painted from, looking at what he looked at.
const STANDS: { at: [number, number]; yaw: number; pitch: number }[] = [
  { at: [0, 7.8], yaw: 0, pitch: -0.12 }, // his bank, just through the canvas: the bridge
  { at: [-3.0, 2.3], yaw: Math.atan2(-4.8, 0.6), pitch: -0.36 }, // the left bank near the bridge, out over the water of 1904
  { at: [WILLOW_STAND.x, WILLOW_STAND.z], yaw: WILLOW_STAND.yaw, pitch: WILLOW_STAND.pitch }, // under the willow on the north shore, back at its trunk, as the canvas has it (garden.ts, CAMS)
  { at: onAxis(30), yaw: AXIS_YAW, pitch: 0 }, // in the allée
  { at: onAxis(78.6, 0.3), yaw: AXIS_YAW - 0.48, pitch: 0.3 }, // HOUSE_STAND: between the yews at the top of the way, looking up at the house as on the canvas
];
const timeline = studio ? null : createTimeline((i) => {
  const s = STANDS[i];
  [pose.x, pose.z] = s.at;
  inRoom = false; // (each of them out in the garden)
  pose.yaw = s.yaw;
  pose.pitch = s.pitch;
  wheel = 0;
});
// and top right, the canvas of the place you stand in
const preview = studio ? null : createPreview();
if (timeline && preview) {
  document.body.append(timeline.el, preview.el);
  const remember = (hidden: boolean) => { try { localStorage.setItem('29-timeline', hidden ? 'off' : 'on'); } catch { /* no storage */ } };
  try { if (localStorage.getItem('29-timeline') === 'off') document.body.classList.add('notimeline'); } catch { /* no storage */ }
  window.addEventListener('keydown', (e) => {
    if (e.code !== 'KeyM' || e.repeat) return;
    remember(document.body.classList.toggle('notimeline'));
  });
}

const drawing = new THREE.Vector2();
// Wet into wet: each thing's strokes worked into each other (smudge.ts), a centimetre in 1899, six by 1922
// (set by eye in ?debug). ?dry leaves it out; `,` `.` set how wet.
const smudger = createSmudge(renderer, { kindOf, uKS: strokes.uniforms.uKS });
// and one of its own for the canvas on the wall: it is the garden too, and worked the same (or the step in
// would go from dry paint to wet)
const canvasSmudger = createSmudge(renderer, { kindOf, uKS: strokes.uniforms.uKS });
// The water reflects what the frame before shows (stroke.vert.glsl): the garden alone, drawn through the smudge
// pass, kept by it. Only then: the room, or the canvas on its wall, is nothing for the water to hold.
uniforms.uLastView.value = smudger.last.view;
uniforms.uLastProjection.value = smudger.last.projection;
uniforms.uKindOf.value = kindOf;
let kept = false; // the frame before is the garden alone, kept
let gardenAlone = false; // (draw: this one is)
/** the smudge pass: on, its radius in metres in 1899 and in 1922, how much (?debug sets these) */
const wet = { on: !dry, from: 0.012, to: 0.064, amount: 0.67 }; // (set by eye in ?debug)
// Stepping in, the photograph is laid over the garden where it was on the screen, and gives way to it over
// the first part of the move.
const photoQuad = new THREE.Mesh(
  new THREE.PlaneGeometry(2, 2),
  new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    uniforms: { uPhoto: { value: photo }, uScale: { value: new THREE.Vector2(1, 1) }, uAlpha: { value: 0 } },
    vertexShader: 'out vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: `
      uniform sampler2D uPhoto; uniform vec2 uScale; uniform float uAlpha;
      in vec2 vUv;
      out vec4 outColor;
      void main() {
        vec2 uv = 0.5 + (vUv - 0.5) * uScale;
        outColor = vec4(pow(texture(uPhoto, clamp(uv, 0.0, 1.0)).rgb, vec3(1.0 / 2.2)), uAlpha);
      }`,
    transparent: true,
    depthTest: false,
    depthWrite: false,
  }),
);
photoQuad.frustumCulled = false;
const photoScene = new THREE.Scene().add(photoQuad);
const flatCamera = new THREE.Camera(); // (the quad is in clip space already)
// the wind in the green: always this much, and as you step in up to this much more (?debug, set by eye)
const wind = { always: 1, stepIn: 1, scramble: 0.6 };
/** Stepping in: the strokes stirring, most halfway; the photograph over them, where it was on the screen, going first. */
function stepIn() {
  const t = portal.step, m = photoQuad.material as THREE.ShaderMaterial;
  uniforms.uStir.value = wind.always + (portal.active ? wind.stepIn * Math.sin(Math.PI * t) ** 2 : 0);
  // and the wave through everything as you pass: up to strong while the eye moves, back to nothing as it settles
  uniforms.uScramble.value = portal.active ? wind.scramble * THREE.MathUtils.smoothstep(t, 0, 0.4) * (1 - THREE.MathUtils.smoothstep(t, 0.4, 1)) : 0;
  const tanV = Math.tan(THREE.MathUtils.degToRad(WALK_FOV / 2));
  // (the part of the canvas the screen holds: the screen's half extent at that distance over the canvas's)
  m.uniforms.uScale.value.set((portal.near * tanV * camera.aspect) / (CANVAS_W / 2), (portal.near * tanV) / (CANVAS_H / 2));
  m.uniforms.uAlpha.value = photoFirst ? 1 - THREE.MathUtils.smoothstep(t, 0.0, 0.3) : 0;
}
function photoOver(target: THREE.WebGLRenderTarget | null) {
  renderer.setRenderTarget(target);
  renderer.render(photoScene, flatCamera);
}
function render() {
  stepIn();
  renderer.info.reset();
  const amount = clouded();
  const smudged = !studio && wet.on && smudge > 0;
  const out = amount > 0.004 ? lens.frame(!smudged) : null;
  uniforms.uReflect.value = kept ? 1 : 0;
  if (smudged) {
    draw(smudger.target);
    if (gardenAlone) {
      if (!kept) smudger.forget();
      smudger.keep(camera);
      uniforms.uLastColor.value = smudger.last.color;
      uniforms.uLastGroup.value = smudger.last.group;
    }
    const p = 1 + PASSING_WET * passing();
    smudger.run(out, THREE.MathUtils.lerp(wet.from, wet.to, here) * (smudge / 1.2) * p, Math.min(1, wet.amount * Math.min(1, smudge / 1.2) * p), camera.fov);
  } else draw(out);
  kept = smudged && gardenAlone;
  if (portal.active) photoOver(out);
  if (amount > 0.004) lens.see(amount, ratio);
}
/** The frame, to the screen or to the lens. */
function draw(target: THREE.WebGLRenderTarget | null) {
  strokes.cull(camera.position);
  renderer.setRenderTarget(target);
  renderer.setScissorTest(false);
  canvasFrame.visible = !inRoom && !portal.active && !jux?.on;
  gardenAlone = false;
  if (studio || jux?.on) {
    renderer.setClearColor(ground(target));
    renderer.clear();
    renderer.render(gardenScene, camera);
    return;
  }
  const eye = camera.position;
  const d = eye.z - CANVAS_C.z; // in front of the canvas, or through it
  if (portal.active || (!inRoom && d > -0.5)) {
    // (stepping in, the eye still on its way from his: the garden alone, the photograph laid over it after)
    // on the way to the house, past the plane of the wall: the room is nowhere to be seen
    renderer.setClearColor(ground(target));
    renderer.clear();
    renderer.render(gardenScene, camera);
    gardenAlone = !portal.active;
    return;
  }
  const reach = eye.distanceTo(CANVAS_C);
  const { fade, open } = portal;
  room.uniforms.uFade.value = fade;
  room.uniforms.uOpen.value = fromHim ? open : portal.daylight;
  room.uniforms.uThrough.value = 0;

  if (open < 1) {
    // a painting on the wall
    if (fade > 0) {
      // no bigger than it is on the screen
      renderer.getDrawingBufferSize(drawing);
      const onScreen = (drawing.y * CANVAS_H) / (2 * reach * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)));
      // (in doublings from 192 px: a new multisampled target every 96 px of the approach was a hitch each time)
      const h = Math.min(drawing.y, 192 * 2 ** Math.ceil(Math.log2(Math.max(1, onScreen / 192))));
      if (h !== painted.height) {
        painted.setSize(Math.round(h * VANTAGE.aspect), h);
        canvasSmudger.setSize(Math.round(h * VANTAGE.aspect), h);
      }
      aimEasel(eye, open);
      const wetCanvas = wet.on && smudge > 0;
      renderer.setRenderTarget(wetCanvas ? canvasSmudger.target : painted);
      renderer.setClearColor(GROUND_STORED);
      renderer.clear();
      const reflect = uniforms.uReflect.value;
      uniforms.uReflect.value = 0; // (the frame before is not seen from his easel)
      renderer.render(gardenScene, easel);
      uniforms.uReflect.value = reflect;
      if (wetCanvas) canvasSmudger.run(painted, THREE.MathUtils.lerp(wet.from, wet.to, here) * (smudge / 1.2), wet.amount * Math.min(1, smudge / 1.2), VANTAGE.fov);
      renderer.setRenderTarget(target);
    }
    room.canvas.visible = true;
    renderer.setClearColor(0x000000);
    renderer.clear();
    renderer.render(roomScene, camera);
    return;
  }
  // a hole in the wall: from the room the garden is in it, from the garden the room
  room.canvas.visible = false;
  const rect = placeOpening(eye, d);
  renderer.setClearColor(ground(target));
  if (d > 0) {
    if (rect && !target) {
      if (rect.w <= 0 || rect.h <= 0) rect.w = rect.h = 0;
      renderer.setScissor(rect.x, rect.y, rect.w, rect.h);
      renderer.setScissorTest(true);
    }
    renderer.clear();
    if (!rect || target || rect.w > 0) renderer.render(gardenScene, camera);
    renderer.setScissorTest(false);
    renderer.clearDepth();
    renderer.render(roomScene, camera);
  } else {
    renderer.clear();
    room.uniforms.uThrough.value = 1;
    room.uniforms.uEye.value.copy(eye);
    renderer.render(roomScene, camera);
    renderer.render(lidScene, camera);
    renderer.render(gardenScene, camera);
    gardenAlone = true; // (out in the garden: the room only through its hole, and it writes no things or distances)
  }
}

// Resolution follows the machine. Much of the cost of a frame is pixels (every stroke fades into the next,
// so little is hidden and nearly all of it is shaded), and the picture is soft: it takes a lower
// resolution well, down to half a pixel to a pixel on a big plain screen. Start sharp, step down when frames
// are dropped, and try a step up now and then.
const MAX_RATIO = Math.min(window.devicePixelRatio, 2), MIN_RATIO = 0.5;
// pinned to 1 (?ratio=auto lets it adapt, ?ratio=N fixes it at N); = swaps 1 and 2 (never above 2: past
// that nothing is seen, only paid for)
const asked = query.get('ratio');
let fixedRatio: number | null = asked === 'auto' ? null : asked ? Math.min(2, Number(asked)) : 1;
let ratio = fixedRatio ?? Math.min(MAX_RATIO, 1.5); // start where most machines hold, and climb from there
let ceiling = MAX_RATIO + 0.25; // the ratio that last proved too much
const pace = { ms: 0, frames: 0, calm: 0 };
function adapt(dt: number) {
  if (fixedRatio !== null || document.hidden || time < 2) return; // not while the page is still settling
  pace.ms += dt * 1000;
  if (++pace.frames < 40) return;
  const avg = pace.ms / pace.frames;
  pace.ms = pace.frames = 0;
  if (avg > 21 && ratio > MIN_RATIO) {
    ceiling = ratio;
    ratio = Math.max(MIN_RATIO, ratio - 0.25);
    pace.calm = 0;
    resize();
  } else if (avg < 17.5 && ++pace.calm > 6 && ratio + 0.25 < ceiling) {
    ratio += 0.25;
    pace.calm = 0;
    resize();
  } else if (pace.calm > 60) ceiling = MAX_RATIO + 0.25; // a long calm: the load may have gone, forget the ceiling
}

function resize() {
  renderer.setPixelRatio(ratio);
  renderer.setSize(canvas.clientWidth, canvas.clientHeight, false);
  renderer.getDrawingBufferSize(drawing);
  lens.setSize(drawing.x, drawing.y);
  // (the frame kept for the water: from the size on the page, not the resolution, which steps as the load does)
  smudger.setSize(drawing.x, drawing.y, Math.round(canvas.clientWidth * 0.75), Math.round(canvas.clientHeight * 0.75));
  placeCamera();
}

let time = 0;
let wheel = 0; // metres still to walk, from the wheel
let turning = 0; // rad/s, the keys turning you
let finger: 0 | 1 | -1 = 0; // a finger held down walks (low on the screen, backwards)
/** Carried in: from where you were to 0.9 m in, eased out of rest and into it, in CARRY seconds whatever your
 * pace (it took your pace once, and at a run it went on past and came back); your own steps go for nothing
 * meanwhile. Or carried back out, the same way back. */
function carry(dt: number) {
  if (!carried.on) return;
  carried.t = Math.min(1, carried.t + dt / CARRY);
  const t = carried.t, k = THREE.MathUtils.smootherstep(t, 0, 1);
  pose.z = THREE.MathUtils.lerp(carried.z0, carried.z1, k);
  pose.x = THREE.MathUtils.lerp(carried.x0, carried.x1, k);
  portal.lastZ = pose.z;
  // (over the sill one way or the other, as a step over it would have said)
  if (!carried.back && pose.z <= SILL.garden) inRoom = false;
  if (carried.back && pose.z > SILL.garden) inRoom = true;
  if (t >= 1) {
    carried.on = false;
    if (carried.back) portal.out = true;
  }
}
function tick(dt: number) {
  time += dt;
  const still = jux?.on || carried.on ? 0 : 1; // (side by side with the canvas you stand where he stood; carried in, you are carried)
  const f = still * ((keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0) - (keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0) + finger);
  // (flying, A D step you aside and only the arrows turn you)
  const lr = still * ((keys.has('ArrowRight') || (!fly && keys.has('KeyD')) ? 1 : 0) - (keys.has('ArrowLeft') || (!fly && keys.has('KeyA')) ? 1 : 0));
  const aside = fly ? still * ((keys.has('KeyD') ? 1 : 0) - (keys.has('KeyA') ? 1 : 0)) : 0;
  // left and right turn your head, slower late, eased in and out
  const turnTo = -lr * THREE.MathUtils.lerp(1.5, 1.05, here);
  turning += (turnTo - turning) * Math.min(1, dt * (turnTo ? 7 : 10));
  if (Math.abs(turning) < 1e-3 && !turnTo) turning = 0;
  pose.yaw += turning * dt;
  const run = keys.has('ShiftLeft') || keys.has('ShiftRight');
  const went = gait.step(dt, THREE.MathUtils.clamp(f, -1, 1), aside /* walking, A D turn you, they do not step aside */, studio ? 0 : here, wheel, portal.hold, run);
  wheel = went.wheel;
  stride = fly ? { ...went.stride, up: 0, sway: 0, nod: 0, roll: 0 } : went.stride;
  if (fly) {
    const up = (keys.has('KeyE') || keys.has('Space') ? 1 : 0) - (keys.has('KeyQ') || keys.has('KeyC') ? 1 : 0);
    // (four times the walk, faster on the run, high up faster still)
    const FLY = 4;
    rise = Math.max(0.3 - vantage.y, rise + up * dt * FLY * (run ? 8 : 2.5));
    const k = FLY * (run ? 3 + rise / 4 : 1);
    // forward is where you look, up or down with it (as in a scene view): what of it is not over the ground is up
    const pitch = THREE.MathUtils.clamp(pose.pitch, -1.25, 1.25), on = stride.forward * k;
    rise = Math.max(0.3 - vantage.y, rise + on * Math.sin(pitch));
    stride = { ...stride, forward: on * Math.cos(pitch), right: stride.right * k * 1.8 };
  }
  if (stride.forward || stride.right) {
    const from = { x: pose.x, z: pose.z };
    pose.x += -Math.sin(pose.yaw) * stride.forward + Math.cos(pose.yaw) * stride.right;
    pose.z += -Math.cos(pose.yaw) * stride.forward - Math.sin(pose.yaw) * stride.right;
    keepIn(from);
  }
  // up the arch of the bridge and down again, the eye a moment behind the feet
  lift += ((studio ? 0 : groundAt(pose.x, pose.z)) - lift) * Math.min(1, dt * 9);
  if (sweep) year = 0.5 - 0.5 * Math.cos((time * Math.PI * 2) / 12);
  uniforms.uTime.value = time;
  uniforms.uYear.value = year;
  uniforms.uSmudge.value = smudge;
  if (!studio) carry(dt);
  placeCamera();
  if (!studio) {
    approach(dt);
    // (again, as the portal now stands: the frame the step in began on was drawn from your eye, not his, and
    // flashed the garden up before the move)
    placeCamera();
  }
  // the music: faint and far in the gallery, as if from in the picture; close once you are in it
  music?.near(THREE.MathUtils.smoothstep(through(pose), -1.5, 1.2));
  music?.away(fromPond(pose.x, pose.z)); // (the wind and the water by the pond, the bees among the flowers)
  years();
  render();
}

let last = performance.now();
let frameMs = 16; // eased, for ?debug
function frame(now: number) {
  frameMs += (now - last - frameMs) * 0.05;
  adapt((now - last) / 1000);
  tick(Math.min(0.05, (now - last) / 1000));
  last = now;
  requestAnimationFrame(frame);
}

window.addEventListener('resize', resize);
window.addEventListener('keydown', (e) => {
  keys.add(e.code);
  if (e.code === 'KeyV') toVantage();
  if (e.code === 'KeyJ') juxtapose();
  if (e.code === 'KeyC' && !fly) photoFirst = !photoFirst; // (flying, C takes you down)
  if (e.code === 'Equal') {
    ratio = fixedRatio = fixedRatio === 2 ? 1 : 2;
    resize();
  }
  if (e.code === 'KeyP' && music) setSound(hushed);
  if (e.code === 'BracketRight') year = Math.min(1, year + 0.05);
  if (e.code === 'BracketLeft') year = Math.max(0, year - 0.05);
  if (e.code === 'Period') smudge = Math.min(2, smudge + 0.1); // (up to the default and the ?debug panel's top, 2)
  if (e.code === 'Comma') smudge = Math.max(0, smudge - 0.1);
  if (e.code.startsWith('Arrow') || e.code === 'Space') e.preventDefault();
});
window.addEventListener('keyup', (e) => keys.delete(e.code));
// the garden's sound and the first Gymnopédie in it, quiet, from the first key or click (a browser plays nothing before one); P stops it (music.ts)
const music = studio ? null : createMusic();
// the sound button, top right: on or off, remembered from one visit to the next (?quiet starts it off, and forgets nothing)
const snd = document.querySelector<HTMLButtonElement>('.snd')!;
let hushed = query.has('quiet');
if (!hushed) try { hushed = localStorage.getItem('portal-sound') === 'off'; } catch { /* no storage: sound on */ }
const SPEAKER = '<path d="M2.5 6.2h2.3L8 3.4v9.2L4.8 9.8H2.5z" />';
function showSound() {
  snd.classList.toggle('off', hushed);
  snd.setAttribute('aria-pressed', String(!hushed));
  snd.innerHTML = `<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${SPEAKER}${hushed ? '<path d="M10.6 6 14 9.4M14 6l-3.4 3.4" />' : '<path d="M10.4 5.6a3.4 3.4 0 0 1 0 4.8M12.3 3.8a6 6 0 0 1 0 8.4" />'}</svg>`;
}
function setSound(on: boolean) {
  hushed = !on;
  if (music) { if (on && !music.on) music.play(); else if (!on && music.on) music.stop(); }
  try { localStorage.setItem('portal-sound', on ? 'on' : 'off'); } catch { /* not remembered then */ }
  showSound();
}
if (music) {
  showSound();
  snd.addEventListener('click', () => { snd.blur(); setSound(hushed); });
} else document.body.classList.add('nosound');
const firstGesture = (e: Event) => {
  if (e instanceof KeyboardEvent && e.code === 'KeyP') return done(); // (P itself decides)
  if ((e.target as Element).closest?.('.snd')) return done(); // (and so does the button)
  if (music && !hushed && !music.on) music.play();
  done();
};
function done() {
  window.removeEventListener('keydown', firstGesture);
  window.removeEventListener('pointerdown', firstGesture);
}
window.addEventListener('keydown', firstGesture);
window.addEventListener('pointerdown', firstGesture);
window.addEventListener('blur', () => { keys.clear(); finger = 0; });
canvas.addEventListener('wheel', (e) => {
  e.preventDefault();
  wheel = THREE.MathUtils.clamp(wheel - e.deltaY * 0.004, -1.5, 1.5);
}, { passive: false });

const coarse = matchMedia('(pointer: coarse)').matches;
if (coarse) document.body.classList.add('touch');

// Drag to look (you drag the garden round). A finger held still a moment walks you on where you
// look, and on while it drags; held low on the screen, back. Let go and you stop.
let drag: { x: number; y: number; x0: number; y0: number; id: number; moved: boolean } | null = null;
let holdTimer = 0;
const walked = () => document.body.classList.add('walked');
canvas.addEventListener('pointerdown', (e) => {
  if (drag) return;
  drag = { x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, id: e.pointerId, moved: false };
  try { canvas.setPointerCapture(e.pointerId); } catch { /* a synthetic pointer */ }
  clearTimeout(holdTimer);
  if (e.pointerType !== 'mouse') {
    holdTimer = window.setTimeout(() => {
      if (!drag || drag.moved) return;
      finger = drag.y0 > innerHeight * 0.8 ? -1 : 1;
      walked();
    }, 260);
  }
});
canvas.addEventListener('pointermove', (e) => {
  if (!drag || e.pointerId !== drag.id) return;
  if (!drag.moved && Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) > 8) drag.moved = true;
  const k = THREE.MathUtils.degToRad(camera.fov) / canvas.clientHeight;
  pose.yaw += (e.clientX - drag.x) * k;
  pose.pitch = THREE.MathUtils.clamp(pose.pitch + (e.clientY - drag.y) * k, -1.2, 1.2);
  drag.x = e.clientX;
  drag.y = e.clientY;
});
const release = (e: PointerEvent) => {
  if (drag && e.pointerId !== drag.id) return;
  clearTimeout(holdTimer);
  drag = null;
  finger = 0;
};
canvas.addEventListener('pointerup', release);
canvas.addEventListener('pointercancel', release);
window.addEventListener('keydown', (e) => { if (/^(Key[WASD]|Arrow)/.test(e.code)) walked(); });
canvas.addEventListener('wheel', walked, { passive: true });

resize();
requestAnimationFrame(frame);

// ---- the workbench (dev only): the canvas itself laid over the blockout, and hooks to step the scene

if (import.meta.env.DEV) {
  const ref = document.createElement('img');
  // (the full photograph, from ref/ as the dev server has it: as an import the build shipped 1.5 MB for the workbench)
  ref.src = '/ref/japanese-footbridge-1899-nga.jpg';
  ref.style.cssText = 'position:fixed;top:0;left:0;height:100vh;object-fit:contain;pointer-events:none;display:none;z-index:1';
  document.body.append(ref);
  let mode = 0;
  const setRef = (m: number) => {
    // 0 off, 1 side by side: the canvas on the left half, the scene on the right, 2 the canvas laid half over the scene
    mode = m;
    ref.style.display = m ? 'block' : 'none';
    ref.style.width = m === 1 ? '50vw' : '100vw';
    ref.style.opacity = m === 2 ? '0.5' : '1';
    layout();
  };
  const layout = () => {
    // beside the canvas, the scene is framed like the canvas
    const side = mode === 1;
    const w = side ? Math.min(window.innerWidth / 2, window.innerHeight * VANTAGE.aspect) : window.innerWidth;
    const h = side ? w / VANTAGE.aspect : window.innerHeight;
    canvas.style.width = `${w}px`;
    canvas.style.height = `${h}px`;
    canvas.style.marginLeft = side ? `${window.innerWidth * 0.75 - w / 2}px` : '0';
    canvas.style.marginTop = side ? `${(window.innerHeight - h) / 2}px` : '0';
    resize();
  };
  if (studio) {
    window.addEventListener('resize', layout);
    setRef(Number(query.get('ref') ?? 0));
    window.addEventListener('keydown', (e) => {
      if (e.code === 'KeyR') setRef((mode + 1) % 3);
    });
  }
  Object.assign(window, {
    day: {
      count: strokes.count,
      /** what the last pass of the last frame cost in draw calls and strokes */
      info: () => ({ regions: strokes.regions, calls: renderer.info.render.calls, drawn: renderer.info.render.triangles / 2 }),
      pose,
      keys,
      /** the eye's walk this frame */
      get stride() { return stride; },
      get gait() { return { walking: gait.walking }; },
      toVantage,
      setRef,
      room: room.uniforms,
      /** the strokes' uniforms (uTrace 3: a colour per thing) */
      strokes: uniforms,
      music,
      /** the year where you stand, 0…1 */
      get here() { return here; },
      /** ?debug: how high you fly over the walk's eye */
      get rise() { return rise; },
      set year(v: number) { year = v; },
      get year() { return year; },
      set ratio(v: number) { ratio = v; resize(); },
      get ratio() { return ratio; },
      get portal() { return portal; },
      set smudge(v: number) { smudge = v; },
      get smudge() { return smudge; },
      /** step the scene without waiting for frames (a hidden pane runs rAF at 3 fps) */
      run(seconds = 1) { for (let i = 0; i < seconds * 60; i++) tick(1 / 60); },
      /** ms per frame with the GPU forced to finish */
      bench(n = 30) {
        const gl = renderer.getContext();
        const px = new Uint8Array(4);
        const t0 = performance.now();
        for (let i = 0; i < n; i++) { tick(1 / 60); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); }
        return (performance.now() - t0) / n;
      },
    },
  });
}

// ?debug: the panel for the smudge, the paint and the traces of the brush (debug.ts)
if (query.has('debug')) {
  const pickTarget = new THREE.WebGLRenderTarget(1, 1);
  const pickPixel = new Uint8Array(4);
  void import('./debug').then(({ debugPanel }) => debugPanel({
    music,
    wet,
    smudge: smudger.uniforms,
    paint: { uSize: uniforms.uSize, uNear: uniforms.uNear, uSway: uniforms.uSway, uTrace: uniforms.uTrace, uLumpAmount: uniforms.uLumpAmount },
    stir: { uStirAmount: uniforms.uStirAmount, uStirSpeed: uniforms.uStirSpeed, uStirWave: uniforms.uStirWave, uStirCount: uniforms.uStirCount },
    wind,
    get wetness() { return smudge; },
    set wetness(v: number) { smudge = v; },
    get year() { return year; },
    set year(v: number) { year = v; },
    get lens() { return fixedLens; },
    set lens(v: number | null) { fixedLens = v; },
    info: () => ({ ms: frameMs, ratio, strokes: strokes.count }),
    kinds: uniforms as unknown as KindUniforms,
    kindAt: (cx, cy) => {
      // the eyedropper: the garden drawn again for the one pixel under the pointer, each kind as a number
      // (stroke.frag.glsl, trace 5), and read back. Not the room, not the canvas on the wall: the garden.
      const r = canvas.getBoundingClientRect();
      const trace = uniforms.uTrace.value, solo = uniforms.uSolo.value;
      uniforms.uTrace.value = 5;
      uniforms.uSolo.value = -1;
      camera.setViewOffset(r.width, r.height, cx - r.left, cy - r.top, 1, 1);
      renderer.setRenderTarget(pickTarget);
      renderer.setClearColor(0x000000, 1);
      renderer.clear();
      renderer.render(gardenScene, camera);
      renderer.readRenderTargetPixels(pickTarget, 0, 0, 1, 1, pickPixel);
      camera.clearViewOffset();
      renderer.setRenderTarget(null);
      uniforms.uTrace.value = trace;
      uniforms.uSolo.value = solo;
      return pickPixel[1] === 51 && pickPixel[2] === 204 ? pickPixel[0] - 1 : -1;
    },
    layout: () => resize(),
    map: {
      dots: mapDots,
      pose: () => ({ x: pose.x, z: pose.z, yaw: pose.yaw, pitch: pose.pitch, rise }),
      go: (x, z) => { Object.assign(pose, { x, z }); inRoom = false; carried.on = false; wheel = 0; },
    },
  }));
}
