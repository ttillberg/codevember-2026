// The hive: bees climbing all over two balls of comb, one inside the other, in a dark room with a lamp in the middle.
// All of them are three draws (body, wings, eyes), instanced: a bee is a row in two tables, where it stands and how
// much of each target it wears. So every bee has its own pose, and a pose is still only a mix of targets.
// What a bee does is small and local: it walks, wandering, round the others; it stops and looks about, or cleans
// its face; it puts its head down into a cell; now and then it fans. Its legs turn by how far it has gone, not by
// the clock, so the feet hold the ground. Half of them is always in the air, out on a round of their own and then
// down on a new place.
// Each bee has a place on its ball and a way it faces, its up the way out of the ball, so there are curved edges, every
// direction, and depth. The outer ball's cells have no floors (some are filled), so the inner, with its own bees,
// shows through; a bee only knows of the others on its ball.
// Every bee wears the body its own distance from the camera asks for (low, tiny or speck, `view`), and a bee a
// hero has none: the page draws it. So the crowd is drawn in buckets: for each ball and each level its own
// instances, filled afresh each frame with the bees that are at that level, a count to say how many.
import * as THREE from 'three';
import { noiseTexture } from './noise';

/** how much the light is on, 0 to 1 (the comb's cells read it; main.ts drives it and the lamps) */
export const lightOn = { value: 1 };

export type Hive = {
  group: THREE.Group; step(dt: number): void; count: number; layers: number; away(): number; lofi(i: number): boolean;
  refresh(): void; // choose the levels and fill the buckets again, without moving anyone (the camera moved)
  profile(n: number, withPose: boolean): Record<string, number>; // (?perf: ms a step in each part of it)
  /** what the crowd is drawn for: where the camera is, how many device pixels high the picture is, the quality
   * (1, 2, 4: so many fourths of the pixels a level wants are spent), and a level to hold (1 to 3, or -1) */
  view: {
    camera: THREE.Camera | undefined; height: number; quality: number; force: number; hideAir: boolean; airShown: number;
    groundAt: ((i: number, place: THREE.Vector3, heading: THREE.Vector3) => boolean | number) | null; groundWeight: number; groundSpeed: number; groundSpare: boolean;
    airAt: ((i: number, place: THREE.Vector3) => boolean | number) | null; airWeight: number; airLock: boolean; bar: number | null; airTime: number; noLaunch: boolean; thin: boolean;
    snapGround: ((i: number, place: THREE.Vector3, heading: THREE.Vector3) => boolean) | null; snapAir: ((i: number, place: THREE.Vector3, heading: THREE.Vector3) => boolean) | null; snapWeight: number;
    order: number; groundOrder: number; motif: number;
    forage: { heads: THREE.Vector3[]; headNow?: (j: number, out: THREE.Vector3) => THREE.Vector3; faces: THREE.Vector3[]; colours?: THREE.Color[] } | null;
    letter: { points: Float32Array; centre: THREE.Vector3; right: THREE.Vector3; up: THREE.Vector3; size: number } | null;
  };
  /** how many bees wear each body: low, tiny, speck, and how many are heroes */
  counts: number[];
  /** the geometry of a level (1 low, 2 tiny, 3 speck) by part name: body, wing, eye (eyes: not the speck's) */
  setGeometry(level: number, geometry: Record<string, THREE.BufferGeometry | undefined>): void;
  radius: number; // cm: of the outer ball
  // Taking a bee out of the crowd, to be drawn some other way (a hero: the page gives it hair): where it is in the
  // world, its row of weights (a 1, then each target), its world matrix, and hiding its instance.
  where(i: number, out: THREE.Vector3): THREE.Vector3;
  row(i: number): Float32Array;
  matrix(i: number, out: THREE.Matrix4): THREE.Matrix4;
  hide(i: number, on: boolean): void;
  /** how much of a bee's coat of shells is drawn, 0 to 1 (a hero's too, its body hidden: the page fades its hair in
   * as the shells fade out, so it does not change all at once) */
  coat(i: number, show: number): void;
  /** the one bee the camera is on: it stays on the ground (no flying off, no going into a hole); -1 for none */
  hold(i: number): void;
  /** the script: send a bee on the ground up (it flies to its place in view.airAt), or one in the air home */
  lift(i: number): void;
  recall(i: number): void;
  overlaps(): { ground: number; air: number; mixed: number; worst: number; pairs: number[][] }; // (a test: bees in each other now)
  /** n bees from the ground down hole k at once, to come up out of it one after another from `from` s, `every` s apart or so */
  fillHole(k: number, n: number, from: number, every: number): number[]; // (who, in the order they are due up)
  raw(i: number): unknown;
  info(i: number): { lv: number; layer: number; hero: boolean; air: number; mode: number; leave: boolean; mP: THREE.Vector3; f: THREE.Vector3; size: number }; // (for looking: its level, ball, whether a hero, whether in the air)
};
type State = 'walk' | 'pause' | 'inspect';

const LEGS = ['fl', 'fr', 'ml', 'mr', 'hl', 'hr'];
const TRIPOD = new Set(['fl', 'mr', 'hl']); // the three feet that move together
const STRIDE = 0.95; // cm a bee covers in one turn of its legs
const BALL_ROOM = 1.6; // cm2 of a ball to a bee: closer still, they climb over one another
const LOOK = 0.8; // cm: closer than this to another (the gap between their bodies, not their middles), a bee gives way
// Six small holes in the ball, one on each axis, to crawl into: a hole is HOLE_R cm across from its middle (a bee lies on its wall), and
// a bee within HOLE_PULL of one may be drawn to it (some are). It sinks in, the ball being thick it is gone, and some while
// later it comes up out of the same hole.
const HOLE_R = 1.0, HOLE_PULL = 6, SINK = 3.6; // (deep enough that a bee is gone into the dark of it before it is hidden, and short of the inner ball)
// Round a hole the ground is kept clear (HOLE_CLEAR cm from its middle), so one coming up has room: a bee in it, not
// going in, walks out of it, and none lands in it. In and out a bee goes over the lip on a track (see OUT),
// and coming up it stops there a moment, its head out, and looks about.
const HOLE_CLEAR = HOLE_R + 1.6;
// The fog in a hole: cm under its lip it starts, cm between its sheets, how many, and how much each hides (so 1.5 cm
// down nearly all of a bee is gone)
const HOLE_FOG = { from: 0.1, step: 0.09, sheets: 16, each: 0.16 };
// With the seams (?hex) the ball is built of its cells, each a flat hexagon on its own step: the big cells (HEX_BIG)
// a little up or down as a whole, now and then one alone sunk, a full one of the comb up as it fills; the bees climb
// the steps. A hole is not cut out of them: it is a dozen or so of them left out round its axis, a blob (those within
// `reach` cm of it, more or less by `ragged` cm, which way round: two slow waves round it, each hole its own), so its
// mouth is ragged along their sides and has no cell left standing alone in it, and the sides of the ones round it go
// down as its shaft. cm a big cell is up or down; cm one sunk alone, and how many are; cm a full one stands up; cm the
// sides of a cell go down under the lowest of them (out of sight)
const HOLE_CELLS = { reach: 1.0, ragged: 0.25 };
const RELIEF = { big: 0.1, sunk: 0.08, sunkShare: 0.06, honey: 0.12, under: 0.2 };
// Up out of a hole a bee goes as on a track: up the wall and over the lip onto the ground, its head and its sting both
// on the track, so it bridges the corner going over, and it is off once its sting is OUT cm out of it (cm from where
// it is said to be, its thorax, to its head and to its sting)
const OUT = 1.1, HEAD = 0.5, STING = 1.2;
// The ball's skin is seamed in a fine net of hexagons (and twelve pentagons), as a ship's hull is: the dual of an
// icosahedron cut in HEX to an edge, a cell a third of a centimetre (even: then a cell sits on each axis, and the hole
// round it is a hexagon set as the cells are). ?hex=N, ?hex=0 for a plain ball.
const HEX = Math.max(0, Math.round(Number(new URLSearchParams(location.search).get('hex') ?? 30) / 2) * 2);
const HEX_BIG = Math.max(1, Number(new URLSearchParams(location.search).get('hexbig') ?? 5)); // (the bigger seams cut out of it: a big cell about six small ones across, ?hexbig=) // (SINK: how far down into the ball, cm, a bee goes before it is hidden by it)
const HOLES = [new THREE.Vector3(1, 0, 0), new THREE.Vector3(-1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, -1, 0), new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 0, -1)];
const HALF_LENGTH = 0.92, HALF_WIDTH = 0.34;
const FLY = Number(new URLSearchParams(location.search).get('fly') ?? 3); // how quick a bee in the air is, against how it was first made (?fly=1)
const BALL = new THREE.Color(new URLSearchParams(location.search).get('ball') ?? '#ffffff'); // the ball's colour: chalk white (?ball=%230d0d0d black, polished, %23c9781f the bees' amber) // cm: the footprint of a bee on the ground, an ellipse (two bees' ellipses do not overlap)
const CROWD = 2.4; // cm: within this the others are a crowd, and a bee leans out of it
const BEE_LENGTH = 1.85; // cm, head to sting, as modelled
// ?hide=cells,coat,body,wing,eye: leave a kind of thing out of the picture, to see what the frame costs (with ?gpu); a level
// of one by its number after the name: body2
const HIDE = new Set((new URLSearchParams(location.search).get('hide') ?? '').split(','));
if (!new URLSearchParams(location.search).has('cells')) HIDE.add('cells'); // (no comb for now: ?cells brings it back)
const AWAY = Number(new URLSearchParams(location.search).get('away') ?? 0.5); // the share of all bees that is always in the air (they leave the outer ball) (?away=0: none)
const CELLS_PER_BEE = 2.75; // a bee is so many cells long (across their flats)
const CELL_DEPTH = 1.1; // cm
const CELL_WALL = 0.09; // cm: thick and rough, the rim a bee walks on
const FAR_OFF = 9; // cm: a bee in the air keeps this far from the camera; none lands or takes off nearer than that
const MIDDLE = 0.45; // cm behind where a bee is said to be (its thorax) is the middle of it

const clamp = THREE.MathUtils.clamp;
const frac = (x: number) => x - Math.floor(x);
/** a slow wobble, -1 to 1, at rate f and phase k: two sines, not quite in step */
const wander = (t: number, f: number, k: number) => Math.sin(t * f + k) * 0.65 + Math.sin(t * f * 2.31 + k * 1.7) * 0.35;

const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

const RING = 24; // points round a cell's outline

/** the distance from a cell's middle to its outline at angle a: a hexagon (pointed up, so its flats face 0, 60,
 * 120... degrees) of apothem `apothem`, its corners rounded by `round` (0 sharp, 1 as far as a circle) */
function outline(a: number, apothem: number, round: number) {
  const third = Math.PI / 3;
  const rel = ((((a + Math.PI / 6) % third) + third) % third) - Math.PI / 6; // from the nearest flat's normal
  return apothem * (1 + (1 / Math.cos(rel) - 1) * (1 - round));
}

/** A cell, as in the photographs: a hollow whose mouth is a thick rim (sharp hexagon outside, so the rims of
 * neighbours meet and fill the corners, a rounded one inside, a chamfer between), walls tapering down to a floor
 * `depth` below, open at z = 0 and facing +z. The floor has a ring in the middle so that it can be a dome (wax) or a
 * dish (honey). Not indexed: per vertex, what it is (rim, wall, floor), how far down it is, how far out on the
 * floor, and which way it faces. */
