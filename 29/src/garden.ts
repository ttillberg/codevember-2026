// The water garden at Giverny as Monet set it up on the canvas in 1899 (The Japanese Footbridge, NGA):
// a blockout that is never drawn, only painted. Every surface is scattered with strokes, each with a
// place, a direction along the form, two colours and a layer.
//
// Metres. x right, y up, z toward the painter. Water at y = 0, the bridge crosses at z = 0.
// Measured off the canvas: rail 0.92 m over the deck, posts 1.45 m apart, the arch drops 0.41 m in 3 m,
// far edge of the water 1 m behind the bridge, the nearest water 3.3 m from the eye.

import { BAKED } from './baked';
import { KIND } from './kinds';

export type RGB = [number, number, number];
type V3 = [number, number, number];

/** Where he stood and how he framed it. The canvas is 101.6 × 81.3 cm. */
export const VANTAGE = {
  eye: [0, 1.5, 10] as V3,
  pitch: -10.5, // degrees
  fov: 27.4, // vertical, degrees
  aspect: 1920 / 1548,
};

export interface Strokes {
  count: number;
  pos: Float32Array;
  tan: Float32Array;
  col: Float32Array;
  col2: Float32Array;
  /** length, width, and the year of the place (0 = 1899 … 1 = 1922) */
  size: Float32Array;
  params: Float32Array;
  /** the way the ends of a stroke turn, its length how far: 0 a straight mark */
  bend: Float32Array;
  /** which thing a stroke belongs to (the water, the bridge, the willow, a bush): strokes of one thing are worked into each other (smudge.ts) */
  group: Float32Array;
  /** the kind of thing it is, tuned on its own (kinds.ts) */
  kind: Float32Array;
  /** the kind of each group (below 4096): for the smudge pass, which knows a pixel only by its group */
  groupKind: Uint8Array;
}

export const GROUND = 0, COLOUR = 1, DETAIL = 2, LIGHT = 3;
/** The things the garden is made of, whose strokes are worked into each other; every mass (a tree, a bush, a yew) is one of its own, from 100 on. */
export const GROUP = { trees: 1, banks: 2, water: 3, bridge: 4, willow: 5, way: 6, arches: 7, beds: 10, house: 13, sky: 14, flowers: 15, pads: 17 };
let nextMass = 100;
/** The kind of a group's strokes, where nothing says otherwise (kinds.ts). */
const kindOfGroup = (g: number) => g >= 100 ? KIND.bushes : ({ 1: KIND.leafWall, 2: KIND.banks, 3: KIND.water, 4: KIND.bridge, 5: KIND.willow, 6: KIND.way, 7: KIND.arches, 10: KIND.beds, 13: KIND.house, 14: KIND.sky, 15: KIND.flowers, 17: KIND.pads } as Record<number, number>)[g] ?? KIND.way;
/**
 * `flat` for a stroke lying on the water that was drawn out toward his eye, as far as the water is
 * foreshortened from where he stood (so that on his canvas it is a short upright dab): the shader lays it
 * again for yours, wherever you are (stroke.vert.glsl). 1 is a stroke that lies flat and is not.
 */
const SEEN_FROM_HIM = 2;
/** The same, and what the water holds. */
const REFLECTION = 3;

// ---- small tools

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash2(x: number, y: number) {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return s - Math.floor(s);
}
function noise(x: number, y: number) {
  const ix = Math.floor(x), iy = Math.floor(y);
  let fx = x - ix, fy = y - iy;
  fx = fx * fx * (3 - 2 * fx);
  fy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy), b = hash2(ix + 1, iy), c = hash2(ix, iy + 1), d = hash2(ix + 1, iy + 1);
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
}
const fbm = (x: number, y: number) => noise(x, y) * 0.6 + noise(x * 2.3 + 5, y * 2.3 + 9) * 0.4;
const mix = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const mul = (a: RGB, k: number): RGB => [a[0] * k, a[1] * k, a[2] * k];
const ss = (x: number, a: number, b: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// ---- the plan, and the years
//
// He stood on the pond side of the bridge. The bridge is at the western end of the pond (FAMSF, Christie's),
// so he faced west, and north is on the right: x is north, z is east. (No source read says which way the
// 1899 canvases look; this is read off the plan.)
//
// The way home, from OpenStreetMap, in metres from the north end of the bridge along the line of the
// Grande Allée: the fence of the water garden 7.6, the road and the old railway 12.9, the wall of the
// Clos Normand 17.3, the allée from its gate at 20.3 to 76.9, the front of the house at 89. That line
// meets the bridge at its north end and runs on 21° east of it: the bridge is not quite on the axis.
// He stood west of the bridge, at the end of the water on that side, looking east over it (the plan of the
// garden has the path come round there): the plan is laid with its east away from him, beyond the bridge, and
// its north on his left, so the axis leaves from the left foot of the bridge.
const TURN = (21.2 * Math.PI) / 180;
const DX = -Math.cos(TURN), DZ = -Math.sin(TURN);
/** The pillar of roses on the canvas of the house, at the top of the way (t, l): placed from where he stood. */
const PILLAR = [83.1, 1.4]; // (to the side of the way, so that walking up it you pass it)
const AXIS = { x: -4.2, z: 0, fence: 7.6, rails: [9.8, 11.2], road: [13.2, 17.0], wall: 17.3, allee: [20.3, 76.9], house: 89, front: [-14.3, 25.8] };
/** metres along the axis from the north foot of the bridge, and to the east of it */
const along = (x: number, z: number) => (x - AXIS.x) * DX + (z - AXIS.z) * DZ;
const aside = (x: number, z: number) => -(x - AXIS.x) * DZ + (z - AXIS.z) * DX;
const at = (t: number, l: number, y = 0): V3 => [AXIS.x + t * DX - l * DZ, y, AXIS.z + t * DZ + l * DX];

const Y = (year: number) => (year - 1899) / 23;
// The years are those of the canvases of each place (RESEARCH.md, "The walk").
/** Round the pond: his bank 1899 (the bridge canvases), the water 1903–08 (the Nymphéas shown in 1909), the bridge 1908. */
const pondYear = (z: number) => Y(1909) * (1 - ss(z, -2, 6.5));
/**
 * Along the axis: the willows at 4 m 1918–19 (Weeping Willow), the allée 1920–22 (Path under the Rose
 * Arches), the house 1922 (The Artist's House Seen from the Rose Garden, 1922–24: the scale ends at 1922).
 * Nothing was painted between the pond and the willows, so ten years go by in four metres.
 */
const STATIONS: [number, number][] = [[0, 1908], [4.4, 1918.5], [17.3, 1920], [76.9, 1921.8], [89, 1922]];
function axisYear(t: number) {
  if (t <= 0) return Y(STATIONS[0][1]);
  for (let i = 1; i < STATIONS.length; i++) {
    const [t0, y0] = STATIONS[i - 1], [t1, y1] = STATIONS[i];
    if (t < t1) return Y(y0 + ((y1 - y0) * (t - t0)) / (t1 - t0));
  }
  return 1;
}
/** The year of the place you stand in, 0 = 1899 … 1 = 1922. */
export function yearOfPlace(x: number, z: number) {
  const t = along(x, z), l = Math.abs(aside(x, z));
  const out = t > 6 ? 1 : ss(t, 0.5, 5) * (1 - ss(l, 2, 5)); // leaving the pond through the trees
  const here = pondYear(z) + (axisYear(t) - pondYear(z)) * out;
  return here + (EAST_YEAR - here) * eastOf(x, z); // (and round the east of it, the Nymphéas)
}
/**
 * How far from the pond you are, for its sound: 0 round it and on the bridge, going up through the willows and
 * over the road, 1 from the Clos Normand on, among the flowers (music.ts: the wind and the water fade, the bees
 * come).
 */
export function fromPond(x: number, z: number) {
  const t = along(x, z), l = Math.abs(aside(x, z));
  return ss(t, 3, 17) * (t > 6 ? 1 : 1 - ss(l, 2, 5));
}
/**
 * Where you are on the timeline (0 = 1899 … 1 = 1922), or null round the pond, where it is the year of the
 * place. Its stations are canvases, not years: over the bridge you go from the water lilies to the weeping
 * willow, at its far foot you are at the willow, and at the first arch at the rose arches, until the top of
 * the allée, where the house comes.
 */
export function lineOf(x: number, z: number): number | null {
  if (onDeck(x, z)) return Y(1905.5 + (1918.5 - 1905.5) * ss(-x, -BRIDGE.half * 0.8, BRIDGE.half * 0.6));
  const t = along(x, z), l = Math.abs(aside(x, z));
  const out = t > 6 ? 1 : ss(t, 0.5, 5) * (1 - ss(l, 2, 5));
  if (out < 0.4 && !(t > -0.5 && l < 3)) return null; // round the pond (and not at the bridge's far foot)
  const [G0, G1] = AXIS.allee;
  if (t < G1 - 3) return Y(1918.5 + (1921 - 1918.5) * ss(t, 6, G0 + 2));
  return Y(1921 + ss(t, G1 - 3, 78.6));
}
/**
 * How far either side of the middle of the bridge you may be at x: between its rails, and at each end, where
 * it comes down onto the bank, wider, so that it can be stepped onto from beside it and not only head on.
 */
const deckHalf = (x: number) => 0.38 + Math.min(0.75, Math.max(0, Math.abs(x) - (BRIDGE.half - 0.6))) * 1.1;
/** On the deck of the bridge, between its rails: you get on and off it only at its ends (and its ends are wide). */
const onDeck = (x: number, z: number) => Math.abs(x) < BRIDGE.half + 0.15 && Math.abs(z) < deckHalf(x);
/**
 * Beside an end of the bridge and walking in: the z that puts you on it, drawn in toward the middle as it
 * narrows (the bank beside its ends is land, and you would walk on past it to the water). Elsewhere, z.
 */
export function ontoDeck(x: number, z: number) {
  const end = Math.abs(x) < BRIDGE.half + 0.15 && Math.abs(x) > BRIDGE.half - 0.6 && Math.abs(z) < 1.4;
  const onIt = Math.abs(x) < BRIDGE.half + 0.15 && Math.abs(z) < 1.4 && onDeck(x, Math.sign(z) * Math.min(Math.abs(z), deckHalf(x)));
  return end || onIt ? Math.sign(z) * Math.min(Math.abs(z), deckHalf(x) - 1e-3) : z;
}
/** How high the ground is under you: the deck over its arch, else the level of the banks. */
export function groundAt(x: number, z: number) {
  return onDeck(x, z) ? Math.max(0, deckTop(Math.max(-BRIDGE.half, Math.min(BRIDGE.half, x)))) : 0;
}
/**
 * Where you can walk: anywhere on the ground of the two gardens, through the beds and the trees, but not on the
 * water of the east, through the rails of the bridge, into the house and the buildings of the Clos, or off the
 * edge of the ground. (Held to the paths it was a maze: past the bridge you were stuck, short of the path.) His
 * water you walk on, as you come in through the canvas: out over it to the bridge.
 */
export function walkable(x: number, z: number) {
  if (onDeck(x, z)) return true;
  if (Math.abs(z) < 0.7 && Math.abs(x) < BRIDGE.half + 0.15) return false; // its rails, and the water under it
  if (onEastWater(x, z)) return false;
  const t = along(x, z), l = aside(x, z);
  if (t < AXIS.fence + 0.3) {
    // the water garden: its ground, a little in from its edge (and the far end of the path round the water,
    // which goes on out past it)
    const [x0, x1, z0, z1] = GARDEN_BOUNDS;
    return (Math.abs(l) < 74 || toLoop(x, z) < 1.5) && x > x0 + 3 && x < x1 - 3 && z > z0 + 3 && z < z1 - 3;
  }
  // the Clos Normand: up to the trees behind the house, not into the house or the barn, the studio, the glass
  if (t > 106 || l < -74 || l > 67) return false;
  if (t > AXIS.house - 1.6 && l > AXIS.front[0] - 0.5 && l < AXIS.front[1] + 0.5) return false;
  for (const r of CLOS.houses) if (inRect(t, l, r, 0.4)) return false;
  for (const r of CLOS.glass) if (inRect(t, l, r, 0.4)) return false;
  return Math.hypot(t - PILLAR[0], l - PILLAR[1]) > 0.7; // the pillar of roses at the top of the way
}
/** Where the way was, round the pond, over the bridge and on up to the house: the trees stand off it. */
function onTheWay(x: number, z: number) {
  if (onDeck(x, z)) return true;
  if (Math.abs(z) < 0.7 && Math.abs(x) < BRIDGE.half + 0.15) return false; // its rails, and the water under it
  if (x > -9.8 && x < 7 && z > -1.5 && z < 9.6) {
    // (round the pond, inside the trees: on the left out past the corner of the water, which widens toward him)
    // the far bank, behind the bridge: only where the way to the house leaves it, at its north (left) foot
    if (z < -0.7) return along(x, z) > -0.5 && Math.abs(aside(x, z)) < 1.6;
    // the water, all of it, and the land of the left bank; not the land of the right one
    if (x > bankX(1, z) + 0.4 && z < WATER.z1 + 0.3) return false;
    return true;
  }
  // the path round the west end of the water, behind where he stood
  if (toWest(x, z) < 1.1) return true;
  // the land round the end of his pond, left of it and behind him: anywhere
  if (between(x, z)) return true;
  // round the east of the pond, beyond the bridge: the path, not the banks
  if (z < -1.5 || eastOf(x, z) > 0) {
    if (toLoop(x, z) < 1.1 && !onEastWater(x, z) && Math.hypot(x, z - 4) > 10.5) return true; // (not its way over the bridge)
    if (eastOf(x, z) > 0.5) return false;
  }
  const t = along(x, z), l = aside(x, z);
  if (t > AXIS.wall + 0.5 && closWalk(t, l)) return true; // the paths and the lawns of the Clos Normand
  if (t < -0.5 || t > AXIS.house - 1.6) return false;
  if (Math.abs(t - AXIS.fence) < 0.6 || Math.abs(t - AXIS.wall) < 0.6) return Math.abs(l) < 1.1; // the two gates
  if (t < AXIS.fence) return Math.abs(l) < 1.6;
  if (t < AXIS.wall) return Math.abs(l) < 12;
  if (t < AXIS.allee[1]) return Math.abs(l) < 5.4;
  if (Math.hypot(t - PILLAR[0], l - PILLAR[1]) < 0.7) return false; // the pillar of roses at the top of the way
  return l > -12 && l < 13;
}

// ---- the palette of 1899, read off the canvas up close

const P = {
  // what lies under everything: he started on a warm dark, and it shows between the greens
  umber: [0.34, 0.25, 0.16] as RGB,
  maroon: [0.38, 0.22, 0.17] as RGB,
  darkViolet: [0.25, 0.21, 0.31] as RGB,
  deepGreen: [0.16, 0.24, 0.14] as RGB,
  // the bridge
  bridge: [0.41, 0.6, 0.54] as RGB,
  bridgeLight: [0.57, 0.73, 0.68] as RGB,
  bridgeShade: [0.25, 0.44, 0.44] as RGB,
  bridgeLilac: [0.52, 0.56, 0.7] as RGB,
  bridgeUnder: [0.38, 0.2, 0.18] as RGB,
  // leaves and grass
  leafDark: [0.2, 0.26, 0.13] as RGB,
  leafMid: [0.33, 0.4, 0.19] as RGB,
  leafLight: [0.49, 0.54, 0.27] as RGB,
  sap: [0.43, 0.5, 0.21] as RGB,
  emerald: [0.29, 0.48, 0.3] as RGB,
  yellowGreen: [0.56, 0.61, 0.29] as RGB,
  teal: [0.3, 0.57, 0.5] as RGB,
  blueGrey: [0.36, 0.45, 0.6] as RGB,
  lemon: [0.88, 0.83, 0.3] as RGB,
  russet: [0.42, 0.28, 0.15] as RGB,
  olive: [0.41, 0.41, 0.2] as RGB,
  grassBright: [0.59, 0.66, 0.34] as RGB,
  grassMid: [0.4, 0.5, 0.24] as RGB,
  grassDark: [0.21, 0.3, 0.15] as RGB,
  straw: [0.62, 0.6, 0.34] as RGB,
  // water
  waterDark: [0.22, 0.31, 0.18] as RGB,
  waterMid: [0.34, 0.45, 0.25] as RGB,
  waterLight: [0.5, 0.58, 0.33] as RGB,
  waterTeal: [0.32, 0.47, 0.4] as RGB,
  waterBrown: [0.36, 0.24, 0.16] as RGB,
  waterYellow: [0.7, 0.68, 0.3] as RGB,
  waterBlue: [0.38, 0.45, 0.58] as RGB,
  violet: [0.53, 0.47, 0.64] as RGB,
  // pads and flowers
  mint: [0.68, 0.78, 0.7] as RGB,
  padPale: [0.67, 0.74, 0.64] as RGB,
  padLilac: [0.75, 0.7, 0.81] as RGB,
  padTeal: [0.53, 0.67, 0.64] as RGB,
  padGreen: [0.42, 0.57, 0.4] as RGB,
  padWhite: [0.83, 0.85, 0.8] as RGB,
  white: [0.98, 0.96, 0.92] as RGB,
  cream: [0.97, 0.92, 0.8] as RGB,
  pink: [0.93, 0.68, 0.72] as RGB,
  rose: [0.8, 0.34, 0.42] as RGB,
  crimson: [0.7, 0.13, 0.25] as RGB,
  magenta: [0.58, 0.22, 0.45] as RGB,
  yellow: [0.95, 0.9, 0.5] as RGB,
  iris: [0.93, 0.78, 0.2] as RGB,
  sky: [0.72, 0.8, 0.86] as RGB,
  cloud: [0.9, 0.9, 0.86] as RGB,
};

/** One of a few colours, by a number 0…1: `pick(k, [a, 0.4], [b, 0.7], [c, 1])`. */
function pick(k: number, ...steps: [RGB, number][]): RGB {
  for (const [c, upTo] of steps) if (k < upTo) return c;
  return steps[steps.length - 1][0];
}
/** The warm dark under a place. */
const under = (k: number) => pick(k, [P.deepGreen, 0.35], [P.umber, 0.6], [P.maroon, 0.8], [P.darkViolet, 1]);

// ---- the brush

class Brush {
  n = 0;
  cap = 1 << 19;
  pos = new Float32Array(this.cap * 3);
  tan = new Float32Array(this.cap * 3);
  col = new Float32Array(this.cap * 3);
  col2 = new Float32Array(this.cap * 3);
  size = new Float32Array(this.cap * 3);
  params = new Float32Array(this.cap * 4);
  bend = new Float32Array(this.cap * 3);
  grp = new Float32Array(this.cap);
  knd = new Float32Array(this.cap);
  groupKind = new Uint8Array(4096);
  /** The groups a kind has taken (the smudge pass knows a pixel by its group alone, so a group is one kind):
   * a kind laid into a group another kind has, the east's water in his, gets one of its own (split). */
  private taken = new Uint8Array(4096);
  private splits = new Map<number, number>();
  private nextSplit = 2047; // down from the top of what a half float holds exactly, the masses come up from 100
  /** The thing the strokes laid now belong to (GROUP, or a mass of its own). */
  group = 0;
  /** The kind of thing they are (kinds.ts), or −1: the kind of their group. */
  kind = -1;
  /** How much the strokes laid now curl, by where they are: their ends turn a random way across them. */
  curl: ((p: V3) => number) | null = null;
  /** The next stroke only: the way its ends turn, its length how far (1: the ends a fifth of its length aside). */
  curlTo: V3 | null = null;
  /** How much the size of a stroke may stray, 0…1: the leaves all the way, the bridge hardly. */
  vary = 1;
  /** A larger brush: every stroke this much longer and wider. */
  gain = 1;
  /** What the canvas of the place says about a stroke laid here (its colours, which way, how long), or null. */
  fromCanvas: ((p: V3) => CanvasMark | null) | null = null;
  /** How likely a stroke laid here is a dab instead (0…1): put on with the tip, round and thick, no drag. */
  dabbing: ((p: V3) => number) | null = null;
  /** The year of the place a stroke is laid in. */
  year: (p: V3) => number = (p) => pondYear(p[2]);
  /** Where nothing is laid: the same strokes are drawn from the same numbers, and left out. */
  hole: ((p: V3) => boolean) | null = null;
  rand: () => number;
  constructor(seed: number) {
    this.rand = rng(seed);
  }
  private grow() {
    this.cap *= 2;
    const more = (a: Float32Array, k: number) => {
      const b = new Float32Array(this.cap * k);
      b.set(a);
      return b;
    };
    this.pos = more(this.pos, 3);
    this.tan = more(this.tan, 3);
    this.col = more(this.col, 3);
    this.col2 = more(this.col2, 3);
    this.size = more(this.size, 3);
    this.params = more(this.params, 4);
    this.bend = more(this.bend, 3);
    this.grp = more(this.grp, 1);
    this.knd = more(this.knd, 1);
  }
  /** One stroke. len and wid are metres at 10 m from the vantage point: the shader scales them to the canvas. */

  /** The group the strokes laid now go in, for their kind: theirs, or one split off it for a second kind. */
  private groupOf(kind: number) {
    let g = this.group;
    if (g <= 0 || g >= 4096) return g;
    if (this.taken[g] && this.groupKind[g] !== kind) {
      const key = g * 64 + kind;
      if (!this.splits.has(key)) this.splits.set(key, this.nextSplit--);
      g = this.splits.get(key)!;
    }
    this.taken[g] = 1;
    this.groupKind[g] = kind;
    return g;
  }
  dab(p: V3, t: V3, c: RGB, c2: RGB, len: number, wid: number, layer: number, flat = 0, sway = 0) {
    // the canvas of the place: its colour there, and the way and the length of its marks there
    const m = layer !== GROUND && this.fromCanvas ? this.fromCanvas(p) : null;
    if (m) {
      const k = this.rand();
      const own = mix(m.col, m.col2, k * k * 0.6);
      c = mix(c, own, m.k);
      c2 = mix(c2, mix(m.col2, m.col, k * 0.4), m.k);
      const tl = Math.hypot(t[0], t[1], t[2]) || 1;
      const s = (t[0] * m.dir[0] + t[1] * m.dir[1] + t[2] * m.dir[2]) / tl < 0 ? -1 : 1;
      const w = 0.9 * m.coh * m.k;
      t = [t[0] / tl * (1 - w) + m.dir[0] * s * w, t[1] / tl * (1 - w) + m.dir[1] * s * w, t[2] / tl * (1 - w) + m.dir[2] * s * w];
      len *= 1 + (0.7 + 0.9 * m.coh - 1) * m.k;
    }
    if (this.n === this.cap) this.grow();
    const i = this.n++;
    // (written one by one: a set() from a small array is slow, and this runs a million times)
    const i3 = i * 3;
    this.pos[i3] = p[0]; this.pos[i3 + 1] = p[1]; this.pos[i3 + 2] = p[2];
    this.tan[i3] = t[0]; this.tan[i3 + 1] = t[1]; this.tan[i3 + 2] = t[2];
    this.col[i3] = c[0]; this.col[i3 + 1] = c[1]; this.col[i3 + 2] = c[2];
    this.col2[i3] = c2[0]; this.col2[i3 + 1] = c2[1]; this.col2[i3 + 2] = c2[2];
    // No two strokes the same size: most are small, a few are three times that. He changed brush and
    // changed how long he dragged it; a picture laid in one size of mark looks printed.
    const k = this.rand(), k2 = this.rand();
    const v = layer === GROUND ? 0.3 : this.vary;
    // a dab: as long as it is wide, near enough; the shader lays it round and thick (stroke.frag.glsl, impasto)
    const tip = this.dabbing !== null && layer !== GROUND && this.rand() < this.dabbing(p);
    if (tip) {
      const d = (len + wid * 2) * 0.5;
      len = d;
      wid = d * 0.8;
    }
    this.size[i * 3] = this.gain * len * (1 + v * (0.6 + 2.3 * k * k * k - 1));
    this.size[i * 3 + 1] = this.gain * wid * (1 + v * (0.65 + 1.7 * (0.5 * k + 0.5 * k2) ** 2.5 - 1));
    this.size[i * 3 + 2] = this.year(p);
    const i4 = i * 4;
    this.params[i4] = this.rand();
    this.params[i4 + 1] = layer;
    this.params[i4 + 2] = flat;
    this.params[i4 + 3] = tip ? -(Math.abs(sway) + 1e-4) : sway; // (a dab: the sway given negative)
    // Late, the mark is not a straight drag: the wrist turns as it goes. A curved stroke is a curve in
    // space; the shader shows as much of its bend as faces the eye.
    let bend: V3 = [0, 0, 0];
    if (tip) bend = [0, 0, 0];
    else if (this.curlTo) bend = this.curlTo;
    else if (this.curl && layer !== GROUND) {
      const a = this.curl(p);
      if (a > 0) {
        const tl = Math.hypot(t[0], t[1], t[2]) || 1, tn: V3 = [t[0] / tl, t[1] / tl, t[2] / tl];
        const u: V3 = [this.rand() - 0.5, this.rand() - 0.5, this.rand() - 0.5];
        const d = u[0] * tn[0] + u[1] * tn[1] + u[2] * tn[2];
        const w: V3 = [u[0] - d * tn[0], u[1] - d * tn[1], u[2] - d * tn[2]];
        const wl = Math.hypot(w[0], w[1], w[2]);
        if (wl > 1e-3) bend = [(w[0] / wl) * a, (w[1] / wl) * a, (w[2] / wl) * a];
      }
    }
    this.curlTo = null;
    this.bend[i3] = bend[0]; this.bend[i3 + 1] = bend[1]; this.bend[i3 + 2] = bend[2];
    const kind = this.kind >= 0 ? this.kind : kindOfGroup(this.group);
    const group = this.groupOf(kind);
    this.grp[i] = group;
    this.knd[i] = kind;
    if (this.hole?.(p)) this.n--;
  }
  done(): Strokes {
    const n = this.n;
    return { count: n, pos: this.pos.subarray(0, n * 3), tan: this.tan.subarray(0, n * 3), col: this.col.subarray(0, n * 3), col2: this.col2.subarray(0, n * 3), size: this.size.subarray(0, n * 3), params: this.params.subarray(0, n * 4), bend: this.bend.subarray(0, n * 3), group: this.grp.subarray(0, n), kind: this.knd.subarray(0, n), groupKind: this.groupKind };
  }
}

const dist = (p: V3) => {
  const x = p[0] - VANTAGE.eye[0], y = p[1] - VANTAGE.eye[1], z = p[2] - VANTAGE.eye[2];
  return Math.sqrt(x * x + y * y + z * z); // (not Math.hypot: it is slow, and this is called for every point tried)
};
/** How much smaller a thing 10 m away is drawn here: stroke counts per square metre follow it. */
const scaleAt = (p: V3) => Math.min(3, Math.max(0.25, dist(p) / 10));

// ---- the bridge

// (fitted to the photograph side by side, J: the deck 0.88 m over the water at the top of the arch and
// 10 cm thick, a dark line under it; the rails thin. Before, it stood 7 cm higher, twice as thick and as broad)
const BRIDGE = { half: 4.2, apexTop: 0.88, deck: 0.1, drop: 0.41 / 9, width: 1.0, rails: [0.92, 0.8, 0.45], posts: [-3.95, -2.5, -1.07, 0.38, 1.82, 3.27] };
const deckTop = (x: number) => BRIDGE.apexTop - BRIDGE.drop * x * x;
const deckSlope = (x: number) => -2 * BRIDGE.drop * x;

function bridge(b: Brush) {
  const r = b.rand;
  b.vary = 0.18; // carpentry: the rails keep their width
  const along = (x: number): V3 => {
    const s = deckSlope(x), n = Math.hypot(1, s);
    return [1 / n, s / n, 0];
  };
  for (const side of [-1, 1]) {
    const z = (side * BRIDGE.width) / 2;
    const dim = side < 0 ? 0.84 : 1; // the far railing sits back in the air
    const tone = (c: RGB) => mul(c, dim);
    // the rails: long drags of the body colour, a lilac-white one along the top, dark teal under
    BRIDGE.rails.forEach((h, i) => {
      const thick = i === 0 ? 0.04 : 0.032;
      for (let x = -BRIDGE.half; x < BRIDGE.half; x += 0.03) {
        const xx = x + (r() - 0.5) * 0.04;
        const y = deckTop(xx) + h;
        const t = along(xx);
        if (r() < 0.25) b.dab([xx, y, z], t, tone(P.bridgeShade), tone(P.bridgeShade), 0.3, thick * 0.8, GROUND);
        b.dab([xx, y + (r() - 0.5) * thick * 0.4, z], t, tone(mix(P.bridge, P.bridgeShade, r() * 0.5)), tone(r() < 0.14 ? P.bridgeLilac : P.bridgeLight), 0.22 + r() * 0.2, thick * 0.7, COLOUR);
        if (r() < 0.45) b.dab([xx, y + thick * 0.36, z], t, tone(r() < 0.15 ? P.bridgeLilac : P.bridgeLight), tone(P.bridgeLight), 0.16 + r() * 0.14, thick * 0.3, DETAIL);
        if (r() < 0.35) b.dab([xx, y - thick * 0.4, z], t, tone(P.bridgeShade), tone(P.darkViolet), 0.18, thick * 0.3, DETAIL);
      }
    });
    // the posts: light on the left, lilac on the right, dragged dry down their length
    for (const px of BRIDGE.posts) {
      const y0 = deckTop(px) - 0.05, y1 = deckTop(px) + BRIDGE.rails[0] + 0.07;
      for (let y = y0; y < y1; y += 0.014) {
        const k = r();
        const off = (k - 0.5) * 0.07;
        const c = off < -0.012 ? P.bridgeLight : off > 0.012 ? mix(P.bridge, P.bridgeLilac, 0.3) : P.bridge;
        b.dab([px + off, y, z], [0.04 * (r() - 0.5), 1, 0], tone(c), tone(r() < 0.12 ? P.bridgeLilac : P.bridgeLight), 0.16 + r() * 0.1, 0.04, COLOUR);
        if (r() < 0.2) b.dab([px, y, z], [0, 1, 0], tone(P.bridgeShade), tone(P.bridge), 0.2, 0.09, GROUND);
        if (r() < 0.06) b.dab([px - 0.03, y, z], [0, 1, 0], tone(P.padWhite), tone(P.bridgeLight), 0.1, 0.022, LIGHT);
      }
    }
    // the edge of the deck: teal body in long drags, light on top, the dark red line under it
    for (let x = -BRIDGE.half; x < BRIDGE.half; x += 0.018) {
      const xx = x + (r() - 0.5) * 0.03;
      const top = deckTop(xx);
      const t = along(xx);
      if (r() < 0.3) b.dab([xx, top - BRIDGE.deck * 0.5, z], t, tone(P.bridgeShade), tone(P.darkViolet), 0.34, BRIDGE.deck * 0.9, GROUND);
      b.dab([xx, top - BRIDGE.deck * (0.15 + r() * 0.7), z], t, tone(mix(P.bridgeShade, P.bridge, r())), tone(r() < 0.15 ? P.bridgeLilac : P.bridge), 0.24 + r() * 0.2, 0.045, COLOUR);
      if (r() < 0.4) b.dab([xx, top - 0.012, z], t, tone(P.bridgeLight), tone(P.bridgeLilac), 0.2, 0.026, DETAIL);
      if (r() < 0.45) b.dab([xx, top - BRIDGE.deck - 0.01, z], t, r() < 0.5 ? P.bridgeUnder : P.maroon, P.darkViolet, 0.22, 0.03, COLOUR);
    }
  }
  // the deck, seen only by whoever walks on it: planks laid across, the green worn down to the wood in the
  // middle where the feet go, dark in the joints. Laid a hand below the top of its edge: from his bank the eye
  // is 3° above the deck, and the far half of it would show over the near edge. Walking on it, no one sees
  // the six centimetres.
  for (let x = -BRIDGE.half; x < BRIDGE.half; x += 0.032) {
    const xx = x + (r() - 0.5) * 0.02;
    const top = deckTop(xx) - 0.065;
    if (r() < 0.35) b.dab([xx, top - 0.004, (r() - 0.5) * 0.8], [0.05 * (r() - 0.5), 0, 1], mix(P.bridgeShade, P.umber, 0.4), P.bridgeShade, 0.4, 0.1, GROUND, 1);
    for (let z = -0.45; z < 0.45; z += 0.085) {
      const zz = z + (r() - 0.5) * 0.04;
      const worn = (1 - ss(Math.abs(zz), 0.08, 0.38)) * r();
      const c = mix(mix(P.bridgeShade, P.bridge, r() * 0.6), mix(P.umber, P.straw, 0.25), worn * 0.7);
      b.dab([xx, top, zz], [0.06 * (r() - 0.5), 0, 1], c, r() < 0.15 ? P.bridgeLilac : mix(P.bridge, P.bridgeLight, 0.4), 0.15 + r() * 0.1, 0.034, COLOUR, 1);
    }
    if (r() < 0.25) b.dab([xx + 0.016, top + 0.001, (r() - 0.5) * 0.7], [0, 0, 1], P.darkViolet, P.bridgeUnder, 0.3, 0.01, DETAIL, 1);
  }
  // the underside, seen from below the arch: dark
  for (let i = 0; i < 2600; i++) {
    const x = (r() * 2 - 1) * BRIDGE.half, z = (r() - 0.5) * BRIDGE.width;
    b.dab([x, deckTop(x) - BRIDGE.deck + 0.01, z], [1, deckSlope(x), 0], mix(P.bridgeUnder, P.leafDark, r()), P.darkViolet, 0.3, 0.06, GROUND, 0);
  }
}

// ---- water

const WATER = { x0: -9, x1: 9, z0: -1.1, z1: 7.2 };
// The reeds that close the picture stand just inside the frame, which narrows toward the eye. The pond is
// narrow at this end: the banks come in from both sides to the feet of the bridge, and open out again
// toward where he stands. Left of the frame and right of it there is land, not more water.
const edge = (z: number) => 0.302 * (10 - z);
/** Where the water meets the bank on one side (−1 left, 1 right), at a distance z from the bridge. */
// (On both sides it opens out toward him, out of the picture, below the reeds: on the canvas the bottom
// corners are water. On the right wide; on the left less, so that there is a bank between the water and
// the trees to walk down to the foot of the bridge.)
const bankX = (side: number, z: number) => side * (edge(z) * (side < 0 ? 0.93 : 0.9) + (side < 0 ? Math.max(0, z - 4.8) * 1.6 : Math.max(0, z - 4.2) * 3.2));

// The pond is laid out on the canvas, not on a plan: he painted islands of pads that are round on the
// picture, so they are placed in the picture and then dropped onto the water along his line of sight.
const PITCH = (VANTAGE.pitch * Math.PI) / 180;
const TAN_V = Math.tan((VANTAGE.fov * Math.PI) / 360), TAN_H = TAN_V * VANTAGE.aspect;
/** A point of the canvas (u right, v down, 0…1) → where his line of sight meets the water. */
function onWater(u: number, v: number): V3 | null {
  const a = (2 * u - 1) * TAN_H, c = (1 - 2 * v) * TAN_V;
  const dy = Math.sin(PITCH) + c * Math.cos(PITCH), dz = -Math.cos(PITCH) + c * Math.sin(PITCH);
  if (dy > -1e-3) return null;
  const t = -VANTAGE.eye[1] / dy;
  const p: V3 = [VANTAGE.eye[0] + a * t, 0, VANTAGE.eye[2] + dz * t];
  if (p[0] < WATER.x0 || p[0] > WATER.x1 || p[2] < WATER.z0 || p[2] > WATER.z1) return null;
  // and not on the banks (out of the picture the water is laid wider than it is, then kept to them)
  return p[2] < WATER.z1 && (p[0] < bankX(-1, p[2]) - 0.1 || p[0] > bankX(1, p[2]) + 0.1) ? null : p;
}

// The canvas itself (its photograph, main.ts hands it over before the garden is painted): the water and
// the pads take their colour from it where they lie on it, and out past its edges from the nearest of it.
let canvas1899: { w: number; h: number; px: Uint8ClampedArray } | null = null;
export function useCanvas1899(image: { w: number; h: number; px: Uint8ClampedArray }) {
  canvas1899 = image;
}
/** The colour of the 1899 canvas at (u right, v down, 0…1), and how far to trust it (less off the canvas). */
// (laid a little richer than it is: fine marks of different hues side by side, worked into each other, come
// out greyer than any one of them, and the water read olive and grey against his. Measured side by side, J)
const RICHER = 1.2;
function painted(u: number, v: number): [RGB, number] | null {
  if (!canvas1899) return null;
  const { w, h, px } = canvas1899;
  const off = Math.max(0, -u, u - 1, -v, v - 1);
  const x = Math.min(w - 1, Math.max(0, Math.round(Math.min(0.985, Math.max(0.015, u)) * (w - 1))));
  const y = Math.min(h - 1, Math.max(0, Math.round(Math.min(0.975, Math.max(0.02, v)) * (h - 1))));
  const o = (y * w + x) * 4;
  const c: RGB = [px[o] / 255, px[o + 1] / 255, px[o + 2] / 255];
  const l = 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];
  const rich = c.map((x) => Math.min(1, Math.max(0, l + (x - l) * RICHER))) as RGB;
  return [rich, Math.max(0.3, 1 - off * 1.5) * (off > 0 ? 0.75 : 1)];
}

/** The rafts lie in bands down the canvas, with open water between: read off it. */
const RAFT_BANDS: [number, number][] = [[0.43, 0.022], [0.525, 0.03], [0.665, 0.045], [0.80, 0.05], [0.975, 0.05]]; // v, half height
/** How much raft there is at a point of the canvas, about 0…1: islands, wider than they are tall, thickest in the bands. */
function raft(u: number, v: number) {
  let band = 0;
  for (const [c, h] of RAFT_BANDS) band = Math.max(band, Math.exp(-(((v - c) / h) ** 2)));
  const size = 0.55 + v * 0.9; // islands are bigger toward the eye
  const island = fbm((u * 9) / size + 1.7, (v * 40) / size + 4.1) * 0.7 + noise((u * 26) / size, (v * 95) / size + 9) * 0.3;
  // the open water he left at the bottom, where the bank and the sky show
  const gap = Math.exp(-(((u - 0.47) / 0.16) ** 2) - ((v - 0.9) / 0.045) ** 2);
  return (island - 0.5) * 1.3 + band * 0.52 - 0.28 - gap * 0.5;
}

/**
 * The canvas, and as much again round it for when you are in (wide: the water spreads toward him, and at
 * his feet it reaches far out of the picture on either side): where water() lays the water from it.
 */
const LAID = { U0: -2.2, U1: 2.6, V0: 0.37, V1: 1.3 };
/** Where a point of the water is on his canvas (u right, v down; 0…1 on it): onWater the other way. */
function onCanvas(x: number, z: number): [number, number] {
  const dx = x - VANTAGE.eye[0], dy = -VANTAGE.eye[1], dz = z - VANTAGE.eye[2];
  const depth = dy * Math.sin(PITCH) - dz * Math.cos(PITCH);
  const a = dx / depth, c = (dy * Math.cos(PITCH) + dz * Math.sin(PITCH)) / depth;
  return [(a / TAN_H + 1) / 2, (1 - c / TAN_V) / 2];
}

function water(b: Brush) {
  const r = b.rand;
  b.vary = 1;
  const { U0, U1, V0, V1 } = LAID;
  const area = (U1 - U0) * (V1 - V0);

  // what the water holds: the trees behind, upside down, dragged toward the eye. A reflection is a thing
  // stretched in columns, so the colour is picked by column.
  for (let i = 0; i < area * 62000; i++) {
    const u = U0 + r() * (U1 - U0), v = V0 + r() * (V1 - V0);
    const p = onWater(u, v);
    if (!p) continue;
    const toEye: V3 = [VANTAGE.eye[0] - p[0], 0, VANTAGE.eye[2] - p[2]];
    const f = dist(p) / VANTAGE.eye[1]; // undo the foreshortening: on the canvas these are upright dabs
    const near = 0.7 + (v - 0.4) * 1.1; // nearer water, longer drags
    const column = fbm(u * 21 + 3, v * 2.2) * 0.7 + fbm(u * 5, v * 7 + 11) * 0.3;
    const kind = r();
    if (kind < 0.14) {
      b.dab(p, toEye, pick(fbm(u * 6 + 50, v * 6), [P.deepGreen, 0.4], [P.waterDark, 0.7], [P.umber, 0.88], [P.darkViolet, 1]), P.waterDark, 0.22 * f, 0.15, GROUND, REFLECTION, 0.01);
      continue;
    }
    let c = column < 0.42 ? mix(P.waterDark, P.waterMid, column / 0.42) : mix(P.waterMid, P.waterLight, Math.min(1, (column - 0.42) / 0.45));
    const seen = painted(u, v); // (the canvas there: on it all of it, with a little of the column's own light and dark)
    const own = 1 - (seen ? seen[1] : 0); // how much of the palette's water is left: none on the canvas, more off it
    if (seen) c = mix(c, mix(seen[0], c, Math.min(0.15, Math.max(0, 0.06 + (column - 0.5) * 0.15))), seen[1]);
    // under the far bank the water is the dark of the bank; in the middle of the pond it holds the light
    // (the canvas has both: these are for the water off it)
    c = mix(c, P.deepGreen, 0.55 * own * Math.exp(-(((v - 0.4) / 0.05) ** 2)));
    c = mix(c, P.waterYellow, 0.22 * own * Math.exp(-(((v - 0.62) / 0.12) ** 2)));
    // the brown of the near bank lying across the bottom of the picture, and the bit of sky under it
    const arc = Math.exp(-(((v - (0.985 - 0.13 * u)) / 0.022) ** 2)) * (u > 0.22 ? 1 : 0);
    const skyBit = Math.exp(-(((u - 0.5) / 0.1) ** 2) - ((v - 0.985) / 0.02) ** 2);
    if (kind < 0.84) {
      const tint = r();
      const tinted = 0.25 + 0.75 * own; // (on the canvas only a touch: its own colour is there already)
      if (tint < 0.12) c = mix(c, P.waterTeal, 0.6 * tinted);
      else if (tint < 0.2) c = mix(c, P.waterBrown, 0.6 * tinted);
      else if (tint < 0.26) c = mix(c, P.violet, 0.5 * tinted);
      if (r() < arc) c = mix(P.russet, P.umber, r());
      if (r() < skyBit) c = mix(P.waterBlue, P.violet, r() * 0.6);
      // (the second colour on the brush is half of what is seen of a mark: off the canvas the palette's, on it
      // the canvas's own, a touch warmer or cooler. Grey-teal there turned his greens to olive)
      b.dab(p, toEye, c, r() < 0.5 ? mix(c, P.waterYellow, 0.06 + 0.24 * own) : mix(c, P.waterTeal, 0.06 + 0.29 * own), (0.05 + r() * 0.05) * near * f, 0.05, COLOUR, REFLECTION, 0.012);
    } else {
      // the lights in the columns: thin bright drags, and a blue or a yellow now and then
      if (column < 0.5 && r() < 0.85) continue;
      const k = pick(r(), [P.yellowGreen, 0.4], [P.waterYellow, 0.6], [P.mint, 0.75], [P.waterBlue, 0.86], [P.emerald, 1]);
      b.dab(p, toEye, mix(k, P.waterLight, 0.4), P.waterLight, (0.035 + r() * 0.05) * near * f, 0.016, DETAIL, REFLECTION, 0.014);
    }
  }

  // the rafts. Each pad: a violet shadow on its near side, then two or three pale smears across, the
  // upper one lighter. Thick in the middle of an island, loose at its edge, dark water between.
  const smear = (u: number, v: number, c: RGB, c2: RGB, len: number, thick: number, layer: number, lift = 0.01) => {
    const p = onWater(u, v);
    if (!p) return;
    const f = dist(p) / VANTAGE.eye[1];
    p[1] = lift;
    b.dab(p, [1, 0, (r() - 0.5) * 0.08], c, c2, len, thick * f, layer, SEEN_FROM_HIM, 0.006);
  };
  b.group = GROUP.pads; // (worked into each other, not into the water: a pad keeps its edge)
  for (let i = 0; i < area * 34000; i++) {
    const u = U0 + r() * (U1 - U0), v = V0 + r() * (V1 - V0);
    const m = raft(u, v);
    // thick in an island, a few strays in the open water round it
    if (m < -0.16 || r() > (m < 0 ? 0.035 + (m + 0.16) * 0.5 : 0.22 + m * 3)) continue;
    const big = 0.6 + (v - 0.4) * 1.5; // pads are bigger toward the eye, as he painted them
    const tone = fbm(u * 3 + 20, v * 5 + 3) + (r() - 0.5) * 0.35 + (v - 0.62) * 0.5; // an island is of one colour, more or less; the far ones lilac
    let base = pick(tone, [P.padLilac, 0.34], [P.mint, 0.48], [P.padPale, 0.6], [P.padTeal, 0.72], [P.padGreen, 1]);
    // the pad's own colour where it lies on the canvas: mint, lilac, pink, pale blue-green, not a grey-white
    const seen = painted(u, v);
    if (seen) base = mix(base, seen[0], seen[1]);
    const len = (0.09 + r() * 0.1) * big;
    // (on the canvas fewer, and of the pad's own colour in part: a violet line under every pad hatched them grey)
    const shade = seen ? 0.4 : 0.6;
    if (r() < shade) smear(u + (r() - 0.5) * 0.004, v + 0.0055 * big, mix(r() < 0.65 ? P.violet : P.darkViolet, base, seen ? 0.35 : 0), P.waterDark, len * 0.9, 0.016 * big, COLOUR, 0.006);
    const smears = 2 + (r() < 0.4 ? 1 : 0);
    for (let k = 0; k < smears; k++) {
      const c = mix(base, r() < 0.3 ? P.padWhite : P.padGreen, r() * (seen ? 0.12 : 0.55));
      // (on the canvas its own pad, lighter on top: lilac and mint mixed in by half greyed them all)
      const on = seen ? seen[1] : 0;
      smear(u + (r() - 0.5) * 0.006 * big, v - (k / smears - 0.35) * 0.007 * big, k === smears - 1 ? mix(c, P.padWhite, 0.5 - 0.38 * on) : c, mix(base, r() < 0.5 ? P.padLilac : P.mint, 0.5 - 0.35 * on), len * (0.7 + r() * 0.5), 0.02 * big, DETAIL);
    }
  }

  b.vary = 0.5;
  b.group = GROUP.flowers; // (each in itself: not worked into the water)
  // flowers: thick white or pink laid on with the tip of the brush, crimson where the petals meet the
  // water, and what they throw on the water under them. In ones and twos, where the pads are thick.
  for (let i = 0; i < area * 420; i++) {
    const u = U0 + r() * (U1 - U0), v = V0 + r() * (V1 - V0);
    if (raft(u, v) < 0.04) continue;
    const p = onWater(u, v);
    if (!p) continue;
    const s = scaleAt(p), f = dist(p) / VANTAGE.eye[1];
    const big = (0.6 + (v - 0.4) * 1.9) * (0.8 + r() * 0.5);
    const yellowCorner = Math.exp(-(((u - 0.12) / 0.14) ** 2) - ((v - 0.66) / 0.07) ** 2);
    const k = r() < yellowCorner ? 0.9 : r() * (v < 0.56 ? 1 : 0.8) + (v < 0.56 ? 0.25 : 0);
    const c = pick(k, [P.white, 0.4], [P.cream, 0.55], [P.pink, 0.86], [P.yellow, 0.95], [P.rose, 1.3]);
    const head = 0.03 * s * big; // metres here
    if (r() < 0.8) b.dab([p[0] + (r() - 0.5) * head, 0.02, p[2] + 0.01], [1, (r() - 0.5) * 0.3, 0], k < 0.86 ? (r() < 0.5 ? P.crimson : P.magenta) : P.iris, P.rose, 0.05 * big, 0.016 * big, DETAIL);
    for (let d = 0; d < 6; d++) {
      const a = r() * 6.283, q = Math.sqrt(r()) * head;
      b.dab([p[0] + Math.cos(a) * q, 0.035 + head * 0.5 + Math.sin(a) * q * 0.6, p[2]], [Math.cos(a + 1.57), Math.sin(a + 1.57), 0], mix(c, P.white, d === 0 ? 0.6 : 0), mix(c, P.pink, 0.25), 0.03 * big, 0.026 * big, LIGHT);
    }
    if (r() < 0.6) b.dab([p[0], 0.004, p[2] + 0.014 * s * f * big], [1, 0, 0], mix(c, P.padLilac, 0.6), P.padLilac, 0.07 * big, 0.012 * big * f, DETAIL, SEEN_FROM_HIM);
  }
}