function cellGeometry(w: number, depth: number, wall: number) {
  const ao = w / 2, ai = ao - wall, ab = ai * 0.85, chamfer = 0.035;
  const ring = (i: number, apothem: number, round: number, z: number): number[] => {
    const a = (i / RING) * Math.PI * 2, r = outline(a, apothem, round);
    return [Math.cos(a) * r, Math.sin(a) * r, z];
  };
  const pos: number[] = [], nor: number[] = [], part: number[] = [], dep: number[] = [], rad: number[] = [];
  const push = (p: number[], n: number[], kind: number, d: number, r: number) => {
    const len = Math.hypot(n[0], n[1], n[2]);
    pos.push(...p);
    nor.push(n[0] / len, n[1] / len, n[2] / len);
    part.push(kind);
    dep.push(d);
    rad.push(r);
  };
  const inward = (p: number[], up: number) => { // facing the axis, and up by `up`
    const l = Math.hypot(p[0], p[1]) || 1;
    return [-p[0] / l, -p[1] / l, up];
  };
  for (let i = 0; i < RING; i++) {
    const j = (i + 1) % RING;
    const o0 = ring(i, ao, 0, 0), o1 = ring(j, ao, 0, 0);
    const i0 = ring(i, ai, 0.8, -chamfer), i1 = ring(j, ai, 0.8, -chamfer);
    const b0 = ring(i, ab, 1, -depth), b1 = ring(j, ab, 1, -depth);
    // the rim, sloping in a little
    const up = (p: number[]) => [-p[0] * 0.6 / (Math.hypot(p[0], p[1]) || 1), -p[1] * 0.6 / (Math.hypot(p[0], p[1]) || 1), 1];
    push(o0, up(o0), 0, 0, 1); push(o1, up(o1), 0, 0, 1); push(i1, up(i1), 0, 0, 1);
    push(o0, up(o0), 0, 0, 1); push(i1, up(i1), 0, 0, 1); push(i0, up(i0), 0, 0, 1);
    // the wall
    push(i0, inward(i0, 0.25), 1, 0, 1); push(i1, inward(i1, 0.25), 1, 0, 1); push(b1, inward(b1, 0.25), 1, 1, 1);
    push(i0, inward(i0, 0.25), 1, 0, 1); push(b1, inward(b1, 0.25), 1, 1, 1); push(b0, inward(b0, 0.25), 1, 1, 1);
    // the floor: a middle, a ring half way out, the edge
    const m0 = [b0[0] * 0.5, b0[1] * 0.5, -depth], m1 = [b1[0] * 0.5, b1[1] * 0.5, -depth], flat = [0, 0, 1];
    push([0, 0, -depth], flat, 2, 1, 0); push(m0, flat, 2, 1, 0.5); push(m1, flat, 2, 1, 0.5);
    push(m0, flat, 2, 1, 0.5); push(b0, flat, 2, 1, 1); push(b1, flat, 2, 1, 1);
    push(m0, flat, 2, 1, 0.5); push(b1, flat, 2, 1, 1); push(m1, flat, 2, 1, 0.5);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('aPart', new THREE.Float32BufferAttribute(part, 1));
  g.setAttribute('aDepth', new THREE.Float32BufferAttribute(dep, 1));
  g.setAttribute('aRad', new THREE.Float32BufferAttribute(rad, 1));
  return g;
}

/** The mesh of all a comb's cells, as many as `total`, one hexagon w across its flats each; its light is beneath, bright at
 * y = bottom and dark at y = top. The caller places them (setMatrixAt) and fills the three per-cell arrays: its state
 * (0 empty, 1 honey, 2 wax), how far down the tube its floor is, and a seed.
 * Empty, a cell is dark and granular with the light a little through; with honey it is a dish of amber with a
 * glint; capped, it is a dome of pale wax the light shines through. Its rim is crusty tan wax, and its wall orange
 * glaze at the mouth, going to dark brown down in it. */
function cellsOf(w: number, total: number) {
  const state = new Float32Array(total), seeds = new Float32Array(total), fill = new Float32Array(total);
  const geometry = cellGeometry(w, CELL_DEPTH, CELL_WALL);
  geometry.setAttribute('aState', new THREE.InstancedBufferAttribute(state, 1));
  geometry.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 1));
  geometry.setAttribute('aFloor', new THREE.InstancedBufferAttribute(fill, 1)); // how far down the cell its floor is, 0 to 1
  // (the comb is most of what is drawn: some five noises a pixel, each of them eight sines, were all of what a frame cost on it)
  const noise = noiseTexture();
  const cellsMesh = new THREE.InstancedMesh(geometry, new THREE.ShaderMaterial({
    side: new URLSearchParams(location.search).has('cells2') ? THREE.DoubleSide : THREE.FrontSide, // (a cell is seen from inside its tube and from out on its rim: its backs are never seen; ?cells2 draws both)
    uniforms: { uLight: lightOn, uNoise: { value: noise } },
    vertexShader: `
      attribute float aPart, aDepth, aRad, aState, aSeed, aFloor;
      varying vec3 vW, vN;
      varying float vPart, vDepth, vState, vSeed;
      float h2(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
      void main() {
        mat4 M = modelMatrix * instanceMatrix;
        vec3 at = position, nrm = normal;
        if (aPart > 1.5) {
          // Every cell is a tube as deep as every other. What fills it is its floor, which is moved up the tube (and
          // made as wide as the tube is there): honey to some height, wax at the mouth. Wax bulges, honey dishes.
          at.z = -aFloor * ${CELL_DEPTH.toFixed(3)};
          at.xy *= (1.0 - 0.15 * aFloor) / 0.85;
          float bulge = aState > 1.5 ? 0.075 : aState > 0.5 ? -0.04 : 0.0;
          float edge = 1.0 - aRad * aRad;
          at.z += bulge * edge;
          nrm = normalize(vec3(2.0 * bulge * at.xy / ${((w / 2) * 0.85).toFixed(3)} * 0.6, 1.0));
        } else if (aPart < 0.5) {
          // the rim is not true: a crust, a little up and down and a little in and out. By where it is in the world,
          // so that two cells' rims, which meet, are the same.
          vec3 wp = (M * vec4(at, 1.0)).xyz;
          vec3 q = floor(wp * 150.0 + 0.5);
          float n = h2(q) - 0.5;
          at.z += n * 0.045;
          at.xy *= 1.0 + n * 0.06;
        }
        vec4 w = M * vec4(at, 1.0);
        vW = w.xyz;
        vN = mat3(M) * nrm;
        vPart = aPart; vDepth = aDepth; vState = aState; vSeed = aSeed;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: `
      uniform float uLight;
      uniform highp sampler3D uNoise;
      varying vec3 vW, vN;
      varying float vPart, vDepth, vState, vSeed;
      float vnoise(vec3 p) { return texture(uNoise, p * ${(1 / 64).toFixed(6)}).r; }
      float fbm(vec3 p) { return vnoise(p) * 0.5 + vnoise(p * 2.1) * 0.3 + vnoise(p * 4.3) * 0.2; }
      void main() {
        if (vPart > 1.5 && vState > 2.5) discard;                       // a tube with no floor
        vec3 N = normalize(vN), L = normalize(vec3(0.0, -1.0, 0.25)), V = normalize(cameraPosition - vW);
        // A lamp in the middle of the ball: the comb is lit from behind, all round, and what light there is is what goes
        // through the wax. Subsurface scattering, by hand: more of it the more the eye looks along the light (out from
        // the middle), some always, thin wax (the rim, the edge of a cell) more, the walls brighter the nearer the lamp
        // (down the tube).
        float lit = mix(0.06, 0.5, uLight);
        float sss = (0.35 + 0.65 * pow(max(dot(normalize(vW), V), 0.0), 1.5)) * uLight;
        float diff = clamp(dot(N, L), 0.0, 1.0);
        vec3 col;
        float glow;
        if (vPart < 0.5) {                                              // the rim: crusty tan wax, pale where it has crystallised
          float crust = fbm(vW * 42.0), fine = vnoise(vW * 170.0);
          col = vec3(0.80, 0.60, 0.38) * (0.5 + 1.0 * crust);
          col = mix(col, vec3(0.93, 0.78, 0.55), smoothstep(0.72, 1.0, fine) * 0.7);
          col *= 0.65 + 0.6 * diff;
          col += step(0.988, vnoise(vW * 420.0)) * 0.45;               // glints
          col += vec3(0.95, 0.42, 0.08) * sss * (0.5 + 0.7 * crust);
          glow = 0.55;
        } else if (vPart < 1.5) {                                       // the wall: orange glaze at the mouth, dark down in it
          float d = vDepth, crust = fbm(vW * 42.0);
          col = mix(vec3(0.93, 0.42, 0.05), vec3(0.26, 0.15, 0.07), smoothstep(0.05, 0.9, d));
          col *= 0.75 + 0.5 * crust * (1.0 - d);                        // mottled near the mouth
          col = mix(vec3(0.96, 0.64, 0.24), col, smoothstep(0.0, 0.14, d)); // a lighter lip under the rim
          col *= 1.0 - 0.45 * d;
          col += vec3(1.0, 0.45, 0.06) * sss * (0.3 + 1.5 * d) * 1.4;
          glow = 0.4 + 0.75 * diff;                                     // the walls that face the lamp are lit
        } else if (vState < 0.5) {                                      // an empty floor: dark, granular, the light a little through
          float fine = vnoise(vW * 170.0);
          col = vec3(0.24, 0.19, 0.14) * (0.55 + 0.9 * fine) + vec3(0.5, 0.32, 0.1) * 0.12 * lit + vec3(0.9, 0.4, 0.08) * sss * 0.5;
          glow = 0.55;
        } else if (vState < 1.5) {                                      // honey: a dish of amber with a glint
          float crust = fbm(vW * 42.0);
          col = vec3(0.95, 0.52, 0.08) * (0.85 + 0.3 * crust);
          col += pow(max(dot(reflect(-L, N), V), 0.0), 22.0) * 0.55;
          glow = 0.75 + 0.55 * sss;
        } else {                                                        // wax: a dome of pale butter, the light through it
          float fine = vnoise(vW * 170.0);
          col = vec3(0.95, 0.74, 0.36) * (0.82 + 0.25 * fine) * (0.7 + 0.5 * clamp(dot(N, normalize(vec3(0.0, 0.3, 1.0))), 0.0, 1.0));
          glow = 0.8 + 0.3 * sss;
        }
        col *= lit * glow * (0.85 + 0.3 * vSeed);
        // unlit, nothing glows: grey, blue, dim
        col = mix(vec3(dot(col, vec3(0.3, 0.55, 0.15))) * vec3(0.5, 0.65, 1.0), col, uLight);
        gl_FragColor = vec4(col, 1.0);
      }`,
  }), total);
  cellsMesh.frustumCulled = false;
  return { cellsMesh, state, seeds, fill };
}

export function makeHive(
  parts: { name: string; geometry: THREE.BufferGeometry; material: THREE.Material; sparse?: THREE.Material; names: string[] }[],
  count: number,
  // (halo: the ring of plush round the thorax, painted, on a card facing the camera; haloAt: between what (spent)
  // pixels to a cm it comes in, as a bee nears the size the page makes heroes at)
  coat?: { material: THREE.Material; layers: number; halo?: THREE.Material; haloAt?: [number, number] },
  balls = 2, // one ball, or two, one inside the other
  radius?: number, // cm, of the outer ball (otherwise what its bees need)
): Hive {
  const names = parts[0].names;
  const at: Record<string, number> = {};
  names.forEach((n, i) => (at[n] = i + 1)); // a row starts with how much of the bee as made
  const row = names.length + 1;
  const LAYERS = Math.max(1, Math.min(Math.floor(balls), 2, count));
  const RATIO = [1, 0.9]; // the radii of the balls, one inside another (close under the outer), as a part of the outer's
  // How many bees on each ball: on two, two in ten are inside.
  const share = LAYERS === 2 ? [0.8, 0.2] : [1];
  const perLayer = share.map((a) => Math.max(1, Math.round(count * a)));
  perLayer[0] += count - perLayer.reduce((x, y) => x + y, 0);
  const layerOf: number[] = [], slotOf: number[] = [];
  for (let i = 0, k = 0, first = 0; i < count; i++) {
    while (k < LAYERS - 1 && i >= first + perLayer[k]) first += perLayer[k++];
    layerOf.push(k);
    slotOf.push(i - first);
  }
  const L = coat?.layers ?? 0;
  const coatRow = row + 1; // (a shell's row: the bee's, and at its end how much of the coat is drawn)

  const group = new THREE.Group();
  // A slab: the bees of one ball. Their poses are written to its
  // rows as they are made; then each bee is copied, by the level it wears, to a bucket: the instances of that
  // level, as many of them as are filled. (The coat is shells, many to a bee. To the renderer each shell is one
  // more bee, with its bee's row in both tables; which shell it is, it knows from its number.)
  type Bucket = {
    weights: Float32Array; morphs: THREE.DataTexture; places: THREE.InstancedBufferAttribute;
    coatWeights: Float32Array; coatMorphs: THREE.DataTexture; coatPlaces: THREE.InstancedBufferAttribute;
    haloPlaces: THREE.InstancedBufferAttribute; haloShow: THREE.InstancedBufferAttribute;
    count: number; meshes: THREE.InstancedMesh[]; coatMesh?: THREE.InstancedMesh; haloMesh?: THREE.InstancedMesh;
  };
  type Slab = { n: number; weights: Float32Array; buckets: Bucket[] };
  const slabs: Slab[] = [];
  for (let k = 0; k < LAYERS; k++) {
    const n = perLayer[k];
    const buckets: Bucket[] = [];
    for (let lv = 0; lv < 3; lv++) {
      const weights = new Float32Array(row * n);
      const places = new THREE.InstancedBufferAttribute(new Float32Array(n * 16), 16);
      places.setUsage(THREE.DynamicDrawUsage);
      const shells = lv === 0 ? L : 0; // a coat of shells only on the low bees: on the smaller ones a hair is a pixel, and shells are noise
      const coatPlaces = new THREE.InstancedBufferAttribute(new Float32Array(n * shells * 16), 16);
      coatPlaces.setUsage(THREE.DynamicDrawUsage);
      const coatWeights = new Float32Array(coatRow * n * shells);
      const haloPlaces = new THREE.InstancedBufferAttribute(new Float32Array(lv === 0 ? n * 16 : 16), 16), haloShow = new THREE.InstancedBufferAttribute(new Float32Array(lv === 0 ? n : 1), 1);
      haloPlaces.setUsage(THREE.DynamicDrawUsage);
      haloShow.setUsage(THREE.DynamicDrawUsage);
      buckets.push({
        weights, places, coatPlaces, coatWeights, haloPlaces, haloShow, count: 0, meshes: [],
        morphs: new THREE.DataTexture(weights, row, n, THREE.RedFormat, THREE.FloatType),
        coatMorphs: new THREE.DataTexture(coatWeights, coatRow, Math.max(1, n * shells), THREE.RedFormat, THREE.FloatType),
      });
    }
    slabs.push({ n, weights: new Float32Array(row * n), buckets });
  }
  const have = [false, false, false]; // which levels have their geometry
  let floor = 0; // how far under its middle a bee's feet are (set by the first level)

  /** a level's meshes, in every layer: its parts (body, wing, eye) and its coat of shells */
  function setGeometry(level: number, geometry: Record<string, THREE.BufferGeometry | undefined>) {
    const lv = level - 1;
    if (have[lv]) return;
    have[lv] = true;
    if (lv === 0 && geometry.body) {
      const pos = geometry.body.getAttribute('position'); // (how far under its middle a bee's feet are)
      for (let i = 0; i < pos.count; i++) floor = Math.min(floor, pos.getY(i));
    }
    slabs.forEach((slab, k) => {
      const bucket = slab.buckets[lv];
      for (const { name, material, sparse } of parts) {
        const geo = geometry[name];
        if (!geo) continue;
        const mesh = new THREE.InstancedMesh(geo, lv > 0 && sparse ? sparse : material, slab.n);
        mesh.name = name;
        mesh.userData.level = lv + 1;
        mesh.instanceMatrix = bucket.places;
        mesh.morphTexture = bucket.morphs;
        mesh.frustumCulled = false;
        mesh.count = 0;
        // the inner ball's wings are drawn after the outer's cells and before their own
        if (name === 'wing') mesh.renderOrder = 2 * k + 1;
        group.add(mesh);
        bucket.meshes.push(mesh);
      }
      if (coat && geometry.body && lv === 0) {
        const mesh = new THREE.InstancedMesh(geometry.body, [coat.material], slab.n * L);
        mesh.instanceMatrix = bucket.coatPlaces;
        mesh.morphTexture = bucket.coatMorphs;
        mesh.frustumCulled = false;
        mesh.count = 0;
        group.add(mesh);
        bucket.coatMesh = mesh;
      }
      if (coat?.halo && lv === 0) {
        // the halo: a card a bee, as the shells are on the low bees only; how much of it, its own column
        const card = new THREE.PlaneGeometry(2, 2);
        card.setAttribute('aShow', bucket.haloShow);
        const mesh = new THREE.InstancedMesh(card, coat.halo, slab.n);
        mesh.instanceMatrix = bucket.haloPlaces;
        mesh.frustumCulled = false;
        mesh.count = 0;
        mesh.name = 'halo';
        group.add(mesh);
        bucket.haloMesh = mesh;
      }
    });
  }
  setGeometry(1, Object.fromEntries(parts.map(({ name, geometry }) => [name, geometry])));

  let seed = 2028;
  const rand = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  // the outer ball is as crowded as one alone would be with its share of the bees
  const R = radius ? Math.max(radius, 2.5) : Math.sqrt((count * share[0] * BALL_ROOM) / (4 * Math.PI));
  const radiusOf = (k: number) => R * RATIO[k]; // (the radius of the ball a layer is)
  // A polished ball under the bees, amber like them (?ball=): what they stand on (their feet are at R). Its six holes
  // are tunnels, as in a bowling ball: a wall of the same dark, lit, and a floor at the bottom, deeper than a bee goes.
  const lightBall = BALL.getHSL({ h: 0, s: 0, l: 0 }).l > 0.5;
  const shell = lightBall
    ? (() => {
        // chalk: matt, and white under the warm light (a little light of its own)
        const chalk = new THREE.MeshStandardMaterial({ color: BALL, roughness: 0.95, metalness: 0.0, emissive: BALL, emissiveIntensity: 0.5 });
        chalk.defines = { CHALK: '' }; // (and grey where it is shaded, not orange: the lamp is warm)
        return chalk;
      })()
    : new THREE.MeshStandardMaterial({ color: BALL, roughness: 0.28, metalness: 0.0 });
  if (HEX) shell.defines = { ...shell.defines, CELLS: '' };
  // the icosahedron the panels are cut from: its twenty faces, each a corner and its two edges from it
  const faceA: THREE.Vector3[] = [], faceE1: THREE.Vector3[] = [], faceE2: THREE.Vector3[] = [];
  {
    const ico = new THREE.IcosahedronGeometry(1, 0), pos = ico.getAttribute('position');
    for (let f = 0; f < pos.count; f += 3) {
      const a = new THREE.Vector3().fromBufferAttribute(pos, f), b = new THREE.Vector3().fromBufferAttribute(pos, f + 1), c = new THREE.Vector3().fromBufferAttribute(pos, f + 2);
      faceA.push(a);
      faceE1.push(b.sub(a));
      faceE2.push(c.sub(a));
    }
  }
  shell.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, {
      uHoleR: { value: HOLE_R / R }, uHex: { value: HEX }, uHexBig: { value: HEX_BIG }, uSeam: { value: 0.05 },
      uFaceA: { value: faceA }, uFaceE1: { value: faceE1 }, uFaceE2: { value: faceE2 },
      uComb: { value: combTex }, uCombCol: { value: combColTex }, uCombN: { value: CN },
    });
    shader.uniforms.uLift = { value: RELIEF.honey / (R - 0.05) };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        varying vec3 vDir;
        #ifdef CELLS
        // a cell's: where its state is in uComb; x, whether this point rises with its honey (its top), y, whether it
        // is on a side; how far down the shaft of a hole it is (1 at the top, 0 a tunnel's depth down)
        attribute vec2 aComb, aCell;
        attribute float aLip;
        uniform sampler2D uComb;
        uniform float uLift;
        varying vec2 vComb;
        varying float vSkirt, vLip;
        #endif`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vDir = position;
        #ifdef CELLS
        vComb = aComb;
        vSkirt = aCell.y;
        vLip = aLip;
        transformed += normalize(position) * aCell.x * uLift * smoothstep(0.2, 0.8, texture(uComb, aComb).r);
        #endif`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        #ifdef CELLS
        varying vec2 vComb;
        varying float vSkirt, vLip;
        #endif
        uniform float uHoleR, uHex, uHexBig, uSeam, uCombN;
        uniform sampler2D uComb, uCombCol;
        float honeyAmt = 0.0;
        vec3 honeyCol = vec3(0.0);
        uniform vec3 uFaceA[20], uFaceE1[20], uFaceE2[20];
        varying vec3 vDir;
        // how far inside a hexagon (flat sides facing t1 and 60 degrees either side of it) of inradius 1 a point is: 1 at its middle, 0 on its edge
        float hexIn(vec2 d) { return 1.0 - max(abs(d.x), max(abs(0.5 * d.x + 0.8660254 * d.y), abs(0.5 * d.x - 0.8660254 * d.y))); }
        // The panel a point of the ball is on: the icosahedron's face it is over, the point brought onto that face's plane
        // (gnomonic: great circles stay straight, so a seam meets itself across a face's edge), and there the nearest
        // point of the face's triangular lattice, HEX to an edge. A panel is the hexagon round a lattice point. Returns
        // how far inside its panel the point is (0 on a seam, 1 at its middle, in half lattice steps) and, in id, the
        // panel's middle on the ball.
        float panel(vec3 p, float freq, out vec3 id, out vec3 across) {
          int f = 0; float best = -2.0;
          for (int i = 0; i < 20; i++) {
            float d = dot(p, normalize(uFaceA[i] + (uFaceE1[i] + uFaceE2[i]) / 3.0));
            if (d > best) { best = d; f = i; }
          }
          vec3 A = uFaceA[f], e1 = uFaceE1[f], e2 = uFaceE2[f], n = normalize(cross(e1, e2));
          vec3 q = p * (dot(A, n) / dot(p, n)) - A;
          vec3 c1 = cross(e2, n), c2 = cross(e1, n);
          float U = dot(q, c1) / dot(c1, e1) * freq, V = dot(q, c2) / dot(c2, e2) * freq;
          // the nearest lattice point (cube rounding of the axial coordinates)
          vec3 cube = vec3(U, V, -U - V), rc = floor(cube + 0.5), df = abs(rc - cube);
          if (df.x > df.y && df.x > df.z) rc.x = -rc.y - rc.z; else if (df.y > df.z) rc.y = -rc.x - rc.z;
          vec2 d = vec2(U - rc.x + 0.5 * (V - rc.y), (V - rc.y) * 0.8660254);
          id = normalize(A + (rc.x * e1 + rc.y * e2) / freq);
          // neighbours lie along e1, e2 and e2 - e1: the panel's sides face them, half a step out; across: the
          // middle of the one over the nearest side
          float s1 = d.x, s2 = 0.5 * d.x + 0.8660254 * d.y, s3 = -0.5 * d.x + 0.8660254 * d.y;
          vec2 step_ = abs(s1) >= abs(s2) && abs(s1) >= abs(s3) ? vec2(sign(s1), 0.0) : abs(s2) >= abs(s3) ? vec2(0.0, sign(s2)) : vec2(-1.0, 1.0) * sign(s3);
          across = normalize(A + ((rc.x + step_.x) * e1 + (rc.y + step_.y) * e2) / freq);
          return 1.0 - 2.0 * max(abs(s1), max(abs(s2), abs(s3)));
        }
        // the comb's cell a point is in (the lattice uCombN to a face's edge): how far inside it (1 middle, 0 wall), and
        // where its state is in uComb (a row a face, a texel a lattice point)
        float combCell(vec3 p, out vec2 uv) {
          int f = 0; float best = -2.0;
          for (int i = 0; i < 20; i++) {
            float d = dot(p, normalize(uFaceA[i] + (uFaceE1[i] + uFaceE2[i]) / 3.0));
            if (d > best) { best = d; f = i; }
          }
          vec3 A = uFaceA[f], e1 = uFaceE1[f], e2 = uFaceE2[f], n = normalize(cross(e1, e2));
          vec3 q = p * (dot(A, n) / dot(p, n)) - A;
          vec3 c1 = cross(e2, n), c2 = cross(e1, n);
          float U = dot(q, c1) / dot(c1, e1) * uCombN, V = dot(q, c2) / dot(c2, e2) * uCombN;
          vec3 cube = vec3(U, V, -U - V), rc = floor(cube + 0.5), df = abs(rc - cube);
          if (df.x > df.y && df.x > df.z) rc.x = -rc.y - rc.z; else if (df.y > df.z) rc.y = -rc.x - rc.z;
          vec2 d = vec2(U - rc.x + 0.5 * (V - rc.y), (V - rc.y) * 0.8660254);
          float s1 = d.x, s2 = 0.5 * d.x + 0.8660254 * d.y, s3 = -0.5 * d.x + 0.8660254 * d.y;
          vec2 ij = clamp(rc.xy, 0.0, uCombN);
          float w = (uCombN + 1.0) * (uCombN + 1.0);
          uv = vec2((ij.x * (uCombN + 1.0) + ij.y + 0.5) / w, (float(f) + 0.5) / 20.0);
          return 1.0 - 2.0 * max(abs(s1), max(abs(s2), abs(s3)));
        }
        float panelHash(vec3 id) { return fract(sin(dot(floor(id * 400.0 + 0.5), vec3(12.9898, 78.233, 37.719))) * 43758.5453); }
        // a line of half width w at distance d, as much of it as a pixel (aa) can show: thinner than a pixel, it fades
        // rather than flickers
        float ink(float d, float w, float aa) { return (1.0 - smoothstep(w - aa, w + aa, d)) * clamp(1.5 * w / aa, 0.0, 1.0); }`)
      .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
        #ifndef CELLS
        {
          vec3 dir = normalize(vDir);
          // a hole on each axis, both ways: a hexagon set the way the panel round it is
          vec3 a = abs(dir);
          if (uHex > 0.0) {
            vec2 t = a.z > 0.9 ? dir.yx : a.x > 0.9 ? dir.zy : a.y > 0.9 ? dir.xz : vec2(9.0);
            if (hexIn(t / uHoleR) > 0.0) discard;
          } else if (max(a.x, max(a.y, a.z)) > cos(uHoleR)) discard;
        }
        #endif`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        if (uHex > 0.0) {
          vec3 id, across, bigId, bigAcross, unused;
          float inside = panel(normalize(vDir), uHex, id, across), w = fwidth(inside);
          // the seam, a hairline (fading where it is under a pixel)
          float seam = ink(inside, uSeam, w);
          // and the bigger seams cut out of the net: the cells are gathered into big ones (each to the big cell its
          // middle is in), and where the side a point is near parts two big cells the seam is a deeper groove
          panel(id, uHexBig, bigId, unused);
          panel(across, uHexBig, bigAcross, unused);
          float big = dot(bigId - bigAcross, bigId - bigAcross) > 1e-6 ? ink(inside, uSeam * 2.2, w) : 0.0;
          #ifdef CELLS
          seam *= 1.0 - vSkirt; // (a cell's side is no seam: the seams are its edges)
          big *= 1.0 - vSkirt;
          #endif
          // each big cell a breath of a shade of its own
          diffuseColor.rgb *= 0.98 + 0.04 * panelHash(bigId);
          #ifdef CHALK
          diffuseColor.rgb *= 1.0 - 0.4 * seam - 0.45 * big;
          #else
          diffuseColor.rgb += 0.06 * seam + 0.1 * big;
          #endif
          // the comb: a full cell is covered flat, as printed, up to the seam round it (it comes in as it fills), in the
          // colour of the flowers it was filled from: deepest in the middle, paler out to its wall (honey yellow, no
          // flower known)
          vec2 cuv;
          float cin = combCell(normalize(vDir), cuv), cw = fwidth(cin), WALL = 0.12;
          #ifdef CELLS
          cuv = vComb; // (its own cell's, exactly: on its edge too)
          if (vSkirt > 0.5) cin = 1.0, cw = 0.0; // (its side all of it)
          diffuseColor.rgb *= 0.03 + 0.97 * pow(vLip, 3.0); // (dark down a shaft)
          #endif
          vec4 cs = texture(uComb, cuv), cc = texture(uCombCol, cuv);
          vec3 deep = cc.a > 0.5 ? cc.rgb : vec3(1.0, 0.72, 0.04);
          honeyCol = mix(mix(deep, vec3(1.0, 0.97, 0.88), 0.35), deep, smoothstep(WALL, 0.85, cin));
          honeyAmt = smoothstep(0.2, 0.8, cs.r) * smoothstep(WALL - cw, WALL + cw, cin);
        }`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        #ifdef CELLS
        totalEmissiveRadiance *= 0.03 + 0.97 * pow(vLip, 3.0);
        #endif`)
      .replace('#include <dithering_fragment>', `#include <dithering_fragment>
        #ifdef CHALK
        gl_FragColor.rgb = mix(vec3(dot(gl_FragColor.rgb, vec3(0.299, 0.587, 0.114))), gl_FragColor.rgb, honeyAmt); // (grey, but the comb)
        #endif
        gl_FragColor.rgb = mix(gl_FragColor.rgb, honeyCol, honeyAmt); // (flat: no light, no shade on it)`);
  };
  const bees = Array.from({ length: count }, (_, i) => {
    return {
      id: i, layer: layerOf[i], slot: slotOf[i], speed: 0, turn: 0, phase: rand() * 6.283, spare: false,
      state: 'walk' as State, until: rand() * 6,
      size: 0.9 + 0.2 * rand(), seed: rand() * 100, pace: 0.9 + 1.3 * rand(),
      fold: 0.8 + 0.2 * rand(), askew: (rand() - 0.5) * 0.2, pollen: rand() < 0.15 ? 1 : 0, groomer: rand() < 0.4,
      gait: 0, still: 0, stuck: 0, mode: 0, sink: 0, lift: 0, climb: 0, track: 0, hole: 0, wall: 0, cool: 0, peek: 0, inbound: false, leave: false, held: false, pin: false, moved: false, curious: rand() < 0.5, down: 0, fan: 0, hero: false, coat: 1, lv: 0, local: new THREE.Matrix4(),
      P: new THREE.Vector3(), f: new THREE.Vector3(), mP: new THREE.Vector3(), wp: new THREE.Vector3(), // (on its ball, the middle of it, and where it is in the world)
      task: 'idle' as 'idle' | 'forage' | 'nurse', job: 0, jobT: 0, cell: -1, flower: -1, atFlower: false, // (its work: see the hive at work)
      air: 0, fly: 0, rest: 0, away: 0, om: 0, orad: 0, ph0: 0, fsp: 0, app: false, // (in the air: 0 no, 1 out on its round, 2 coming home; how much of it, and for how long)
      F: new THREE.Vector3(), V: new THREE.Vector3(), ou: new THREE.Vector3(), ow: new THREE.Vector3(), back: new THREE.Vector3(),
    };
  });

  // a place on the ball, and a way to face along it
  for (const b of bees) {
    const rk = radiusOf(b.layer);
    b.P.set(rand() - 0.5, rand() - 0.5, rand() - 0.5).normalize().multiplyScalar(rk);
    b.f.set(rand() - 0.5, rand() - 0.5, rand() - 0.5);
    b.f.addScaledVector(b.P, -b.f.dot(b.P) / (rk * rk)).normalize();
  }

  // ---- the hive at work (view.forage: the page's meadow, when it has one). Most bees on the outer ball forage: they
  // fly out to a flower, take its pollen, fly home to a cell of the comb, work on it a while, and go again. A cell
  // worked on enough is full, and turns yellow-orange; full cells are emptied after a while, and a cell left half done
  // falls back, so the comb lives. Some are nurses: they go in at the holes, to the brood, and come out again. The rest
  // wander as before.
  // The comb: the seams' net's own cells (as many to an icosahedron's edge), a full one flat yellow; its state (honey,
  // work) in a texture the ball's shader reads by face and cell.
  const CN = Math.max(2, HEX || 30), CW = (CN + 1) * (CN + 1);
  const combData = new Float32Array(CW * 20 * 4);
  const combTex = new THREE.DataTexture(combData, CW, 20, THREE.RGBAFormat, THREE.FloatType);
  combTex.magFilter = combTex.minFilter = THREE.NearestFilter;
  combTex.needsUpdate = true;
  // and a cell's colour: from the flowers its pollen came from (a = 1: one known), sRGB as it is drawn (the comb is put
  // on after the picture's own colour space)
  const combColData = new Uint8Array(CW * 20 * 4);
  const combColTex = new THREE.DataTexture(combColData, CW, 20, THREE.RGBAFormat, THREE.UnsignedByteType);
  combColTex.magFilter = combColTex.minFilter = THREE.NearestFilter;
  combColTex.needsUpdate = true;
  const combDir: THREE.Vector3[] = [], combTexels: number[][] = [], combNear: number[][] = [];
  const combAt = new Int32Array(20 * CW); // (a face's lattice point: its cell)
  {
    const key = new Map<string, number>(), r4 = (x: number) => Math.round(x * 1e4) | 0, at = combAt;
    for (let f = 0; f < 20; f++)
      for (let i = 0; i <= CN; i++)
        for (let j = 0; i + j <= CN; j++) {
          const d = faceA[f].clone().addScaledVector(faceE1[f], i / CN).addScaledVector(faceE2[f], j / CN).normalize(), k = `${r4(d.x)},${r4(d.y)},${r4(d.z)}`;
          let c = key.get(k);
          if (c === undefined) key.set(k, (c = combDir.length)), combDir.push(d), combTexels.push([]);
          combTexels[c].push(f * CW + i * (CN + 1) + j);
          at[f * CW + i * (CN + 1) + j] = c;
        }
    // a cell's neighbours: the six lattice steps round it, on every face it is on (one on an edge or a corner is on
    // two or five, and so gets the ones over the edge too)
    const near = combDir.map(() => new Set<number>());
    for (let f = 0; f < 20; f++)
      for (let i = 0; i <= CN; i++)
        for (let j = 0; i + j <= CN; j++)
          for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, -1], [-1, 1]]) {
            const a = i + di, b = j + dj;
            if (a < 0 || b < 0 || a + b > CN) continue;
            const c = at[f * CW + i * (CN + 1) + j], o = at[f * CW + a * (CN + 1) + b];
            if (o !== c) near[c].add(o);
          }
    for (const n of near) combNear.push([...n]);
  }
  // ---- the ball: its cells (with the seams), or a ball with six round tunnels
  const DEPTH = SINK + 0.5;
  const floorOfHole = new THREE.MeshBasicMaterial({ color: 0x000000 });
  // a dark fog in a shaft, from just under its lip (HOLE_FOG): a stack of thin dark sheets across it, each letting some
  // of what is under it through, so a bee coming up comes out of the dark, half of the way up hidden
  const fogOfHole = new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: HOLE_FOG.each, depthWrite: false });
  // (each sheet a cap of a ball of its own, round the ball's middle: a flat one's rim would come up through the ground)
  const fogIn = (h: THREE.Vector3, top: number, r: number) => {
    for (let i = 0; i < HOLE_FOG.sheets; i++) {
      const at = top - HOLE_FOG.from - i * HOLE_FOG.step;
      const fog = new THREE.Mesh(new THREE.SphereGeometry(at, 24, 3, 0, Math.PI * 2, 0, r / at), fogOfHole);
      fog.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), h);
      fog.renderOrder = 1;
      group.add(fog);
    }
  };
  const Ru = R - 0.05; // (the ball's mesh is a unit ball, this big)
  /** the lattice point of `freq` to an icosahedron's edge nearest p (on the unit ball): its face, and i, j on it (as
   * the shader's panel() finds it) */
  const faceMid = faceA.map((A, f) => A.clone().addScaledVector(faceE1[f].clone().add(faceE2[f]), 1 / 3).normalize());
  const faceNor = faceA.map((_, f) => new THREE.Vector3().crossVectors(faceE1[f], faceE2[f]).normalize());
  const faceC1 = faceA.map((_, f) => new THREE.Vector3().crossVectors(faceE2[f], faceNor[f]));
  const faceC2 = faceA.map((_, f) => new THREE.Vector3().crossVectors(faceE1[f], faceNor[f]));
  const lq = new THREE.Vector3(), lattice = { f: 0, i: 0, j: 0 };
  function latticeAt(p: THREE.Vector3, freq: number) {
    let f = 0, best = -2;
    for (let i = 0; i < 20; i++) {
      const d = p.dot(faceMid[i]);
      if (d > best) (best = d), (f = i);
    }
    lq.copy(p).multiplyScalar(faceA[f].dot(faceNor[f]) / p.dot(faceNor[f])).sub(faceA[f]);
    const U = (lq.dot(faceC1[f]) / faceC1[f].dot(faceE1[f])) * freq, V = (lq.dot(faceC2[f]) / faceC2[f].dot(faceE2[f])) * freq;
    let rx = Math.round(U), ry = Math.round(V);
    const rz = Math.round(-U - V), dx = Math.abs(rx - U), dy = Math.abs(ry - V), dz = Math.abs(rz + U + V);
    if (dx > dy && dx > dz) rx = -ry - rz;
    else if (dy > dz) ry = -rx - rz;
    lattice.f = f;
    lattice.i = rx;
    lattice.j = ry;
    return lattice;
  }
  /** the comb's cell (and the ball's) a point on the unit ball is in */
  function cellOf(p: THREE.Vector3) {
    const { f } = latticeAt(p, CN);
    const i = clamp(lattice.i, 0, CN), j = clamp(lattice.j, 0, CN - i);
    return combAt[f * CW + i * (CN + 1) + j];
  }
  // the holes: cells left out (see HOLE_CELLS), -1 none
  const inHole = new Int8Array(combDir.length).fill(-1);
  if (HEX) {
    const waves = HOLES.map(() => [rand() * 6.283, rand() * 6.283]);
    combDir.forEach((d, c) => {
      HOLES.forEach((h, k) => {
        const off = Math.acos(Math.min(1, d.dot(h))) * R;
        if (off > HOLE_CELLS.reach + HOLE_CELLS.ragged) return;
        // which way round from the axis it is (any two ways across it will do)
        const side = new THREE.Vector3(h.y, h.z, h.x), other = new THREE.Vector3().crossVectors(h, side), round = Math.atan2(d.dot(other), d.dot(side));
        const [w2, w3] = waves[k], reach = HOLE_CELLS.reach + HOLE_CELLS.ragged * (0.6 * Math.sin(2 * round + w2) + 0.4 * Math.sin(3 * round + w3));
        if (off < reach) inHole[c] = k;
      });
    });
  }
  // how far a hole's mouth reaches from its axis, cm, along the ball the way of `way` (along it: the first point out
  // of the hole's cells), the least of a few ways about it (a bee's width); and the most it reaches any way
  const hp = new THREE.Vector3(), hax = new THREE.Vector3();
  function mouthTo(k: number, way: THREE.Vector3, spread = 0.2) {
    if (!HEX) return HOLE_R;
    let least = Infinity;
    for (const off of [-spread, 0, spread]) {
      hax.copy(way).applyAxisAngle(HOLES[k], off);
      let r = 0.02;
      for (; r < 3; r += 0.02) {
        hp.copy(HOLES[k]).multiplyScalar(Math.cos(r / R)).addScaledVector(hax, Math.sin(r / R));
        if (inHole[cellOf(hp)] !== k) break;
      }
      least = Math.min(least, r);
    }
    return least;
  }
  const mouthMost = HOLES.map((h, k) => {
    const side = new THREE.Vector3(h.y, h.z, h.x), other = new THREE.Vector3().crossVectors(h, side);
    let most = HOLE_R;
    for (let a = 0; a < 48; a++) most = Math.max(most, mouthTo(k, side.clone().multiplyScalar(Math.cos((a / 48) * Math.PI * 2)).addScaledVector(other, Math.sin((a / 48) * Math.PI * 2)), 0));
    return most;
  });
  // the steps: a big cell up or down, now and then one alone sunk (none in a hole's ring: its mouth is level, for
  // the traffic)
  const relief = new Float32Array(combDir.length);
  if (HEX)
    combDir.forEach((d, c) => {
      if (HOLES.some((h, k) => Math.acos(Math.min(1, d.dot(h))) * R < mouthMost[k] + 0.6)) return;
      const { f, i, j } = latticeAt(d, HEX_BIG);
      const id = faceA[f].clone().addScaledVector(faceE1[f], i / HEX_BIG).addScaledVector(faceE2[f], j / HEX_BIG).normalize();
      const hash = frac(Math.sin(Math.round(id.x * 400) * 12.9898 + Math.round(id.y * 400) * 78.233 + Math.round(id.z * 400) * 37.719) * 43758.5453);
      relief[c] = RELIEF.big * (hash < 0.3 ? -1 : hash < 0.7 ? 0 : 1) - (rand() < RELIEF.sunkShare ? RELIEF.sunk : 0);
    });
  /** how high the ground is at p (cm over the ball, a full cell standing up as it fills) */
  const hq = new THREE.Vector3();
  function groundAt(p: THREE.Vector3) {
    if (!HEX) return 0;
    const c = cellOf(hq.copy(p).normalize());
    if (inHole[c] >= 0) return 0;
    return relief[c] + RELIEF.honey * THREE.MathUtils.smoothstep(combData[combTexels[c][0] * 4], 0.2, 0.8);
  }
  if (HEX) {
    // the cells: each a hexagon (twelve pentagons) round its middle, its corners the middles of the lattice's triangles
    // round it, flat on its own step, its sides down under the lowest (a hole's down its shaft)
    const corner: THREE.Vector3[] = [], cornersOf: number[][] = combDir.map(() => []);
    for (let f = 0; f < 20; f++)
      for (let i = 0; i < CN; i++)
        for (let j = 0; i + j < CN; j++) {
          const tri = (a: number, b: number, cells: number[][]) => {
            const k = corner.push(faceA[f].clone().addScaledVector(faceE1[f], a / (3 * CN)).addScaledVector(faceE2[f], b / (3 * CN)).normalize()) - 1;
            for (const [ci, cj] of cells) cornersOf[combAt[f * CW + ci * (CN + 1) + cj]].push(k);
          };
          tri(3 * i + 1, 3 * j + 1, [[i, j], [i + 1, j], [i, j + 1]]);
          if (i + j < CN - 1) tri(3 * i + 2, 3 * j + 2, [[i + 1, j], [i, j + 1], [i + 1, j + 1]]);
        }
    // corners round each cell in turn (counter-clockwise from outside), and who is over each edge
    const t1 = new THREE.Vector3(), t2 = new THREE.Vector3(), v = new THREE.Vector3();
    const edgeOf = new Map<number, number[]>(), edgeKey = (a: number, b: number) => Math.min(a, b) * corner.length + Math.max(a, b);
    cornersOf.forEach((list, c) => {
      const d = combDir[c];
      t1.set(d.y, d.z, d.x).cross(d).normalize();
      t2.crossVectors(d, t1);
      const angle = list.map((k) => Math.atan2(v.copy(corner[k]).sub(d).dot(t2), v.copy(corner[k]).sub(d).dot(t1)));
      const order = list.map((_, i) => i).sort((a, b) => angle[a] - angle[b]);
      cornersOf[c] = order.map((i) => list[i]);
      const ring = cornersOf[c];
      for (let e = 0; e < ring.length; e++) {
        const key = edgeKey(ring[e], ring[(e + 1) % ring.length]);
        const who = edgeOf.get(key);
        if (who) who.push(c);
        else edgeOf.set(key, [c]);
      }
    });
    const pos: number[] = [], nor: number[] = [], comb: number[] = [], cell: number[] = [], lip: number[] = [];
    const pa = new THREE.Vector3(), pb = new THREE.Vector3(), pc = new THREE.Vector3(), fn = new THREE.Vector3(), e1 = new THREE.Vector3(), e2 = new THREE.Vector3();
    const low = Math.min(...relief) - RELIEF.under;
    /** a triangle a, b, c (put so it faces `out`, or the way out of the ball), of cell `ci`: whether each corner
     * rises with its honey, on a side, how far down a shaft */
    const tri = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, ci: number, rise: number[], side: number, lips: number[], out: THREE.Vector3 | null) => {
      fn.crossVectors(e1.subVectors(b, a), e2.subVectors(c, a));
      let verts = [a, b, c], r = rise, l = lips;
      if (fn.dot(out ?? a) < 0) (verts = [a, c, b]), (r = [rise[0], rise[2], rise[1]]), (l = [lips[0], lips[2], lips[1]]), fn.negate();
      fn.normalize();
      const x = combTexels[ci][0], u = ((x % CW) + 0.5) / CW, w = (Math.floor(x / CW) + 0.5) / 20;
      verts.forEach((p, i) => {
        pos.push(p.x, p.y, p.z);
        if (out) nor.push(fn.x, fn.y, fn.z);
        else (v.copy(p).normalize()), nor.push(v.x, v.y, v.z); // (the top: smooth, as the ball)
        comb.push(u, w);
        cell.push(r[i], side);
        lip.push(l[i]);
      });
    };
    const top = (k: number, h: number, out: THREE.Vector3) => out.copy(corner[k]).multiplyScalar(1 + h / Ru);
    const ta2 = new THREE.Vector3(), tb2 = new THREE.Vector3(), ba = new THREE.Vector3(), bb = new THREE.Vector3(), mid = new THREE.Vector3();
    combDir.forEach((d, c) => {
      if (inHole[c] >= 0) return;
      const h = relief[c], ring = cornersOf[c], middle = pc.copy(d).multiplyScalar(1 + h / Ru).clone();
      for (let e = 0; e < ring.length; e++) {
        const k0 = ring[e], k1 = ring[(e + 1) % ring.length];
        top(k0, h, pa);
        top(k1, h, pb);
        tri(middle, pa.clone(), pb.clone(), c, [1, 1, 1], 0, [1, 1, 1], null);
        // its side over this edge: down under the lowest, or (a hole over it) down the shaft
        const over = (edgeOf.get(edgeKey(k0, k1)) ?? []).find((o) => o !== c);
        const shaft = over !== undefined && inHole[over] >= 0, bottom = shaft ? -DEPTH : low;
        const drop = (h - bottom) / DEPTH;
        top(k0, h, ta2);
        top(k1, h, tb2);
        top(k0, bottom, ba);
        top(k1, bottom, bb);
        mid.copy(ta2).add(tb2).multiplyScalar(0.5).sub(middle); // (out of the cell, over this edge)
        tri(ta2.clone(), tb2.clone(), bb.clone(), c, [1, 1, 0], 1, [1, 1, shaft ? 1 - drop : 1], mid.clone());
        tri(ta2.clone(), bb.clone(), ba.clone(), c, [1, 0, 0], 1, [1, shaft ? 1 - drop : 1, shaft ? 1 - drop : 1], mid.clone());
      }
    });
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    geometry.setAttribute('aComb', new THREE.Float32BufferAttribute(comb, 2));
    geometry.setAttribute('aCell', new THREE.Float32BufferAttribute(cell, 2));
    geometry.setAttribute('aLip', new THREE.Float32BufferAttribute(lip, 1));
    geometry.computeBoundingSphere();
    const ground = new THREE.Mesh(geometry, shell);
    ground.scale.setScalar(Ru);
    ground.name = 'ground';
    group.add(ground);
    // and at the bottom of each shaft, dark
    for (const [k, h] of HOLES.entries()) {
      const bottom = new THREE.Mesh(new THREE.CircleGeometry(mouthMost[k] * 1.3, 24), floorOfHole);
      bottom.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), h);
      bottom.position.copy(h).multiplyScalar(Ru - DEPTH + 0.02);
      group.add(bottom);
      fogIn(h, Ru, mouthMost[k] * 1.3);
    }
  } else {
    const ground = new THREE.Mesh(new THREE.SphereGeometry(1, 128, 96), shell);
    ground.scale.setScalar(R - 0.05);
    ground.name = 'ground';
    group.add(ground);
    // the wall catches the light at its lip and goes dark down the tunnel (the cylinder's v runs from its floor, 0, to its lip, 1)
    const wall = new THREE.MeshStandardMaterial({ color: BALL, roughness: 0.4, side: THREE.DoubleSide });
    wall.onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying float vLip;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvLip = uv.y;');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying float vLip;')
        .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb *= 0.03 + 0.97 * pow(vLip, 3.0);');
    };
    // with panels the tunnels are hexagonal shafts (the hole's hexagon is its inradius HOLE_R: a corner is further out)
    const sides = HEX ? 6 : 24, corner = HEX ? HOLE_R / Math.cos(Math.PI / 6) : HOLE_R;
    const tunnelGeometry = new THREE.CylinderGeometry(corner, corner * 0.96, DEPTH, sides, 1, true).toNonIndexed();
    tunnelGeometry.computeVertexNormals(); // (flat walls)
    const bottomGeometry = new THREE.CircleGeometry(corner * 0.96, sides).rotateX(-Math.PI / 2).rotateY(Math.PI / 2);
    for (const h of HOLES) {
      // its corners where the hole's are: on the axis after the one it is on (z: x, x: y, y: z), at its local +z
      const along = new THREE.Vector3(Math.abs(h.z) > 0.5 ? 1 : 0, Math.abs(h.x) > 0.5 ? 1 : 0, Math.abs(h.y) > 0.5 ? 1 : 0);
      const turn = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(new THREE.Vector3().crossVectors(h, along), h, along));
      const tunnel = new THREE.Mesh(tunnelGeometry, wall);
      tunnel.quaternion.copy(turn);
      tunnel.position.copy(h).multiplyScalar(R - 0.05 - DEPTH / 2);
      const bottom = new THREE.Mesh(bottomGeometry, floorOfHole);
      bottom.quaternion.copy(turn);
      bottom.position.copy(h).multiplyScalar(R - 0.05 - DEPTH);
      group.add(tunnel, bottom);
      fogIn(h, R - 0.05, corner);
    }
  }
  const CELLS = combDir.length, WORK = 1, SLACK = 0.004; // (a visit's work: one fills a small cell; how much a cell left half done loses a second)
  const work = new Float32Array(CELLS), honey = new Float32Array(CELLS), full = new Uint8Array(CELLS), life = new Float32Array(CELLS);
  const tint = new Float32Array(CELLS * 3), tinted = new Uint8Array(CELLS); // (a cell's colour, in sRGB, and whether it has one)
  const cellCol = new THREE.Color(), nextCol = new THREE.Color();
  /** Cell c filled from a flower of colour col: that colour, drawn a little to the full ones round it already (a patch
   * filled from several meadows runs from one colour into the next), a breath lighter or darker of its own */
  function tintCell(c: number, col: THREE.Color) {
    let n = 0, r = 0, g = 0, bl = 0;
    for (const o of combNear[c])
      if (full[o] && tinted[o]) (r += tint[o * 3]), (g += tint[o * 3 + 1]), (bl += tint[o * 3 + 2]), n++;
    col.getRGB(cellCol, THREE.SRGBColorSpace);
    if (n) cellCol.lerp(nextCol.setRGB(r / n, g / n, bl / n), 0.4);
    cellCol.multiplyScalar(0.94 + 0.12 * rand());
    tint[c * 3] = Math.min(1, cellCol.r);
    tint[c * 3 + 1] = Math.min(1, cellCol.g);
    tint[c * 3 + 2] = Math.min(1, cellCol.b);
    tinted[c] = 1;
    for (const x of combTexels[c])
      for (let k = 0; k < 3; k++) combColData[x * 4 + k] = Math.round(tint[c * 3 + k] * 255);
    for (const x of combTexels[c]) combColData[x * 4 + 3] = 255;
    combColTex.needsUpdate = true;
  }
  /** the comb there from the start, in the meadow's colours once there is one: a patch at a time, from one flower */
  function tintPatches(colours: THREE.Color[]) {
    const queue: number[] = [];
    for (let c = 0; c < CELLS; c++) {
      if (!full[c] || tinted[c]) continue;
      const col = colours[Math.floor(rand() * colours.length)], other = colours[Math.floor(rand() * colours.length)];
      queue.length = 0;
      queue.push(c);
      // over the patch from its first cell, the colour of one flower turning to another's across it
      for (let q = 0; q < queue.length; q++) {
        const x = queue[q];
        if (tinted[x]) continue;
        tintCell(x, nextCol.copy(col).lerp(other, Math.min(1, q / 30)));
        for (const o of combNear[x]) if (full[o] && !tinted[o]) queue.push(o);
      }
    }
  }
  // (not in a hole: the cell on each axis is the hole)
  const usable = combDir.map((d) => HOLES.every((h) => Math.acos(Math.min(1, d.dot(h))) * R > HOLE_CLEAR + 0.2)); // (none in the ring round a hole: kept for the traffic)
  const fillCell = (c: number, at: number) => ((full[c] = 1), (work[c] = 1), (life[c] = at + 60 + 120 * rand()));
  for (let k = 0; k < 30; k++) {
    // some comb there already: patches of full cells, a cell and most of the two rings round it
    const c = Math.floor(rand() * CELLS);
    if (!usable[c]) continue;
    fillCell(c, -40 * rand());
    for (const o of combNear[c]) {
      if (usable[o] && rand() < 0.8) fillCell(o, -40 * rand());
      for (const p of combNear[o]) if (usable[p] && rand() < 0.35) fillCell(p, -40 * rand());
    }
  }
  for (let c = 0; c < CELLS; c++) {
    honey[c] = full[c]; // (the comb there already, in the texture from the start: combTick sends only what moves)
    for (const x of combTexels[c]) combData[x * 4] = honey[c];
  }
  const cv = new THREE.Vector3(), lv = new THREE.Vector3();
  const combTick = (dt: number) => {
    const k = 1 - Math.exp(-dt * 2.5);
    let changed = false; // (the texture sent again only when a cell's honey has moved)
    for (let c = 0; c < CELLS; c++) {
      if (full[c] && t > life[c]) (full[c] = 0), (work[c] = 0), (tinted[c] = 0); // (emptied: its colour goes with it, as it fades)
      else if (!full[c]) work[c] = Math.max(0, work[c] - SLACK * dt);
      const was = honey[c];
      honey[c] += (full[c] - honey[c]) * k;
      if (Math.abs(honey[c] - full[c]) < 1e-3) honey[c] = full[c];
      if (honey[c] === was) continue;
      changed = true;
      for (const x of combTexels[c]) combData[x * 4] = honey[c];
    }
    if (changed) combTex.needsUpdate = true;
  };
  /** a cell for a forager to bring its load to: one begun, or next to full ones, more likely; not under the lens */
  const pickCell = () => {
    let best = -1, bestScore = -1;
    cv.copy(camLocal).normalize();
    for (let k = 0; k < 10; k++) {
      const c = Math.floor(rand() * CELLS);
      if (!usable[c] || full[c] || combDir[c].distanceTo(cv) * R < FAR_OFF + 2) continue;
      let next = 0;
      for (const o of combNear[c]) next += full[o];
      const score = work[c] * 2 + next * 0.35 + rand() * 0.4;
      if (score > bestScore) (bestScore = score), (best = c);
    }
    return best;
  };
  const deposit = (c: number, flower: number) => {
    if (c < 0 || full[c]) return;
    work[c] += WORK;
    if (work[c] < 1) return;
    fillCell(c, t);
    const col = flower >= 0 ? view.forage?.colours?.[flower] : undefined;
    if (col) tintCell(c, col);
    else tinted[c] = 0;
  };
  if (count > 1)
    for (const b of bees) {
      if (b.layer > 0) continue;
      const r = rand();
      b.task = r < 0.72 ? 'forage' : r < 0.87 ? 'nurse' : 'idle';
      if (b.task === 'forage') (b.job = 3), (b.rest = rand() * 15), (b.pollen = 0);
    }

  // One bee (?hive=1) is for looking at: on the big ball, where the camera starts, facing up, standing still
  if (count === 1) {
    const b = bees[0];
    b.P.set(0.3, 0.5, 4.2).normalize().multiplyScalar(R);
    b.f.set(0, 1, 0).addScaledVector(b.P, -b.P.y / R / R).normalize();
    b.pace = 0;
    b.until = 1e9;
  }

  let t = 0;
  const cells = new Map<number, number[]>();
  const holeClaim = new Int32Array(6).fill(-1); // (who has each hole's ring, going in: one at a time)
  const holeUp = new Int32Array(6); // (how many are coming up it: one at a time, each off the mouth before the next)
  const holeNext = new Int32Array(6).fill(-1); // (who is next up it: of those in, the one due first, so they come in turn)
  // A tunnel is a hexagonal shaft, and a bee in it climbs on one of its six walls, its feet on it and its back to the
  // middle: up to three in a tunnel at once, never two on walls side by side (the walls' outward ways, as the shaft is
  // turned: its corners at the axis after the hole's, the flats between). holeWall: who is on each wall, -1 none.
  const WALLS = HOLES.map((h) => {
    const along = new THREE.Vector3(Math.abs(h.z) > 0.5 ? 1 : 0, Math.abs(h.x) > 0.5 ? 1 : 0, Math.abs(h.y) > 0.5 ? 1 : 0), side = new THREE.Vector3().crossVectors(h, along);
    return Array.from({ length: 6 }, (_, k) => {
      const a = Math.PI / 6 + (k * Math.PI) / 3;
      return side.clone().multiplyScalar(Math.sin(a)).addScaledVector(along, Math.cos(a));
    });
  });
  const wallR = HOLES.map((_, h) => WALLS[h].map((w) => mouthTo(h, w))); // (cm out from the axis: the mouth's edge that way)
  const holeWall = new Int32Array(36).fill(-1);
  /** a free wall in hole h (its neighbours free too): the one most the way of `towards`, or any; -1 none */
  function freeWall(h: number, towards: THREE.Vector3 | null) {
    let best = -1, most = -9;
    for (let k = 0; k < 6; k++) {
      if (holeWall[h * 6 + k] >= 0 || holeWall[h * 6 + ((k + 1) % 6)] >= 0 || holeWall[h * 6 + ((k + 5) % 6)] >= 0) continue;
      const d = towards ? WALLS[h][k].dot(towards) : rand();
      if (d > most) (most = d), (best = k);
    }
    return best;
  }
  /** where on the ball a bee on wall k of hole h stands (its feet at the top of that wall), into out */
  const onWall = (h: number, k: number, out: THREE.Vector3) => out.copy(HOLES[h]).multiplyScalar(R).addScaledVector(WALLS[h][k], wallR[h][k]).normalize().multiplyScalar(R);
  const tN = new THREE.Vector3(), tG = new THREE.Vector3();
  /** the track up out of hole h by wall k (see OUT): u cm along it from the lip, under 0 down the wall, over 0 out
   * along the ground, into out */
  function trackAt(h: number, k: number, u: number, out: THREE.Vector3) {
    onWall(h, k, out);
    tN.copy(out).normalize();
    tG.copy(WALLS[h][k]).addScaledVector(tN, -WALLS[h][k].dot(tN)).normalize(); // (the way out along the ground)
    if (u <= 0) return out.addScaledVector(HOLES[h], u);
    return out.addScaledVector(tG, u).normalize().multiplyScalar(R);
  }
  /** a bee going into its hole: on the track down it, as far out along it as it is from the mouth's edge */
  function onTrack(b: (typeof bees)[number]) {
    const a = HOLES[b.hole], d = tq.copy(b.P).addScaledVector(a, -a.dot(b.P)).length();
    b.sink = -clamp(d - wallR[b.hole][b.wall], 0, OUT);
    b.track = 0;
  }
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(0, 0, 0, 'YXZ'), s = new THREE.Vector3();

  // ---- on its ball
  const ballCell = (x: number, y: number, z: number, k: number) => (((k * 512 + Math.floor(x / CROWD + 256)) * 512 + Math.floor(y / CROWD + 256)) * 512) + Math.floor(z / CROWD + 256);
  /** the grid's lists of the bees on ball `layer` in the 27 cells round p, into nearBuf (shared: used up before it is
   * asked again); how many */
  const nearBuf: number[][] = [];
  function nearLists(p: THREE.Vector3, layer: number) {
    let n = 0;
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++)
        for (let dz = -1; dz <= 1; dz++) {
          const list = cells.get(ballCell(p.x + dx * CROWD, p.y + dy * CROWD, p.z + dz * CROWD, layer));
          if (list) nearBuf[n++] = list;
        }
    return n;
  }
  const bn = new THREE.Vector3(), bleft = new THREE.Vector3(), bd = new THREE.Vector3(), baway = new THREE.Vector3();
  const basis = new THREE.Matrix4(), tilt = new THREE.Matrix4();
  const dvUp = new THREE.Vector3(), dvF = new THREE.Vector3(); // (a bee tipped into a hole: its up and its forward)
  const tq = new THREE.Vector3(), th = new THREE.Vector3(), tt = new THREE.Vector3(), tp = new THREE.Vector3(), tL = new THREE.Vector3(); // (the ground under a bee; the track out of a hole)
  /** a bee on the ball: the same wandering, giving way and leaning out of a crowd, in the tangent plane of where it
   * is. Forward is f, its left is up cross forward; a turn is f about its up. */
  // A bee's body as a capsule: a segment along its forward, CAP_BACK to CAP_FRONT from P (its thorax, times its size),
  // HALF_WIDTH round it: sting to head, the bee. (An ellipse round its middle, as it was, pinches to nothing at the
  // ends, and two heads side by side went into each other.)
  const CAP_FRONT = HALF_LENGTH - MIDDLE - HALF_WIDTH, CAP_BACK = -(HALF_LENGTH + MIDDLE - HALF_WIDTH);
  const ca = new THREE.Vector3(), cb = new THREE.Vector3(), cd1 = new THREE.Vector3(), cd2 = new THREE.Vector3(), cr = new THREE.Vector3();
  /** from the nearest point of one body (at p, facing f, of size s) to the nearest of another, into out */
  function between(p1: THREE.Vector3, f1: THREE.Vector3, s1: number, p2: THREE.Vector3, f2: THREE.Vector3, s2: number, out: THREE.Vector3) {
    ca.copy(p1).addScaledVector(f1, CAP_BACK * s1);
    cd1.copy(f1).multiplyScalar((CAP_FRONT - CAP_BACK) * s1);
    cb.copy(p2).addScaledVector(f2, CAP_BACK * s2);
    cd2.copy(f2).multiplyScalar((CAP_FRONT - CAP_BACK) * s2);
    cr.subVectors(ca, cb);
    const a = cd1.lengthSq(), e = cd2.lengthSq(), f = cd2.dot(cr), c = cd1.dot(cr), k = cd1.dot(cd2), den = a * e - k * k;
    let s = den > 1e-9 ? clamp((k * f - c * e) / den, 0, 1) : 0, u = (k * s + f) / e;
    if (u < 0) (u = 0), (s = clamp(-c / a, 0, 1));
    else if (u > 1) (u = 1), (s = clamp((k - c) / a, 0, 1));
    return out.copy(cb).addScaledVector(cd2, u).sub(ca).addScaledVector(cd1, -s);
  }
  const bg = new THREE.Vector3();
  const gPlace = new THREE.Vector3(), gHead = new THREE.Vector3();
  function moveBall(b: (typeof bees)[number], dt: number, walking: boolean, ease: (k: number) => number) {
    const rk = radiusOf(b.layer);
    const n = bn.copy(b.P).multiplyScalar(1 / rk), left = bleft.crossVectors(n, b.f);
    b.pin = b.held;
    let steer = (Math.sin(t * 0.55 + b.seed) * 0.6 + Math.sin(t * 1.5 + b.seed * 2.3) * 0.4) * 1.2;
    // the script's place for it, if it has one
    let toPlace = 0, spare = false, slow = 1;
    if (view.groundAt && view.groundWeight > 0 && !b.held) {
      const pull = +view.groundAt(b.id, gPlace, gHead);
      if (pull) {
        const dot = n.dot(gPlace), far = Math.acos(Math.min(1, dot)) * rk;
        if (view.groundWeight * pull >= 0.999 && far < 0.7) {
          // on it: held there, facing its way, stepping (TICK: the legs go as the place goes)
          b.P.copy(gPlace).multiplyScalar(rk);
          b.f.copy(gHead).addScaledVector(gPlace, -gHead.dot(gPlace)).normalize();
          b.speed = view.groundSpeed;
          b.turn = 0;
          b.pin = true; // (the others give way to it)
          return;
        }
        bd.copy(gPlace).addScaledVector(n, -dot);
        if (bd.lengthSq() > 1e-8) toPlace = view.groundWeight * pull * 2.4 * wrap(Math.atan2(bd.dot(left), bd.dot(b.f)));
        if (far < 0.4) walking = false;
        else if (pull > 0.5) walking = true;
      } else if (view.groundSpare) spare = true;
    }
    // a forager home with its load: to its cell, and there it works (head down: 'inspect')
    if (view.forage && !view.groundAt && b.job === 1 && b.cell >= 0 && !b.held) {
      const cd = combDir[b.cell], dot = n.dot(cd), far = Math.acos(Math.min(1, dot)) * rk;
      if (far < 0.45) {
        b.job = 2;
        b.state = 'inspect';
        b.until = t + 2 + 2 * rand();
        walking = false;
      } else {
        bd.copy(cd).addScaledVector(n, -dot);
        if (bd.lengthSq() > 1e-8) toPlace = 3.5 * wrap(Math.atan2(bd.dot(left), bd.dot(b.f)));
        walking = b.state !== 'pause'; // (just down: a breath first)
        slow = Math.min(1, 0.3 + far / 1.5); // (slower as it gets there, or it circles it)
      }
    }
    // the nearest hole
    let best = 0, bestDot = -1;
    for (let k = 0; k < 6; k++) {
      const dk = n.dot(HOLES[k]);
      if (dk > bestDot) (bestDot = dk), (best = k);
    }
    const holeAt = Math.acos(Math.min(1, bestDot)) * rk;
    if (spare && b.mode === 0) {
      // one of the spare: to the nearest hole, and in
      bd.copy(HOLES[best]).addScaledVector(n, -bestDot);
      if (bd.lengthSq() > 1e-8) toPlace = 2.4 * wrap(Math.atan2(bd.dot(left), bd.dot(b.f)));
      walking = true;
      if (holeAt < HOLE_R * 1.6) {
        b.mode = 1;
        b.hole = best;
        onTrack(b);
        b.spare = true;
        b.speed = 0;
        b.turn = 0;
        return;
      }
    }
    let blocked = 0;
    baway.set(0, 0, 0);
    const nNear = nearLists(b.mP, b.layer);
    for (let c = 0; c < nNear; c++) {
      for (const j of nearBuf[c]) {
        const o = bees[j];
        if (o === b) continue;
        bd.subVectors(o.mP, b.mP);
        bd.addScaledVector(n, -bd.dot(n)); // along the ground, not through the ball
        const d = bd.length();
        if (d < 1e-4) continue;
        if (d < CROWD) baway.addScaledVector(bd, -(1 - d / CROWD) / d);
        if (d > 2 * HALF_LENGTH * 1.2 + LOOK) continue;
        // the gap between them, body to body (a bee is long: middle to middle says little head on; not through
        // each other is seen to after they have all moved, in part)
        between(b.P, b.f, b.size, o.P, o.f, o.size, bg).addScaledVector(n, -bg.dot(n));
        const gap = bg.length() - HALF_WIDTH * (b.size + o.size);
        if (gap > LOOK) continue;
        const ahead = bd.dot(b.f) / d;
        if (ahead < 0.1) continue;
        // one walking off as fast as I come is followed, not given way to
        const closing = b.speed * ahead - o.speed * (o.f.dot(bd) / d);
        if (closing < 0.05 && gap > 0.15) continue;
        // before they touch: slowing down to a stop, and turning off (it is on my left: I go right)
        const push = 1 - Math.max(0, gap) / LOOK;
        blocked += push * ahead * 1.5;
        steer += (bd.dot(left) > 0 ? -1 : 1) * push * 2.2;
      }
    }
    // on the ground in the kaleidoscope, when the page asks: to its place, and there it stays
    if (view.groundOrder > 0 && !b.held) {
      kaleido((b.seed * 0.6180339887) % 1, view.motif, bd);
      const dot = n.dot(bd), ang = Math.acos(Math.min(1, dot));
      if (ang * rk < 0.35) walking = false; // (there)
      else {
        bd.addScaledVector(n, -dot);
        if (bd.lengthSq() > 1e-8) steer += view.groundOrder * 2.2 * wrap(Math.atan2(bd.dot(left), bd.dot(b.f)));
        if (b.state !== 'walk' && view.groundOrder > 0.5) b.state = 'walk';
      }
    }
    // some are drawn to a hole near them, and go in
    b.inbound = spare || ((view.forage ? b.task === 'nurse' : b.curious) && walking && t > b.cool && !b.leave && !b.held && view.groundOrder < 0.3 && holeAt < HOLE_PULL);
    // one at a time into the ring: the first there has the hole; full (no free wall), or another's, it waits outside
    if (b.inbound && !spare && holeAt < HOLE_CLEAR + 0.3) {
      const c = holeClaim[best], o = c >= 0 ? bees[c] : null;
      if (o && o !== b && (o.mode || !o.inbound || o.air || o.P.distanceTo(b.P) > 2 * HOLE_CLEAR + 1)) holeClaim[best] = -1; // (gone in, or off)
      if (holeClaim[best] < 0 && freeWall(best, null) >= 0) holeClaim[best] = b.id;
      if (holeClaim[best] !== b.id) b.inbound = false;
    }
    if (b.inbound && !spare) {
      bd.copy(HOLES[best]).addScaledVector(n, -bestDot);
      if (bd.lengthSq() > 1e-8) steer += 1.4 * wrap(Math.atan2(bd.dot(left), bd.dot(b.f)));
      if (holeAt < HOLE_R * 1.6) {
        // on the wall on its side of the hole
        bd.copy(n).addScaledVector(HOLES[best], -bestDot);
        if (bd.lengthSq() < 1e-8) bd.copy(b.f).negate();
        const k = freeWall(best, bd.normalize());
        if (k >= 0) {
          b.mode = 1; // sinking into it
          b.hole = best;
          b.wall = k;
          onTrack(b);
          holeWall[best * 6 + k] = b.id;
          b.speed = 0;
          b.turn = 0;
        }
      }
    }
    // Not going in: out of the ring round it (the one just up from it, walking off; any other, getting up and going),
    // by the shortest way out (the script's places are its own).
    if (b.leave && holeAt > HOLE_CLEAR + 1) b.leave = false; // (a centimetre on past the ring: well away)
    if (!b.inbound && (holeAt < HOLE_CLEAR || b.leave) && !view.groundAt && view.groundOrder <= 0 && !b.held) {
      bd.copy(HOLES[best]).addScaledVector(n, -bestDot).negate(); // (away from its middle, along the ground)
      if (bd.lengthSq() > 1e-8) steer += (2 + 2 * (1 - holeAt / HOLE_CLEAR)) * wrap(Math.atan2(bd.dot(left), bd.dot(b.f)));
      walking = true;
      if (b.state !== 'walk') (b.state = 'walk'), (b.until = t + 1.5);
    }
    steer += toPlace;
    const crowded = baway.length();
    if (crowded > 0.6) steer += 0.7 * Math.min(1.5, crowded) * wrap(Math.atan2(baway.dot(left), baway.dot(b.f)));
    // Not getting through, for a little while: it stops and waits, and does not turn right round
    if (walking && blocked > 0.3) b.stuck += dt;
    else b.stuck = Math.max(0, b.stuck - dt * 2);
    if (walking && b.stuck > 0.6 && b.job !== 1 && !b.leave) { // (a forager with its load pushes on, and one just up out of a hole)
      b.stuck = 0;
      b.state = 'pause';
      b.until = t + 1 + 2 * rand();
      walking = false;
    }
    b.speed += ((walking ? b.pace * slow * (1 - Math.min(b.job === 1 || b.leave ? 0.6 : 1, blocked)) : 0) - b.speed) * ease(6);
    b.turn += ((walking ? steer : 0) - b.turn) * ease(5);
    const a = b.turn * dt;
    b.f.multiplyScalar(Math.cos(a)).addScaledVector(left, Math.sin(a));
    b.P.addScaledVector(b.f, b.speed * dt).normalize().multiplyScalar(rk);
    n.copy(b.P).multiplyScalar(1 / rk);
    b.f.addScaledVector(n, -b.f.dot(n)).normalize(); // and still along the ground
  }

  // ---- in the air
  // Half of the bees is always away: one leaves as another lands. A bee out rounds the ball on a great
  // circle of its own (a point on it, moving, which it chases: loops, and no two alike), for a while, then picks a
  // place on the ball, goes to just above it, and comes down. Over the ball it is pushed out, so that it goes round.
  const flyers = bees.filter((b) => b.layer === 0);
  let airborne = 0;
  const fa = new THREE.Vector3(), fb = new THREE.Vector3(), fup = new THREE.Vector3();
  const snapP = new THREE.Vector3(), snapH = new THREE.Vector3(), snapUp = new THREE.Vector3(), snapA = new THREE.Vector3(), snapB = new THREE.Vector3(), snapS = new THREE.Vector3();
  const snapM = new THREE.Matrix4(), snapQa = new THREE.Quaternion(), snapQb = new THREE.Quaternion();
  const fc = new THREE.Vector3(), fd = new THREE.Vector3(), fax = new THREE.Vector3(); // (the way home round the ball)
  // The figures the page can ask the bees for (view): a kaleidoscope, a figure with the symmetry of a cube (forty-eight
  // copies of a motif of a few points, each turned and mirrored onto the others: the axes are the holes'), on the ground
  // (groundOrder: how much they go to their places in it) and in the air (order: how much, from flying each its own
  // round, they fly the figure, turning); and a letter, a picture of points on a plane before the camera, that the bees
  // in the air make. Each bee has its place in a figure by its seed, so it is filled evenly whoever is in it.
  const pa = new THREE.Vector3();
  /** a place in the kaleidoscope, on the unit sphere: motif point k (of MOTIF) of `motif`, copy g (of 48) */
  function kaleido(s: number, motif: number, out: THREE.Vector3) {
    const MOTIF = 10, slot = Math.floor(s * MOTIF * 48), g = slot % 48, k = Math.floor(slot / 48);
    const h1 = (x: number) => (((Math.sin(x) * 43758.5453) % 1) + 1) % 1;
    // the motif point, in the corner of the sphere every copy is one of (x >= y >= z >= 0)
    const v = [0.15 + h1(k * 12.9 + motif * 7.1), 0.15 + h1(k * 78.2 + motif * 3.7), 0.15 + h1(k * 39.4 + motif * 5.3)].sort((a, b) => b - a);
    const p = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]][g % 6];
    out.set(v[p[0]], v[p[1]], v[p[2]]);
    const sg = Math.floor(g / 6); // (which of the eight mirrors)
    if (sg & 1) out.x = -out.x;
    if (sg & 2) out.y = -out.y;
    if (sg & 4) out.z = -out.z;
    return out.normalize();
  }
  function figureAt(b: (typeof bees)[number], at: number, out: THREE.Vector3) {
    if (view.letter) {
      const L = view.letter, n = L.points.length / 2;
      if (n === 0) return orbitAt(b, at, out); // (a space: free for a moment)
      const j = Math.floor(((b.seed * 0.6180339887) % 1) * n);
      return out.copy(L.centre).addScaledVector(L.right, L.points[j * 2] * L.size).addScaledVector(L.up, L.points[j * 2 + 1] * L.size);
    }
    orbitAt(b, at, out);
    const pull = view.airAt && view.airWeight > 0 ? +view.airAt(b.id, pa) : 0;
    if (pull) return out.lerp(pa, view.airWeight * pull);
    if (view.order <= 0) return out;
    kaleido((b.seed * 0.6180339887) % 1, view.motif, pa).applyAxisAngle(fb.set(0, 1, 0), at * 0.35).multiplyScalar(R * (1.55 + 0.25 * ((b.seed * 0.414) % 1)));
    return out.lerp(pa, view.order);
  }
  // (a round is no circle: it breathes in and out, and leans, each bee at its own rates)
  const orbitAt = (b: (typeof bees)[number], at: number, out: THREE.Vector3) => {
    const a = b.om * at + b.ph0, s = b.seed;
    const breathe = 1 + 0.14 * Math.sin(at * (0.21 + 0.17 * frac(s * 0.37)) + s) + 0.06 * Math.sin(at * (0.53 + 0.3 * frac(s * 0.91)) + s * 2);
    out.copy(b.ou).multiplyScalar(Math.cos(a)).addScaledVector(b.ow, Math.sin(a)).multiplyScalar(b.orad * breathe);
    return out.addScaledVector(cv.crossVectors(b.ou, b.ow), b.orad * 0.18 * Math.sin(at * (0.17 + 0.2 * frac(s * 0.53)) + s * 3));
  };
  function launch(b: (typeof bees)[number], fromGround: boolean) {
    b.air = 1;
    airborne++;
    b.away = t + 12 + 12 * rand(); // (a long way out: longer out)
    fa.set(rand() - 0.5, rand() - 0.5, rand() - 0.5).normalize(); // the axis of its round
    b.ou.set(rand() - 0.5, rand() - 0.5, rand() - 0.5);
    b.ou.addScaledVector(fa, -b.ou.dot(fa)).normalize();
    b.ow.crossVectors(fa, b.ou);
    b.om = (0.12 + 0.12 * rand()) * FLY * (rand() < 0.5 ? -1 : 1); // (slower round the further out, or it could not keep up)
    // most of them nearer the ball (a half to one radius out from it), the rest far out (two to four and a half radii)
    b.orad = R * (rand() < 0.7 ? 1.5 + 0.5 * rand() : 3.1 + 2.4 * rand());
    b.ph0 = rand() * 6.283 - b.om * ta;
    // a forager: to a flower, one on its side of the ball, more likely
    b.flower = -1;
    b.atFlower = false;
    if (view.forage && b.task === 'forage') {
      const H = view.forage.heads;
      lv.copy(b.P).normalize();
      let bestDot = -9;
      for (let k = 0; k < 6; k++) {
        const j = Math.floor(rand() * H.length), dd = cv.copy(H[j]).normalize().dot(lv) + rand() * 0.6;
        if (dd > bestDot) (bestDot = dd), (b.flower = j);
      }
      b.away = t + 40; // (until it is there; then a little while)
    }
    b.fsp = Math.min(14 * FLY, Math.max((6 + 3 * rand()) * FLY, 1.15 * Math.abs(b.om) * b.orad)); // (as fast as its round is, or it lags it for ever)
    if (fromGround) {
      fb.copy(b.P).normalize();
      b.F.copy(b.P).addScaledVector(fb, 0.3);
      b.V.copy(fb).multiplyScalar(3 * FLY).addScaledVector(b.f, 2 * FLY);
    } else {
      orbitAt(b, ta, b.F);
      b.V.copy(orbitAt(b, ta + 0.1, fa)).sub(b.F).normalize().multiplyScalar(b.fsp);
    }
  }
  /** Not in each other, whatever else they do: after all have moved, a pair of bodies that overlap is pushed apart along
   * the ground, each half of it (one held to its place gives nothing, the other all of it), a few times over */
  function part(rounds: number) {
    for (let r = 0; r < rounds; r++) {
      for (const list of cells.values())
        for (const i of list) {
          const b = bees[i];
          if (b.air || b.mode) continue;
          if (r === 0) offMouth(b);
          const nNear = nearLists(b.mP, b.layer);
          for (let c = 0; c < nNear; c++) for (const j of nearBuf[c]) if (j > i) apart(b, bees[j]);
        }
    }
  }
  /** the mouth of a hole kept open: a bee on it, not going in or just up out of it, is put back off it */
  function offMouth(b: (typeof bees)[number]) {
    if (b.inbound || b.leave || b.pin || b.layer) return;
    const rk = radiusOf(b.layer);
    for (const [k, h] of HOLES.entries()) {
      if (h.dot(b.P) < rk * 0.9) continue;
      // the nearest point of its body to the middle of the hole
      ca.copy(b.P).addScaledVector(b.f, CAP_BACK * b.size);
      cd1.copy(b.f).multiplyScalar((CAP_FRONT - CAP_BACK) * b.size);
      cb.copy(h).multiplyScalar(rk);
      const s = clamp(cr.subVectors(cb, ca).dot(cd1) / cd1.lengthSq(), 0, 1);
      cr.copy(ca).addScaledVector(cd1, s).sub(cb);
      cr.addScaledVector(h, -cr.dot(h));
      const d = cr.length(), gap = d - mouthMost[k] - HALF_WIDTH * b.size;
      if (gap >= 0) continue;
      if (d < 1e-4) cr.crossVectors(h, b.f);
      b.P.addScaledVector(cr, -gap / Math.max(cr.length(), 1e-4)).normalize().multiplyScalar(rk);
      b.f.addScaledVector(fup.copy(b.P).normalize(), -b.f.dot(fup)).normalize();
      b.moved = true;
    }
  }
  function apart(b: (typeof bees)[number], o: (typeof bees)[number]) {
    if (o.air || o.mode || (b.pin && o.pin)) return;
    // too far apart, middle to middle, for their bodies to touch (the middle of a body is MIDDLE behind where it is said to be)
    const ms = MIDDLE * b.size, mo = MIDDLE * o.size, reach = HALF_LENGTH * (b.size + o.size) + 0.1;
    const mx = b.P.x - b.f.x * ms - o.P.x + o.f.x * mo, my = b.P.y - b.f.y * ms - o.P.y + o.f.y * mo, mz = b.P.z - b.f.z * ms - o.P.z + o.f.z * mo;
    if (mx * mx + my * my + mz * mz > reach * reach) return;
    const rk = radiusOf(b.layer), n = bn.copy(b.P).add(o.P).normalize();
    between(b.P, b.f, b.size, o.P, o.f, o.size, bg).addScaledVector(n, -bg.dot(n));
    let d = bg.length();
    const gap = d - HALF_WIDTH * (b.size + o.size) - 0.02; // (a hair between them)
    if (gap >= 0) return;
    if (d < 1e-4) {
      // crossed (the middles of the two segments on each other): apart sideways of one
      bg.crossVectors(n, b.f);
      d = bg.length();
    }
    const kb = o.pin ? 1 : b.pin ? 0 : 0.5;
    b.P.addScaledVector(bg, (gap / d) * kb).normalize().multiplyScalar(rk);
    o.P.addScaledVector(bg, (-gap / d) * (1 - kb)).normalize().multiplyScalar(rk);
    b.f.addScaledVector(fup.copy(b.P).normalize(), -b.f.dot(fup)).normalize();
    o.f.addScaledVector(fup.copy(o.P).normalize(), -o.f.dot(fup)).normalize();
    b.moved = o.moved = true;
  }
  /** n bees put down hole k (the nurses first), to come up one by one from `from` s on, some `every` s apart; their ids */
  function fillHole(k: number, n: number, from: number, every: number) {
    // the nurses first (they go in and out anyway), then any on the outer ball's ground
    const pick = bees.filter((b) => b.layer === 0 && !b.air && !b.mode && !b.hero).sort((a, b) => +(b.task === 'nurse') - +(a.task === 'nurse')).slice(0, n);
    pick.forEach((b, i) => {
      b.mode = 2;
      b.hole = k;
      b.sink = SINK;
      b.until = t + from + i * every * (0.6 + 0.8 * rand());
      b.inbound = b.leave = false;
      b.job = 0;
    });
    return pick.map((b) => b.id);
  }
  /** pairs of bees in each other now (a test): on the ground, in the air, one of each; and the deepest, cm */
  function overlaps() {
    const seen = bees.filter((b) => !b.mode && b.layer === 0);
    const pos = seen.map((b) => new THREE.Vector3().setFromMatrixPosition(b.local));
    const fwd = seen.map((b) => new THREE.Vector3().setFromMatrixColumn(b.local, 2));
    const out = { ground: 0, air: 0, mixed: 0, worst: 0, pairs: [] as number[][] };
    for (let i = 0; i < seen.length; i++)
      for (let j = i + 1; j < seen.length; j++) {
        if (pos[i].distanceToSquared(pos[j]) > 9) continue;
        const si = fwd[i].length(), sj = fwd[j].length();
        if (!si || !sj) continue;
        between(pos[i], fa.copy(fwd[i]).divideScalar(si), si, pos[j], fb.copy(fwd[j]).divideScalar(sj), sj, bg);
        const deep = HALF_WIDTH * (si + sj) - bg.length();
        if (deep < 0.05) continue;
        const ai = !!seen[i].air, aj = !!seen[j].air;
        if (ai && aj) out.air++;
        else if (ai || aj) out.mixed++;
        else out.ground++;
        if (!ai && !aj) out.worst = Math.max(out.worst, deep);
        if (!ai && !aj && out.pairs.length < 8) out.pairs.push([seen[i].id, seen[j].id, +deep.toFixed(3), +seen[i].P.distanceTo(seen[j].P).toFixed(2), seen[i].pin ? 1 : 0, seen[j].pin ? 1 : 0]);
      }
    return out;
  }
  const fr = new THREE.Vector3(), fq = new THREE.Vector3();
  /** whether b, put down at p (on the outer ball, facing as it does), would be clear of every bee on the ground there */
  function clearAt(b: (typeof bees)[number], p: THREE.Vector3) {
    for (const h of HOLES) if (h.dot(p) > 0 && Math.acos(Math.min(1, h.dot(p) / p.length())) * R < HOLE_CLEAR) return false; // (the ring round a hole)
    fq.copy(p).normalize();
    fr.copy(b.f).addScaledVector(fq, -b.f.dot(fq));
    if (fr.lengthSq() < 1e-6) return !occupied(p);
    fr.normalize();
    const nNear = nearLists(p, 0);
    for (let c = 0; c < nNear; c++)
      for (const j of nearBuf[c]) {
        const o = bees[j];
        if (o === b || o.P.distanceToSquared(p) > 9) continue;
        if (between(p, fr, b.size, o.P, o.f, o.size, bg).length() < HALF_WIDTH * (b.size + o.size) + 0.15) return false;
      }
    for (const o of landed) // (and those down since the grid was made)
      if (o !== b && o.P.distanceToSquared(p) < 9 && between(p, fr, b.size, o.P, o.f, o.size, bg).length() < HALF_WIDTH * (b.size + o.size) + 0.15) return false;
    return true;
  }
  const wasBack = new THREE.Vector3(), landed: (typeof bees)[number][] = []; // (down this frame: not in the grid yet)
  const rc = new THREE.Vector3();
  /** Coming in, its place taken (someone has walked onto it): the nearest free one round it instead, or, the ground
   * there full, one anywhere (it goes on round to it). Whether it has a free place to come down on. */
  function reroom(b: (typeof bees)[number]) {
    if (clearAt(b, b.back)) return true;
    rc.copy(b.back).normalize();
    fax.set(rand() - 0.5, rand() - 0.5, rand() - 0.5).cross(rc).normalize();
    for (let k = 0; k < 16; k++) {
      const far = 0.5 + 0.12 * k; // cm, out in a widening spiral
      fd.copy(fax).applyAxisAngle(rc, k * 2.4).multiplyScalar(far / R);
      fc.copy(rc).add(fd).normalize().multiplyScalar(R);
      if (clearAt(b, fc)) return !!b.back.copy(fc);
    }
    for (let tries = 0; tries < 10; tries++) {
      fc.set(rand() - 0.5, rand() - 0.5, rand() - 0.5).normalize().multiplyScalar(R);
      if (fc.distanceTo(camLocal) > FAR_OFF + 2 && clearAt(b, fc)) return !!b.back.copy(fc);
    }
    return false;
  }
  /** whether a bee on the ground is where a bee would land (on the outer ball) */
  function occupied(p: THREE.Vector3) {
    const nNear = nearLists(p, 0);
    for (let c = 0; c < nNear; c++) for (const j of nearBuf[c]) if (bees[j].P.distanceToSquared(p) < 1.5 * 1.5) return true;
    return false;
  }
  /** whether the mouth of hole k is free of bees on the ground (one may come up) */
  function mouthClear(k: number) {
    fc.copy(HOLES[k]).multiplyScalar(R);
    const nNear = nearLists(fc, 0);
    for (let c = 0; c < nNear; c++) for (const j of nearBuf[c]) if (bees[j].P.distanceTo(fc) < mouthMost[k] + 0.4) return false; // (on the mouth itself: the ring round it may be crowded)
    return true;
  }
  /** up out of the hole it went in at, facing some way along the ground */
  function emerge(b: (typeof bees)[number], k: number) {
    // up a free wall, its back to the middle, and off the mouth over that wall's lip
    b.wall = k;
    holeWall[b.hole * 6 + k] = b.id;
    onWall(b.hole, k, b.P);
    b.f.copy(WALLS[b.hole][k]);
    b.mode = 3; // rising
    b.speed = 0;
    b.turn = 0;
  }
  function land(b: (typeof bees)[number]) {
    b.P.copy(b.back);
    fb.copy(b.P).normalize();
    b.f.addScaledVector(fb, -b.f.dot(fb)); // (its heading is kept up in the air: on the ground that way)
    if (b.f.lengthSq() < 1e-4) b.f.set(rand() - 0.5, rand() - 0.5, rand() - 0.5).addScaledVector(fb, -1e-9);
    b.f.addScaledVector(fb, -b.f.dot(fb)).normalize();
    b.speed = 0;
    b.turn = 0;
    b.air = 0;
    airborne--;
    b.rest = t + 4 + 4 * rand();
    b.state = 'pause';
    b.until = t + 1 + 2 * rand();
    if (view.forage && b.task === 'forage') (b.job = b.cell >= 0 ? 1 : 3), (b.jobT = t), (b.rest = t + 1);
  }
  function fly(b: (typeof bees)[number], dt: number, ease: (k: number) => number) {
    if (b.air === 1 && t > b.away && !view.airLock) {
      b.air = 2;
      b.app = false; // (no hovering over its place: it comes in round the ball)
      // a forager: near the cell it will work on
      b.cell = view.forage && b.task === 'forage' ? pickCell() : -1;
      if (b.cell >= 0) {
        const d = combDir[b.cell];
        lv.set(rand() - 0.5, rand() - 0.5, rand() - 0.5).cross(d).normalize();
        b.back.copy(d).addScaledVector(lv, (0.4 + 0.8 * rand()) / R).normalize().multiplyScalar(R);
      }
      // a place that is free: nobody there (the grid of the bees on the ground is of this frame)
      for (let tries = 0; tries < 10 && b.cell < 0; tries++) {
        b.back.set(rand() - 0.5, rand() - 0.5, rand() - 0.5).normalize().multiplyScalar(R);
        if (!occupied(b.back) && b.back.distanceTo(camLocal) > FAR_OFF + 2) break; // (not under the lens: it would come in low past it)
      }
    }
    const r = b.F.length();
    const bloom = view.forage && b.flower >= 0 && !view.airAt && view.order <= 0 && !view.letter ? b.flower : -1;
    if (b.air === 1 && bloom >= 0) {
      // at a flower: hovering in front of its face, a little this way and that, filling its baskets
      const F = view.forage!;
      (F.headNow ? F.headNow(bloom, fa) : fa.copy(F.heads[bloom])).addScaledVector(F.faces[bloom], 0.75 + 0.15 * Math.sin(t * 3 + b.seed)); // (with its head, as it sways)
      fa.x += 0.25 * Math.sin(t * 2.3 + b.seed);
      fa.y += 0.25 * Math.sin(t * 1.7 + b.seed * 2);
      fa.z += 0.25 * Math.sin(t * 2.9 + b.seed * 3);
      if (!b.atFlower && b.F.distanceTo(fa) < 1) (b.atFlower = true), (b.away = t + 3 + 3 * rand());
      if (b.atFlower) b.pollen = Math.min(1, b.pollen + dt * 0.8);
    } else if (b.air === 1) figureAt(b, ta + 0.4, fa); // (a little ahead of the point it follows; on the air's own clock)
    else {
      // Home, as a bird comes in and not as a helicopter: round the ball towards its place, following a point some
      // way ahead of it along the ball, lower the nearer the place is, gliding down onto it at the last.
      // It comes down no steeper than a glide (GLIDE: height lost to ground covered); too high for how near its place
      // is, it goes on round the ball the way it is flying, coming down, until it is low enough to come in.
      fc.copy(b.F).normalize();
      fd.copy(b.back).normalize();
      const ang = Math.acos(clamp(fc.dot(fd), -1, 1)), height = r - R, GLIDE = 0.45;
      if (ang > 0.06 || height > 0.8) {
        const step = 0.3 + 0.35 * frac(b.seed * 0.73), ground = step * R; // the point it follows: this far ahead, round the ball (each its own)
        if (ang * R >= height / GLIDE) fax.crossVectors(fc, fd); // low enough: for its place
        else fax.crossVectors(fc, fb.copy(b.V).addScaledVector(fc, -b.V.dot(fc))); // too high: on round, the way it goes
        if (fax.lengthSq() < 1e-8) fax.crossVectors(fc, fd);
        if (fax.lengthSq() < 1e-8) fax.set(fc.y, -fc.x, 0.3);
        fax.normalize();
        const high = Math.max(0.25, height - GLIDE * ground);
        fa.copy(fc).applyAxisAngle(fax, ang * R >= height / GLIDE ? Math.min(ang, step) : step).multiplyScalar(R + high);
      } else fa.copy(b.back).multiplyScalar(1.02);
    }
    // a wander of its own on top, at its own rates, never twice the same (sums of sines that do not meet); less as it
    // nears its place or its flower, none in the script's figures
    if (bloom < 0 && !view.airLock && !view.letter) {
      const s = b.seed, near = b.air === 2 ? clamp((b.F.distanceTo(b.back) - 1.5) / 6, 0, 1) : 1, amp = (1.2 + 1.6 * frac(s * 0.29)) * near;
      if (amp > 0) {
        const f0 = 0.35 + 0.6 * frac(s * 0.61);
        fa.x += amp * wander(t, f0, s);
        fa.y += amp * wander(t, f0 * 1.13, s * 2.1);
        fa.z += amp * wander(t, f0 * 0.87, s * 3.3);
      }
    }
    fb.subVectors(fa, b.F);
    const dist = fb.length();
    // coming home it slows; on its round it goes as fast as the point does once near it (or it overshoots and loops)
    // (coming home it slows to a walk's pace at its place, however fast it came)
    const speed = Math.min(b.fsp, b.air === 2 ? 1.5 + dist * 1.5 * FLY : bloom >= 0 ? 0.8 + dist * 1.5 * FLY : 1.1 * Math.abs(b.om) * b.orad + dist * 1.5 * FLY);
    fb.multiplyScalar(speed / Math.max(dist, 1e-3));
    if ((b.air === 1 || b.app) && r < R * 1.06) fb.addScaledVector(fa.copy(b.F).multiplyScalar(1 / Math.max(r, 1e-3)), speed * (1.06 - r / R) * 5);
    // and out of the way of the camera: a bee close to the lens is a big dark shape crossing the picture, a blink
    const cam = view.camera;
    if (cam && (b.air === 1 || b.F.distanceTo(b.back) > 3)) {
      fa.subVectors(b.F, camLocal);
      const d = fa.length();
      if (d < FAR_OFF) fb.addScaledVector(fa, ((FAR_OFF - d) / Math.max(d, 1e-3)) * speed * (view.airLock ? 0.5 : 1.2)); // (the script's figures: as they were)
    }
    b.V.addScaledVector(fb.sub(b.V), ease(3 + ((b.id * 7) % 5))); // (quicker to turn, as quick as it flies; some quicker than others)
    b.F.addScaledVector(b.V, dt);
    if (b.F.length() < R * 1.0) b.F.setLength(R);
    // its heading: along the ground, where it is going. Kept as it was when it goes straight down or up (there is no
    // along then, and a heading taken from it would spin the bee as it lands)
    fa.copy(b.F).normalize();
    fb.copy(b.V).addScaledVector(fa, -b.V.dot(fa));
    const along = fb.length();
    b.f.addScaledVector(fa, -b.f.dot(fa));
    if (along > 0.4) b.f.lerp(fb.multiplyScalar(1 / along), 1 - Math.exp(-dt * 4));
    b.f.addScaledVector(fa, -b.f.dot(fa)).normalize();
    // its place still free? (looked at close in, now and then: a bee walks onto it while it comes)
    if (b.air === 2 && ((b.id + frameNo) & 3) === 0 && b.F.distanceTo(b.back) < 4) reroom(b);
    if (b.air === 2 && !b.app && b.F.distanceTo(b.back) < 0.2) {
      // a last look: down only where there is room (else on to a free place, and down there; none anywhere: up and
      // round again, a while, and back to try once more: not waiting over it, where those waiting made a heap)
      wasBack.copy(b.back);
      const room = reroom(b);
      if (room && b.back.equals(wasBack)) land(b), landed.push(b);
      else if (!room) (b.air = 1), (b.away = t + 4 + 6 * rand()), (b.flower = -1), (b.atFlower = false);
    }
  }

  // the columns of the weights a pose writes, found once (a pose is two thousand a frame: no names, no strings)
  const LEG = LEGS.map((leg) => ({ tripod: TRIPOD.has(leg), fwd: at[`leg_${leg}_fwd`], back: at[`leg_${leg}_back`], lift: at[`leg_${leg}_lift`] }));
  const WING = ['l', 'r'].map((side) => ({ up: at[`wing_${side}_up`], down: at[`wing_${side}_down`], twist: at[`wing_${side}_twist`] }));
  const X = {
    flLift: at.leg_fl_lift, frLift: at.leg_fr_lift, headDown: at.head_down, headLeft: at.head_left, headRight: at.head_right, headTilt: at.head_tilt_l,
    abdomenLeft: at.abdomen_left, abdomenRight: at.abdomen_right, abdomenStretch: at.abdomen_stretch, abdomenDown: at.abdomen_down, abdomenUp: at.abdomen_up,
    tongue: at.tongue_out, antLUp: at.antenna_l_up, antRUp: at.antenna_r_up, antLOut: at.antenna_l_out, antROut: at.antenna_r_out,
    antLDown: at.antenna_l_down, antRDown: at.antenna_r_down, wingLFold: at.wing_l_fold, wingRFold: at.wing_r_fold, pollen: at.pollen,
  };

  /** a bee's pose: its row of weights, and where it stands */
  function pose(b: (typeof bees)[number]) {
    // ---- its pose: a row of weights
    // (view.thin, a phone: a bee drawn small has its legs set every 4th step, a speck every 8th, each on its own step)
    const every = view.thin && !b.hero ? (b.lv >= 3 ? 7 : b.lv === 2 ? 3 : 0) : 0;
    const g = b.gait;
    if (!every || ((b.id + frameNo) & every) === 0) {
      const slab = slabs[b.layer], weights = slab.weights, o = b.slot * row;
      weights.fill(0, o, o + row);
      weights[o] = 1;
      const turned = clamp(b.turn / 1.6, -1, 1);
      const c = Math.cos(b.phase), sway = Math.sin(b.phase), tuck = b.fly > 0.01 ? 0.5 * b.fly : 0; // (flying: the legs trail)
      for (const leg of LEG) {
        const cs = leg.tripod ? c : -c, sn = leg.tripod ? sway : -sway; // (the other tripod is half a turn on)
        weights[o + leg.fwd] = Math.max(0, cs) * 0.8 * g;
        weights[o + leg.back] = Math.max(Math.max(0, -cs) * 0.8 * g, tuck);
        weights[o + leg.lift] = Math.max(0, -sn) * 0.8 * g;
      }
      // cleaning its face with one front foot and then the other
      if (b.groomer && b.still > 0.01) {
        const wipe = Math.sin(t * 5 + b.seed);
        weights[o + X.flLift] = Math.max(0, wipe) * 0.9 * b.still;
        weights[o + X.frLift] = Math.max(0, -wipe) * 0.9 * b.still;
        weights[o + X.headDown] = 0.35 * b.still;
      }
      // the body bends into a turn, and sways as it walks; standing, the head looks about
      const look = Math.sin(t * 0.9 + b.seed * 3) * b.still * (b.groomer ? 0.2 : 0.8);
      weights[o + X.abdomenLeft] = Math.max(0, sway) * 0.25 * g + Math.max(0, turned) * 0.5;
      weights[o + X.abdomenRight] = Math.max(0, -sway) * 0.25 * g + Math.max(0, -turned) * 0.5;
      weights[o + X.headLeft] = clamp(Math.max(0, turned) * 0.6 + Math.max(0, look), 0, 1);
      weights[o + X.headRight] = clamp(Math.max(0, -turned) * 0.6 + Math.max(0, -look), 0, 1);
      weights[o + X.headTilt] = Math.max(0, Math.sin(t * 0.6 + b.seed * 5)) * 0.4 * b.still;
      weights[o + X.abdomenStretch] = 0.12 + 0.1 * Math.sin(t * 3.1 + b.seed); // it breathes with its abdomen
      weights[o + X.abdomenDown] = 0.12 * (1 - b.down) + 0.25 * b.fly;
      weights[o + X.abdomenUp] = 0.35 * b.down + 0.55 * b.fan;
      weights[o + X.headDown] = Math.max(weights[o + X.headDown], 0.75 * b.down);
      weights[o + X.tongue] = b.down * Math.max(0, Math.sin(t * 1.3 + b.seed)) * 0.7;
      // antennae never still: feeling ahead as it walks, down into the cell as it looks
      const quick = 5 + (b.seed % 3);
      weights[o + X.antLUp] = (0.35 + 0.35 * Math.sin(t * quick + b.seed)) * (1 - b.down);
      weights[o + X.antRUp] = (0.35 + 0.35 * Math.sin(t * quick + b.seed + 2)) * (1 - b.down);
      weights[o + X.antLOut] = 0.3 + 0.3 * Math.sin(t * 2.3 + b.seed * 2);
      weights[o + X.antROut] = 0.3 + 0.3 * Math.sin(t * 2.3 + b.seed * 2 + 1.4);
      weights[o + X.antLDown] = 0.8 * b.down;
      weights[o + X.antRDown] = 0.8 * b.down;
      // wings folded over the back, none quite alike; a fanning bee opens and beats them where it stands
      // (a beat a screen can show: at 13 a second, at 30 or 20 frames a second, a wing was in the other place every frame, a strobe)
      const beat = (b.air ? ta : t) * 6.2832 * 9 + b.seed, sb = Math.sin(beat), cb = Math.cos(beat); // (a wing in the air beats on the air's clock)
      const open = Math.max(b.fan, b.fly);
      weights[o + X.wingLFold] = clamp(b.fold + b.askew, 0, 1) * (1 - open);
      weights[o + X.wingRFold] = clamp(b.fold - b.askew, 0, 1) * (1 - open);
      for (const wing of WING) {
        // a flying bee's wings are open and stirring, not swung from one end to the other: a blur, as it is seen
        weights[o + wing.up] = Math.max(0, sb) * 0.6 * b.fan + b.fly * (0.45 + 0.3 * sb);
        weights[o + wing.down] = Math.max(0, -sb) * 0.3 * b.fan + b.fly * (0.2 - 0.15 * sb);
        weights[o + wing.twist] = cb * (0.6 * b.fan + 0.35 * b.fly);
      }
      weights[o + X.pollen] = b.pollen;
      if (b.mode === 1 || b.mode === 3) {
        // in the tunnel: wings flat down its back, the abdomen wriggling it along; going in, feeling ahead and down;
        // coming up, its antennae out over the lip, and, stopped there, its head turning this way and that
        const wr = Math.sin(b.phase * 0.5);
        weights[o + X.abdomenLeft] = Math.max(0, wr) * 0.6;
        weights[o + X.abdomenRight] = Math.max(0, -wr) * 0.6;
        weights[o + X.wingLFold] = weights[o + X.wingRFold] = 1;
        if (b.mode === 1) {
          weights[o + X.headDown] = 0.45;
          weights[o + X.antLDown] = weights[o + X.antRDown] = 0.6;
          weights[o + X.antLUp] = weights[o + X.antRUp] = 0;
        } else {
          const peek = b.peek > t ? 1 : 0, turn = Math.sin(t * 2.2 + b.seed) * peek;
          weights[o + X.headLeft] = Math.max(0, turn) * 0.9;
          weights[o + X.headRight] = Math.max(0, -turn) * 0.9;
          weights[o + X.antLUp] = 0.5 + 0.4 * Math.sin(t * 9 + b.seed);
          weights[o + X.antRUp] = 0.5 + 0.4 * Math.sin(t * 9 + b.seed + 2);
          weights[o + X.antLOut] = weights[o + X.antROut] = 0.5;
        }
      }
    }

    // ---- where it stands
    if (b.air) {
      // Flying: standing as it does on the ground (its up the way out of the ball, its z its heading), then pitched by
      // how it climbs or sinks, nose up in the open, level as it gets down to the comb: so a bee coming straight down
      // lands as one coming across.
      fup.copy(b.F).normalize();
      bleft.crossVectors(fup, b.f);
      basis.makeBasis(bleft, fup, b.f);
      const height = clamp((b.F.length() - R) / 2.5, 0, 1), along = Math.max(0.5, fb.copy(b.V).addScaledVector(fup, -b.V.dot(fup)).length());
      const pitch = (-clamp(Math.atan2(b.V.dot(fup), along), -0.5, 0.5) - 0.3 * b.fly) * height; // (nose up is minus)
      q.setFromEuler(e.set(pitch, 0, 0));
      m.multiplyMatrices(basis, tilt.makeRotationFromQuaternion(q));
      m.scale(s.setScalar(b.size));
      m.setPosition(b.F.x - fup.x * floor * b.size, b.F.y - fup.y * floor * b.size, b.F.z - fup.z * floor * b.size);
      b.wp.copy(b.F).addScaledVector(fup, 0.4);
    } else {
      // its up the way out of the ball, its z the way it faces, its x (the bee's left) up cross forward
      const n = bn.copy(b.P).multiplyScalar(1 / radiusOf(b.layer));
      // Into a hole it goes head first: it tips forward, about its middle, until it faces into the ball, and goes down
      // the tunnel; out of one it comes head first, facing out, and lies down on the ground as it leaves it.
      let up = n, ahead = b.f;
      // on the comb's steps: as high as the cells under it are (its head's and its sting's, the higher of them and
      // the one under it), nose up or down by how they differ; climbing onto one, down off one
      let height = 0, rise = 0;
      if (HEX && b.layer === 0 && !b.mode) {
        const hh = groundAt(tq.copy(b.P).addScaledVector(b.f, HEAD * b.size)), ht = groundAt(tq.copy(b.P).addScaledVector(b.f, -STING * b.size));
        height = Math.max(groundAt(b.P), (hh + ht) / 2);
        rise = Math.atan2(hh - ht, (HEAD + STING) * b.size);
      }
      b.lift += (height - b.lift) * ease(8);
      b.climb += (rise - b.climb) * ease(8);
      let at = b.P, sink = b.sink;
      if (b.mode === 1 || b.mode === 3) {
        // on the track: its head and its sting on it, its thorax where it is along it (up it facing out, down it
        // facing in); going in, eased onto it from the way it faced on the ground
        const u = -b.sink, way = b.mode === 3 ? 1 : -1;
        trackAt(b.hole, b.wall, u + way * HEAD * b.size, th);
        trackAt(b.hole, b.wall, u - way * STING * b.size, tt);
        dvF.subVectors(th, tt).normalize();
        tL.crossVectors(HOLES[b.hole], tG).normalize().multiplyScalar(way); // (its left, across the track)
        dvUp.crossVectors(dvF, tL);
        if (b.mode === 1 && b.track < 1) {
          dvF.lerp(b.f, 1 - b.track).normalize();
          dvUp.lerp(n, 1 - b.track).addScaledVector(dvF, -dvUp.dot(dvF)).normalize();
        }
        up = dvUp;
        ahead = dvF;
        at = b.mode === 3 ? trackAt(b.hole, b.wall, u, tp) : b.P;
        sink = 0;
      }
      bleft.crossVectors(up, ahead);
      basis.makeBasis(bleft, up, ahead);
      q.setFromEuler(e.set(0.16 * b.down - b.climb, 0, Math.sin(b.phase) * 0.03 * g)); // (nose up is minus)
      m.multiplyMatrices(basis, tilt.makeRotationFromQuaternion(q));
      m.scale(s.setScalar(b.size));
      // its feet on the ground (or on the tunnel's wall), and down the hole by how far it has gone
      m.setPosition(at.x - up.x * floor * b.size + n.x * (b.lift - sink), at.y - up.y * floor * b.size + n.y * (b.lift - sink), at.z - up.z * floor * b.size + n.z * (b.lift - sink));
      b.wp.copy(b.P).addScaledVector(n, 0.4);
    }
    // a moment of order: drawn part of the way to its place in the figure, facing part of the way along it
    const snap = view.snapWeight > 0 ? (b.air ? view.snapAir : b.mode === 0 && b.layer === 0 ? view.snapGround : null) : null;
    if (snap && snap(b.id, snapP, snapH)) {
      const w = view.snapWeight, up = b.air ? snapUp.copy(snapP).normalize() : snapUp.copy(snapP);
      snapH.addScaledVector(up, -snapH.dot(up)).normalize();
      bleft.crossVectors(up, snapH);
      snapM.makeBasis(bleft, up, snapH).scale(s.setScalar(b.size));
      if (!b.air) snapP.multiplyScalar(radiusOf(b.layer));
      snapM.setPosition(snapP.x - up.x * floor * b.size, snapP.y - up.y * floor * b.size, snapP.z - up.z * floor * b.size);
      m.decompose(snapA, snapQa, snapS);
      snapM.decompose(snapB, snapQb, snapS);
      m.compose(snapA.lerp(snapB, w), snapQa.slerp(snapQb, w), snapS);
      b.wp.lerp(snapP.addScaledVector(up, 0.4), w);
    }
    b.local.copy(m);
  }

  // the easings a step uses (k 3 to 8), by k: one exp each per step, not one per bee
  const easeAt = new Float64Array(9);
  const ease = (k: number) => easeAt[k];
  let ta = 0; // (the air's clock)
  const airEaseAt: number[] = [], airEase = (k: number) => airEaseAt[k];
  // the lists of the grid, kept and reused (a step allocates none)
  const listPool: number[][] = [];
  // the meadow the bees last flew to: a bee's flower is a number in it, so when the page makes the meadow again (other
  // plants, more or fewer) each bee on its way to one goes on to the nearest in the new meadow to where its was
  let meadowOf: NonNullable<typeof view.forage> | null = null;
  function remeadow(now: NonNullable<typeof view.forage>) {
    if (meadowOf) for (const b of bees) {
      if (b.flower < 0) continue;
      const was = meadowOf.heads[b.flower];
      let best = -1, near = Infinity;
      if (was) for (let i = 0; i < now.heads.length; i++) {
        const d = now.heads[i].distanceToSquared(was);
        if (d < near) (near = d), (best = i);
      }
      b.flower = best;
      if (best < 0) b.atFlower = false;
    }
    meadowOf = now;
    if (now.colours?.length) tintPatches(now.colours);
  }
  let frameNo = 0;
  /** ms spent in each part of the step, summed since last cleared (?perf reads it: on a phone there is no profiler) */
  const timing: Record<string, number> = {};
  let mark = 0;
  const lap = (name: string) => {
    const now = performance.now();
    timing[name] = (timing[name] ?? 0) + now - mark;
    mark = now;
  };
  function simulate(dt: number, withPose = true) {
    mark = performance.now();
    t += dt;
    frameNo++;
    landed.length = 0;
    if (view.forage && view.forage !== meadowOf) remeadow(view.forage);
    // the air's own clock (view.airTime: the script slows the bees in the air and not those on the ground)
    const dtA = dt * view.airTime;
    ta += dtA;
    for (const k of [3, 4, 5, 6, 8]) airEaseAt[k] = 1 - Math.exp(-dtA * k);
    for (let k = 3; k <= 8; k++) easeAt[k] = 1 - Math.exp(-dt * k);
    cells.clear();
    let lists = 0;
    if (view.forage) combTick(dt);
    if (view.forage && !view.airLock && !view.noLaunch) {
      // foragers ready to go, go (a few a frame)
      for (let n = 0, k = 0; k < 40 && n < 6; k++) {
        const b = flyers[Math.floor(rand() * flyers.length)];
        if (b.task !== 'forage' || b.job !== 3 || b.air || b.mode || b.hero || b.held || t < b.rest || b.P.distanceTo(camLocal) < FAR_OFF) continue;
        launch(b, true);
        n++;
      }
    } else if (!view.forage && AWAY > 0 && !view.airLock && !view.noLaunch) {
      // one in the air for every one down
      const want = Math.min(flyers.length, Math.round(AWAY * count));
      for (let n = 0; airborne < want && n < 10; n++) {
        for (let tries = 0; tries < 12; tries++) {
          const b = flyers[Math.floor(rand() * flyers.length)];
          if (b.air || b.mode || b.hero || b.held || t < b.rest || b.P.distanceTo(camLocal) < FAR_OFF) continue; // (none up from under the lens)
          launch(b, true);
          break;
        }
      }
    }
    lap('launch');
    holeUp.fill(0);
    holeNext.fill(-1);
    holeWall.fill(-1);
    for (const b of bees) {
      if (b.mode === 1 || b.mode === 3) (holeWall[b.hole * 6 + b.wall] = b.id), b.mode === 3 && holeUp[b.hole]++;
      else if (b.mode === 2 && (holeNext[b.hole] < 0 || b.until < bees[holeNext[b.hole]].until)) holeNext[b.hole] = b.id;
    }
    for (let i = 0; i < bees.length; i++) {
      const b = bees[i];
      if (b.air || b.mode) continue;
      b.mP.copy(b.P).addScaledVector(b.f, -MIDDLE * b.size);
      const c = ballCell(b.mP.x, b.mP.y, b.mP.z, b.layer);
      let list = cells.get(c);
      if (!list) {
        list = listPool[lists] ?? (listPool[lists] = []);
        list.length = 0;
        lists++;
        cells.set(c, list);
      }
      list.push(i);
    }
    lap('grid');

    for (let i = 0; i < bees.length; i++) {
      const b = bees[i];
      b.fly += ((b.air ? 1 : 0) - b.fly) * ease(6);
      if (b.mode) {
        // cm a second, each its own: up out of it quicker than down into it; by pulls of its legs, not a lift (some 0.8 of it on the whole)
        // (up: a surge at each pull, one tripod's and then the other's, nearly still between)
        const own = frac(b.seed * 0.43), down = b.mode === 3 ? 1.0 + 0.8 * own : 1.2 + 0.6 * own, pull = 0.25 + 1.5 * Math.sin(b.phase) ** 2;
        if (b.mode === 1) {
          // down the track, head first, the way one comes up it: over the lip and down the wall (it eases onto it from
          // where it was and the way it faced)
          b.sink += down * pull * dt;
          b.track += (1 - b.track) * ease(4);
          b.P.lerp(trackAt(b.hole, b.wall, -b.sink, fb), Math.min(1, dt * 6));
          if (b.sink >= SINK) {
            b.mode = 2;
            b.until = t + (view.forage && b.task === 'nurse' ? 12 + 20 * rand() : 4 + 8 * rand()); // (a nurse stays with the brood)
          }
        } else if (b.mode === 2) {
          if (b.spare && view.groundSpare) b.until = t + 1; // (a spare one: in until the script lets it go)
          else if (b.spare) (b.spare = false), (b.until = t + Math.random() * 6);
          const k = t > b.until && holeNext[b.hole] === b.id && !holeUp[b.hole] && mouthClear(b.hole) ? freeWall(b.hole, null) : -1;
          if (k >= 0) emerge(b, k), holeUp[b.hole]++;
        } else {
          // up the track (see OUT); its head out over the lip, a moment, looking; then on up and over it, till its
          // sting is off the mouth (sink is how far down the track it is, under 0 out along the ground)
          if (!b.peek && b.sink <= HEAD - 0.15) b.peek = t + 0.6 + 1.2 * rand();
          if (!b.peek || t > b.peek) b.sink -= down * pull * dt;
          trackAt(b.hole, b.wall, Math.max(0, -b.sink), b.P);
          if (b.sink <= -OUT) {
            b.f.copy(tG);
            b.sink = 0;
            b.mode = 0;
            b.peek = 0;
            b.leave = true; // (off, out of the ring round the hole, before anything else)
            b.state = 'walk';
            b.until = t + 3 + 3 * rand();
            b.cool = t + (view.forage && b.task === 'nurse' ? 6 + 8 * rand() : 25 + 20 * rand());
          }
        }
        if (b.mode === 2) {
          b.local.makeScale(0, 0, 0); // in the ball: not seen
          continue;
        }
        b.speed = 0;
        b.turn = 0;
        const peeking = b.mode === 3 && b.peek > t;
        b.phase += (peeking ? 0 : (down * 0.8) / STRIDE) * 6.2832 * dt; // the legs scrabbling, a step for each STRIDE it climbs (still, looking out)
        b.gait += ((peeking ? 0 : 0.8) - b.gait) * ease(8);
        b.still += ((peeking ? 1 : 0) - b.still) * ease(6);
        if (withPose) pose(b);
        continue;
      }
      if (b.air) {
        fly(b, dtA, airEase);
        b.speed = 0;
        b.gait += (0 - b.gait) * ease(8);
        b.still += (0 - b.still) * ease(4);
        b.down += (0 - b.down) * ease(4);
        b.fan += (0 - b.fan) * ease(4);
        if (withPose) pose(b);
        continue;
      }
      if (view.forage && (b.job === 1 || b.job === 2)) {
        if (b.job === 2 && t > b.until) {
          // done: the load in, and off again
          deposit(b.cell, b.flower);
          b.pollen = 0;
          (b.job = 3), (b.cell = -1), (b.rest = t + 0.5 + 1.5 * rand());
          (b.state = 'walk'), (b.until = t + 3);
        } else if (b.job === 1 && t > b.jobT + 30) (b.job = 3), (b.rest = t); // (could not get to it: off again)
        else if (b.job === 1 && t > b.until) (b.state = 'walk'), (b.until = t + 2);
      } else if (t > b.until) {
        const r = rand(), long = rand();
        b.state = r < 0.58 ? 'walk' : r < 0.82 ? 'pause' : 'inspect'; // (none fans of its own accord: only in the script's bar)
        b.until = t + (b.state === 'walk' ? 3 + 7 * long : b.state === 'pause' ? 1 + 3 * long : 2 + 5 * long);
      }
      const walking = b.state === 'walk';
      moveBall(b, dt, walking, ease);
      if (b.mode) continue; // (it has just gone into a hole)
      // the legs turn by the ground covered, and a little by turning on the spot
      b.phase += ((b.speed / (STRIDE * b.size)) + Math.abs(b.turn) * 0.3) * 6.2832 * dt;
      b.gait += (clamp((b.speed + Math.abs(b.turn) * 0.5) / 0.5, 0, 1) - b.gait) * ease(8);
      b.still += ((b.state === 'pause' ? 1 : 0) - b.still) * ease(4);
      b.down += ((b.state === 'inspect' ? 1 : 0) - b.down) * ease(3);
      const inBar = view.bar !== null && Math.abs(b.P.y / R - view.bar) < 0.12; // (the copper bar: a band of open wings)
      b.fan += ((inBar ? 1 : 0) - b.fan) * ease(inBar ? 8 : 5);

      if (withPose) pose(b);
    }
    lap(withPose ? 'bees+pose' : 'bees');
    part(2);
    lap('part');
    if (withPose) for (const b of bees) if (b.moved) (b.moved = false), pose(b); // (drawn where it was pushed to)
    lap('repose');
  }

  // ---- what each bee wears
  const view = {
    camera: undefined as THREE.Camera | undefined, height: 800, quality: 4, force: -1, hideAir: false, // (hideAir: the bees in the air not drawn)
    airShown: 1e9, // (of the bees in the air, those numbered under it are drawn: they come in a few at a time)
    // The script's hands on the bees (all in the ball's frame). groundAt(i, place, heading): a bee's place on the ball (a
    // unit vector) and the way to face there, or false for none, when it is one of the spare (groundSpare: they go into
    // the holes and stay). groundWeight 0 to 1: how much they go to their places; at 1, there, they are held on them,
    // marching at groundSpeed (cm/s, for the legs). airAt(i, place): a bee in the air's place, airWeight how much.
    // Either may return a number instead of true: how much that one bee goes to it (0 to 1), to ease it in.
    // airLock: no one takes off or comes down. bar: a band (the ball's y, -1 to 1) where the bees fan their wings.
    groundAt: null as ((i: number, place: THREE.Vector3, heading: THREE.Vector3) => boolean | number) | null, groundWeight: 0, groundSpeed: 0, groundSpare: false,
    airAt: null as ((i: number, place: THREE.Vector3) => boolean | number) | null, airWeight: 0, airLock: false, bar: null as number | null,
    airTime: 1, // (how fast the air's clock runs against the ground's)
    thin: false, // (a phone: the legs of bees drawn small set less often)
    noLaunch: false, // (no one takes off of its own accord: only those the script lifts)
    // A moment of order: a bee is drawn as far towards the place these give as snapWeight says (0 where it is, 1 there;
    // ground: a unit vector on the ball and a way to face; air: a place, in the ball's frame, and a way), and where it
    // is goes on as before.
    snapWeight: 0,
    snapGround: null as ((i: number, place: THREE.Vector3, heading: THREE.Vector3) => boolean) | null,
    snapAir: null as ((i: number, place: THREE.Vector3, heading: THREE.Vector3) => boolean) | null,
    order: 0, groundOrder: 0, motif: 0, forage: null as { heads: THREE.Vector3[]; headNow?: (j: number, out: THREE.Vector3) => THREE.Vector3; faces: THREE.Vector3[]; colours?: THREE.Color[] } | null, letter: null as { points: Float32Array; centre: THREE.Vector3; right: THREE.Vector3; up: THREE.Vector3; size: number } | null,
  };
  const counts = [0, 0, 0, 0];
  const BOUND = [90, Number(new URLSearchParams(location.search).get("lod2") ?? 38)]; // pixels to a cm (spent) under which the next sparser body is enough (main.ts: BODY_LOD)
  function dispatch() {
    counts.fill(0);
    for (const slab of slabs) for (const bucket of slab.buckets) bucket.count = 0;
    const cam = view.camera as THREE.PerspectiveCamera | undefined;
    const tanHalf = cam && cam.isPerspectiveCamera ? Math.tan(THREE.MathUtils.degToRad(cam.fov / 2)) : 0.268;
    for (let bi = 0; bi < bees.length; bi++) {
      const b = bees[bi];
      if (b.mode === 2 || (b.air && (view.hideAir || bi >= view.airShown))) continue; // (in the ball; in the air, when they are not to be seen)
      if (b.hero) {
        counts[3]++;
        if (b.coat <= 0 || !have[0]) continue;
      }
      // its level, by how large it is: a few per cent of give each way, or a bee at a boundary would flicker
      let show = 1, halo = 0;
      if (b.hero) {
        // (its level is the hero's: nothing to work out)
      } else if (view.force >= 1) b.lv = Math.min(3, view.force);
      else if (cam) {
        const d = b.wp.distanceTo(camLocal);
        // (a bee of the inner ball is seen through the cells, a bare lot of them nearer than the outer ones look: it is
        // taken for twice the size, or the ones in the holes have no coat and show their painted ground as blotches)
        const spent = (view.height / (2 * tanHalf * Math.max(d, 0.05))) * view.quality / 4 * (b.layer > 0 ? 2 : 1);
        if (b.lv === 0) b.lv = spent >= BOUND[0] ? 1 : spent >= BOUND[1] ? 2 : 3;
        else {
          while (b.lv > 1 && spent > BOUND[b.lv - 2] * 1.08) b.lv--;
          while (b.lv < 3 && spent < BOUND[b.lv - 1] * 0.92) b.lv++;
        }
        // (the coat thins out before a bee goes to the level without one, so it never goes all at once)
        show = THREE.MathUtils.smoothstep(spent, BOUND[0] * 1.08, BOUND[0] * 1.4);
        if (coat?.haloAt) halo = show * THREE.MathUtils.smoothstep(spent, coat.haloAt[0], coat.haloAt[1]);
      } else if (b.lv === 0) b.lv = 2;
      if (b.hero) (b.lv = 1), (show = halo = b.coat); // (a hero going or coming: only its shells and halo, fading)
      if (b.mode) halo *= 1 - clamp(b.sink / 0.15, 0, 1); // (tipping into a hole, or out: none; it is a card that faces up off its back)
      // (a level whose geometry has not come yet is the nearest that has)
      let use = b.lv;
      while (use > 1 && !have[use - 1]) use--;
      while (use < 3 && !have[use - 1]) use++;
      const slab = slabs[b.layer], bucket = slab.buckets[use - 1], at = bucket.count++;
      const from = slab.weights, mine = b.slot * row, to = bucket.weights, dest = at * row;
      for (let k = 0; k < row; k++) to[dest + k] = from[mine + k];
      const places = bucket.places.array as Float32Array;
      b.local.toArray(places, at * 16);
      for (let shell = 0; shell < (use === 1 ? L : 0); shell++) {
        const coat = (at * L + shell) * coatRow, plate = (at * L + shell) * 16;
        for (let k = 0; k < row; k++) bucket.coatWeights[coat + k] = from[mine + k];
        bucket.coatWeights[coat + row] = show;
        for (let k = 0; k < 16; k++) (bucket.coatPlaces.array as Float32Array)[plate + k] = places[at * 16 + k];
      }
      if (use === 1 && bucket.haloMesh) {
        (bucket.haloPlaces.array as Float32Array).set((places as Float32Array).subarray(at * 16, at * 16 + 16), at * 16);
        (bucket.haloShow.array as Float32Array)[at] = halo;
      }
      if (b.hero) places.fill(0, at * 16, at * 16 + 16); // (a hero's body is the page's: here only its shells)
      else counts[use - 1]++;
    }
    for (const slab of slabs) {
      for (const bucket of slab.buckets) {
        const used = bucket.count > 0;
        for (const mesh of bucket.meshes) {
          mesh.count = bucket.count;
          mesh.visible = used && !HIDE.has(mesh.name) && !HIDE.has(mesh.name + mesh.userData.level);
        }
        if (bucket.coatMesh) {
          bucket.coatMesh.count = bucket.count * L;
          bucket.coatMesh.visible = used && !HIDE.has('coat');
        }
        if (bucket.haloMesh) {
          bucket.haloMesh.count = bucket.count;
          bucket.haloMesh.visible = used && !HIDE.has('halo');
        }
        if (used) {
          bucket.places.needsUpdate = true;
          bucket.morphs.needsUpdate = true;
          bucket.coatPlaces.needsUpdate = true;
          bucket.coatMorphs.needsUpdate = true;
          bucket.haloPlaces.needsUpdate = true;
          bucket.haloShow.needsUpdate = true;
        }
      }
    }
  }
  // The ball turns (the page turns the group): the bees live in its frame, so the camera is brought into it
  const camLocal = new THREE.Vector3(), toLocal = new THREE.Matrix4();
  function localCamera() {
    if (!view.camera) return;
    group.updateMatrixWorld();
    toLocal.copy(group.matrixWorld).invert();
    camLocal.copy(view.camera.position).applyMatrix4(toLocal);
  }
  function step(dt: number) {
    localCamera();
    simulate(dt);
    mark = performance.now();
    dispatch();
    lap('dispatch');
  }
  /** ?perf: n steps (the pose on or off), ms a step in each part */
  function profile(n: number, withPose: boolean) {
    for (const k in timing) delete timing[k];
    for (let i = 0; i < n; i++) {
      localCamera();
      simulate(1 / 60, withPose);
      mark = performance.now();
      dispatch();
      lap('dispatch');
    }
    const out: Record<string, number> = {};
    for (const k in timing) out[k] = timing[k] / n;
    return out;
  }

  // The ball: a cell at every vertex of an icosphere (each with six neighbours, but twelve), the hexagon turned so that
  // a flat faces its first neighbour: all but a dozen sit true to the others. Its mouth is the surface the bees walk on.
  // A ball with another inside it has no floors: its cells are tubes, and the inner shows through.
  {
    const w = BEE_LENGTH / CELLS_PER_BEE;
    type Lattice = { spots: THREE.Vector3[]; neighbours: Set<number>[]; radius: number; open: boolean };
    const lattices: Lattice[] = [];
    for (let k = 0; k < LAYERS; k++) {
      const radius = radiusOf(k);
      const ico = new THREE.IcosahedronGeometry(radius, Math.max(2, Math.round((1.0515 * radius) / w) - 1));
      const at3 = ico.getAttribute('position');
      const ids = new Map<string, number>(), spots: THREE.Vector3[] = [], neighbours: Set<number>[] = [];
      const idOf = (i: number) => {
        const key = `${Math.round(at3.getX(i) * 1e3)},${Math.round(at3.getY(i) * 1e3)},${Math.round(at3.getZ(i) * 1e3)}`;
        if (!ids.has(key)) {
          ids.set(key, spots.length);
          spots.push(new THREE.Vector3(at3.getX(i), at3.getY(i), at3.getZ(i)));
          neighbours.push(new Set());
        }
        return ids.get(key)!;
      };
      for (let f = 0; f < at3.count; f += 3) {
        const tri = [idOf(f), idOf(f + 1), idOf(f + 2)];
        for (let j = 0; j < 3; j++) neighbours[tri[j]].add(tri[(j + 1) % 3]).add(tri[(j + 2) % 3]);
      }
      lattices.push({ spots, neighbours, radius, open: k < LAYERS - 1 });
    }
    const { cellsMesh, state, seeds, fill } = cellsOf(w, lattices.reduce((sum, l) => sum + l.spots.length, 0));
    const bx = new THREE.Vector3(), by = new THREE.Vector3(), bz = new THREE.Vector3(), cell = new THREE.Matrix4();
    let at = 0;
    for (const { spots, neighbours, radius, open } of lattices) {
      spots.forEach((v, j) => {
        bz.copy(v).normalize();
        // The cell is as wide as the distance to its neighbours (the icosphere's are not all one), and turned to the
        // mean of where they lie (folded to sixths of a turn), so that its flats meet theirs and nothing is between.
        let near = 0, spacing = 0, turn = 0, first = -1;
        const t1 = new THREE.Vector3(), t2 = new THREE.Vector3();
        for (const o of neighbours[j]) {
          bx.subVectors(spots[o], v);
          spacing += bx.length();
          near++;
          bx.addScaledVector(bz, -bx.dot(bz)).normalize();
          if (first < 0) {
            first = o;
            t1.copy(bx);
            t2.crossVectors(bz, t1);
          }
          const a = Math.atan2(bx.dot(t2), bx.dot(t1)), sixth = Math.PI / 3;
          turn += ((((a + sixth / 2) % sixth) + sixth) % sixth) - sixth / 2;
        }
        turn /= near;
        bx.copy(t1).multiplyScalar(Math.cos(turn)).addScaledVector(t2, Math.sin(turn));
        by.crossVectors(bz, bx);
        const grow = (spacing / near / w) * 1.04; // (a little over, so that the rims overlap and no crack is left)
        cell.makeBasis(bx.multiplyScalar(grow), by.multiplyScalar(grow), bz);
        cell.setPosition(bz.x * (radius - 0.02), bz.y * (radius - 0.02), bz.z * (radius - 0.02));
        const pick = rand();
        const full = open && pick < 0.3; // (on a ball with another inside it, most cells are tubes, but some are filled: honey, and a few capped)
        fill[at] = full ? (pick < 0.24 ? 0.12 + 0.35 * rand() : 0.05) : pick < 0.46 ? 1 : pick < 0.82 ? 0.2 + 0.55 * rand() : 0.05;
        state[at] = full ? (pick < 0.24 ? 1 : 2) : open ? 3 : pick < 0.46 ? 0 : pick < 0.82 ? 1 : 2; // (3: no floor)
        seeds[at] = rand();
        cellsMesh.setMatrixAt(at++, cell);
      });
    }
    cellsMesh.visible = !HIDE.has('cells');
    group.add(cellsMesh);
  }

  // a quarter of them are up from the start
  if (AWAY > 0) flyers.forEach((b, i) => i % Math.max(1, Math.round(flyers.length / Math.max(1, Math.round(AWAY * count)))) === 0 && airborne < Math.round(AWAY * count) && launch(b, false));

  // let them find room before anyone looks
  const warm = Number(new URLSearchParams(location.search).get('warm')) || 120; // (?warm=N: steps; 400 once, but by 60 none is in another on the ground)
  for (let i = 0; i < warm; i++) simulate(1 / 30, i === warm - 1); // (only the last step is posed: a pose writes, never reads)
  dispatch();
  return {
    group, step, profile, refresh: () => (localCamera(), dispatch()), view, counts, setGeometry, count, away: () => airborne, lofi: (i) => bees[i].layer > 0 || bees[i].mode > 0 || (view.hideAir && bees[i].air > 0), layers: LAYERS, radius: R,
    where: (i, out) => out.copy(bees[i].wp),
    row: (i) => slabs[bees[i].layer].weights.subarray(bees[i].slot * row, (bees[i].slot + 1) * row),
    matrix: (i, out) => out.multiplyMatrices(group.matrixWorld, bees[i].local),
    hide: (i, on) => (bees[i].hero = on),
    coat: (i, show) => (bees[i].coat = show),
    lift(i) {
      const b = bees[i];
      if (!b.air && !b.mode && b.layer === 0) launch(b, true);
    },
    recall(i) {
      const b = bees[i];
      if (b.air === 1) b.away = -1;
    },
    hold(i) {
      for (const b of bees) b.held = false;
      if (i >= 0) bees[i].held = true;
    },
    overlaps,
    fillHole,
    raw: (i) => bees[i], // (dev: a bee's whole record)
    info: (i) => ({ lv: bees[i].lv, layer: bees[i].layer, hero: bees[i].hero, air: bees[i].air, mode: bees[i].mode, leave: bees[i].leave, mP: bees[i].mP, f: bees[i].f, size: bees[i].size }),
  };
}