// ---- grasses, reeds, banks

/** A clump: blades fanning up and out from a point, each a short run of strokes along its curve. */
function clump(b: Brush, at: V3, height: number, spread: number, blades: number, lo: RGB, hi: RGB, lights = 0.3) {
  const r = b.rand;
  const s = scaleAt(at);
  for (let i = 0; i < blades; i++) {
    const out = r(); // 0 the middle of the tussock, 1 its rim
    const a = r() * 6.283, lean = (0.1 + out * 0.9) * spread;
    const dx = Math.cos(a) * lean, dz = Math.sin(a) * lean * 0.5;
    // tall in the middle, short and bent over at the rim: a tussock has a round top
    const h = height * (0.5 + 0.5 * (1 - out * out)) * (0.85 + r() * 0.3);
    const base: V3 = [at[0] + (r() - 0.5) * spread * 0.5, at[1], at[2] + (r() - 0.5) * spread * 0.4];
    const steps = Math.max(3, Math.round(h / (0.075 * s)));
    const own = r(); // each blade has its own green
    const tip = own < lights * 0.4 ? P.straw : own < lights ? P.yellowGreen : hi;
    for (let k = 0; k < steps; k++) {
      const u = (k + r() * 0.5) / steps;
      const p: V3 = [base[0] + dx * u * u, base[1] + h * u, base[2] + dz * u * u];
      const t: V3 = [2 * dx * u, h, 2 * dz * u];
      const c = mix(lo, tip, Math.min(1, u * 1.1 + (r() - 0.5) * 0.3));
      b.dab(p, t, c, r() < 0.3 ? P.emerald : mix(c, P.straw, 0.35), 0.11 + r() * 0.05, 0.02 + r() * 0.012, u > 0.55 ? DETAIL : COLOUR, 0, 0.012 * u);
    }
  }
  // the dark at its foot
  for (let i = 0; i < blades * 0.4; i++) {
    b.dab([at[0] + (r() - 0.5) * spread, at[1] + r() * height * 0.3, at[2] + (r() - 0.5) * spread * 0.4], [(r() - 0.5) * 0.4, 1, 0], mix(P.deepGreen, r() < 0.25 ? P.umber : P.leafDark, r()), P.leafDark, 0.16, 0.07, GROUND);
  }
}

function banks(b: Brush) {
  const r = b.rand;
  b.vary = 1;
  // the far bank: a low rise behind the bridge, grass all over it
  for (let i = 0; i < 70000; i++) {
    const x = (r() * 2 - 1) * 11, z = -1.1 - r() * 2.4;
    const y = Math.min(0.45, (-1.1 - z) * 0.25) + noise(x * 0.8, z) * 0.12;
    const p: V3 = [x, y, z];
    const s = scaleAt(p);
    if (r() > 0.55 / (s * s)) continue;
    const k = fbm(x * 0.7, z * 0.9 + 20);
    const kind = r();
    if (kind < 0.15) b.dab(p, [(r() - 0.5) * 0.5, 1, 0], under(fbm(x * 1.3 + 9, z * 2)), P.leafDark, 0.3, 0.16, GROUND, 0, 0.006);
    else if (kind < 0.7) {
      const c = k < 0.6 ? mix(P.grassDark, P.grassMid, k / 0.6) : mix(P.grassMid, P.grassBright, (k - 0.6) / 0.4);
      b.dab(p, [(r() - 0.5) * 0.7, 1, 0], c, r() < 0.3 ? P.emerald : P.leafLight, 0.1 + r() * 0.05, 0.03, COLOUR, 0, 0.006);
    } else if (k > 0.45) {
      b.dab(p, [(r() - 0.5) * 0.9, 1, 0], pick(r(), [P.yellowGreen, 0.5], [P.grassBright, 0.8], [P.straw, 0.93], [P.teal, 1]), P.grassBright, 0.07 + r() * 0.05, 0.018, DETAIL, 0, 0.008);
    }
  }
  // where the bank meets the water: a dark line, broken
  for (let x = -9; x < 9; x += 0.02) {
    if (r() < 0.6) b.dab([x, 0.02, -1.1 + (r() - 0.5) * 0.15], [1, (r() - 0.5) * 0.2, 0], under(r()), P.waterDark, 0.14, 0.03, COLOUR);
  }
  // tussocks along the far edge of the water, up to the deck: each a round head of its own green, dark
  // between them. The light ones are right of the middle, where the sun comes under the arch.
  for (let x = -9; x < 9; ) {
    const sunlit = (x > 0.2 && x < 2.0) || (x > 2.9 && x < 4.4);
    const tone = sunlit ? 1 : noise(x * 0.9 + 4, 2);
    const wide = 0.35 + r() * 0.4;
    const lo = tone > 0.75 ? P.grassMid : tone > 0.4 ? P.grassDark : P.deepGreen;
    const hi = tone > 0.75 ? P.grassBright : tone > 0.4 ? P.grassMid : P.leafMid;
    clump(b, [x, 0, -1.15 - r() * 0.7], (sunlit ? 0.72 : 0.5) + r() * 0.25, wide, Math.round(170 * wide * 2), lo, hi, sunlit ? 0.45 : 0.15);
    // low and dark between the heads
    clump(b, [x + wide * 0.9, 0, -1.6 - r() * 0.5], 0.35 + r() * 0.2, 0.3, 40, P.deepGreen, P.grassDark, 0.05);
    x += wide * (1.1 + r() * 0.8);
  }
  // the reeds that close the picture, on the near side of the bridge. On the left a dark mass from the
  // deck down to the second raft; on the right a browner one, shorter. Read off the canvas: they stand
  // just inside the frame, which narrows toward the eye.
  // what a mass of reeds throws on the water at its foot: its own dark, dragged toward the eye
  const reflect = (x: number, z: number, c: RGB) => {
    for (let k = 0; k < 70; k++) {
      const p: V3 = [x + (r() - 0.5) * 0.9, 0.003, z + r() * r() * 0.8];
      const f = dist(p) / VANTAGE.eye[1];
      b.dab(p, [VANTAGE.eye[0] - p[0], 0, VANTAGE.eye[2] - p[2]], mix(c, P.waterDark, r() * 0.6), P.waterMid, (0.05 + r() * 0.06) * f, 0.045, COLOUR, SEEN_FROM_HIM, 0.012);
    }
  };
  // The pond is narrow at this end: the banks come in from both sides to the feet of the bridge, and
  // open out again toward where he stands. The reeds grow along them. Left of the frame and right of
  // it there is land, not more water.
  for (const side of [-1, 1]) {
    // the reeds along the water's edge: on the left dark and tall, on the right browner and shorter
    for (let z = -1.0; z < 7.2; z += 0.3) {
      const x = bankX(side, z);
      if (Math.abs(x) > 9) break;
      const inPicture = side < 0 ? z > 3.4 && z < 5.0 : z > 2.5 && z < 4.2;
      // (the left ones come up to the deck's edge on the canvas, not over it: the deck is seen out to the frame)
      const tall = side < 0 ? 0.6 + r() * 0.15 : 0.5 + r() * 0.2;
      const brown = side > 0 && r() < 0.5;
      const lo = brown ? P.russet : P.deepGreen;
      const hi = brown ? P.olive : pick(r(), [P.leafMid, 0.45], [P.emerald, 0.7], [P.grassMid, 1]);
      reflect(x - side * 0.25, z, brown ? P.umber : P.deepGreen);
      // short by the feet of the bridge, so the deck is seen to come down onto the bank
      const byBridge = z < (side < 0 ? 3.4 : 2.5);
      clump(b, [x + side * r() * 0.3, 0, z + (r() - 0.5) * 0.2], inPicture ? tall : byBridge ? tall * 0.5 : tall * (0.8 + r() * 0.5), 0.45, inPicture ? 210 : 120, lo, hi, brown ? 0.3 : 0.12);
    }
    // and the land behind them, rising to the trees: rough grass, a bush here and there
    for (let i = 0; i < 26000; i++) {
      const z = -1.1 + r() * 8.3;
      const x0 = Math.abs(bankX(side, z));
      if (x0 > 9.5) continue;
      const out = r(); // 0 at the reeds, 1 at the trees
      const x = side * (x0 + 0.2 + out * (9.5 - x0));
      const p: V3 = [x, 0.1 + out * 0.5 + noise(x, z) * 0.15, z];
      const sc = scaleAt(p);
      if (r() > 0.2 / (sc * sc)) continue;
      const k = fbm(x * 0.8 + 3, z * 0.8);
      // (where the bridge comes down onto the bank: under its deck, and a step either side of it, the grass stays
      // below the deck's edge, so that the deck is seen down to the frame as on the canvas)
      if (Math.abs(x) < BRIDGE.half + 0.3 && z > -0.8 && z < 1.5 && p[1] + 0.2 > deckTop(Math.min(BRIDGE.half, Math.abs(x))) - BRIDGE.deck) continue;
      const ground = r() < 0.25;
      // (on the left, out of his picture and seen from above as you walk down it, the dark under the grass lies
      // down in it, and is more green than brown: standing up it was a field of red bars)
      if (ground && side < 0) b.dab([p[0], p[1] - 0.05, p[2]], [r() - 0.5, 0, r() - 0.5], mix(under(k), P.grassDark, 0.6), P.olive, 0.3, 0.16, GROUND, 1);
      else b.dab(p, [(r() - 0.5) * 0.6, 1, (r() - 0.5) * 0.3], ground ? under(k) : mix(P.grassDark, P.grassMid, k), P.olive, ground ? 0.3 : 0.16, ground ? 0.16 : 0.035, ground ? GROUND : COLOUR, 0, 0.005);
    }
    for (let i = 0; i < 46; i++) {
      const z = -0.8 + r() * 7.5;
      const x0 = Math.abs(bankX(side, z));
      if (x0 > 8.5) continue;
      const x = side * (x0 + 0.6 + r() * (8.8 - x0));
      if (Math.abs(x) < BRIDGE.half + 0.8 && z > -1.2 && z < 2) continue; // (none at the feet of the bridge)
      clump(b, [x, 0.2, z], 0.6 + r() * 0.9, 0.5 + r() * 0.3, 90, P.deepGreen, r() < 0.3 ? P.olive : P.leafMid, 0.12);
    }
  }
  b.vary = 0.4;
  // irises on the right and a few under the arch: yellow laid on thick
  for (let i = 0; i < 110; i++) {
    const right = r() < 0.75;
    const p: V3 = right ? [2.2 + r() * 3.4, 0.5 + r() * 0.7, -1.4 - r() * 1.6] : [-0.5 + r() * 3, 0.5 + r() * 0.5, -1.3 - r() * 0.8];
    b.dab(p, [r() - 0.5, r() - 0.5, 0], P.iris, P.lemon, 0.045, 0.034, LIGHT);
  }
  b.vary = 1;
  // the near bank, where he stands: you only see it once you are in
  for (let i = 0; i < 60000; i++) {
    const x = (r() * 2 - 1) * 11, z = 7.2 + r() * 7;
    const p: V3 = [x, 0.12 + noise(x, z) * 0.1, z];
    const s = scaleAt(p);
    if (r() > 0.12 / (s * s)) continue;
    const k = fbm(x * 0.9 + 9, z * 0.9);
    const ground = r() < 0.25;
    b.dab(p, [(r() - 0.5) * 0.6, 1, (r() - 0.5) * 0.3], ground ? under(k) : mix(P.grassDark, P.grassBright, k), P.straw, 0.2, ground ? 0.12 : 0.03, ground ? GROUND : COLOUR, 0, 0.004);
  }
  for (let x = -9; x < 9; x += 0.5) if (Math.abs(x) > 2.6) clump(b, [x + (r() - 0.5) * 0.4, 0, 7.1 + r() * 0.5], 0.4 + r() * 0.5, 0.4, 18, P.grassDark, P.grassMid);
  // a mat of grass lying flat under it all, on the left bank and where he stood: looking down as you walk,
  // the upright tufts are seen end on and the ground showed between them. Out of his picture.
  for (let i = 0; i < 30000; i++) {
    let x: number, y: number, z: number;
    if (r() < 0.55) {
      z = -0.7 + r() * 7.9;
      const x0 = Math.abs(bankX(-1, z));
      if (x0 > 9.3) continue;
      const out = r();
      x = -(x0 + 0.15 + out * (9.5 - x0));
      y = 0.1 + out * 0.5 + noise(x, z) * 0.15 - 0.04; // (under the tufts of the land behind the reeds)
    } else {
      x = (r() * 2 - 1) * 9;
      z = 7.2 + r() * 3;
      y = 0.12 + noise(x, z) * 0.1 - 0.03;
    }
    const k = fbm(x * 0.8 + 3, z * 0.8);
    b.dab([x, y, z], [r() - 0.5, 0, r() - 0.5], mix(mix(P.grassDark, P.grassMid, k), P.olive, r() * 0.4), P.grassDark, 0.45, 0.25, GROUND, 1);
  }
}

// ---- the trees behind, and the sky he left out

function foliage(b: Brush) {
  const r = b.rand;
  b.vary = 1;
  // a wall of leaves round three sides: willow, poplar, bamboo. Up close it is not green: it is a warm
  // dark with greens laid over it in sheaves, each sheaf with its own direction, and lights on top.
  const wall = (u: number, y: number): V3 => {
    const a = u * 2.0; // radians either side of straight ahead
    const rad = 7.6 + noise(u * 6, y * 0.4) * 1.8 + y * 0.22;
    return [Math.sin(a) * rad, y, 4 - Math.cos(a) * rad];
  };
  // the crowns: the wall is not cut off level, it rises and falls in rounded heads, 11 to 19 m
  // (11 to 19 m: from in the garden they stand over you; on his canvas only their feet are in the picture)
  const crownAt = (u: number) => 11 + 7 * fbm(u * 4.5 + 11, 2.3) + 1.6 * Math.sin(u * 23 + 1.3) * fbm(u * 9, 7);
  // (looked up from a table: the loop below is 900 000 points, most of them left out, and the crown was
  // four noises each, a quarter of the time it takes to paint the garden)
  const CROWNS = 4096, crowns = Float32Array.from({ length: CROWNS + 1 }, (_, i) => crownAt((i / CROWNS) * 2 - 1));
  const crown = (u: number) => {
    const f = (u + 1) * 0.5 * CROWNS, i = Math.min(CROWNS - 1, Math.floor(f));
    return crowns[i] + (crowns[i + 1] - crowns[i]) * (f - i);
  };
  for (let i = 0; i < 1300000; i++) { // (more of them for the height)
    const u = r() * 2 - 1, y = r() * r() * crown(u);
    const p = wall(u, y);
    const s = scaleAt(p);
    if (r() > 0.5 / (s * s)) continue;
    const k = fbm(u * 9 + 2, y * 0.7); // dark to light
    const patch = fbm(u * 3.5 + 30, y * 0.35 + 4); // where the brown comes through, where it goes blue
    const sun = fbm(u * 5 + 70, y * 0.9 + 3); // where the light falls
    const sheaf = noise(u * 16, y * 1.1) * 6.283; // the way the leaves lie, sheaf by sheaf
    const cu = Math.cos(u * 2), su = Math.sin(u * 2);
    const dir = (a: number): V3 => [Math.cos(a) * cu, Math.sin(a), Math.cos(a) * su];
    const kind = r();
    if (kind < 0.1) {
      b.dab(p, dir(1.57 + (r() - 0.5)), under(patch + (r() - 0.5) * 0.3), P.leafDark, 0.38, 0.22, GROUND, 0, 0.01);
    } else if (kind < 0.62) {
      let c = k < 0.6 ? mix(P.leafDark, P.leafMid, k / 0.6) : mix(P.leafMid, P.leafLight, ((k - 0.6) / 0.4) * 0.6);
      if (patch > 0.6) c = mix(c, r() < 0.5 ? P.russet : P.umber, Math.min(1, (patch - 0.6) * 4));
      if (patch < 0.32) c = mix(c, r() < 0.5 ? P.teal : P.blueGrey, 0.45);
      // mostly hanging, turned by the sheaf
      b.dab(p, dir(1.57 + Math.sin(sheaf) * 0.5 + (r() - 0.5) * 0.5), c, r() < 0.3 ? P.sap : P.olive, 0.1 + r() * 0.06, 0.04, COLOUR, 0, 0.01);
    } else {
      // the lights: small, in clusters where the sun is, lying every way
      if (sun < 0.6 && r() < 0.94) continue;
      const c = pick(r(), [P.yellowGreen, 0.14], [P.sap, 0.42], [P.emerald, 0.68], [P.leafLight, 0.88], [P.teal, 0.95], [P.blueGrey, 1]);
      b.dab(p, dir(1.57 + Math.sin(sheaf) * 0.9 + (r() - 0.5) * 0.9), c, P.leafLight, 0.055 + r() * 0.045, 0.026, DETAIL, 0, 0.012);
      if (r() < 0.006) b.dab(p, dir(r() * 6.283), P.lemon, P.yellowGreen, 0.035, 0.028, LIGHT);
    }
  }
  // and the edge of each head against the sky: no line. Smaller strokes in a band under the top, lighter,
  // turned along the outline, some of the sky in them; a few out beyond it, fewer the further out.
  for (let i = 0; i < 160000; i++) {
    const u = r() * 2 - 1, top = crown(u);
    const out = r() < 0.75 ? -r() * 1.4 : r() * r() * 0.9; // under the top, or (fewer) out past it
    const y = top + out;
    const p = wall(u, y);
    const s = scaleAt(p);
    if (r() > 0.5 / (s * s)) continue;
    const slope = (crown(u + 0.01) - crown(u - 0.01)) / 0.02 / (2 * 7.6); // metres up per metre along
    const cu = Math.cos(u * 2), su = Math.sin(u * 2);
    const along: V3 = [cu, slope + (r() - 0.5) * 0.8, su];
    const k = fbm(u * 9 + 2, y * 0.7);
    let c = pick(k + (r() - 0.5) * 0.3, [P.leafMid, 0.35], [P.olive, 0.55], [P.leafLight, 0.8], [P.sap, 1]);
    if (out > 0) c = mix(c, P.sky, 0.25 + 0.5 * (out / 0.9)); // out against the sky, the sky gets into them
    b.dab(p, along, c, mix(c, P.yellowGreen, 0.3), 0.07 + r() * 0.05, 0.03, out > 0 ? DETAIL : COLOUR, 0, 0.012);
  }
  // Behind him (now only its right end: opened). He never painted it, and from the room it is never seen: it is there for when you are in
  // and turn round, so that the garden closes. The same wall carried on, further off, in fewer and
  // looser strokes (sizes are for a canvas 10 m away, and this is half that from where he stood).
  for (let i = 0; i < 46000; i++) {
    const side = r() < 0.5 ? -1 : 1, u = 1 + r() * 0.5708, y = r() * r() * 11;
    const a = side * u * 2;
    const rad = 7.6 + 3.4 * Math.min(1, (u - 1) / 0.25) + noise(side * u * 6, y * 0.4) * 1.8 + y * 0.22;
    const p: V3 = [Math.sin(a) * rad, y, 4 - Math.cos(a) * rad];
    const k = fbm(side * u * 9 + 2, y * 0.7), patch = fbm(side * u * 3.5 + 30, y * 0.35 + 4);
    const sheaf = noise(side * u * 16, y * 1.1) * 6.283;
    const cu = Math.cos(a), su = Math.sin(a);
    const dir = (t: number): V3 => [Math.cos(t) * cu, Math.sin(t), Math.cos(t) * su];
    if (r() < 0.16) {
      b.dab(p, dir(1.57 + (r() - 0.5)), under(patch + (r() - 0.5) * 0.3), P.leafDark, 1.5, 0.9, GROUND, 0, 0.01);
      continue;
    }
    let c = k < 0.6 ? mix(P.leafDark, P.leafMid, k / 0.6) : mix(P.leafMid, P.leafLight, ((k - 0.6) / 0.4) * 0.6);
    if (patch > 0.6) c = mix(c, r() < 0.5 ? P.russet : P.umber, Math.min(1, (patch - 0.6) * 4));
    if (patch < 0.32) c = mix(c, r() < 0.5 ? P.teal : P.blueGrey, 0.45);
    b.dab(p, dir(1.57 + Math.sin(sheaf) * 0.5 + (r() - 0.5) * 0.5), c, r() < 0.3 ? P.sap : P.olive, 0.5 + r() * 0.3, 0.2, COLOUR, 0, 0.01);
  }
  // sky: not on the canvas, but it is there when you look up. Big slow dabs, enough of them to close it,
  // and none so low that it lies behind the trees of the picture, to be drawn there for nothing.
  // (now left out: the sky is sky.ts, smudged, no marks. Drawn from the same numbers all the same, so that
  // nothing after it moves)
  b.year = () => SKY_YEAR;
  b.kind = KIND.sky;
  const hole = b.hole;
  b.hole = () => true;
  for (let i = 0; i < 2200; i++) {
    const a = r() * 6.283, e = 0.42 + r() * 1.14, rad = 60;
    const p: V3 = [Math.cos(a) * Math.cos(e) * rad, Math.sin(e) * rad, 4 + Math.sin(a) * Math.cos(e) * rad];
    const k = fbm(a * 3, e * 6);
    b.dab(p, [-Math.sin(a), 0.15 * (r() - 0.5), Math.cos(a)], mix(P.sky, P.cloud, k), P.cloud, 10.3, 4.5, GROUND); // the ground layer: drawn last, so the trees hide it for nothing
  }
  b.hole = hole;
  b.kind = -1;
  b.year = (p) => pondYear(p[2]);
}
// The sky is on none of these canvases. It is given one year, wherever it hangs: a little warm, never red.
const SKY_YEAR = 0.3;

// ---- the way home: from the north foot of the bridge, through the trees, over the railway and the road,
// in at the gate and up the Grande Allée under the rose arches to the house.
//
// Still a blockout: distances are the plan's; heights, the number of arches and what stood along the road
// are not from any source. The colours are those of the canvas of each stretch (ref/), read off it, and
// not the colours of 1899 put through the shader's late palette: a stroke laid here says so (its year is
// given negative) and is left the colour it is.
//
// Weeping Willow, 1918–19: a red-brown trunk, twisting, pink where the light is on it; the leaves fall in
// long ropes, yellow-green where the light is and blue-green to dark blue where it is not; dark ground
// with yellow lights.
const W = {
  trunk: [0.5, 0.2, 0.18] as RGB, trunkDark: [0.3, 0.13, 0.2] as RGB, trunkPink: [0.82, 0.52, 0.46] as RGB,
  lit: [0.56, 0.6, 0.2] as RGB, lemon: [0.8, 0.76, 0.25] as RGB, green: [0.33, 0.45, 0.2] as RGB, olive: [0.44, 0.45, 0.17] as RGB, deep: [0.22, 0.33, 0.17] as RGB,
  shade: [0.2, 0.36, 0.33] as RGB, blue: [0.16, 0.19, 0.38] as RGB, violet: [0.3, 0.25, 0.42] as RGB,
  ground: [0.33, 0.13, 0.14] as RGB, light: [0.85, 0.8, 0.3] as RGB, pale: [0.75, 0.85, 0.85] as RGB,
};
// Path under the Rose Arches, 1920–22: arcs one inside the other, crimson, maroon and violet, dark blue
// on the left and red on the right, long pale grey-green drags along the arches, salmon dabs for the
// roses, the path orange and ochre, a light at the end.
const R = {
  crimson: [0.5, 0.15, 0.2] as RGB, red: [0.62, 0.2, 0.17] as RGB, maroon: [0.35, 0.13, 0.19] as RGB,
  violet: [0.36, 0.26, 0.4] as RGB, blue: [0.19, 0.21, 0.38] as RGB, band: [0.55, 0.62, 0.52] as RGB,
  green: [0.28, 0.4, 0.28] as RGB, teal: [0.33, 0.48, 0.44] as RGB, salmon: [0.86, 0.6, 0.5] as RGB,
  path: [0.82, 0.55, 0.2] as RGB, ochre: [0.74, 0.6, 0.26] as RGB, light: [0.96, 0.9, 0.62] as RGB,
  mauve: [0.47, 0.37, 0.44] as RGB, rust: [0.76, 0.36, 0.14] as RGB, grey: [0.42, 0.45, 0.47] as RGB,
  ballast: [0.45, 0.4, 0.48] as RGB, stone: [0.76, 0.72, 0.6] as RGB,
};
// The Artist's House Seen from the Rose Garden, 1922–24 (Marmottan 5086, the yellow one): sky and wall
// are one yellow, the roof and its chimneys red, a great round bush of red and orange with green in it.
const H = {
  sky: [0.96, 0.76, 0.3] as RGB, cream: [0.97, 0.9, 0.62] as RGB, roof: [0.8, 0.3, 0.15] as RGB,
  red: [0.82, 0.2, 0.12] as RGB, orange: [0.9, 0.45, 0.12] as RGB, crimson: [0.6, 0.12, 0.2] as RGB,
  green: [0.3, 0.55, 0.25] as RGB, teal: [0.38, 0.66, 0.56] as RGB, violet: [0.4, 0.2, 0.4] as RGB, dark: [0.25, 0.1, 0.15] as RGB,
};
const D: V3 = [DX, 0, DZ], E: V3 = [-DZ, 0, DX]; // along the axis, and across it (to the right, going up)

/**
 * The wall of leaves round the pond, taken down where it is not on his canvas (nothing more than 17° either side
 * of straight ahead is): on the left, where the way to the house and the north shore leave it, on the right,
 * so that the water of today is seen beyond his, and behind him, where the room's back was.
 * Its end on the left is a tree lower than the rest. (A stroke left out keeps its place in the run of random
 * numbers, so that what is on the canvas is stroke for stroke what it was.)
 */
function opened(p: V3) {
  if (p[1] > 25) return false; // (the sky)
  const a = Math.atan2(p[0], 4 - p[2]); // round the pond from straight ahead, as the wall is laid out (foliage)
  const keep = a < 0 ? ss(a, -0.85, -0.55) : 1 - ss(a, 0.55, 0.85);
  if (keep >= 1) return false;
  const h = Math.abs(Math.sin(p[0] * 127.1 + p[1] * 311.7 + p[2] * 74.7) * 43758.5453) % 1;
  return h > keep || p[1] > 6 + 12 * keep;
}

/**
 * The weeping willows: not by the way up to the road but out along the north shore of today's water, between
 * the path and the water, over both (the plan of the garden has the big one some 15 m east of the north foot
 * of the bridge). Where they stand (x, z), how far their ropes reach, how high. The first is his canvas's.
 */
const WILLOWS: { x: number; z: number; rad: number; high: number }[] = [{ x: -0.3, z: -13.0, rad: 6, high: 17 }, { x: 3.5, z: -27.5, rad: 5, high: 15 }];
/** Where he painted the first from (Weeping Willow, 1918–19): on the path, under its ropes, looking back at its trunk toward the water. */
const WILLOW_EYE: V3 = [-3.7, 1.5, -14.5];
export const WILLOW_STAND = {
  x: WILLOW_EYE[0], z: WILLOW_EYE[2],
  yaw: Math.atan2(-(WILLOWS[0].x - WILLOW_EYE[0]), -(WILLOWS[0].z - WILLOW_EYE[2])),
  pitch: Math.atan2(1.5, Math.hypot(WILLOWS[0].x - WILLOW_EYE[0], WILLOWS[0].z - WILLOW_EYE[2])),
};
/** The gap the path leaves in the trees and on the bank. */
function gap(p: V3) {
  const t = along(p[0], p[2]), l = Math.abs(aside(p[0], p[2]));
  if (p[1] < 2 && Math.hypot(p[0] + 4.5, p[2] + 1.0) < 1.35) return true; // the bank at the foot of the bridge
  return p[1] < 4.8 && t > -0.3 && t < 9 && l < (t < 2 ? 1.0 : 1.9);
}

function axis(b: Brush) {
  const r = b.rand;
  b.vary = 1;
  b.gain = 1.3;
  b.year = (p) => -axisYear(along(p[0], p[2])); // negative: in the colours of its own canvas
  // The Artist's House is not painted in drags but in dabs, short and thick and every way: more of them the
  // nearer the house, three in four round it (the allée keeps its arcs)
  b.dabbing = (p) => 0.75 * ss(along(p[0], p[2]), 73, 83);
  // and every mark takes what it can from the canvas of its place (willow, arches, house), most of it
  b.fromCanvas = (p) => {
    const t = along(p[0], p[2]);
    if (t > AXIS.wall && Math.abs(aside(p[0], p[2])) > 18) return null; // (the rest of the Clos Normand is on none of them)
    if (t < 13) return fromCanvas('willow', p, 0.8 * (1 - ss(t, 7, 13)));
    if (t < 76) return fromCanvas('arches', p, 0.8 * ss(t, 17, 22));
    return fromCanvas('house', p, 0.8 * ss(t, 73, 80));
  };
  // the marks of the late canvases turn as they go: the willow's in loose S's down the ropes, the rose
  // arches' in arcs and hooks, the last ones round and round the bush
  b.curl = (p) => {
    const t = along(p[0], p[2]);
    return t < 9 ? 0.45 * (0.5 + b.rand()) : t < 76 ? 0.7 * (0.5 + b.rand()) : 1.25 * (0.6 + 0.8 * b.rand()); // the house: swirls
  };

  // How many strokes it takes: they are drawn larger the further from where he stood and the later the
  // year (stroke.vert.glsl), and late many are never laid. A place is seen no more than five years ahead
  // of where you stand, so it has to be covered in the year of the earliest place it is seen from.
  const per = (p: V3, len: number, wid: number, coats: number) => {
    const c = Math.min(1.6, scaleAt(p)), t = along(p[0], p[2]), year = axisYear(t);
    // (early the strokes are small and all of them laid; late they are large and half of them left out)
    const cover = (y: number) => (1 + 1.7 * ss(y, 0, 1)) * (1 + 1.3 * ss(y, 0, 1)) * (1 - 0.55 * ss(y, 0.45, 1));
    // the path under the trees is seen from his bank, through the gap; the road from the bridge
    const least = Math.min(cover(t < 9 ? 0.2 : t < 20 ? 0.45 : year - 0.22), cover(year));
    return coats / (len * wid * 1.4 * b.gain * b.gain * c * c * least);
  };
  /** A strip of the axis, t0…t1, so many square metres to the metre: in 2 m slices, each with what it needs. */
  const strip = (t0: number, t1: number, width: number, len: number, wid: number, coats: number, paint: (t: number) => void) => {
    for (let a = t0; a < t1; a += 2) {
      const e = Math.min(t1, a + 2);
      const n = (e - a) * width * per(at((a + e) / 2, 0, 1), len, wid, coats);
      for (let i = 0; i < n; i++) paint(a + r() * (e - a));
    }
  };
  const lie = (v: V3, k = 0.3): V3 => [v[0] + (r() - 0.5) * k, (r() - 0.5) * k * 0.4, v[2] + (r() - 0.5) * k]; // a drag along the ground
  const up = (): V3 => [(r() - 0.5) * 0.6, 1, (r() - 0.5) * 0.3];

  // ---- which canvas a place is painted from: the willow as far as the road, the house from the top of
  // the allée, the rose arches between. Where two meet, stroke by stroke.
  const WILLOW = 0, ARCHES = 1, HOUSE = 2;
  const canvasAt = (t: number) => (r() < 1 - ss(t, 6, 13) ? WILLOW : r() < ss(t, 73, 82) ? HOUSE : ARCHES);
  /** A leaf: lit 0…1 is how much light is on it, side −1 the left of the way up, 1 the right. */
  const leafOf = (t: number, lit: number, side: number): [RGB, RGB] => {
    const k = r();
    switch (canvasAt(t)) {
      case WILLOW:
        return lit > 0.5 ? [pick(k, [W.green, 0.3], [W.olive, 0.52], [W.lit, 0.84], [W.lemon, 1]), W.lit] : [pick(k, [W.shade, 0.4], [W.blue, 0.62], [W.green, 0.85], [W.violet, 1]), W.shade];
      case HOUSE:
        return [pick(k, [H.red, 0.3], [H.orange, 0.48], [H.crimson, 0.6], [H.green, 0.82], [H.teal, 0.92], [H.violet, 1]), H.orange];
      default: // on the canvas the left is dark blue and violet, the right red
        return side < 0 ? [pick(k, [R.blue, 0.3], [R.violet, 0.5], [R.maroon, 0.7], [R.green, 0.88], [R.crimson, 1]), R.violet] : [pick(k, [R.crimson, 0.3], [R.red, 0.5], [R.maroon, 0.7], [R.green, 0.86], [R.teal, 0.94], [R.violet, 1]), R.red];
    }
  };
  /** What lies under: the dark each canvas was begun on. */
  const darkOf = (t: number): RGB => {
    const k = r();
    switch (canvasAt(t)) {
      case WILLOW: return pick(k, [[0.15, 0.2, 0.15], 0.45], [[0.22, 0.11, 0.13], 0.7], [[0.13, 0.15, 0.27], 1]);
      case HOUSE: return pick(k, [[0.42, 0.13, 0.1], 0.5], [H.dark, 0.8], [[0.3, 0.18, 0.1], 1]);
      default: return pick(k, [[0.27, 0.09, 0.14], 0.5], [[0.21, 0.12, 0.26], 0.78], [[0.13, 0.15, 0.3], 1]);
    }
  };

  // ---- the ground
  const grass = (p: V3) => {
    const t = along(p[0], p[2]), sun = fbm(p[0] * 0.5 + 3, p[2] * 0.5);
    // (no dark laid flat under it: the ground is a bed of its own now, sky.ts)
    const c = canvasAt(t);
    const col = c === WILLOW ? (sun > 0.58 ? pick(r(), [W.light, 0.5], [W.lit, 1]) : pick(r(), [W.green, 0.5], [W.shade, 0.8], [W.ground, 1])) : c === HOUSE ? pick(r(), [H.green, 0.5], [H.teal, 0.7], [H.orange, 0.85], [H.red, 1]) : pick(r(), [R.green, 0.5], [R.teal, 0.72], [R.maroon, 0.88], [R.ochre, 1]);
    b.dab(p, up(), col, c === WILLOW ? W.olive : c === HOUSE ? H.green : R.teal, 0.16, 0.035, COLOUR);
  };
  // a path lies on the ground, as the strokes of the water lie on the water
  const gravel = (p: V3, run: V3, pale = 0) => {
    const t = along(p[0], p[2]), sun = fbm(p[0] * 0.6 + 7, p[2] * 0.6 + 2);
    p = [p[0], 0.1, p[2]];
    const c = canvasAt(t);
    // under the paint of a path: its own warm dark, not the dark of the leaves
    // under the willow it is dark with the light coming through in patches; in the allée orange and ochre
    let col = c === WILLOW ? (sun > 0.55 ? pick(r(), [W.light, 0.6], [W.lemon, 1]) : pick(r(), [W.ground, 0.5], [W.green, 0.8], [W.violet, 1])) : c === HOUSE ? pick(r(), [H.orange, 0.45], [H.sky, 0.7], [H.red, 0.9], [H.crimson, 1]) : pick(r(), [R.path, 0.42], [R.ochre, 0.66], [R.rust, 0.8], [R.green, 0.9], [R.light, 1]);
    col = mix(col, R.light, pale * r());
    b.dab([p[0], 0.11, p[2]], lie(run), col, mix(col, R.light, 0.4), 0.14, 0.04, COLOUR, 1);
  };
  // from the bridge to the fence: a path under the trees, and where it comes down to the water beside the bridge
  // (its bed: smudged sand, sky.ts, createPathBed, onPathBed)
  strip(2, AXIS.fence, 7, 0.16, 0.035, 3, (t) => grass(at(t, (r() < 0.5 ? -1 : 1) * (0.85 + r() * 3.6), 0.12 + r() * 0.1)));
  // the railway, then the road, between the two gardens (the road is the nearer to the house: Wikipedia)
  const HALF = 28; // how far the road is built to either side in marks (beyond it, its bed: sky.ts, createClosBeds)
  const WIDE = 72; // and how far the two gardens go, the railway and the wall of the Clos Normand
  strip(AXIS.fence, AXIS.wall, HALF * 2, 0.14, 0.03, 2.2, (t) => {
    const l = (r() * 2 - 1) * HALF;
    const p = at(t, l, 0.1);
    if (t > AXIS.road[0] && t < AXIS.road[1]) gravel(p, E, 0.6);
    else if (Math.abs(l) < 0.9) gravel(p, D, 0.3);
    else if (t > 8.7 && t < 12.3) b.dab(p, lie(E), mix(R.ballast, r() < 0.3 ? R.violet : R.stone, r() * 0.5), R.stone, 0.2, 0.09, COLOUR, 1);
    else if (r() < 0.35) grass(p); // (the verges: a little grass on their bed)
  });
  for (const t of AXIS.rails) {
    const n = WIDE * 2 * per(at(t, 0, 0.2), 0.3, 0.03, 2);
    for (let i = 0; i < n; i++) b.dab(at(t + (r() - 0.5) * 0.05, (r() * 2 - 1) * WIDE, 0.2), lie(E, 0.05), mix(R.blue, R.maroon, r()), R.violet, 0.3, 0.03, COLOUR, 1);
  }
  // the Clos Normand: the allée, its borders, grass beyond
  const WEST = -15; // (the front before the house, from a little west of its own edge)
  const [G0, G1] = AXIS.allee;
  const SPAN = 3.8, ARCH0 = G0 + 1.9; // from arch to arch, and the first one
  const archAt = (t: number) => Math.abs(((t - ARCH0 + SPAN * 100.5) % SPAN) - SPAN / 2); // metres to the nearest arch
  // (only by the allée: beyond, the beds and the lawns of the Clos, below)
  const GW = -7.4, GE = 10.4;
  strip(AXIS.wall, G1, GE - GW, 0.14, 0.03, 2.2, (t) => {
    const l = GW + r() * (GE - GW);
    const p = at(t, l, 0.1);
    if (Math.abs(l) < 1.7) {
      // the arches lie across the path in bars of shadow
      if (t > G0 && archAt(t) < 0.5 && r() < 0.35) b.dab([p[0], 0.11, p[2]], lie(E), pick(r(), [R.maroon, 0.5], [R.violet, 0.8], [R.crimson, 1]), R.maroon, 0.2, 0.09, COLOUR, 1);
      else gravel(p, t > G0 ? E : D); // in the allée the path is laid across, in arcs
    } else if (Math.abs(l) < 5.2 && t > G0) b.dab(p, lie(D), darkOf(t), R.maroon, 0.3, 0.14, GROUND);
    else grass(p);
  });
  // before the house: orange and red, as across the bottom of the canvas
  strip(G1, AXIS.house, AXIS.front[1] - WEST, 0.14, 0.03, 2.2, (t) => gravel(at(t, WEST + r() * (AXIS.front[1] - WEST)), E));

  // ---- leaves: wherever a mass of trees closes the view
  const leaf = (p: V3, h: V3, key: number, y: number, side: number, pale = 0) => {
    const t = along(p[0], p[2]);
    const lit = fbm(key * 0.5 + 30, y * 0.3 + 4) + (y > 5 ? 0.12 : 0), sheaf = noise(key * 2, y * 1.1) * 6.283;
    const dir = (a: number): V3 => [Math.cos(a) * h[0], Math.sin(a), Math.cos(a) * h[2]];
    const kind = r();
    if (kind < 0.12) return b.dab(p, dir(1.57 + (r() - 0.5)), mix(darkOf(t), R.ballast, pale * 0.5), darkOf(t), 0.38, 0.22, GROUND, 0, 0.01);
    const [c, c2] = leafOf(t, lit, side);
    if (kind < 0.75) b.dab(p, dir(1.57 + Math.sin(sheaf) * 0.5 + (r() - 0.5) * 0.5), mix(c, R.ballast, pale * 0.45), c2, 0.1, 0.025, COLOUR, 0, 0.01);
    else b.dab(p, dir(1.57 + Math.sin(sheaf) * 0.9 + (r() - 0.5) * 0.9), mix(c, c2, 0.5), c2, 0.06, 0.02, DETAIL, 0, 0.012);
  };
  /** A wall of leaves `length` long and `high`: where(s, y) is a point of it, h the way it runs. */
  const hang = (length: number, high: number, where: (s: number, y: number) => V3, h: V3, key: number, side: number, pale = 0) => {
    for (let a = 0; a < length; a += 2) {
      const e = Math.min(length, a + 2);
      const n = (e - a) * high * per(where((a + e) / 2, high * 0.3), 0.1, 0.025, 1.8);
      for (let i = 0; i < n; i++) {
        const s = a + r() * (e - a), y = high * r() ** 1.4;
        const p = where(s, y);
        const out = noise(s * 0.35 + key, y * 0.4) * 1.6 + y * 0.18; // it bulges, and leans out as it rises
        leaf([p[0] + h[2] * out, p[1], p[2] - h[0] * out], h, s + key * 7, y, side, pale);
      }
    }
  };
  for (const side of [-1, 1]) {
    const out: V3 = [E[0] * side, 0, E[2] * side];
    // shrubs over the wall of the Clos Normand
    hang(HALF - 2.2, 4.5, (s, y) => at(AXIS.wall + 1.6, side * (2.2 + s), y), out, 30 + side, side);
  }
  // ---- the fence of the water garden and the wall of the Clos Normand, each with its gate (carpentry
  // and masonry: straight marks)
  const curling = b.curl;
  b.curl = null;
  for (const [t, high, c, c2] of [[AXIS.fence, 1.5, W.shade, W.blue], [AXIS.wall, 1.1, R.stone, R.light]] as [number, number, RGB, RGB][]) {
    const half = t === AXIS.wall ? WIDE : HALF;
    const n = (half - 1.2) * 2 * high * per(at(t, 0, 1), 0.2, 0.06, 3);
    for (let i = 0; i < n; i++) {
      const side = r() < 0.5 ? -1 : 1;
      const p = at(t + (r() - 0.5) * 0.3, side * (1.2 + r() * (half - 1.2)), r() * high);
      if (r() < 0.2) b.dab(p, lie(E), darkOf(t), c2, 0.3, 0.16, GROUND);
      else b.dab(p, lie(E), mix(c, c2, r()), c, 0.2, 0.06, COLOUR);
    }
    // the gate posts, and the railing over the wall
    for (const side of [-1, 1]) {
      const m = 2.4 * 0.3 * per(at(t, 0, 1), 0.2, 0.06, 4);
      for (let i = 0; i < m; i++) b.dab(at(t, side * 1.25 + (r() - 0.5) * 0.2, r() * 2.4), up(), t === AXIS.wall ? R.stone : W.green, t === AXIS.wall ? R.light : W.shade, 0.2, 0.06, COLOUR);
    }
    if (t === AXIS.wall) {
      const m = (HALF - 1.4) * 2 * per(at(t, 0, 1), 0.16, 0.025, 1.6);
      for (let i = 0; i < m; i++) b.dab(at(t, (r() < 0.5 ? -1 : 1) * (1.4 + r() * (HALF - 1.4)), 1.1 + r() * 0.9), [0, 1, 0], mix(R.green, R.blue, r()), R.teal, 0.16, 0.025, COLOUR);
    }
  }

  b.curl = curling;

  // ---- the willows on the north shore, over the path
  /** `sun` is the bearing the light comes from: the ropes on that side are yellow, the others blue-green. */
  const willow = (foot: V3, high: number, rad: number, sun: number) => {
    const fork = high * 0.42;
    const bark = () => pick(r(), [W.trunk, 0.45], [W.trunkDark, 0.68], [W.trunkPink, 0.86], [W.violet, 1]);
    // the trunk: it twists as it rises
    // (thick, as he painted it: the trunk is what holds the canvas up)
    for (let i = 0, n = fork * 0.95 * per(foot, 0.22, 0.07, 6); i < n; i++) {
      const u = r(), wide = 0.46 * (1 - 0.45 * u);
      b.dab([foot[0] + Math.sin(u * 5) * 0.2 * u + (r() - 0.5) * wide, foot[1] + u * fork, foot[2] + Math.cos(u * 4) * 0.16 * u + (r() - 0.5) * wide], [Math.sin(u * 9 + r()) * 0.4, 1, 0], bark(), W.trunk, 0.22, 0.07, r() < 0.2 ? GROUND : COLOUR);
    }
    // the boughs: up from the fork and over
    for (let j = 0; j < 5; j++) {
      const a = j * 1.26 + r(), reach = rad * (0.45 + 0.4 * r()), rise = high * 0.95 - fork;
      for (let i = 0, n = (rise + reach) * 0.22 * per(foot, 0.22, 0.05, 5); i < n; i++) {
        const u = r(), o = reach * u ** 1.5, y = rise * Math.sin(u * 1.57);
        const dy = rise * 1.57 * Math.cos(u * 1.57), dr = reach * 1.5 * Math.sqrt(u);
        b.dab([foot[0] + Math.cos(a) * o + (r() - 0.5) * 0.1, foot[1] + fork + y, foot[2] + Math.sin(a) * o + (r() - 0.5) * 0.1], [Math.cos(a) * dr, dy, Math.sin(a) * dr], bark(), W.trunk, 0.22, 0.05, COLOUR);
      }
    }
    // the leaves: ropes, down to the ground, never straight. They hang from the ends of the boughs, in
    // sheaves, so the tree is hollow: from under it the trunk is seen, and the light between the sheaves.
    const ropes = 3.1 * rad * rad * 1.6 * per(foot, 0.14, 0.022, 0.3);
    for (let i = 0; i < ropes; i++) {
      const a = r() * 6.283, sheaf = fbm(a * 2.2 + foot[2], foot[0]);
      if (sheaf < 0.42 && r() < 0.8) continue; // between two sheaves
      // (the crown is closed overhead, as on the canvas, where its top is out of the picture: the ropes start
      // at the top of it, over the boughs, and inside it they are short, a roof of leaves that leaves the
      // trunk to be seen)
      const q = r() < 0.65 ? 0.62 + 0.38 * Math.sqrt(r()) : Math.sqrt(r()), rho = rad * q;
      // its top a dome, not a lid: lower toward the rim, and in heads, sheaf by sheaf
      const dome = Math.sqrt(Math.max(0, 1 - q * q)), bump = (fbm(a * 2.6 + foot[2], 1.7) - 0.5) * 0.18;
      const top = foot[1] + high * (0.74 + 0.28 * dome + bump * (0.4 + q));
      const end = q < 0.6 ? top - 1.2 - r() * 2.6 * (0.4 + q) : foot[1] + 0.35 + r() * 1.8 * (1 - q * 0.6);
      // lit on the side of the sun, and sheaf by sheaf
      const lit = 0.5 + 0.3 * Math.cos(a - sun) * q + (fbm(a * 1.3 + foot[0], q * 3) - 0.5) * 1.1 + (r() - 0.5) * 0.25;
      const k = r(), phase = r() * 6.283, wave = 0.1 + r() * 0.12;
      const c = lit > 0.5 ? pick(k, [W.deep, 0.22], [W.green, 0.48], [W.olive, 0.66], [W.lit, 0.92], [W.lemon, 1]) : pick(k, [W.shade, 0.38], [W.blue, 0.62], [W.deep, 0.84], [W.violet, 1]);
      const steps = Math.max(3, Math.round((top - end) / (0.3 * scaleAt(foot))));
      for (let s = 0; s < steps; s++) {
        const u = (s + r()) / steps, bow = 1 + 0.12 * Math.sin(u * 3.14), sway = Math.sin(u * 7 + phase) * wave * u;
        const p: V3 = [foot[0] + Math.cos(a) * rho * bow + Math.sin(a) * sway, top + (end - top) * u, foot[2] + Math.sin(a) * rho * bow - Math.cos(a) * sway];
        if (p[1] < 2.7 && toLoop(p[0], p[2]) < 1.3) break; // the path through, under it
        b.dab(p, [Math.sin(a) * Math.cos(u * 7 + phase) * 0.6, -1, -Math.cos(a) * Math.cos(u * 7 + phase) * 0.6], c, lit > 0.5 ? (r() < 0.25 ? W.lemon : W.green) : W.shade, 0.14, 0.022, u > 0.6 && r() < 0.3 ? DETAIL : COLOUR, 0, 0.02 * u);
      }
    }
    // the pale flecks at its foot
    for (let i = 0; i < 60; i++) b.dab([foot[0] + (r() - 0.5) * 3, foot[1] + r() * 0.6, foot[2] + (r() - 0.5) * 3], up(), W.pale, W.shade, 0.07, 0.05, DETAIL);
  };
  // the light is from the south-west, behind you and to the left as you go up
  const SUN = Math.atan2(-DZ - DX * 0.6, -DX + DZ * 0.6);
  b.group = GROUP.willow;
  for (const w of WILLOWS) willow([w.x, 0.12, w.z], w.high, w.rad, SUN);
  b.group = GROUP.way;

  // ---- a mass round a point: the head of a tree, a yew, a rose bush
  const head = (c: V3, rx: number, ry: number, side: number, paint: (() => RGB) | null = null, group = nextMass++, coats = 2) => {
    const t = along(c[0], c[2]);
    const was = b.group;
    b.group = group;
    const n = 9 * rx * ry * per(c, 0.1, 0.022, coats);
    for (let i = 0; i < n; i++) {
      const a = r() * 6.283, v = r() * 2 - 1, w = Math.sqrt(1 - v * v), q = 0.75 + r() * 0.25;
      const p: V3 = [c[0] + Math.cos(a) * w * rx * q, c[1] + v * ry * q, c[2] + Math.sin(a) * w * rx * q];
      // (its dark is inside it: a ground stroke out among the leaves would stand in front of them)
      if (r() < 0.14) { b.dab([c[0] + (p[0] - c[0]) * 0.5, c[1] + (p[1] - c[1]) * 0.5, c[2] + (p[2] - c[2]) * 0.5], up(), darkOf(t), darkOf(t), 0.3, 0.18, GROUND); continue; }
      const [col, col2] = paint ? [paint(), paint()] : leafOf(t, 0.5 + 0.5 * v, side);
      // round the mass, as he turned the brush round the bush
      b.dab(p, [-Math.sin(a) + (r() - 0.5) * 0.6, (r() - 0.5) * 0.8, Math.cos(a) + (r() - 0.5) * 0.6], col, col2, 0.1, 0.022, COLOUR, 0, 0.008);
    }
    b.group = was;
  };
  const stem = (foot: V3, high: number, wide: number) => {
    const t = along(foot[0], foot[2]);
    const n = high * wide * 2 * per(foot, 0.25, 0.08, 4);
    for (let i = 0; i < n; i++) b.dab([foot[0] + (r() - 0.5) * wide, foot[1] + r() * high, foot[2] + (r() - 0.5) * wide], [0, 1, 0], darkOf(t), R.maroon, 0.25, 0.08, COLOUR);
  };

  // The trees round the way: not walls but trees, each a stem and a crown of a few rounded heads, with the
  // sky between them (they were hung as curtains of leaves and read as cypresses), and bamboo in the water
  // garden by the fence, as there is today.
  const tree = (foot: V3, high: number, spread: number, side: number, pale = 0, leaves: (() => RGB) | null = null, coats = 2) => {
    if (toPath(foot[0], foot[2]) < 1.4 || onTheWay(foot[0], foot[2]) && Math.abs(aside(foot[0], foot[2])) < 2) return; // never in the way
    const g = nextMass++;
    const t = along(foot[0], foot[2]);
    // the crown from not far above the ground to the top, and the stem up into it: not a ball on a pole
    const low = high * (0.32 + 0.12 * r()), deep = high - low;
    stem(foot, low + deep * 0.35, 0.18 + spread * 0.05);
    const paint = pale ? () => mix(leaves ? leaves() : leafOf(t, 0.5 + r() * 0.5, side)[0], R.ballast, pale * 0.45) : leaves;
    // its heads: a big one in the middle of it, the others round it, high and low, so it is round, not a column
    const lobes = 4 + Math.floor(r() * 3);
    for (let j = 0; j < lobes; j++) {
      const a = r() * 6.283, o = j === 0 ? 0 : spread * (0.3 + 0.35 * r());
      const rx = spread * (j === 0 ? 0.7 : 0.4 + 0.22 * r()), ry = j === 0 ? deep * 0.48 : Math.min(rx * (0.8 + 0.3 * r()), deep * 0.4);
      const y = j === 0 ? low + deep * 0.5 : low + ry * 0.7 + r() * Math.max(0, deep - ry * 1.7);
      head([foot[0] + Math.cos(a) * o, y, foot[2] + Math.sin(a) * o], rx, ry, side, paint, g, coats);
    }
  };
  /** A clump of bamboo: canes straight up, a little apart, leaning out, leaves in sprays from halfway up. */
  const bamboo = (foot: V3, high: number, rad: number, side: number) => {
    if (toPath(foot[0], foot[2]) < rad + 0.6) return;
    const t = along(foot[0], foot[2]);
    const was = b.group;
    b.group = nextMass++;
    const canes = Math.round(rad * rad * 14);
    for (let k = 0; k < canes; k++) {
      const a = r() * 6.283, q = rad * Math.sqrt(r()), h = high * (0.65 + 0.35 * r());
      const lean: V3 = [Math.cos(a) * (0.08 + q * 0.06), 1, Math.sin(a) * (0.08 + q * 0.06)];
      const base: V3 = [foot[0] + Math.cos(a) * q, foot[1], foot[2] + Math.sin(a) * q];
      const pt = (y: number): V3 => [base[0] + lean[0] * y, base[1] + y, base[2] + lean[2] * y];
      const steps = Math.max(3, Math.round(h / (0.35 * scaleAt(base))));
      const [cane] = leafOf(t, 0.7, side);
      for (let s = 0; s < steps; s++) b.dab(pt(((s + r()) / steps) * h), lean, mix(cane, W.olive, 0.4), W.lit, 0.16, 0.025, COLOUR);
      // the leaves: fine, in sprays off the cane, drooping
      const n = h * 3.2 * per(base, 0.1, 0.02, 1);
      for (let i = 0; i < n; i++) {
        const y = h * (0.35 + 0.65 * Math.sqrt(r())), side2 = r() * 6.283, reach = 0.2 + r() * 0.6;
        const p0 = pt(y);
        const [c, c2] = leafOf(t, 0.35 + 0.5 * (y / high) + (r() - 0.5) * 0.3, side);
        b.dab([p0[0] + Math.cos(side2) * reach, p0[1] - reach * 0.3, p0[2] + Math.sin(side2) * reach], [Math.cos(side2), -0.35, Math.sin(side2)], c, c2, 0.09, 0.02, r() < 0.3 ? DETAIL : COLOUR, 0, 0.012);
      }
    }
    b.group = was;
  };
  for (const side of [-1, 1]) {
    // either side of the path, from the trees of the pond to the fence: a tree each side, set back, and bamboo
    tree(at(4.4 + r(), side * (5.2 + r() * 1.2), 0.1), 10 + r() * 2.5, 3.6, side);
    bamboo(at(6.6, side * (3.1 + r() * 0.4), 0.1), 5.5 + r(), 0.8, side);
    // the trees of the water garden behind its fence, seen from the road: spaced, of all sizes, bamboo between
    for (let l = 8.5 + r() * 2; l < WIDE; l += 4.5 + r() * 3.5) {
      if (r() < 0.3) bamboo(at(6.4 - r() * 0.6, side * l, 0.1), 5 + r() * 2, 0.7 + r() * 0.5, side);
      else tree(at(5.5 - r() * 2.5, side * l, 0.1), 8 + r() * 6, 2.6 + r() * 1.6, side);
    }
    // the road and the railway run on: trees close them at the ends of the plan, pale
    for (let t = 7 + r() * 2; t < AXIS.wall - 0.4; t += 3.5 + r() * 2) tree(at(t, side * (WIDE + 3 - r() * 1.5), 0.1), 8 + r() * 3, 2.6 + r(), side, 1, null, 1.2);
  }


  // ---- the Grande Allée
  // the borders: on the canvas they are the dark the arches spring from, red on the right, blue on the left
  b.kind = KIND.borders;
  strip(G0, G1, 2 * 4.8, 0.075, 0.024, 2, (t) => {
    const side = r() < 0.5 ? -1 : 1, l = 1.7 + r() * 3.5;
    const high = (0.5 + 1.6 * fbm(t * 0.5 + side * 9, l * 0.6)) * (0.55 + 0.45 * (l - 1.7) / 3.5);
    const p = at(t, side * l, 0.1 + high * (0.25 + 0.75 * r()));
    const [c, c2] = leafOf(t, fbm(t * 0.33 + side * 20, l * 0.5), side);
    if (r() < 0.1) b.dab(at(t, side * 5.2, 0.1 + high * 0.4 * r()), lie(D), darkOf(t), darkOf(t), 0.3, 0.16, GROUND);
    else b.dab(p, up(), c, c2, 0.075, 0.024, r() < 0.3 ? DETAIL : COLOUR, 0, 0.01);
  });
  // nasturtiums creeping in over the gravel from both sides (giverny.org: at the end of the summer): the
  // green at the bottom corners of the canvas
  b.kind = KIND.nasturtiums;
  strip(G0, G1, 2 * 0.8, 0.06, 0.03, 1.6, (t) => {
    const side = r() < 0.5 ? -1 : 1;
    const p = at(t, side * (1.0 + r() * 0.8), 0.12 + r() * 0.15);
    if (r() < 0.62) b.dab(p, lie(D, 0.6), mix(R.green, R.teal, r() * 0.5), R.green, 0.06, 0.03, COLOUR);
    else b.dab(p, lie(D, 0.6), pick(r(), [R.path, 0.4], [R.red, 0.8], [R.ochre, 1]), R.path, 0.05, 0.03, DETAIL);
  });
  b.kind = -1;
  // The arches and their roses: fifteen, 3.8 m apart, 4.4 m wide and 3.6 m high (not from a source).
  // On the canvas the allée is a tunnel of arcs one inside the other, closed overhead, and nearly every
  // mark follows an arc: so here every stroke on an arch is long, and turns with it (its ends toward the
  // middle of the arch, as far as the arch itself turns over its length).
  const RISE = 2, HW = 2.2, CROWN = 1.6;
  const archColour = (l: number, y: number): [RGB, RGB] => {
    const k = r(), high = y > RISE + 0.6;
    if (high) return [pick(k, [R.mauve, 0.24], [R.maroon, 0.42], [R.violet, 0.6], [l < 0 ? R.blue : R.crimson, 0.72], [R.grey, 0.82], [R.teal, 0.92], [R.green, 1]), R.mauve];
    if (l < 0) return [pick(k, [R.blue, 0.3], [R.violet, 0.48], [R.maroon, 0.64], [R.green, 0.78], [R.grey, 0.88], [R.teal, 0.95], [R.crimson, 1]), R.violet];
    return [pick(k, [R.red, 0.26], [R.crimson, 0.46], [R.maroon, 0.62], [R.rust, 0.7], [R.green, 0.82], [R.mauve, 0.92], [R.teal, 1]), R.maroon];
  };
  b.group = GROUP.arches;
  for (let t0 = ARCH0; t0 < G1; t0 += SPAN) {
    /** a point of the arch, 0…1 from foot to foot, the way it runs there, and how sharply it turns (1/radius) */
    const curve = (q: number): [number, number, number, number, number] => {
      if (q < 0.25) return [-HW, (q / 0.25) * RISE, 0, 1, 0];
      if (q > 0.75) return [HW, ((1 - q) / 0.25) * RISE, 0, -1, 0];
      const a = ((q - 0.25) / 0.5) * Math.PI;
      const sx = HW * Math.sin(a), sy = CROWN * Math.cos(a), len = Math.hypot(sx, sy);
      const k = (HW * CROWN) / len ** 3; // the curvature of the ellipse there
      return [-HW * Math.cos(a), RISE + CROWN * Math.sin(a), sx / len, sy / len, k];
    };
    /** the stroke that follows the arch at q: its ends turn in, toward the middle of the arch */
    const along_arch = (q: number, len: number, extra = 0) => {
      const [l, y, tl, ty, k] = curve(q);
      // the inward normal of the arch at q: perpendicular to its run, toward its middle
      const nx = -ty, ny = tl; // run (tl, ty) turned a quarter left: for the near foot (going up) that is inward
      const side = nx * -l + ny * (RISE + CROWN * 0.3 - y) > 0 ? 1 : -1;
      const half = len * 3.9 * b.gain; // about half its length as drawn here (stroke.vert.glsl: canvas, year, wet)
      const amount = (half * k) / 0.76 + extra * (r() - 0.5);
      b.curlTo = [E[0] * nx * side * amount, ny * side * amount, E[2] * nx * side * amount];
      return [l, y, tl, ty] as const;
    };
    const mid = at(t0, 0, 2);
    const y0 = (q: number) => curve(q)[1];
    // the long pale drags that follow the arch over
    for (let i = 0, n = 10 * 1.2 * per(mid, 0.26, 0.012, 1.0); i < n; i++) {
      const q = 0.1 + r() * 0.8;
      const [l, y, tl, ty] = along_arch(q, 0.26, 0.6);
      b.dab(at(t0 + (r() - 0.5) * 1.4, l * (1 + (r() - 0.5) * 0.12), y + (r() - 0.5) * 0.3), [E[0] * tl, ty, E[2] * tl], pick(r(), [R.band, 0.55], [R.teal, 0.75], [R.grey, 0.88], [R.salmon, 1]), R.band, 0.26, 0.012, COLOUR);
    }
    // the mass of it: most on top, down to a pillar of roses at each foot, and across to the next arch
    for (let i = 0, n = 10 * 3.2 * per(mid, 0.13, 0.015, 2.2); i < n; i++) {
      const q = r();
      const thickAt = (y: number) => 0.3 + 0.3 * Math.min(1, y / RISE) + (y < 1.6 ? 0.2 : 0);
      if (r() < 0.12) { const [l, y] = curve(q); b.dab(at(t0, l, y), [0, 1, 0], darkOf(t0), darkOf(t0), 0.22, 0.12, GROUND); continue; } // the dark at its heart
      const [l, y, tl, ty] = along_arch(q, 0.13, y0(q) < RISE ? 1.1 : 0.5);
      const thick = thickAt(y);
      // over the top it reaches across to the next arch and closes the tunnel; at the feet it stays by the post
      const reach = y > RISE ? SPAN * 0.55 : 1.1;
      const over = y > RISE + 0.8 ? r() * 0.7 : 0; // and heaped on top, so no sky comes through
      const p = at(t0 + (r() - 0.5) * 2 * reach, l + (r() - 0.5) * 2 * thick, y + (r() - 0.5) * 2 * thick + over);
      // up the feet the marks sweep in toward the way and out again, as on the canvas, instead of standing as posts
      const sweep = y < RISE ? (r() - 0.5) * 1.6 : 0;
      const run: V3 = [E[0] * tl + D[0] * sweep, ty, E[2] * tl + D[2] * sweep];
      const [c, c2] = archColour(l, y);
      if (r() < 0.9) b.dab(p, run, c, c2, 0.13, 0.015, COLOUR, 0, 0.012);
      else { b.curlTo = null; b.dab(p, run, y > 2.6 ? R.salmon : pick(r(), [R.salmon, 0.4], [R.red, 0.8], [R.light, 1]), R.salmon, 0.05, 0.03, DETAIL, 0, 0.012); }
    }
  }
  // over the arches the roses meet: a roof of them the length of the allée, so that looking up there is
  // no sky (on the canvas there is none)
  // (close under it the marks are drawn small, near as they are, so it takes a thick coat; and its dark is
  // the green of the leaves, not ground laid in big flat patches, which from under it were holes the other way)
  strip(G0, G1, 6.4, 0.13, 0.015, 5, (t) => {
    const l = (r() - 0.5) * 6.4, y = RISE + CROWN + 0.1 + r() * 0.9 - (Math.abs(l) / 3.2) ** 2 * 0.8;
    const run: V3 = [E[0] + (r() - 0.5) * 0.6, (r() - 0.5) * 0.4, E[2] + (r() - 0.5) * 0.6];
    if (r() < 0.25) return b.dab(at(t, l, y + 0.15), run, mix(R.green, darkOf(t), r() * 0.6), R.teal, 0.13, 0.03, COLOUR, 0, 0.012);
    const [c, c2] = archColour(l, y);
    b.dab(at(t, l, y), run, c, c2, 0.13, 0.015, COLOUR, 0, 0.012);
  });
  // trees in the grass either side, close enough that through the gaps between the arches and over them it
  // is leaves, not the house at the end (it is not seen until the end of the allée)
  for (let t = G0 + 2; t < G1 - 3; t += 5.5) for (const side of [-1, 1]) {
    const foot = at(t + (r() - 0.5) * 3, side * (6.2 + r() * 3), 0.1);
    const high = 4.6 + r() * 1.8;
    stem(foot, high - 1.8, 0.3);
    head([foot[0], high, foot[2]], 2.6 + r() * 0.9, 2.3 + r() * 0.6, side);
  }
  // and at the top of the allée two trees whose heads meet over the way: looking up the allée, the end of
  // it is leaves; under them, the house opens up
  for (const side of [-1, 1]) {
    stem(at(G1 - 1.5, side * 3.4, 0.1), 4.6, 0.35);
    head(at(G1 - 1.5, side * 1.7, 7.4), 3.3, 2.3, side);
  }
  b.group = GROUP.way;
  // the two yews he kept at the top of the allée, nearest the house (giverny.org: "to please Alice")
  for (const side of [-1, 1]) {
    const foot = at(G1 + 1.4, side * 5.6, 0.1); // (where they stand is a guess: either side, clear of the way)
    stem(foot, 1.5, 0.5);
    // (on the canvas there is no blue in this corner: the dark of the yews is crimson and a deep green)
    head([foot[0], 4.6, foot[2]], 2.3, 4.2, side, () => pick(r(), [H.dark, 0.3], [H.crimson, 0.55], [[0.16, 0.3, 0.16], 0.8], [H.green, 0.92], [H.teal, 1]));
  }
  // the rose garden before the house: great round bushes, red and orange with green in them
  const bush = () => pick(r(), [H.red, 0.34], [H.orange, 0.56], [H.crimson, 0.7], [H.green, 0.86], [H.teal, 0.94], [H.cream, 1]);
  for (const [t, l, rad] of [[82, -8, 2.2], [86, 13, 2], [85.5, -11.5, 1.8], [79, 12.5, 1.6]]) {
    const foot = at(t, l, 0.1);
    stem(foot, 1.2, 0.3);
    head([foot[0], 0.9 + rad, foot[2]], rad, rad * 0.95, Math.sign(l), bush);
  }

  // round the house the marks are smaller and more of them: the canvas is thick with short dabs
  b.gain = 0.85;
  // the rose beds between the top of the allée and the house: low, red, crimson and orange, a little green
  // (the bottom half of the canvas). Not on the way.
  const rose = () => pick(r(), [H.red, 0.32], [H.crimson, 0.52], [H.orange, 0.7], [[0.55, 0.2, 0.3], 0.8], [H.green, 0.92], [H.teal, 1]);
  for (let t = G1 + 1.5; t < AXIS.house - 1.6; t += 1.3) {
    for (let l = -12; l < 13; l += 1.4) {
      if (Math.abs(l) < 2 || Math.hypot(t - 78.6, l - 0.3) < 2.6) continue; // the way, and where he stood
      const rad = 0.45 + r() * 0.35;
      head(at(t + (r() - 0.5) * 0.6, l + (r() - 0.5) * 0.6, 0.15 + rad), rad, rad * 0.8, Math.sign(l), rose, GROUP.beds);
    }
  }

  // ---- The Artist's House Seen from the Rose Garden, laid out from where he stood (HOUSE_STAND, main.ts): looking
  // up from the top of the allée, between the yews, the house over the roses. On the right a great round head on a stem, in
  // front of the right of the house, its top higher than the eaves; on the left, near him, a tall pillar of
  // roses from the ground to over his head. Both read off the canvas, placed from the stand; the rest is
  // the plan.
  {
    const dome = at(84.7, 6.2, 4.9);
    stem(at(84.7, 6.2, 0.1), 3, 0.4);
    head(dome, 1.7, 2.4, 1, () => pick(r(), [H.red, 0.26], [[0.62, 0.26, 0.14], 0.44], [H.crimson, 0.58], [H.orange, 0.7], [[0.45, 0.22, 0.16], 0.8], [H.green, 0.9], [H.teal, 1]));
    const pillar = at(PILLAR[0], PILLAR[1], 2.9);
    head(pillar, 0.55, 2.6, -1, () => pick(r(), [H.crimson, 0.3], [[0.16, 0.3, 0.16], 0.5], [H.red, 0.68], [H.green, 0.84], [H.teal, 0.92], [H.dark, 1]));
  }

  b.group = GROUP.house;
  // ---- the house. On the canvas wall and sky are one yellow; what tells it from the sky is the red of
  // the roof and the chimneys. Forty metres long (the plan); the heights and the windows are not from a source.
  const [F0, F1] = AXIS.front, FRONT = AXIS.house, EAVES = 6.6;
  const CHIMNEY = 2.6; // the one at the top left of the canvas (where the chimneys stood is not from a source)
  for (let i = 0, n = (F1 - F0) * EAVES * per(at(FRONT, 5, 3), 0.25, 0.08, 3); i < n; i++) {
    const l = F0 + r() * (F1 - F0), y = r() * EAVES;
    const p = at(FRONT, l, y);
    // bays 3.3 m apart, two floors: a dark pane with a shutter either side
    const bay = ((((l - F0) / 3.3) % 1) + 1) % 1, floor = y > 0.9 && y < 2.9 ? 1 : y > 3.9 && y < 5.6 ? 2 : 0;
    // (on the canvas no window is made out: the wall is one with the sky. A warmer patch where they are.)
    if (floor && bay > 0.3 && bay < 0.7 && r() < 0.5) b.dab(p, lie(E, 0.6), mix(H.orange, H.red, r() * 0.5), H.orange, 0.22, 0.08, COLOUR);
    else if (floor && bay > 0.2 && bay < 0.8 && r() < 0.15) b.dab(p, lie(E, 0.6), mix(H.green, H.teal, r()), H.teal, 0.2, 0.06, COLOUR);
    else if (r() < 0.2) b.dab(p, lie(E, 0.1), mix(H.orange, H.sky, r()), H.orange, 0.38, 0.2, GROUND);
    else b.dab(p, lie(E, 0.1), mix(H.cream, H.sky, r() * 0.8), H.cream, 0.25, 0.08, COLOUR);
  }
  for (let i = 0, n = (F1 - F0) * 3.4 * per(at(FRONT, 5, 8), 0.25, 0.08, 3); i < n; i++) {
    const u = r();
    // red only round the chimney he has on the left; elsewhere the roof is lost in the yellow, as on the canvas
    const l = F0 + r() * (F1 - F0), red = Math.abs(l - CHIMNEY) < 2.6;
    b.dab(at(FRONT + 0.2 + u * 2.6, l, EAVES + u * 2.6), lie(E, 0.08), red ? pick(r(), [H.roof, 0.55], [H.red, 0.8], [H.crimson, 1]) : mix(H.sky, H.orange, r() * 0.6), red ? H.orange : H.cream, 0.25, 0.08, r() < 0.2 ? GROUND : COLOUR);
  }
  for (const l of [F0 + 5, CHIMNEY, F1 - 5]) {
    for (let i = 0, n = 2 * 0.8 * per(at(FRONT, l, 10), 0.2, 0.07, 5); i < n; i++) b.dab(at(FRONT + 2.4, l + (r() - 0.5) * 0.8, EAVES + 2.4 + r() * 2), [0, 1, 0], r() < 0.6 ? H.roof : H.crimson, H.red, 0.2, 0.07, COLOUR);
  }
  // the balustrade and what climbs on it and up the wall
  // (the house was grown over with creeper and roses: on the canvas they are the red across its middle, up
  // to under the eaves; only the top of the wall is yellow)
  strip(F0, F1, 5.5, 0.1, 0.05, 2.5, (l) => {
    const climb = fbm(l * 0.4 + 5, 2) > 0.25 ? r() * (3.8 + 1.2 * fbm(l * 0.7, 4)) : 0;
    const p = at(FRONT - 1.3 + (climb ? 1.0 : 0) + (r() - 0.5) * 0.3, l, 0.3 + r() * 1.0 + climb);
    if (Math.abs(l - 1) < 1.3 && !climb) return; // the steps to the door
    const a = r() * 6.283; // round and round, as the bush
    b.dab(p, [Math.cos(a), Math.sin(a), (r() - 0.5) * 0.4], rose(), H.orange, 0.12, 0.05, r() < 0.4 ? DETAIL : COLOUR);
  });
  // and the yellow of the sky behind it: from down the allée it is the light at the end
  // (from his stand, looking up, it is all the top of the canvas: deep yellow and orange, pale only low down)
  // (only as wide and high as it is seen from his stand and round the house: from down the allée it was a
  // yellow wall over the arches)
  for (let i = 0, n = 70 * 30 * per(at(FRONT + 10, 5, 20), 1.2, 0.6, 3.6); i < n; i++) { // (patches every way cover less than level drags: more of them)
    const l = -30 + r() * 70, y = 4 + 30 * r() ** 1.3;
    const k = fbm(l * 0.1, y * 0.15);
    // (thinning out toward its ends, raggedly: from the side of the house its ends were straight cuts)
    if (ss(Math.abs(l - 5), 22, 35) > fbm(l * 0.35 + 11, y * 0.3 + 7) * 0.8 + r() * 0.35) continue;
    const col = Math.abs(l - 5) > 30 && r() < 0.5 ? H.violet : y > 14 ? mix(H.sky, H.orange, k * 0.7) : mix(H.sky, H.cream, k);
    // (laid every way, in patches, as the top of the canvas is: no long drags)
    b.dab(at(FRONT + 10 + y * 0.08, l, y), [r() - 0.5, r() - 0.5, (r() - 0.5) * 0.3], col, y > 14 ? H.orange : H.cream, 0.9, 0.75, GROUND);
  }


  // ---- the rest of the Clos Normand (CLOS, after the plan): its flower beds, the trees and the grass of its
  // lawns, the greenhouses, the barn and the studios, and the trees round it. Its ground, the paths and the
  // earth of the beds are not marks but beds of colour (sky.ts, createClosBeds): laid on them, only what stands.
  b.gain = 1.3;
  b.dabbing = null;
  /** greens away from the canvases: the garden's own, with a blue in the shade */
  const greens = () => pick(r(), [P.leafDark, 0.22], [P.leafMid, 0.45], [P.emerald, 0.6], [P.leafLight, 0.75], [P.yellowGreen, 0.86], [P.teal, 0.93], [P.blueGrey, 1]);
  const blossom = () => pick(r(), [P.white, 0.28], [P.pink, 0.52], [P.cream, 0.62], [P.leafMid, 0.84], [P.leafLight, 1]);
  // what he grew in them, in twos: tulips and wallflowers, irises, poppies, peonies, nasturtiums, asters
  const FLOWERS: [RGB, RGB][] = [
    [P.crimson, P.rose], [H.orange, P.yellow], [P.pink, P.white], [P.violet, P.blueGrey], [P.magenta, P.pink],
    [P.yellow, P.white], [R.red, H.orange], [P.iris, P.violet], [P.white, P.pink], [P.rose, P.violet], [R.salmon, P.cream],
  ];
  // the flower beds: a run of plants each, in one colour and a second, low at its edges and tall down its middle
  b.group = GROUP.beds;
  b.kind = KIND.beds;
  for (const [l0, l1, t0, t1] of CLOS.beds) {
    const [ca, cb] = FLOWERS[Math.floor(r() * FLOWERS.length)];
    const tall = 0.35 + r() * r() * 1.1, mid = at((t0 + t1) / 2, (l0 + l1) / 2, 0.5);
    const n = (l1 - l0) * (t1 - t0) * per(mid, 0.08, 0.03, 2.4);
    for (let i = 0; i < n; i++) {
      const u = r(), v = r(), t = t0 + u * (t1 - t0), l = l0 + v * (l1 - l0);
      const inward = Math.min(Math.min(u, 1 - u) * (t1 - t0), Math.min(v, 1 - v) * (l1 - l0));
      const h = tall * (0.45 + 0.55 * Math.min(1, inward / 0.7));
      if (r() < 0.5) {
        b.dab(at(t, l, 0.05 + r() * h * 0.85), up(), greens(), P.leafDark, 0.08, 0.025, COLOUR, 0, 0.008);
        continue;
      }
      const c = r() < 0.7 ? ca : cb;
      b.dab(at(t, l, h * (0.7 + 0.3 * r())), [r() - 0.5, (r() - 0.5) * 0.6, r() - 0.5], mix(c, P.white, r() * 0.15), mix(c, P.leafDark, 0.3), 0.06, 0.04, DETAIL, 0, 0.01);
    }
  }
  b.kind = -1;
  b.group = GROUP.way;
  // the grass of the lawns: its colour is its bed; a few blades on it, so it stands
  for (const [l0, l1, t0, t1] of CLOS.lawns) {
    const n = (l1 - l0) * (t1 - t0) * per(at((t0 + t1) / 2, (l0 + l1) / 2, 0.1), 0.16, 0.035, 0.35);
    for (let i = 0; i < n; i++) {
      const sun = r();
      b.dab(at(t0 + r() * (t1 - t0), l0 + r() * (l1 - l0), 0.06 + r() * 0.12), up(), sun > 0.6 ? P.grassBright : sun > 0.25 ? P.grassMid : P.grassDark, P.leafLight, 0.16, 0.035, COLOUR, 0, 0.008);
    }
  }
  // trees: the flowering trees of the west lawn, in rows, the lawn of the east round its round bed, the
  // corner of the east, and all round the garden, its edges and behind the house
  for (let t = 23 + r() * 2; t < 71; t += 6.5 + r() * 2)
    for (const l of [-27, -19.5, -12]) tree(at(t + (r() - 0.5) * 2, l + (r() - 0.5) * 2.4, 0.1), 4.8 + r() * 2.6, 2 + r() * 0.9, -1, 0, r() < 0.45 ? blossom : greens, 1.6);
  for (const [t, l] of [[44, 29.5], [44.5, 43], [30, 44], [28.5, 28.5]]) tree(at(t, l, 0.1), 6 + r() * 3, 2.6 + r(), 1, 0, greens, 1.6);
  for (const [t, l] of [[23, 52], [30, 60], [38, 54], [45, 62], [50, 51.5]]) tree(at(t, l, 0.1), 8 + r() * 4, 3 + r(), 1, 0, greens, 1.6);
  // the round bed in the east lawn: roses round a ring
  for (let a = 0; a < 6.283; a += 0.55) {
    const rad = 0.5 + r() * 0.25;
    head(at(31 + Math.cos(a) * 2.3, 36.4 + Math.sin(a) * 2.3, 0.15 + rad), rad, rad * 0.85, 1, () => pick(r(), [P.rose, 0.35], [P.crimson, 0.55], [P.pink, 0.7], [P.leafMid, 0.9], [P.leafDark, 1]), GROUP.beds, 1.6);
  }
  for (let t = AXIS.wall + 2 + r() * 2; t < 99; t += 6 + r() * 3) {
    tree(at(t, -75.5 + r() * 2, 0.1), 9 + r() * 5, 3 + r() * 1.4, -1, 0, greens, 1.2);
    tree(at(t + 2, 68.5 + r() * 2, 0.1), 9 + r() * 5, 3 + r() * 1.4, 1, 0, greens, 1.2);
  }
  for (let l = -73 + r() * 3; l < 67; l += 6.5 + r() * 3) {
    if (l > -34 && l < 44) continue; // (behind the house: the light he painted there, the yellow of the canvas)
    tree(at(99.5 + r() * 2, l, 0.1), 9 + r() * 5, 3 + r() * 1.4, Math.sign(l), 0, greens, 1.2);
  }
  // the greenhouses and the houses: boxes with a ridged roof, the ridge the long way, in straight marks
  const curled = b.curl;
  b.curl = null;
  const box = ([l0, l1, t0, t1, eaves, ridge]: number[], wall: (u: number, y: number) => [RGB, RGB], roof: () => [RGB, RGB], bars: number) => {
    const was = b.group;
    b.group = nextMass++;
    b.kind = KIND.house;
    const longT = t1 - t0 >= l1 - l0;
    const len = longT ? t1 - t0 : l1 - l0, wide = longT ? l1 - l0 : t1 - t0, hw = wide / 2;
    const pt = (u: number, w: number, y: number): V3 => (longT ? at(t0 + u, (l0 + l1) / 2 + w, y) : at((t0 + t1) / 2 + w, l0 + u, y));
    const U: V3 = longT ? D : E, Wv: V3 = longT ? E : D;
    const pitch = ridge - eaves, slope = Math.hypot(hw, pitch);
    const sides = len * eaves * 2, ends = wide * eaves * 2 + wide * pitch, roofs = len * slope * 2, all = sides + ends + roofs;
    // (counted for marks this size, laid half again longer and twice as wide: up close, from the paths beside
    // them, the glass was a scatter of panes with the sky between)
    const n = all * per(pt(len / 2, 0, eaves), 0.2, 0.06, 2.6);
    const jit = (v: V3, k: number): V3 => [v[0] + (r() - 0.5) * k, (r() - 0.5) * k * 0.5, v[2] + (r() - 0.5) * k];
    for (let i = 0; i < n; i++) {
      const k = r() * all;
      if (k < sides) {
        const u = r() * len, y = r() * eaves, [c, c2] = wall(u, y);
        b.dab(pt(u, r() < 0.5 ? -hw : hw, y), jit(U, 0.15), c, c2, 0.3, 0.12, COLOUR);
      } else if (k < sides + ends) {
        const w = (r() - 0.5) * wide, y = r() * (eaves + pitch * (1 - Math.abs(w) / hw)), [c, c2] = wall(w + len, y);
        b.dab(pt(r() < 0.5 ? 0 : len, w, y), jit(Wv, 0.15), c, c2, 0.3, 0.12, COLOUR);
      } else {
        const q = r(), side = r() < 0.5 ? -1 : 1, [c, c2] = roof();
        b.dab(pt(r() * len, side * hw * (1 - q), eaves + pitch * q), jit(U, 0.1), c, c2, 0.32, 0.13, r() < 0.15 ? GROUND : COLOUR);
      }
    }
    // the frame: white bars up the walls and over the roof
    if (bars) {
      for (let u = 0; u <= len + 0.01; u += bars) for (const side of [-1, 1]) {
        for (let y = 0.5; y < eaves; y += 0.25) b.dab(pt(u, side * (hw + 0.02), y), [0, 1, 0], P.white, P.cream, 0.18, 0.05, DETAIL);
        for (let q = 0; q < 1; q += 0.25 / slope) b.dab(pt(u, side * (hw * (1 - q) + 0.02), eaves + pitch * q + 0.03), [Wv[0] * -side * hw, pitch, Wv[2] * -side * hw], P.white, P.cream, 0.18, 0.05, DETAIL);
      }
      for (let u = 0; u < len; u += 0.25) b.dab(pt(u, 0, ridge + 0.03), U, P.white, P.cream, 0.18, 0.06, DETAIL);
    }
    b.group = was;
    b.kind = -1;
  };
  const pane = (): [RGB, RGB] => [pick(r(), [P.sky, 0.32], [P.white, 0.5], [P.mint, 0.66], [P.blueGrey, 0.82], [P.padLilac, 0.92], [P.leafLight, 1]), P.cloud];
  // glass: the sky in the roof, and through the walls the green of what grows inside, pane by pane
  const wallPane = (u: number): [RGB, RGB] => {
    const k = fbm(Math.floor(u / 1.1) * 3.7, 2);
    return r() < 0.55 ? [mix(pick(r(), [P.leafMid, 0.4], [P.emerald, 0.7], [P.teal, 1]), P.sky, 0.25 + 0.4 * k), P.leafMid] : pane();
  };
  const roofPane = (): [RGB, RGB] => [pick(r(), [P.sky, 0.3], [P.blueGrey, 0.55], [P.white, 0.75], [P.waterBlue, 1]), P.sky];
  for (const g of CLOS.glass) box(g, (u, y) => (y < 0.5 ? [pick(r(), [R.rust, 0.5], [R.maroon, 0.8], [R.stone, 1]), R.rust] : wallPane(u)), roofPane, 1.1);
  // the houses: pink walls, green shutters, a roof of slate or tile (the outbuilding)
  const pinkWall = (): RGB => pick(r(), [[0.86, 0.62, 0.56], 0.4], [[0.9, 0.74, 0.64], 0.7], [[0.78, 0.53, 0.5], 0.9], [P.cream, 1]);
  const shutters = (u: number, y: number): [RGB, RGB] => {
    const bay = (((u / 3.2) % 1) + 1) % 1, floor = (y > 1 && y < 2.4) || (y > 3.3 && y < 4.6);
    if (floor && bay > 0.3 && bay < 0.7) return r() < 0.6 ? [mix(P.emerald, P.teal, r()), P.leafDark] : [mix(P.darkViolet, P.blueGrey, r()), P.darkViolet];
    return [pinkWall(), P.cream];
  };
  const slate = (): [RGB, RGB] => [pick(r(), [[0.42, 0.44, 0.5], 0.45], [[0.52, 0.52, 0.56], 0.75], [[0.34, 0.35, 0.42], 1]), [0.5, 0.5, 0.55]];
  const tile = (): [RGB, RGB] => [pick(r(), [[0.62, 0.3, 0.22], 0.5], [[0.5, 0.24, 0.2], 0.8], [[0.72, 0.42, 0.3], 1]), [0.62, 0.3, 0.22]];
  box(CLOS.houses[0], shutters, slate, 0);
  // the studio of the Water Lilies: tall, light from the north through glass in its roof
  box(CLOS.houses[1], (u, y) => (y > 4.2 ? pane() : [mix(pinkWall(), P.cream, 0.5), P.cream]), () => (r() < 0.45 ? pane() : slate()), 0);
  box(CLOS.houses[2], shutters, tile, 0);
  b.curl = curled;
  b.group = GROUP.way;

  b.gain = 1.3;

  // ---- the sky over all of it: low enough to stand at the ends of the road. (Left out now, as the one
  // over the pond: sky.ts. The same numbers drawn, so nothing after it moves.)
  b.group = GROUP.sky;
  b.hole = () => true;
  b.dabbing = null;
  b.fromCanvas = null;
  b.year = () => SKY_YEAR;
  // (over the whole garden, the east of the pond too: from its far end the rings of a sky over the allée were
  // near enough to be seen one by one, bars across the sky)
  const zenith: V3 = [22, 0, 45], rad = 130;
  // in rings, each dab lapping the next and the ring below: no gaps (a dab is drawn 16 m by 7)
  for (let e = 0.02; e < 1.5; e += 0.045) {
    const n = Math.max(6, Math.ceil((6.283 * rad * Math.cos(e)) / 7.5));
    for (let i = 0; i < n; i++) {
      const a = ((i + r()) / n) * 6.283, ee = e + (r() - 0.5) * 0.03;
      const p: V3 = [zenith[0] + Math.cos(a) * Math.cos(ee) * rad, Math.sin(ee) * rad, zenith[2] + Math.sin(a) * Math.cos(ee) * rad];
      const k = fbm(a * 3 + 9, ee * 6);
      b.dab(p, [-Math.sin(a), 0.15 * (r() - 0.5), Math.cos(a)], mix(mix(P.sky, P.cloud, k), P.cream, Math.max(0, 0.5 - ee * 2)), P.cloud, 10.3 / b.gain, 4.5 / b.gain, GROUND);
    }
  }
  b.gain = 1;
  b.hole = null;
}

// ---- the east of the pond: the water garden beyond the bridge, as it is today
//
// Out of the timeline: none of the canvases on it is of this water. He had the pond dug out east in 1901 (and
// again about 1910), and painted it from 1903 on, the Nymphéas: so it is in their year, 1903–08, and the
// shader gives its water their colours (stroke.vert.glsl, nympheas). Laid out on OpenStreetMap (© OpenStreetMap
// contributors, ODbL), turned into the garden's metres on the bridge and the Grande Allée, which the plan and
// the code agree on to 30 cm, and turned about the bridge (TURN): he stood west of it, so the water of today
// is beyond it, its east away from him and its north on his left.
//
// It is one pond with his: the water runs on under the bridge, and under the wall of leaves behind it, out of
// his picture, into the east of it. Round the water the loop of the plan's paths: from the north foot of the
// bridge, past the willows, along the north shore between the water and the road, over the footbridge at the
// far end, back down the south shore, and round the west end of his, behind where he stood (WEST).
export const EAST_YEAR = Y(1905.5); // (strokes.ts knows the strokes of the east by it)
/** The plan as OpenStreetMap has it, x/z on the bridge and the axis with the east toward +z: turned about the bridge. */
const turned = (pts: [number, number][]) => pts.map(([x, z]): [number, number] => [-x, -z]);
/** The Bassin aux nymphéas (OSM way 111577525), x/z; its west end, round the bridge, is his water: cut off under the wall of leaves,
 * and on the right, where the wall is taken down (opened), brought up toward the bridge, as it is. */
export const EAST_POND = turned([
  [-36.8, 77.1], [-29.1, 74.9], [-26.8, 73.9], [-24.8, 71.5], [-24.1, 67.9], [-22.1, 61.3], [-18.7, 56.9], [-15.9, 54.2],
  [-14.0, 52.3], [-12.2, 50.1], [-11.0, 46.9], [-10.2, 41.8], [-7.5, 35.3], [-1.7, 17.6], [1.0, 7.2], [0.6, 6.4], [-1.5, 5.9], [-4.0, 6.2], [-6.0, 4.6], [-7.4, 4.0], [-7.6, 6.2], [-6.2, 8.7],
  [-9.2, 11.0], [-12.5, 11.9], [-16.5, 12.6], [-20.7, 14.6], [-23.5, 17.2], [-27.0, 20.8], [-30.1, 27.2], [-32.8, 32.6],
  [-33.9, 37.7], [-34.4, 40.2], [-38.5, 46.5], [-41.8, 53.2], [-44.1, 59.0], [-45.5, 63.7], [-46.1, 67.8], [-43.9, 74.0],
  [-42.0, 76.1], [-40.2, 77.0],
]);
/**
 * The path round it (OSM 111577541, the footbridge 111577543 at the far end, 111577552, 111577539), from the
 * north foot of the bridge to its south foot: it leaves the way to the house past the first willow, out of his
 * picture, as the wall of leaves stands right behind the bridge.
 */
const LOOP = turned([
  [4.2, 0.0], [6.5, 0.9], [7.0, 3.6], [5.9, 7.4], [4.4, 10.6], [3.7, 14.5], [1.2, 17.0], [-1.3, 22.9], [-3.5, 32.4], [-6.8, 39.7],
  [-8.9, 46.8], [-9.4, 49.4], [-11.8, 52.3], [-14.5, 55.0], [-17.6, 57.9], [-19.7, 61.9], [-20.6, 67.1], [-24.0, 73.7],
  [-29.1, 77.2], [-35.3, 79.3], [-43.6, 78.1], [-46.4, 73.4], [-46.8, 68.4], [-47.0, 61.9], [-44.4, 55.3], [-42.1, 49.4],
  [-40.1, 45.6], [-38.1, 39.2], [-36.2, 35.5], [-33.4, 31.7], [-30.4, 22.5], [-28.1, 19.2], [-25.7, 16.3], [-23.1, 14.4],
  [-19.4, 11.6], [-15.6, 10.3], [-12.8, 9.4], [-10.7, 7.7], [-9.6, 6.1], [-9.0, 3.4], [-9.1, 0.0],
]);
/** The footbridge at the far end: from, to. */
const EAST_BRIDGE = turned([[-43.6, 78.1], [-35.3, 79.3]]) as [[number, number], [number, number]];
/**
 * The path round the west end of the water, where he stood: on the plan it comes down from the north foot of
 * the bridge along the water, round its end, and back along the south of it to the bridge, by the stream. Laid
 * after the plan, not OpenStreetMap, round his bank (which is his canvas's, and not to the plan's scale): from
 * the way to the house, down outside his left bank, behind him, up outside his right one to the south shore.
 */
const WEST: [number, number][] = [
  [-6.5, -0.9], [-10.6, 2.5], [-11.4, 7.5], [-9.4, 12.0], [-4.5, 13.8], [1.0, 14.2], [6.0, 13.8], [11.5, 12.6],
  [13.2, 7.5], [12.6, 2.8], [10.8, -0.8], [9.6, -6.1],
];
const inPoly = (poly: [number, number][], x: number, z: number) => {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, zi] = poly[i], [xj, zj] = poly[j];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
};
/** How far from a polyline (closed: back to its first point). */
const toLine = (poly: [number, number][], x: number, z: number, closed: boolean) => {
  let best = Infinity;
  for (let i = 0, n = poly.length - (closed ? 0 : 1); i < n; i++) {
    const [ax, az] = poly[i], [bx, bz] = poly[(i + 1) % poly.length];
    const dx = bx - ax, dz = bz - az, k = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz)));
    const ex = x - ax - dx * k, ez = z - az - dz * k;
    best = Math.min(best, ex * ex + ez * ez);
  }
  return Math.sqrt(best); // (squared until here: Math.hypot is slow, and this runs for every mark tried in the east)
};
/** How far from the path round the east (not its way back over the bridge, which closes it as a ring). */
const toLoop = (x: number, z: number) => toLine(LOOP, x, z, false);
const toWest = (x: number, z: number) => toLine(WEST, x, z, false);
/** How far from a path of the water garden. */
const toPath = (x: number, z: number) => Math.min(toLoop(x, z), toWest(x, z));
/** How far to the shore of the water. */
const toShore = (x: number, z: number) => toLine(EAST_POND, x, z, true);
/** The water of the east (his own, painted from his canvas, is not of it: it runs on into it under the wall of leaves). */
export const onEastWater = (x: number, z: number) => inPoly(EAST_POND, x, z);
/** The paths that are laid as a bed of sand, not in marks (sky.ts, createPathBed): round the water, behind him,
 * and up from the bridge to the fence under the trees. Not where he stood: that is his canvas. */
export const onPathBed = (x: number, z: number) => {
  const t = along(x, z);
  // (round his pond none: his canvas. But up from the foot of the bridge, behind it from his eye, the path)
  if (onEastWater(x, z) || (inPocket(x, z) && t < 0)) return 0;
  // 1 on the path, going to nothing half a metre out from its edge (under the grass laid there)
  const fade = (d: number, half: number) => Math.max(0, Math.min(1, 1 - (d - half) / 1.0));
  const up = t > -0.6 && t < AXIS.fence ? fade(Math.abs(aside(x, z)), 0.85) : 0;
  return Math.max(up, t <= 6.5 ? fade(toPath(x, z), 1.0) : 0);
};
export const PATH_BOUNDS = (() => {
  const xs = [...LOOP, ...WEST].map((p) => p[0]), zs = [...LOOP, ...WEST].map((p) => p[1]);
  const [fx, fz] = [AXIS.x + DX * AXIS.fence, AXIS.z + DZ * AXIS.fence];
  return [Math.min(...xs, fx, AXIS.x) - 2, Math.max(...xs, fx, AXIS.x) + 2, Math.min(...zs, fz, AXIS.z) - 2, Math.max(...zs, fz, AXIS.z) + 2];
})();

// ---- the Clos Normand, all of it, after the painted plan of the garden (a plan of about 1900, the Clos above
// the road and the water garden below it): the allée up the middle to the house, and either side of it the
// beds, the lawns, the greenhouses and the studios. Laid out on the plan at 0.31 m to its pixel across and
// 0.30 m up it, the allée on its axis and the wall at the road, which puts the house where the allée has it.
// In metres along the axis from the north foot of the bridge (t) and to the right going up (l): [l0, l1, t0, t1].
type Rect = [number, number, number, number];
const CLOS = {
  /** the whole of it, wall to the trees behind the house */
  all: [-73, 66, AXIS.wall, 99] as Rect,
  /** its paths: gravel */
  paths: [
    [-72, 65, 17.6, 19.2], // inside the wall, the whole width
    [-50, 48, 73.8, 75.4], // across, under the beds by the house
    [-50.6, -49, 19.2, 96], [-32.2, -30.6, 19.2, 73.8], // the west's two, up from the wall
    [24.8, 26.4, 19.2, 73.8], [46.4, 48, 19.2, 96], // and the east's
    [7, 46.4, 47.4, 48.8], [7, 46.4, 61, 62.4], // across the beds of the east
    [-72, -50.6, 51.8, 53.4], // to the greenhouses
    [-49, -15, 88.6, 90.2], [26, 46.4, 88.6, 90.2], // either side of the house
    [27, 46.4, 79.4, 96], // the yard by the studio
  ] as Rect[],
  /** grass: the lawn of the west with its trees, the lawn of the east with the round bed in it */
  lawns: [[-30.6, -7.6, 19.2, 73.8], [26.4, 46.4, 27, 47.4], [-72, -50.6, 74, 76.5], [48, 66, 19.2, 52]] as Rect[],
  /** glass: the two greenhouses of the west, the big one at the top of the east; ridges up the plan */
  glass: [[-69.5, -65.5, 54.5, 72, 2.2, 3.4], [-63, -57.5, 54.5, 72, 2.4, 3.8], [53.5, 63.5, 76.5, 92.5, 2.8, 4.6]] as [number, number, number, number, number, number][],
  /** buildings: the barn at the top of the west, the studio of the Water Lilies on the east, the outbuilding by the yard */
  houses: [[-70, -53, 77.5, 93, 5.5, 9], [51, 63.5, 55, 65, 5.2, 7.6], [37, 46, 90.6, 96.5, 4.5, 7]] as [number, number, number, number, number, number][],
  /** flower beds, each a run of plants: worked out below */
  beds: [] as Rect[],
};
{
  const B = CLOS.beds;
  /** beds running up the plan, `wide` across with `gap` between, in [l0, l1] from t0 to t1 */
  const rows = (l0: number, l1: number, t0: number, t1: number, wide: number, gap: number) => {
    for (let l = l0; l + wide <= l1 + 0.01; l += wide + gap) B.push([l, l + wide, t0, t1]);
  };
  /** beds running across, `deep` up the plan */
  const across = (l0: number, l1: number, t0: number, t1: number, deep: number, gap: number) => {
    for (let t = t0; t + deep <= t1 + 0.01; t += deep + gap) B.push([l0, l1, t, t + deep]);
  };
  rows(-71, -51.2, 19.8, 51.2, 1.4, 0.8); // the kitchen strip of the west, narrow beds
  across(-48.6, -40.9, 19.8, 73.2, 3.4, 0.9); // the west's beds by the path, in two columns
  across(-40.1, -32.6, 19.8, 73.2, 3.4, 0.9);
  // the paint box of the east: long narrow beds up the plan, broken where the paths cross them
  for (const [t0, t1] of [[19.8, 46.8], [49.4, 60.4], [63, 73.2]]) {
    rows(10.6, 24.4, t0, t1, 1.5, 0.8);
    if (t1 < 47) rows(26.8, 46, t0, 26.4, 1.5, 0.8); // (below the east lawn)
    else rows(26.8, 46, t0, t1, 1.5, 0.8);
  }
  across(-48.6, -15.4, 76, 88, 2.2, 0.9); // under the house, west of it
  across(14, 26, 76, 88, 2.2, 0.9); // and east of it, beside the yard
  rows(-72, -50.8, 94, 97, 1.6, 0.9); // and a last row behind the barn
}
const inRect = (t: number, l: number, [l0, l1, t0, t1]: number[], m = 0) => l > l0 - m && l < l1 + m && t > t0 - m && t < t1 + m;
/** how far out of a rect, 0 inside */
const outOf = (t: number, l: number, [l0, l1, t0, t1]: number[]) => {
  const a = Math.max(0, l0 - l, l - l1), c = Math.max(0, t0 - t, t - t1);
  return Math.sqrt(a * a + c * c);
};
const fadeOut = (d: number, w: number) => Math.max(0, Math.min(1, 1 - d / w));
const nearest = (t: number, l: number, rects: number[][]) => {
  let d = Infinity;
  for (const r of rects) d = Math.min(d, outOf(t, l, r));
  return d;
};
/** The ground of the Clos Normand, as the beds under its strokes take it (sky.ts, createClosBeds): 0…1 each. */
export const closGround = (x: number, z: number) => {
  const t = along(x, z), l = aside(x, z);
  // (the road and the railway too, to the ends of the plan: between the two gardens, the whole width)
  return inRect(t, l, [-76, 69, AXIS.fence + 0.3, 108]) ? 1 : 0;
};
export const closLawn = (x: number, z: number) => {
  const t = along(x, z), l = aside(x, z);
  return inRect(t, l, CLOS.all, 2) ? fadeOut(nearest(t, l, CLOS.lawns), 0.5) : 0;
};
export const closEarth = (x: number, z: number) => {
  const t = along(x, z), l = aside(x, z);
  return inRect(t, l, CLOS.all, 2) ? fadeOut(nearest(t, l, CLOS.beds) - 0.15, 0.4) : 0;
};
export const closPath = (x: number, z: number) => {
  const t = along(x, z), l = aside(x, z);
  if (t > AXIS.road[0] - 0.3 && t < AXIS.road[1] + 0.3 && l > -76 && l < 69) return t < AXIS.road[0] || t > AXIS.road[1] ? 0.6 : 1; // the road
  return inRect(t, l, CLOS.all, 2) ? fadeOut(nearest(t, l, CLOS.paths), 0.8) : 0;
};
/** Where you can walk in the Clos Normand: its paths, its lawns. */
const closWalk = (t: number, l: number) => inRect(t, l, CLOS.all) && (CLOS.paths.some((r) => inRect(t, l, r, 0.3)) || CLOS.lawns.some((r) => inRect(t, l, r, -0.5)));
/** The ground of the water garden, its land between the water and the fence, as a bed under its strokes
 * (sky.ts, createGroundBed): where nothing is laid it was bare, the dark under the sky. Not the water, and
 * not round his pond, which is his canvas. */
export const gardenGround = (x: number, z: number) => {
  const t = along(x, z), l = aside(x, z);
  if (t > AXIS.fence + 0.3 || Math.abs(l) > 76) return 0;
  if (x > -20 && x < 16 && z > -1.6 && z < 24 && t < 0) return 0; // (up from the bridge's foot: ground)
  return onEastWater(x, z) ? 0 : 1;
};
export const GARDEN_BOUNDS = (() => {
  const xs = EAST_POND.map((p) => p[0]), zs = EAST_POND.map((p) => p[1]);
  const c = [at(AXIS.fence, -77), at(AXIS.fence, 77), at(-10, -77), at(-10, 77)];
  return [Math.min(...xs, ...c.map((p) => p[0])) - 12, Math.max(...xs, ...c.map((p) => p[0])) + 12, Math.min(...zs, ...c.map((p) => p[2])) - 12, Math.max(...zs, ...c.map((p) => p[2])) + 12];
})();
export const CLOS_BOUNDS = (() => {
  const c = [at(AXIS.fence, -77), at(AXIS.fence, 70), at(109, -77), at(109, 70)];
  return [Math.min(...c.map((p) => p[0])), Math.max(...c.map((p) => p[0])), Math.min(...c.map((p) => p[2])), Math.max(...c.map((p) => p[2]))];
})();
/** The bounds of that water, x0 x1 z0 z1 (for its bed, main.ts). */
export const EAST_BOUNDS = [Math.min(...EAST_POND.map((p) => p[0])) - 1, Math.max(...EAST_POND.map((p) => p[0])) + 1, Math.min(...EAST_POND.map((p) => p[1])) - 1, Math.max(...EAST_POND.map((p) => p[1])) + 1];
/** Within `d` of that water. */
const nearEastWater = (x: number, z: number, d: number) =>
  onEastWater(x, z) || onEastWater(x + d, z) || onEastWater(x - d, z) || onEastWater(x, z + d) || onEastWater(x, z - d);
/** How far into the east of the pond (0 round the pond he painted, 1 past it): beyond the bridge and its wall of leaves. */
const eastOf = (x: number, z: number) => ss(-z, 7, 11) * (1 - ss(along(x, z), 5.5, 7)); // (the north shore path comes to 5 m up the axis)
/** His pond, inside its wall of leaves: the east paints none of it. */
const inPocket = (x: number, z: number) => Math.hypot(x, z - 4) < 9.6 && z < 8.4;
/** The land round the end of his pond, left of it and behind him: a lawn, open. */
const between = (x: number, z: number) => ((z >= 8.4 && x < 14) || (x <= -9.8 && x > -18)) && z > -6 && z < 24 && along(x, z) < 5.5;
/** On the way to the house, or beside it: no trees of the east there. */
const onWay = (x: number, z: number) => {
  const t = along(x, z);
  return t > -1 && t < 20 && Math.abs(aside(x, z)) < 7;
};

function east(b: Brush) {
  const r = b.rand;
  b.vary = 1;
  b.gain = 1.2;
  b.year = () => EAST_YEAR;
  b.dabbing = null;
  b.fromCanvas = null;
  b.curl = null;
  b.hole = null;
  // how many strokes a square metre takes: they are drawn larger the further from where he stood (as in axis)
  const COVER = (1 + 1.7 * ss(EAST_YEAR, 0, 1)) * (1 + 1.3 * ss(EAST_YEAR, 0, 1));
  // (round where he stood the marks would be laid a quarter of their size, and sixteen times as many: here, out
  // of his picture, no smaller than this, and laid that much larger)
  const NEAR = 0.7, grown = (p: V3) => Math.max(1, NEAR / scaleAt(p));
  const per = (p: V3, len: number, wid: number, coats: number) => {
    const c = Math.min(1.6, Math.max(NEAR, scaleAt(p)));
    return coats / (len * wid * 1.4 * b.gain * b.gain * c * c * COVER);
  };
  const up = (): V3 => [(r() - 0.5) * 0.6, 1, (r() - 0.5) * 0.3];
  const toEye = (p: V3): V3 => [VANTAGE.eye[0] - p[0], 0, VANTAGE.eye[2] - p[2]];
  const X0 = -22, X1 = 56, Z0 = -90, Z1 = 30, CELL = 2;
  const parts: Record<string, number> = {};
  let counted = b.n;
  const tally = (name: string) => { parts[name] = (parts[name] ?? 0) + b.n - counted; counted = b.n; };
  const lit = (x: number, z: number, y = 0) => fbm(x * 0.21 + 40, z * 0.21 + y * 0.3);

  // ---- his water out past where it is laid from the canvas (water): on the right at his feet it opens out
  // wide toward him, below the reeds, and ended there in the bare ground. Laid as his is, in the canvas's
  // colours from the nearest of it, in the year of his bank. (Here, and not in water(): what is laid there
  // keeps its place in the run of random numbers, and so the canvas stroke for stroke what it was.)
  b.year = (p) => pondYear(p[2]);
  b.group = GROUP.water;
  b.kind = KIND.water;
  for (let i = 0; i < 90000; i++) {
    const z = 3.5 + r() * (WATER.z1 + 0.15 - 3.5), x0 = bankX(-1, z), x1 = bankX(1, z);
    const x = x0 + r() * (x1 - x0);
    const [u, v] = onCanvas(x, z);
    if (u > LAID.U0 && u < LAID.U1 && v > LAID.V0 && v < LAID.V1) continue; // (laid already)
    const p: V3 = [x, 0, z];
    const f = dist(p) / VANTAGE.eye[1];
    const seen = painted(Math.min(1, Math.max(0, u)), Math.min(1, Math.max(0, v)));
    const column = fbm(x * 0.9 + 3, z * 0.3) * 0.7 + fbm(x * 0.3, z * 0.8 + 11) * 0.3;
    let c = column < 0.42 ? mix(P.waterDark, P.waterMid, column / 0.42) : mix(P.waterMid, P.waterLight, Math.min(1, (column - 0.42) / 0.45));
    if (seen) c = mix(c, seen[0], 0.55);
    // (under the reeds of the bank, the dark of them)
    const under = Math.exp(-Math.min(x1 - x, x - x0, WATER.z1 + 0.15 - z) / 0.6);
    c = mix(c, P.deepGreen, 0.6 * under);
    if (r() < 0.14) { b.dab(p, toEye(p), pick(r(), [P.deepGreen, 0.45], [P.waterDark, 0.75], [P.darkViolet, 1]), P.waterDark, 0.22 * f, 0.15, GROUND, REFLECTION, 0.01); continue; }
    b.dab(p, toEye(p), c, r() < 0.5 ? mix(c, P.waterYellow, 0.2) : mix(c, P.waterTeal, 0.3), (0.06 + r() * 0.05) * f, 0.05, COLOUR, REFLECTION, 0.012);
  }
  b.year = () => EAST_YEAR;

  // ---- the ground, cell by cell: water, the path, grass
  for (let cx = X0; cx < X1; cx += CELL) for (let cz = Z0; cz < Z1; cz += CELL) {
    const mid: V3 = [cx + CELL / 2, 0, cz + CELL / 2];
    const pathD = toPath(mid[0], mid[2]);
    const wet = [[0, 0], [1, 0], [0, 1], [1, 1], [0.5, 0.5]].some(([u, v]) => onEastWater(cx + u * CELL, cz + v * CELL));
    if (pathD > 20 && !wet) continue;
    if (!wet && (inPocket(mid[0], mid[2]) || along(mid[0], mid[2]) > 6.5)) continue; // his pond, and the way to the house
    // water (its bed under it, sky.ts: what shows between)
    b.group = GROUP.water;
    b.kind = KIND.eastWater;
    tally('ground');
    for (let i = 0, n = CELL * CELL * per(mid, 0.08, 0.05, 1.4); i < n; i++) {
      const x = cx + r() * CELL, z = cz + r() * CELL;
      if (!onEastWater(x, z)) continue;
      const p: V3 = [x, 0, z];
      const shore = toShore(x, z);
      // what the water holds: under its banks the trees, dark; out in it the sky
      const column = fbm(x * 0.9 + 3, z * 0.12) * 0.7 + fbm(x * 0.3, z * 0.5 + 11) * 0.3;
      const dark = Math.exp(-shore / 3.5);
      // laid for his eye, as round his pond: drawn out as far as the water is foreshortened from there, so that
      // laid again for yours (stroke.vert.glsl) a mark is as long as it is here and not a sliver
      const f = dist(p) / VANTAGE.eye[1];
      if (r() < 0.14 + 0.2 * dark) { b.dab(p, toEye(p), pick(r(), [P.deepGreen, 0.45], [P.waterDark, 0.75], [P.darkViolet, 1]), P.waterDark, 0.22 * f, 0.15, GROUND, REFLECTION, 0.01); continue; }
      let c = column < 0.45 ? mix(P.waterDark, P.waterMid, column / 0.45) : mix(P.waterMid, P.waterLight, Math.min(1, (column - 0.45) / 0.4));
      c = mix(c, P.deepGreen, 0.6 * dark);
      if (r() < 0.25 * (1 - dark)) c = mix(P.waterBlue, P.cloud, r() * 0.7); // the sky in it
      b.dab(p, toEye(p), c, r() < 0.5 ? mix(c, P.waterYellow, 0.2) : mix(c, P.waterTeal, 0.3), (0.06 + r() * 0.05) * f, 0.05, COLOUR, REFLECTION, 0.012);
    }
    tally('water');
    // the pads: islands out from the banks, open water down the middle. Green and blue-green rafts here, in
    // long flat smears: the pale ones of 1899 on the blue read as flowers
    b.group = GROUP.pads;
    b.kind = KIND.eastPads;
    for (let i = 0, n = CELL * CELL * per(mid, 0.12, 0.02, 1.4); i < n; i++) {
      const x = cx + r() * CELL, z = cz + r() * CELL;
      if (!onEastWater(x, z)) continue;
      const shore = toShore(x, z);
      const island = fbm(x * 0.32 + 7, z * 0.2 + 3) * 0.7 + noise(x * 1.1, z * 0.8 + 5) * 0.3 - 0.47 + 0.2 * Math.exp(-(((shore - 3) / 2.5) ** 2));
      if (island < 0 || r() > island * 6) continue;
      const tone = fbm(x * 0.15 + 20, z * 0.15) + (r() - 0.5) * 0.3;
      const base = pick(tone, [P.padGreen, 0.4], [P.emerald, 0.55], [P.padTeal, 0.75], [P.yellowGreen, 0.88], [P.mint, 1]);
      // (not laid flat: from the path the water is seen along, and a flat pad is a line. A short level mark that
      // faces you is what he put down for a pad seen from the bank, made smaller the further from where he stood
      // it is, which would draw it larger)
      const len = (0.22 + r() * 0.18) * 10 / Math.max(10, dist([x, 0, z]));
      if (r() < 0.5) b.dab([x, 0.015, z + 0.03], [1, 0, (r() - 0.5) * 0.1], mix(P.deepGreen, P.darkViolet, r()), P.waterDark, len, len * 0.22, COLOUR, 0, 0.004);
      for (let k = 0; k < 2; k++) {
        const c = mix(base, r() < 0.25 ? P.mint : P.leafLight, r() * 0.4);
        b.dab([x + (r() - 0.5) * 0.08, 0.03 + k * 0.012, z - k * 0.02], [1, 0, (r() - 0.5) * 0.1], k ? mix(c, P.yellowGreen, 0.3) : c, mix(base, P.teal, 0.4), len * (0.7 + r() * 0.5), len * 0.2, DETAIL, 0, 0.004);
      }
      // and a flower now and then where they are thick
      // (a mark that stands up is drawn larger the further it is from where he stood: a flower out here is laid
      // that much smaller, to be a flower's size)
      if (island > 0.12 && r() < 0.008) {
        const c = pick(r(), [P.white, 0.45], [P.pink, 0.85], [P.rose, 1]), k = 10 / Math.max(10, dist([x, 0, z]));
        for (let d = 0; d < 5; d++) {
          const a = r() * 6.283;
          b.dab([x + Math.cos(a) * 0.05, 0.05 + Math.sin(a) * 0.03, z], [Math.cos(a + 1.57), Math.sin(a + 1.57), 0], mix(c, P.white, d ? 0 : 0.6), P.pink, 0.05 * k, 0.035 * k, LIGHT);
        }
      }
    }
    tally('pads');
    // the path, and the grass of the banks
    b.group = GROUP.banks;
    b.kind = KIND.eastLawn;
    for (let i = 0, n = CELL * CELL * per(mid, 0.2, 0.05, 1.8); i < n; i++) {
      const x = cx + r() * CELL, z = cz + r() * CELL;
      if (onEastWater(x, z) || inPocket(x, z) || along(x, z) > 6.5) continue;
      const d = between(x, z) ? Math.min(toPath(x, z), 6) : toPath(x, z);
      if (d > 20) continue;
      if (d > 12) {
        // past the banks, under the trees: only the dark they stand in, in big marks
        if (r() < 0.12) b.dab([x, 0.06, z], [(r() - 0.5), 0, (r() - 0.5)], pick(r(), [P.deepGreen, 0.4], [P.leafDark, 0.7], [P.darkViolet, 0.85], [P.umber, 1]), P.leafDark, 0.45, 0.3, GROUND, 1);
        continue;
      }
      const sun = lit(x, z);
      if (d < 1.0) continue; // the path: its bed, smudged sand (sky.ts, createPathBed)
      const p: V3 = [x, 0.1 + r() * 0.12, z], g = grown(p);
      if (r() < 0.1) { b.dab([x, 0.08, z], up(), pick(r(), [P.deepGreen, 0.55], [P.grassDark, 0.8], [P.umber, 1]), P.leafDark, 0.3 * g, 0.16 * g, GROUND, 0, 0.006); continue; }
      const k = fbm(x * 0.7, z * 0.9 + 20);
      const c = sun > 0.6 ? mix(P.grassMid, P.grassBright, k) : k < 0.6 ? mix(P.grassDark, P.grassMid, k / 0.6) : mix(P.grassMid, P.yellowGreen, (k - 0.6) / 0.4);
      b.dab(p, up(), c, r() < 0.3 ? P.emerald : P.leafLight, (0.16 + r() * 0.06) * g, 0.045 * g, COLOUR, 0, 0.008);
    }
  }

  tally('ground');
  // ---- reeds and irises along the banks (not under the wall of leaves, where it runs on into his)
  b.group = GROUP.banks;
  b.kind = KIND.eastReeds;
  for (let i = 0; i < EAST_POND.length; i++) {
    const [ax, az] = EAST_POND[i], [bx, bz] = EAST_POND[(i + 1) % EAST_POND.length];
    const len = Math.hypot(bx - ax, bz - az);
    for (let s = 0; s < len; s += 1.6 + r() * 2.4) {
      const k = s / len, x = ax + (bx - ax) * k, z = az + (bz - az) * k;
      if (Math.hypot(x, z - 4) < 10.5 || r() < 0.35) continue;
      const tall = 0.5 + r() * 0.9;
      clump(b, [x, 0.05, z], tall, 0.6 + r() * 0.5, Math.round(10 + 14 * tall), P.grassDark, r() < 0.5 ? P.grassBright : P.teal, 0.25);
      if (r() < 0.25) for (let d = 0; d < 6; d++) b.dab([x + (r() - 0.5) * 0.4, tall * 0.8 + r() * 0.2, z + (r() - 0.5) * 0.4], up(), pick(r(), [P.violet, 0.5], [P.darkViolet, 0.75], [P.iris, 1]), P.violet, 0.05, 0.035, LIGHT);
    }
  }

  tally('reeds');
  // ---- the footbridge at the far end: green, like his (the plan has five more like it on the stream)
  b.group = GROUP.bridge;
  b.kind = KIND.eastBridge;
  {
    const [[ax, az], [bx, bz]] = EAST_BRIDGE;
    const len = Math.hypot(bx - ax, bz - az), ux = (bx - ax) / len, uz = (bz - az) / len, nx = -uz, nz = ux;
    for (let i = 0, n = len * 900; i < n; i++) {
      const s = r() * len, w = (r() - 0.5) * 1.6, part = r();
      const x = ax + ux * s + nx * w, z = az + uz * s + nz * w;
      if (part < 0.5) b.dab([x, 0.32, z], [nx, 0, nz], mix(P.bridge, P.bridgeUnder, r() * 0.5), P.bridgeShade, 0.12, 0.04, COLOUR, 0, 0.002);
      else {
        const side = r() < 0.5 ? -0.8 : 0.8, y = 0.35 + (r() < 0.5 ? 0.85 : 0.45) + (r() - 0.5) * 0.04;
        const post = r() < 0.2;
        b.dab([ax + ux * s + nx * side, post ? 0.35 + r() * 0.9 : y, az + uz * s + nz * side], post ? [0, 1, 0] : [ux, 0, uz], pick(r(), [P.bridge, 0.5], [P.bridgeLight, 0.8], [P.bridgeShade, 1]), P.bridgeLilac, 0.12, 0.025, DETAIL, 0, 0.002);
      }
    }
  }

  tally('bridge');
  b.kind = KIND.eastTrees;
  // ---- trees: a mass round a point, its dark inside it, lit from above and the south-west
  const mass = (c: V3, rx: number, ry: number, rz: number, weep = 0, big = 1) => {
    const was = b.group;
    b.group = nextMass++;
    const n = 9 * Math.max(rx, rz) * ry * per(c, 0.1 * big, 0.022 * big, 1.0);
    for (let i = 0; i < n; i++) {
      const a = r() * 6.283, v = r() * 2 - 1, w = Math.sqrt(1 - v * v), q = 0.75 + r() * 0.25;
      const p: V3 = [c[0] + Math.cos(a) * w * rx * q, c[1] + v * ry * q, c[2] + Math.sin(a) * w * rz * q];
      if (p[1] < 0.1) continue;
      if (r() < 0.14) { b.dab([c[0] + (p[0] - c[0]) * 0.5, c[1] + (p[1] - c[1]) * 0.5, c[2] + (p[2] - c[2]) * 0.5], up(), under(r()), P.leafDark, 0.3, 0.18, GROUND, 0, 0.006); continue; }
      const sun = 0.5 + 0.5 * v - 0.25 * Math.sin(a) + (lit(p[0], p[2], p[1]) - 0.5);
      const col = sun > 0.75 ? pick(r(), [P.leafLight, 0.4], [P.yellowGreen, 0.7], [P.sap, 0.9], [P.lemon, 1]) : sun > 0.4 ? pick(r(), [P.leafMid, 0.45], [P.emerald, 0.7], [P.sap, 0.85], [P.teal, 1]) : pick(r(), [P.leafDark, 0.45], [P.deepGreen, 0.7], [P.blueGrey, 0.85], [P.darkViolet, 1]);
      // a weeping one hangs: its strokes run down
      const t: V3 = weep > 0 && r() < weep ? [(r() - 0.5) * 0.2, -1, (r() - 0.5) * 0.2] : [-Math.sin(a) + (r() - 0.5) * 0.6, (r() - 0.5) * 0.8, Math.cos(a) + (r() - 0.5) * 0.6];
      b.dab(p, t, col, mix(col, P.leafDark, 0.3), (weep > 0 ? 0.16 : 0.1) * big, 0.022 * big, r() < 0.3 ? DETAIL : COLOUR, 0, 0.01);
    }
    b.group = was;
  };
  const trunk = (x: number, z: number, high: number) => {
    for (let i = 0, n = high * 0.4 * per([x, 1, z], 0.25, 0.06, 3); i < n; i++) b.dab([x + (r() - 0.5) * 0.35, r() * high, z + (r() - 0.5) * 0.35], [0, 1, 0], pick(r(), [P.umber, 0.5], [P.maroon, 0.8], [P.darkViolet, 1]), P.russet, 0.25, 0.06, COLOUR);
  };
  // round the outside of the loop, a wall of trees: the garden's own, then the road's and the meadow's
  for (let i = 0; i < LOOP.length; i++) {
    const [ax, az] = LOOP[i], [bx, bz] = LOOP[(i + 1) % LOOP.length];
    const len = Math.hypot(bx - ax, bz - az), ux = (bx - ax) / len, uz = (bz - az) / len;
    for (let s = 0; s < len; s += 5 + r() * 4) {
      const k = s / len, px = ax + (bx - ax) * k, pz = az + (bz - az) * k;
      // outward: away from the water (the loop is the other way round on the plan: try both, keep the dry one)
      for (const side of [-1, 1]) for (const row of [0, 1]) {
        // two rows: the near one on stems, the far one bigger and taller, with bushes under it, so that the
        // view ends in leaves and not in the sky between stems
        const off = row ? 9 + r() * 5 : 3.5 + r() * 3.5, x = px - uz * side * off, z = pz + ux * side * off;
        if (inPoly(LOOP, x, z) || toLoop(x, z) < 2.8) continue;
        if (along(x, z) > AXIS.fence - 1.5) continue; // (not over the fence: the road is walked now, and the Clos has its own)
        if (between(x, z) || inPocket(x, z) || onWay(x, z) || toWest(x, z) < 2.8 || nearEastWater(x, z, 1.5)) continue; // (the lawn round his pond stays open, the way up is clear, and none stand in the water)
        const rad = row ? 3.6 + r() * 2.4 : 2.2 + r() * 1.8, high = row ? 6 + r() * 6 : 3.5 + r() * 3.5;
        if (!row || r() < 0.3) trunk(x, z, high * 0.6);
        // (seen from the path and no nearer: the far row in marks twice the size, the near one half again)
        mass([x, high, z], rad, rad * (0.8 + r() * 0.5), rad, 0, row ? 2 : 1.5);
        if (row) mass([x + (r() - 0.5) * 3, rad * 0.5 + 0.4, z + (r() - 0.5) * 3], rad * 0.9, rad * 0.6, rad * 0.9, 0, 2);
      }
    }
  }
  // and outside the path round the west end, behind where he stood: the same, away from his pond
  for (let i = 0; i < WEST.length - 1; i++) {
    const [ax, az] = WEST[i], [bx, bz] = WEST[i + 1];
    const len = Math.hypot(bx - ax, bz - az), ux = (bx - ax) / len, uz = (bz - az) / len;
    for (let s = 0; s < len; s += 5 + r() * 4) {
      const k = s / len, px = ax + (bx - ax) * k, pz = az + (bz - az) * k;
      const side = -uz * px + ux * (pz - 4) > 0 ? 1 : -1; // (the side away from the middle of his pond)
      for (const row of [0, 1]) {
        const off = row ? 9 + r() * 5 : 3.5 + r() * 3.5, x = px - uz * side * off, z = pz + ux * side * off;
        if (toPath(x, z) < 2.8 || Math.hypot(x, z - 4) < 12 || onWay(x, z) || nearEastWater(x, z, 1.5) || along(x, z) > AXIS.fence - 1.5) continue;
        const rad = row ? 3.6 + r() * 2.4 : 2.2 + r() * 1.8, high = row ? 6 + r() * 6 : 3.5 + r() * 3.5;
        if (!row || r() < 0.3) trunk(x, z, high * 0.6);
        mass([x, high, z], rad, rad * (0.8 + r() * 0.5), rad, 0, row ? 2 : 1.5);
        if (row) mass([x + (r() - 0.5) * 3, rad * 0.5 + 0.4, z + (r() - 0.5) * 3], rad * 0.9, rad * 0.6, rad * 0.9, 0, 2);
      }
    }
  }
  // on the banks between the path and the water: willows that hang over it, and bushes
  for (let i = 0; i < LOOP.length; i++) {
    const [ax, az] = LOOP[i];
    if (r() < 0.45) continue;
    for (let tries = 0; tries < 6; tries++) {
      const x = ax + (r() - 0.5) * 8, z = az + (r() - 0.5) * 8;
      if (!inPoly(LOOP, x, z) || inPocket(x, z) || onWay(x, z) || nearEastWater(x, z, 0.5) || toLoop(x, z) < 2.2) continue;
      if (r() < 0.45) {
        const high = 5 + r() * 3;
        trunk(x, z, high);
        mass([x, high - 1, z], 3, 3.2, 3, 0.7);
      } else mass([x, 0.9, z], 1.2 + r(), 0.9, 1.2 + r());
      break;
    }
  }
  // outside the wall of leaves round the pond he painted (foliage): it is painted to be seen from in it, and
  // from the far end of the water its back was a block of the dark under the leaves. Tall trees round it.
  for (let a = -0.95; a <= 0.05; a += 0.16 + r() * 0.06) {
    const R = 12.5 + r() * 2.5, x = Math.sin(a) * R, z = 4 - Math.cos(a) * R;
    if (toLoop(x, z) < 3.5 || onWay(x, z) || nearEastWater(x, z, 1)) continue;
    const high = 9 + r() * 5, rad = 3.5 + r() * 1.5;
    mass([x, high, z], rad, rad * 1.1, rad, 0, 2.5);
    mass([x + (r() - 0.5) * 2, high * 0.45, z + (r() - 0.5) * 2], rad * 0.9, rad * 0.7, rad * 0.9, 0, 2.5);
  }
  tally('trees');
  if (import.meta.env.DEV) console.info('east', JSON.stringify(parts));
  b.year = (p) => pondYear(p[2]);
  b.gain = 1;
  b.kind = -1;
}

export function paintGarden(seed = 1899): Strokes {
  const b = new Brush(seed);
  const tally: Record<string, number> = {};
  for (const [name, paint] of Object.entries({ foliage, banks, water, bridge, east, axis })) {
    const before = b.n;
    // the way out of the pond, to the north: a gap in the trees and the bank. It is outside the canvas.
    b.hole = name === 'foliage' ? (p) => gap(p) || opened(p) : name === 'banks' ? gap : null;
    b.group = { foliage: GROUP.trees, banks: GROUP.banks, water: GROUP.water, bridge: GROUP.bridge, axis: GROUP.way }[name] ?? 0;
    paint(b);
    tally[name] = b.n - before;
  }
  if (import.meta.env.DEV) console.info('strokes', tally);
  return b.done();
}

// ---- the late canvases as fields (baked.ts): each has a camera in the garden, where he painted it from.
// A stroke in the place of a canvas is projected into that camera, and takes from the canvas there its
// colour, a second colour from just across the mark, the way his marks run there, and how much they run
// one way (long drags where they do, short where they turn every way).

export type CanvasMark = { col: RGB; col2: RGB; dir: V3; coh: number; k: number };
type Grid = { w: number; h: number; px: Uint8Array };
const grids: Record<string, Grid> = {};
for (const [name, g] of Object.entries(BAKED)) {
  const bin = atob(g.data), px = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) px[i] = bin.charCodeAt(i);
  grids[name] = { w: g.w, h: g.h, px };
}
type Cam = { pos: V3; fwd: V3; right: V3; up: V3; tanV: number; tanH: number };
/** A camera as main.ts has it: yaw about y (0 looks down −z), pitch up, vertical field of view in degrees. */
function canvasCam(pos: V3, yaw: number, pitch: number, fov: number, aspect: number): Cam {
  const fwd: V3 = [-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch)];
  const right: V3 = [Math.cos(yaw), 0, -Math.sin(yaw)];
  const up: V3 = [right[1] * fwd[2] - right[2] * fwd[1], right[2] * fwd[0] - right[0] * fwd[2], right[0] * fwd[1] - right[1] * fwd[0]];
  const tanV = Math.tan((fov * Math.PI) / 360);
  return { pos, fwd, right, up, tanV, tanH: tanV * aspect };
}
const aimed = (from: V3, to: V3, fov: number, aspect: number) => {
  const d = [to[0] - from[0], to[1] - from[1], to[2] - from[2]];
  return canvasCam(from, Math.atan2(-d[0], -d[2]), Math.atan2(d[1], Math.hypot(d[0], d[2])), fov, aspect);
};
/** The yaw that looks up the axis, toward the house. */
export const AXIS_YAW = Math.PI / 2 - TURN;
const CAMS: Record<string, Cam> = {
  // Weeping Willow, 1918–19: on the north shore, under the ropes of the first willow, looking back at its trunk
  // toward the water (the timeline's station)
  willow: aimed(WILLOW_EYE, [WILLOWS[0].x, 3.0, WILLOWS[0].z], 50, 3600 / 2991),
  // Path under the Rose Arches, 1920–22: from in the allée, down it
  arches: canvasCam(at(30, 0, 1.5), AXIS_YAW, 0.05, 50, 2839 / 2998),
  // The Artist's House Seen from the Rose Garden: from HOUSE_STAND (main.ts)
  house: canvasCam(at(78.6, 0.3, 1.5), AXIS_YAW - 0.48, 0.3, 50, 3365 / 2955),
};
function fromCanvas(name: string, p: V3, k: number): CanvasMark | null {
  const c = CAMS[name], g = grids[name];
  const d = [p[0] - c.pos[0], p[1] - c.pos[1], p[2] - c.pos[2]];
  const z = d[0] * c.fwd[0] + d[1] * c.fwd[1] + d[2] * c.fwd[2];
  if (z < 0.3) return null;
  const u = 0.5 + (d[0] * c.right[0] + d[1] * c.right[1] + d[2] * c.right[2]) / z / c.tanH / 2;
  const v = 0.5 - (d[0] * c.up[0] + d[1] * c.up[1] + d[2] * c.up[2]) / z / c.tanV / 2;
  if (u < 0.02 || u > 0.98 || v < 0.02 || v > 0.98) return null; // (not the very edge: the frame and the wall are in the photographs)
  // (and going from it toward the edge: a mark just in and one just out were a straight cut through a crown)
  k *= ss(Math.min(u, 1 - u, v, 1 - v), 0.02, 0.14);
  const x = Math.min(g.w - 1, Math.floor(u * g.w)), y = Math.min(g.h - 1, Math.floor(v * g.h));
  const o = (y * g.w + x) * 8, px = g.px;
  const th = (px[o + 6] / 255) * Math.PI;
  // the way on the canvas (x right, y down), as a way in the garden facing that camera
  const cx = Math.cos(th), cy = -Math.sin(th);
  const dir: V3 = [c.right[0] * cx + c.up[0] * cy, c.right[1] * cx + c.up[1] * cy, c.right[2] * cx + c.up[2] * cy];
  return { col: [px[o] / 255, px[o + 1] / 255, px[o + 2] / 255], col2: [px[o + 3] / 255, px[o + 4] / 255, px[o + 5] / 255], dir, coh: px[o + 7] / 255, k };
}

// ---- where you are, for the timeline

export type Place = { name: string; canvas: string | null; at: string };
/**
 * What the place you stand in is called, and the canvas its strokes are in the colours of (RESEARCH.md,
 * "The walk"). `at` names the canvas on the timeline. Between the canvases there is none: he painted nothing there.
 */
export function placeOf(x: number, z: number): Place {
  if (onDeck(x, z)) return { name: 'The Japanese bridge', canvas: null, at: 'bridge' };
  const t = along(x, z), l = Math.abs(aside(x, z));
  const out = t > 6 ? 1 : ss(t, 0.5, 5) * (1 - ss(l, 2, 5));
  if (eastOf(x, z) > 0.5) return { name: 'The water-lily pond', canvas: 'Water Lilies, 1903–08', at: 'water' };
  if (out < 0.4) {
    // the water is in the colours of 1899 at his bank, of the Nymphéas from 1903 on, nearer the bridge
    if (z > 6.5) return { name: 'His bank', canvas: 'The Japanese Footbridge, 1899', at: 'bank' };
    return pondYear(z) < Y(1902.5) // (as the year is shown, rounded)
      ? { name: 'The water-lily pond', canvas: 'The Japanese Footbridge, 1899', at: 'bank' }
      : { name: 'The water-lily pond', canvas: 'Water Lilies, 1903–08', at: 'water' };
  }
  if (t < AXIS.fence) return { name: 'Under the willows', canvas: 'Weeping Willow, 1918–19', at: 'willow' };
  if (t < AXIS.wall) return { name: 'The railway and the road', canvas: null, at: 'road' };
  if (t < AXIS.allee[0]) return { name: 'The Clos Normand', canvas: null, at: 'gate' };
  if (t < AXIS.allee[1]) return { name: 'The Grande Allée', canvas: 'Path under the Rose Arches, 1920–22', at: 'allee' };
  return { name: 'The house', canvas: "The Artist's House Seen from the Rose Garden, 1922–24", at: 'house' };
}

/** A point by the axis of the Grande Allée, metres from the north foot of the bridge and to the east of it: x and z. */
export const onAxis = (t: number, l = 0): [number, number] => {
  const p = at(t, l);
  return [p[0], p[2]];
};
