// The meadow the bees fly out to: flowers growing inwards from a big sphere round the ball, their heads to the hive.
// Made the way a game makes creatures from parts: a species is a few choices (a stem, its bend and leaves; a flower,
// its petals, how many, how long, how pointed, cupped or curled, in how many rings, its middle, its sepals; how the
// flowers sit on the stem, one alone, or many in an umbel, a spray or a spike; its colours), and a
// plant is one of its species, turned, a little bigger or smaller, a little lighter or darker. The species are those of
// a meadow sown from seed (`KNOWN`), each set by hand after the real one. They grow in patches, a species leading each.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export type Rand = () => number;
/** a seeded random (?flowerseed= on the page and in the lab: the same meadow) */
export const seeded = (seed: number): Rand => {
  let s = Math.max(1, Math.floor(seed)) % 2147483647;
  return () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646;
};
/** what the lab (?flowers) leaves for the page to use (in dev): its seed, species and layout (v: which species they are) */
export type Saved = { v: number; seed: number; species: Species[]; layout: typeof LAYOUT };
export const SAVED = 'hive-flowers', SAVED_V = 5;
const PETALS = ['#f5b8d0', '#c58df0', '#7d9cf5', '#ffffff', '#ffd23f', '#ff7a45', '#e8508f', '#b9a6ff', '#ff9ec7', '#5fc4f0'];
const MIDDLES = ['#ffcc1f', '#4a2a12', '#ff9d1c', '#fff4c2', '#7a3d0c'];
const GREENS = ['#5f9e3a', '#7bb34a', '#4d8a3b', '#8fbf5a'];
/** the same number between 0 and 1 for the same i and r: a petal's own unevenness, each time */
const hash = (i: number, r: number) => ((Math.sin(i * 12.9898 + r * 78.233) * 43758.5453) % 1 + 1) % 1;

/** a strip bent along its length: a petal, a sepal or a leaf, out along +x, up +y. `width(u)` across, at u along, 0 to
 * 1; coloured from `base` to `tip` (with an `eye`, sharply: the base colour over that share of it). L by W quads */
function blade(len: number, width: (u: number) => number, rise: number, curl: number, hollow: number, base: THREE.Color, tip: THREE.Color, eye = 0, L = 6, W = 3, crinkle = 0) {
  const pos: number[] = [], col: number[] = [], idx: number[] = [];
  const c = new THREE.Color();
  let x = 0, y = 0;
  for (let i = 0; i <= L; i++) {
    const u = i / L;
    if (i > 0) {
      const a = rise + curl * u, ds = len / L; // (its angle up out of the flat, rising and curling along it)
      x += Math.cos(a) * ds;
      y += Math.sin(a) * ds;
    }
    c.copy(base).lerp(tip, eye > 0 ? Math.min(1, Math.max(0, (u - eye) / 0.12)) : Math.pow(u, 0.7));
    for (let j = 0; j <= W; j++) {
      const v = (j / W) * 2 - 1, w = width(u) / 2;
      pos.push(x, y + hollow * w * (v * v - 0.3) + crinkle * w * u * Math.sin(u * 17 + v * 4 + len * 3), v * w); // (a little hollow across: a spoon; crinkled towards its edge, as tissue)
      col.push(c.r, c.g, c.b);
    }
  }
  for (let i = 0; i < L; i++)
    for (let j = 0; j < W; j++) {
      const a = i * (W + 1) + j, b = a + W + 1;
      idx.push(a, b, a + 1, a + 1, b, b + 1);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  return g;
}

const painted = (g: THREE.BufferGeometry, color: THREE.Color) => {
  g.deleteAttribute('uv');
  g.deleteAttribute('normal'); // (all made again once merged)
  const n = g.getAttribute('position').count, col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) col.set([color.r, color.g, color.b], i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
};

/** how the flowers sit on the stem: one alone at its top; many on rays from one point (an umbel: coriander; with
 * umbellets, an umbel of umbels: dill, fennel); on forking twigs (a spray: gypsophila); up a stalk (a spike: lucerne);
 * or no flowers, a tuft of grass (its blades `florets`, as long as `height`, as wide as `leafW`, leaning out by `bend`,
 * bending over by `curl`) */
export type Form = 'single' | 'umbel' | 'spray' | 'spike' | 'grass';
export const FORMS: Form[] = ['single', 'umbel', 'spray', 'spike', 'grass'];
/** a species, as the choices it is made of (the lab, ?flowers, sets them by hand) */
export type Species = {
  name?: string;
  form: Form; florets: number; umbellet: number; reach: number; // how its flowers sit; how many (an umbel: its rays); so many to each ray's own little umbel (1: none); how far out they go, cm
  petal: string; base: string; inner: string; middle: string; green: string; eye: number; // colours: a petal at its tip and its base, an inner ring's tips, the middle, the stem; how sharply the base colour ends (an eye: the share of the petal it covers)
  height: number; bend: number; thick: number; // the stem: cm, how far it leans over (a share of its height), cm
  leaves: number; leafLen: number; leafW: number; // up to three, cm
  disc: number; dome: number; // the middle: cm, how domed (with no petals: a bead, a bud)
  rings: number; count: number; // petals: rings of them, so many to a ring
  len: number; wide: number; widest: number; point: number; // a petal: cm, how wide for its length, where widest, how pointed
  rise: number; curl: number; hollow: number; // how it rises out of the flat, curls along, is hollow across
  stack: number; shrink: number; ruffle: number; // a ring inside another: how much more it rises, how much shorter; how uneven the petals are
  sepals: number; sepalLen: number; sepalW: number; // green under the petals: how many, cm, how wide for their length
  common: number; // how common in the meadow, against the others (1: as any)
  size: number; // its flowers, times as large as set (the stem as it is)
  stamens: number; // dark threads round the middle, so many (a poppy's)
  leads: number; // how often it leads a patch, for how common it is (0: never, only one here and there: no clumps)
};
type Choice = Exclude<keyof Species, 'name' | 'form' | 'petal' | 'base' | 'inner' | 'middle' | 'green'>;
/** the ranges each choice is drawn from (and the lab's sliders go over) */
export const RANGES: Record<Choice, [number, number, number?]> = {
  florets: [1, 40, 1], umbellet: [1, 12, 1], reach: [0.8, 6],
  eye: [0, 0.4], height: [5, 13], bend: [-0.15, 0.35], thick: [0.05, 0.2],
  leaves: [0, 2, 1], leafLen: [1.5, 4], leafW: [0.15, 1.2],
  disc: [0.3, 0.8], dome: [0.3, 0.9], rings: [1, 3, 1], count: [0, 16, 1],
  len: [1.2, 3.6], wide: [0.35, 1.05], widest: [0.5, 1.4], point: [0.4, 1.3],
  rise: [-0.1, 0.8], curl: [-0.64, 0.96], hollow: [0.2, 0.8],
  stack: [0.2, 0.5], shrink: [0.18, 0.35], ruffle: [0, 0.2],
  sepals: [0, 24, 1], sepalLen: [0.5, 3], sepalW: [0.03, 0.5], common: [0.2, 2], size: [0.3, 3], stamens: [0, 60, 1], leads: [0, 1],
};
/** a species drawn at random; `like` one: its name, how its flowers sit and how big they are kept */
export function randomSpecies(rand: Rand, like?: Species): Species {
  const pick = <T,>(a: T[]) => a[Math.floor(rand() * a.length)];
  const s = { form: 'single', petal: pick(PETALS), middle: pick(MIDDLES), green: pick(GREENS) } as Species;
  for (const [k, [lo, hi, step]] of Object.entries(RANGES) as [Choice, [number, number, number?]][])
    s[k] = step ? lo + Math.floor(rand() * (hi - lo + 1)) : lo + (hi - lo) * rand();
  s.count = rand() < 0.6 ? [5, 5, 6, 8][Math.floor(rand() * 4)] : Math.max(3, s.count); // (five and its neighbours are what flowers mostly have)
  s.florets = s.umbellet = 1;
  s.size = like?.size ?? 1;
  s.leads = 1;
  if (rand() < 0.8) s.stamens = 0;
  s.base = deepen(s.petal, 0.1 + 0.3 * rand());
  s.inner = s.petal;
  if (rand() < 0.7) s.eye = 0;
  if (rand() < 0.75) s.sepals = 0;
  if (like && like.form !== 'single') {
    const k = like.len / s.len; // (small flowers stay small)
    Object.assign(s, { name: like.name, form: like.form, florets: like.florets, umbellet: like.umbellet, reach: like.reach, len: like.len, disc: s.disc * k, sepalLen: s.sepalLen * k });
  } else if (like) s.name = like.name;
  return s;
}

/** a colour a little deeper: a petal's base, when not set */
const deepen = (colour: string, deep: number) => '#' + new THREE.Color(colour).offsetHSL(0, 0.1, -deep).getHexString();
/** a species saved before a choice was added: the choice as it was then (`deep`: how much deeper the base was, before it had its own colour) */
export const complete = ({ deep = 0.08, ...sp }: Partial<Species> & { deep?: number }): Species => {
  const s = { form: 'single', florets: 1, umbellet: 1, reach: 2, eye: 0, sepals: 0, sepalLen: 1.5, sepalW: 0.1, stack: 0.35, shrink: 0.28, ruffle: 0, common: 1, size: 1, stamens: 0, leads: 1, ...sp } as Species;
  s.base ??= deepen(s.petal, deep);
  s.inner ??= s.petal;
  return s;
};
const sown = (sp: Partial<Species> & { deep?: number }) => complete({ bend: 0.08, rings: 1, rise: 0.2, curl: 0.1, hollow: 0.3, widest: 1, point: 0.5, stack: 0.35, shrink: 0.28, ruffle: 0.05, ...sp });

/** the meadow's species: a meadow sown from seed, each set by hand after the real one (the small single flowers
 * common, the tall many-flowered ones, dill, fennel, coriander, gypsophila, rare: `common`) (the flowers of the many-flowered
 * ones small, as they are: a dill umbel is a hundred little yellow buttons) */
export const KNOWN: Record<string, Species> = {
  // corncockle (klätt, Agrostemma githago): five broad petals, pale inside, rose-magenta out to their edge, and five
  // long thin green sepals reaching out past them, on a tall thin stem with narrow leaves
  corncockle: sown({
    name: 'klätt', common: 4.8, size: 0.7, petal: '#c0408a', base: '#fbeef5', middle: '#fbeef5', green: '#6b9a4c',
    height: 4.95, thick: 0.08, leaves: 2, leafLen: 2.6, leafW: 0.25,
    disc: 0.3, dome: 0.5, count: 5, len: 1.8, wide: 0.85, widest: 1.3, point: 0.5, rise: 0.25, curl: 0.05,
    sepals: 5, sepalLen: 2.5, sepalW: 0.09,
  }),
  // dill (Anethum graveolens): a wide umbel of umbels: rays from one point, each ending in a little umbel of yellow
  // buttons, on a tall blue-green stem with leaves like threads
  dill: sown({
    name: 'dill', common: 0.2, size: 0.45, form: 'umbel', florets: 14, umbellet: 9, reach: 3.4, petal: '#e3d21f', middle: '#dccd22', green: '#76a24e',
    height: 20.25, thick: 0.11, leaves: 2, leafLen: 3, leafW: 0.15,
    disc: 0.13, dome: 0.9, count: 0, len: 0.3,
  }),
  // borage (gurkört, Borago officinalis): a few stars of five pointed bright-blue petals, paler at heart, green sepals
  // showing between them, and in the middle a second star, small, white at its base and dark violet at its points,
  // standing up into a cone; on a stout hairy grey-green stem with big rough leaves
  borage: sown({
    name: 'gurkört', common: 2.4, size: 0.7, form: 'spray', florets: 6, reach: 1.8, petal: '#3f6fe0', base: '#a9bdf5', inner: '#3a1f48', middle: '#3a1f48', green: '#6d9a5a',
    height: 10.4, thick: 0.13, leaves: 2, leafLen: 3, leafW: 1.2,
    disc: 0.08, dome: 1.6, rings: 2, count: 5, len: 1, wide: 0.5, widest: 0.8, point: 1.3, rise: -0.1, curl: 0.1, hollow: 0.2,
    stack: 1.15, shrink: 0.6, sepals: 5, sepalLen: 0.8, sepalW: 0.3,
  }),
  // pot marigold (ringblomma, Calendula officinalis): two rings of many rays, yellow-orange at heart, orange out to
  // their tips, round a broad yellow-orange middle, on a short stem
  calendula: sown({
    name: 'ringblomma', common: 0.18, size: 1.16, petal: '#ff7a0a', base: '#ffb52a', middle: '#f5a516', green: '#5f9a3c',
    height: 8.05, thick: 0.12, leaves: 2, leafLen: 1.8, leafW: 0.7,
    disc: 0.75, dome: 0.45, rings: 2, count: 16, len: 1.6, wide: 0.28, widest: 1.1, point: 0.3, rise: 0.08, curl: -0.05, hollow: 0.2,
    stack: 0.15, shrink: 0.15, ruffle: 0.1,
  }),
  // cornflower (blåklint, Centaurea cyanus): a ring of blue funnels, widest at their ragged ends, round a dark violet
  // middle, on a thin grey-green stem
  cornflower: sown({
    name: 'blåklint', common: 4.8, size: 0.6, petal: '#2f5fe6', middle: '#3a2a7a', green: '#6f9c63', deep: 0.12,
    height: 9, thick: 0.07, leaves: 2, leafLen: 2.6, leafW: 0.22,
    disc: 0.4, dome: 0.7, count: 10, len: 1.1, wide: 0.7, widest: 2.2, point: 0.3, rise: 0.45, curl: -0.3, hollow: 0.85, ruffle: 0.45,
  }),
  // coriander (koriander, Coriandrum sativum): a loose umbel on long rays, each ending in a few tiny white flowers, a
  // little pink in the middle
  coriander: sown({
    name: 'koriander', common: 0.4, size: 0.5, form: 'umbel', florets: 7, umbellet: 6, reach: 2.4, petal: '#ffffff', middle: '#f2d9e6', green: '#5f9e3a', deep: 0.02,
    height: 15.3, thick: 0.08, leaves: 2, leafLen: 1.4, leafW: 0.8,
    disc: 0.08, dome: 0.6, count: 5, len: 0.32, wide: 0.8, widest: 1.2, point: 0.5, rise: 0.1,
  }),
  // buckwheat (bovete, Fagopyrum esculentum): dense clusters of small white flowers, pink at heart, on forking twigs
  buckwheat: sown({
    name: 'bovete', common: 1.8, size: 1.1, form: 'spray', florets: 14, reach: 1.5, petal: '#fbe6ec', middle: '#e7a0b5', green: '#6f9a45', deep: 0.04,
    height: 5.2, thick: 0.1, leaves: 2, leafLen: 2, leafW: 1.1,
    disc: 0.08, dome: 0.6, count: 5, len: 0.3, wide: 0.85, widest: 1.1, point: 0.5, rise: 0.15,
  }),
  // fennel (fänkål, Foeniculum vulgare): dill's bigger sister: a broader umbel of umbels on longer rays
  fennel: sown({
    name: 'fänkål', common: 0.25, size: 0.65, form: 'umbel', florets: 16, umbellet: 9, reach: 4.5, petal: '#d9c81a', middle: '#d6c51c', green: '#7b9e7a',
    height: 18.9, thick: 0.14, leaves: 2, leafLen: 3.2, leafW: 0.15,
    disc: 0.14, dome: 0.9, count: 0, len: 0.3,
  }),
  // annual baby's breath (sommarslöja, Gypsophila elegans): a big cloud of small white flowers on fine forking twigs
  gypsophila: sown({
    name: 'sommarslöja', common: 0.44, form: 'spray', florets: 44, reach: 4.2, petal: '#fbf7ff', middle: '#ead2ec', green: '#7aa85a', deep: 0.03,
    height: 11.2, thick: 0.05, leaves: 1, leafLen: 1.6, leafW: 0.25,
    disc: 0.08, dome: 0.6, count: 5, len: 0.42, wide: 0.9, widest: 1.2, point: 0.5, rise: 0.15,
  }),
  // flax (lin, Linum usitatissimum): five sky-blue petals in a shallow saucer, on the thinnest stem
  flax: sown({
    name: 'lin', common: 2.56, size: 0.9, petal: '#7fa6ec', middle: '#f2f2e0', green: '#6c9e58', deep: 0.12,
    height: 5.85, thick: 0.05, leaves: 2, leafLen: 1.1, leafW: 0.15,
    disc: 0.18, dome: 0.6, count: 5, len: 1.2, wide: 0.9, widest: 1.4, point: 0.5, rise: 0.35, curl: 0.15,
  }),
  // mallow-wort (praktmalva, Malope trifida): a big funnel of five broad magenta petals, dark wine-red deep inside,
  // round a green-yellow column, three broad green bracts under it
  malope: sown({
    name: 'praktmalva', common: 0.77, size: 0.95, petal: '#e0408f', base: '#6e0c3e', eye: 0.3, middle: '#c8d65a', green: '#5c9a3c',
    height: 7.5, thick: 0.15, leaves: 2, leafLen: 2.2, leafW: 1,
    disc: 0.3, dome: 1.2, count: 5, len: 2.2, wide: 0.95, widest: 1.5, point: 0.5, rise: 0.75, curl: -0.15, hollow: 0.4,
    sepals: 3, sepalLen: 1.1, sepalW: 0.5,
  }),
  // lucerne (lusern, Medicago sativa): a short spike of small purple pea flowers
  lucerne: sown({
    name: 'lusern', common: 1.05, size: 1.7, form: 'spike', florets: 12, reach: 1.3, petal: '#7e5bc9', middle: '#5a3f9a', green: '#5f9a3c', deep: 0.1,
    height: 10.5, thick: 0.08, leaves: 2, leafLen: 1.2, leafW: 0.5,
    disc: 0.1, dome: 0.8, count: 3, len: 0.38, wide: 0.8, widest: 1, point: 0.5, rise: 0.6, hollow: 0.8,
  }),
  // love-in-a-mist (jungfrun i det gröna, Nigella damascena): pale blue petals round a green crown, in a ruff of fine
  // green threads
  nigella: sown({
    name: 'jungfrun i det gröna', common: 1.6, size: 0.8, petal: '#9cc3ee', middle: '#7aa35a', green: '#6c9e58',
    height: 12.25, thick: 0.07, leaves: 1, leafLen: 2, leafW: 0.15,
    disc: 0.35, dome: 1.1, count: 6, len: 1.3, wide: 0.75, widest: 1, point: 0.7, rise: 0.15, curl: 0.05, hollow: 0.2,
    sepals: 22, sepalLen: 2.2, sepalW: 0.04,
  }),
  // corn poppy (kornvallmo, Papaver rhoeas): four broad crumpled scarlet petals, black at their base, round a dark
  // capsule, on a thin bending stem
  poppy: sown({
    name: 'kornvallmo', common: 0.32, size: 1.95, stamens: 36, leads: 0, petal: '#e3261b', middle: '#3c4a2a', green: '#5f9a3c', deep: 0.45, eye: 0.18,
    height: 13.5, thick: 0.07, bend: 0.14, leaves: 1, leafLen: 2.2, leafW: 0.5,
    disc: 0.35, dome: 1.4, count: 4, len: 2.2, wide: 1.05, widest: 1.1, point: 0.3, rise: 0.55, curl: -0.2, hollow: 0.45, ruffle: 0.25,
  }),
  // cowherb (såpnejlika, Saponaria vaccaria): small pink five-petalled flowers on forking twigs
  cowherb: sown({
    name: 'såpnejlika', common: 0.7, form: 'spray', florets: 8, reach: 2.2, petal: '#f2a0c0', middle: '#e07aa0', green: '#6c9e7a',
    height: 8, thick: 0.07, leaves: 2, leafLen: 1.8, leafW: 0.5,
    disc: 0.08, dome: 0.6, count: 5, len: 0.55, wide: 0.75, widest: 1.4, point: 0.4, rise: 0.1,
  }),
};
/** the species of a meadow: the known ones, a copy each (to set in the lab) */
export const meadowSpecies = () => Object.values(KNOWN).map((k) => ({ ...k }));

/** one flower, at the origin, looking up +y: its middle, sepals and petals (`d`, its detail: 0 whole, 1 fewer
 * triangles, a flower alone far off, 2 fewer still, one of many, 3 fewest, one of many far off: a dot) */
function floret(sp: Species, d: number) {
  // (whole: finer the larger its petals are, so a big flower is as smooth as a small one)
  const fine = d === 0 ? THREE.MathUtils.clamp((sp.len * sp.size) / 1.6, 1, 3) : 1;
  const L = Math.round([6, 3, 2][d] * fine), W = Math.round([3, 2, 1][d] * fine);
  const green = new THREE.Color(sp.green), middle = new THREE.Color(sp.middle);
  const petal = new THREE.Color(sp.petal), base = new THREE.Color(sp.base), inner = new THREE.Color(sp.inner);
  // fewest: a bead, or a little flat pentagon of its petals' colour, as wide as it is (a dot, from far)
  if (d === 3) return [sp.count === 0
    ? painted(new THREE.CircleGeometry(sp.disc * 1.2, 4).rotateX(-Math.PI / 2), middle)
    : painted(new THREE.CircleGeometry(sp.disc * 0.7 + sp.len * 0.8, 5).rotateX(-Math.PI / 2), base.clone().lerp(petal, 0.5))]; // (its petals' colour on the whole: halfway from their base)
  const parts: THREE.BufferGeometry[] = [];
  // the middle: a dome, or with no petals a bead
  parts.push(painted(sp.count === 0
    ? new THREE.SphereGeometry(sp.disc, [5, 5, 4][d], [4, 3, 3][d]).scale(1, sp.dome, 1)
    : new THREE.SphereGeometry(sp.disc, Math.round([12, 8, 6][d] * fine), Math.round([6, 3, 2][d] * fine), 0, Math.PI * 2, 0, Math.PI / 2).scale(1, sp.dome, 1), middle));
  // the stamens: thin dark threads standing round the middle, leaning out, in the petals' base colour
  if (d < 2) for (let i = 0; i < sp.stamens; i++) {
    const J = hash(i, 13) - 0.5, dark = base.clone().offsetHSL(0, 0, 0.04), tip = base.clone().offsetHSL(0, 0, -0.04);
    const t = blade(sp.disc * (0.9 + J * 0.3), (u) => 0.03 + 0.05 * u * u, 1.0 + J * 0.3, -0.5, 0, dark, tip, 0, d ? 1 : 2, 1);
    t.translate(sp.disc * 0.75, sp.disc * sp.dome * 0.1, 0).rotateY(((i + J) / sp.stamens) * Math.PI * 2);
    parts.push(t);
  }
  // the sepals, green, between and under the petals (many: a ruff, each a little its own)
  for (let i = 0; i < sp.sepals; i++) {
    const J = hash(i, 9) - 0.5;
    const s = blade(sp.sepalLen * (1 + J * 0.3), (u) => Math.max(0.01, sp.sepalW * sp.sepalLen * Math.pow(Math.sin(Math.PI * Math.pow(u, 0.6)), 0.8)), sp.rise - 0.3 + J * (sp.sepals > 8 ? 0.4 : 0.1), sp.curl * 0.5 + 0.2, 0.3, green.clone().offsetHSL(0, 0, -0.06), green.clone().offsetHSL(0.02, 0, 0.06), 0, L, W);
    s.translate(sp.disc * 0.5, -0.03, 0).rotateY(((i + 0.5 + J * 0.6) / sp.sepals) * Math.PI * 2);
    parts.push(s);
  }
  for (let r = 0; r < sp.rings; r++) {
    const k = 1 - r * sp.shrink; // (inner rings: shorter, more cupped)
    for (let i = 0; i < sp.count; i++) {
      // (each petal a little its own: longer or shorter, up or down, this way or that, by how ruffled; the same each time)
      const J = (hash(i, r) - 0.5) * sp.ruffle;
      const len = sp.len * k * (1 + J * 0.8);
      const p = blade(len, (u) => Math.max(0.02, sp.wide * len * Math.pow(Math.sin(Math.PI * Math.pow(u, sp.widest)), sp.point)), sp.rise + r * sp.stack + J * 0.8, sp.curl + J, sp.hollow, base, r ? inner : petal, sp.eye, L, W, d === 0 ? sp.ruffle * 0.5 : 0);
      p.translate(sp.disc * 0.7, 0, 0).rotateY(((i + (r % 2) * 0.5 + J * 1.2) / sp.count) * Math.PI * 2);
      parts.push(p);
    }
  }
  return parts;
}

/** the flowers at the top of the stem, by how they sit (`top`: how far along the stem's look the head is, for the bees) */
function head(sp: Species, far: boolean): { parts: THREE.BufferGeometry[]; top: number } {
  const n = Math.max(1, Math.round(sp.florets));
  if (sp.form === 'single' || n === 1) return { parts: floret(sp, far ? 1 : 0), top: 0 };
  const one = mergeGeometries(floret(sp, far ? 3 : 2)); // (one small flower, copied)
  const green = new THREE.Color(sp.green), rand = seeded(7 + n * 131 + Math.round(sp.reach * 977));
  const parts: THREE.BufferGeometry[] = [], Y = new THREE.Vector3(0, 1, 0), O = new THREE.Vector3();
  const turn = (look: THREE.Vector3) => new THREE.Quaternion().setFromUnitVectors(Y, look.clone().normalize());
  const put = (at: THREE.Vector3, look: THREE.Vector3, s = 1) =>
    parts.push(one.clone().applyMatrix4(new THREE.Matrix4().compose(at, turn(look), new THREE.Vector3(s, s, s))));
  const twig = (a: THREE.Vector3, b: THREE.Vector3, r: number) => {
    const len = a.distanceTo(b), c = new THREE.CylinderGeometry(r, r, len, far ? 2 : 3, 1, true).translate(0, len / 2, 0); // (from far a flat strip)
    parts.push(painted(c.applyQuaternion(turn(b.clone().sub(a))).translate(a.x, a.y, a.z), green));
  };
  const thin = Math.max(0.02, sp.thick * 0.35);
  if (sp.form === 'umbel') {
    // rays from one point to a top a little domed, spread over it evenly (a sunflower's spiral), a flower at the end of
    // each; or with umbellets, a little umbel at the end of each, the same again smaller (an umbel of umbels)
    const m = Math.max(1, Math.round(sp.umbellet)), r2 = m > 1 ? sp.reach * 0.2 : 0;
    for (let k = 0; k < n; k++) {
      const f = Math.sqrt((k + 0.5) / n), a = k * 2.39996;
      const at = new THREE.Vector3(Math.cos(a) * f * sp.reach, sp.reach * (0.75 - 0.25 * f * f), Math.sin(a) * f * sp.reach);
      const out = new THREE.Vector3(at.x * 0.5 / sp.reach, 1, at.z * 0.5 / sp.reach);
      twig(O, at, thin);
      if (m === 1) put(at, out);
      else for (let j = 0; j < m; j++) {
        const g = Math.sqrt((j + 0.5) / m), b = j * 2.39996 + k;
        const sub = at.clone().add(new THREE.Vector3(Math.cos(b) * g * r2, r2 * (0.7 - 0.3 * g * g), Math.sin(b) * g * r2));
        if (!far) twig(at, sub, thin * 0.6); // (from far the umbellet's flowers alone, a cloud of dots)
        put(sub, out.clone().add(new THREE.Vector3(Math.cos(b) * g * 0.5, 0, Math.sin(b) * g * 0.5)));
      }
    }
    return { parts, top: sp.reach * 0.75 + r2 * 0.7 };
  }
  if (sp.form === 'spray') {
    // a few twigs forking from the top, and from each the flowers on their own twigs, looking out and up
    const B = Math.max(2, Math.round(Math.sqrt(n))), forks: THREE.Vector3[] = [];
    for (let b = 0; b < B; b++) {
      const th = 0.25 + 0.65 * rand(), ph = (b / B) * Math.PI * 2 + rand() * 0.8;
      const at = new THREE.Vector3(Math.sin(th) * Math.cos(ph), Math.cos(th), Math.sin(th) * Math.sin(ph)).multiplyScalar(sp.reach * 0.5);
      twig(O, at, thin);
      forks.push(at);
    }
    for (let k = 0; k < n; k++) {
      const fork = forks[k % B], d = fork.clone().normalize().add(new THREE.Vector3(rand() - 0.5, rand() - 0.5, rand() - 0.5).multiplyScalar(1.1)).normalize();
      if (d.y < 0.1) d.y = 0.1;
      const at = fork.clone().addScaledVector(d, sp.reach * (0.3 + 0.4 * rand()));
      twig(fork, at, thin * 0.7);
      put(at, d.clone().add(new THREE.Vector3(0, 0.6, 0)));
    }
    return { parts, top: sp.reach * 0.7 };
  }
  // a spike: up a stalk, round it in a spiral, looking out and up, smaller to the top
  twig(O, new THREE.Vector3(0, sp.reach, 0), Math.max(0.03, sp.thick * 0.6));
  const out = sp.disc + sp.len * 0.3;
  for (let k = 0; k < n; k++) {
    const s = n > 1 ? k / (n - 1) : 0, a = k * 2.39996;
    put(new THREE.Vector3(Math.cos(a) * out, 0.1 + s * sp.reach * 0.95, Math.sin(a) * out), new THREE.Vector3(Math.cos(a), 0.8, Math.sin(a)), 1 - 0.35 * s);
  }
  return { parts, top: sp.reach };
}

/** grass: long thin straws scattered over a patch `reach` cm across, each on its own, standing straight up and
 * bending over a little at the top, darker at the root and a little yellow at the tip (where its head would be: its top, looking up) */
function tuft(sp: Species, far: boolean) {
  const green = new THREE.Color(sp.green), parts: THREE.BufferGeometry[] = [];
  const root = green.clone().offsetHSL(0.01, 0, -0.12), tip = green.clone().offsetHSL(-0.02, -0.04, 0.05); // (deeper at the foot, a little lighter and greyer at the tip: not lime)
  const n = Math.max(1, Math.round(sp.florets));
  for (let i = 0; i < n; i++) {
    const J = hash(i, 5) - 0.5, K = hash(i, 11) - 0.5;
    // a straw of its own: straight up, leaning a hair, bending over a little at the top, each its own way
    const g = blade(sp.height * (0.7 + hash(i, 3) * 0.6), (u) => 0.01 + sp.leafW * Math.pow(1 - u, 0.7), Math.PI / 2 - sp.bend * (0.5 + K), -sp.curl * (0.5 + J), 0.4, root, tip, 0, far ? 3 : 6, 1);
    const r = sp.reach * Math.sqrt((i + 0.5) / n), a = i * 2.39996 + J; // (scattered over a patch, not from one point)
    parts.push(g.rotateY(hash(i, 7) * Math.PI * 2).translate(Math.cos(a) * r, 0, Math.sin(a) * r));
  }
  const geometry = mergeGeometries(parts);
  geometry.computeVertexNormals();
  return { geometry, tip: new THREE.Vector3(0, sp.height * 0.8, 0), look: new THREE.Vector3(0, 1, 0) };
}

/** a species' geometry (root at the origin, growing up +y), and where its head is and which way it looks (`far`: the
 * same plant in fewer triangles, for far off: a coarser stem and leaves, the simpler flowers) */
export function buildSpecies(sp: Species, far = false) {
  sp = complete(sp);
  if (sp.form === 'grass') return tuft(sp, far);
  const green = new THREE.Color(sp.green);
  // the stem: a curve up, bent over a little
  const points = [0, 0.33, 0.66, 1].map((s) => new THREE.Vector3(sp.bend * sp.height * s * s, sp.height * s, 0));
  const stemCurve = new THREE.CatmullRomCurve3(points);
  const parts: THREE.BufferGeometry[] = [painted(new THREE.TubeGeometry(stemCurve, far ? 5 : 16, sp.thick, far ? 3 : 6), green)];
  // leaves on it
  for (let k = 0; k < sp.leaves; k++) {
    const s = 0.25 + 0.35 * (k / Math.max(1, sp.leaves));
    const leaf = blade(sp.leafLen, (u) => sp.leafW * Math.sin(Math.PI * Math.pow(u, 0.8)), 0.6, -0.6, 0.6, green.clone().offsetHSL(0, 0, -0.08), green.clone().offsetHSL(0.02, 0, 0.08), 0, far ? 2 : 6, far ? 1 : 3);
    leaf.rotateY(k * 2.4 + 0.7);
    leaf.translate(stemCurve.getPoint(s).x, stemCurve.getPoint(s).y, 0);
    parts.push(leaf);
  }
  // the head, at the top of the stem, looking along it
  const { parts: flowers, top } = head(sp, far);
  const tip = stemCurve.getPoint(1), look = stemCurve.getTangent(1).normalize();
  const turn = new THREE.Matrix4().makeRotationFromQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), look)).setPosition(tip);
  const S = sp.size; // (the flowers as large as set, round where they sit on the stem)
  for (const h of flowers) parts.push(h.scale(S, S, S).applyMatrix4(turn));
  // an umbel's stem branches (dill, fennel, coriander do): two or three side stems off its upper half, leaning out
  // and curving up again, each with a smaller umbel of its own (the same for every plant of the species: a plant is
  // turned as a whole)
  if (sp.form === 'umbel') {
    const branches = 2 + Math.round(hash(sp.height * 7, 3));
    for (let k = 0; k < branches; k++) {
      const s = 0.5 + 0.25 * (k / Math.max(1, branches - 1)) + 0.05 * (hash(k, 13) - 0.5), from = stemCurve.getPoint(s);
      const yaw = k * 2.4 + 0.4 + hash(k, 17), lean = 0.55 + 0.25 * hash(k, 19), len = sp.height * (1 - s) * (0.75 + 0.25 * hash(k, 23));
      const out = new THREE.Vector3(Math.cos(yaw), 0, Math.sin(yaw));
      // out at `lean` from upright, then up again towards its head
      const branch = new THREE.CatmullRomCurve3([0, 0.35, 0.7, 1].map((u) =>
        from.clone().addScaledVector(out, len * Math.sin(lean) * (u - 0.35 * u * u)).add(new THREE.Vector3(0, len * Math.cos(lean) * u + len * 0.25 * u * u, 0))));
      parts.push(painted(new THREE.TubeGeometry(branch, far ? 3 : 10, sp.thick * 0.7, far ? 3 : 5), green));
      const small = head(sp, far).parts, end = branch.getPoint(1), way = branch.getTangent(1).normalize(), k2 = S * (0.6 + 0.15 * hash(k, 29));
      const at = new THREE.Matrix4().makeRotationFromQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), way)).setPosition(end);
      for (const h of small) parts.push(h.scale(k2, k2, k2).applyMatrix4(at));
    }
  }
  const geometry = mergeGeometries(parts);
  geometry.computeVertexNormals(); // (smooth, a part at a time: they share no vertices)
  return { geometry, tip: tip.addScaledVector(look, top * S), look };
}

/** the plants the camera would see from behind, or that would reach in big from the edge of the view, are not drawn:
 * those on the camera's side of the meadow's middle (`side`: by how straight at the camera their root is from the
 * middle, from where they start to go to where they are gone) and any rooted behind the camera or just in front of it
 * (`behind`: view z, from where they are whole to where they are gone). Each sinks into its root, so none pops */
const HIDE = { side: [0.05, 0.35], behind: [-10, 0] };
const glsl = (x: number) => x.toFixed(2);
/** whether they are hidden (1) or all drawn (0): every flower material shares it (the hive's panel turns it off) */
export const flowerCull = { value: 1 };
/** the wind: seconds, for the sway (every flower material shares it; the page moves it on each frame) */
export const flowerTime = { value: 0 };
/** where the camera is, in the meadow's own frame (the page moves it on each frame): a plant leans out of its way */
export const flowerCam = { value: new THREE.Vector3(1e6, 1e6, 1e6) };
/** and which way it is going (the field's flight sets it; only the field's stems use it) */
export const flowerCamWay = { value: new THREE.Vector3(0, 0, -1) };
/** how a plant sways: the waves' rate (radians a second); radians of lean to a gust (about 1.3 at most) and of its own
 * lean; cm up the stem it bends over (above that it leans as one) */
const WIND = {
  rate: 0.9, gust: 0.13, own: 0.07, bend: 4,
  // and the shapes of it, the same in the shader and on the CPU (swayed): the way the waves run over the meadow (per
  // cm), a plant's own number (from where it stands), the wind's way and the way across it, a second slower gust
  // (rate, phase, how much of it), and the rate of a plant's own lean (and how much its own number adds)
  wave: [0.06, 0.035, 0.045], hash: [0.137, 0.311, 0.173], way: [1, 0.25, 0.6], across: [-0.6, 0, 1], second: [0.53, 1.7, 0.3], lean: [0.55, 0.45],
};
const vec3 = (v: number[]) => `vec3(${v.map((x) => x.toFixed(3)).join(', ')})`;
/** how a plant leans out of the camera's way: radians at most; from how near (cm from its stem) to how near it is all
 * of that; how tall a stem is taken to be (cm) */
const PUSH = { most: 0.7, from: 7, full: 2, tall: 40 };
/** in the field, a stem in the camera's way parts for it, just as the camera gets to it: one within `wide` cm of its
 * line curves off to the side it is on, out to `wide` (straight up to `low` of the camera's height over the ground,
 * curving off above that, all of it from `over` cm over the camera: so a stem lower than the camera is hardly moved);
 * from `ahead` cm ahead of it to all of it at `full`, straightening again over `behind` cm after it has gone by. Only in
 * the shader: no bee goes to a flower in the field, so swayed() need not know */
const PART = { wide: 5, ahead: 24, full: 7, behind: 12, low: 0.4, over: 2 };
/** the field's ground: not flat, low waves in it, a few long ones crossing (cm high, cm long, which way, radians in) */
const GROUND = [[16, 560, 1.2, 0.4], [9, 330, 5.1, 2.9], [6, 260, 0.3, 1.1], [4.5, 190, 2.1, 2.3], [2.5, 110, 4.0, 0.7]];
/** how high the field's ground is at x, z (cm): the same sum as the shaders' fieldGround */
export function fieldGround(x: number, z: number) {
  let h = 0;
  for (const [a, l, w, p] of GROUND) h += a * Math.sin(((x * Math.cos(w) + z * Math.sin(w)) * 2 * Math.PI) / l + p);
  return h;
}
const GROUND_GLSL = `float fieldGround(vec2 p) {
  return ${GROUND.map(([a, l, w, p]) => `${a.toFixed(3)} * sin(dot(p, vec2(${Math.cos(w).toFixed(5)}, ${Math.sin(w).toFixed(5)})) * ${((2 * Math.PI) / l).toFixed(6)} + ${p.toFixed(3)})`).join(' + ')};
}`;
const tp = new THREE.Vector3();
const tv = new THREE.Vector3(), tw = new THREE.Vector3(), tc = new THREE.Vector3(), tax = new THREE.Vector3(), tm = new THREE.Matrix3();
/** where the head of a plant is now, swayed by the wind as the shader has it: its tip in its own frame, its matrix */
export function swayed(tip: THREE.Vector3, m: THREE.Matrix4, out: THREE.Vector3) {
  const t = flowerTime.value, e = m.elements, rx = e[12], ry = e[13], rz = e[14];
  const [wx, wy, wz] = WIND.wave, [hx, hy, hz] = WIND.hash, [r2, p2, k2] = WIND.second;
  const wave = t * WIND.rate - (rx * wx + ry * wy + rz * wz);
  const gust = Math.sin(wave) + k2 * Math.sin(wave * r2 + p2);
  const own = THREE.MathUtils.euclideanModulo(rx * hx + ry * hy + rz * hz, 1);
  const lean = Math.sin(t * (WIND.lean[0] + WIND.lean[1] * own) + own * 6.2832);
  tm.setFromMatrix4(m).transpose();
  tw.fromArray(WIND.way).applyMatrix3(tm);
  tc.fromArray(WIND.across).applyMatrix3(tm);
  const wl = Math.sqrt(tw.x * tw.x + tw.z * tw.z) || 1, cl = Math.sqrt(tc.x * tc.x + tc.z * tc.z) || 1;
  let x = (tw.x / wl) * gust * WIND.gust + (tc.x / cl) * lean * WIND.own, z = (tw.z / wl) * gust * WIND.gust + (tc.z / cl) * lean * WIND.own;
  // out of the camera's way
  const s2 = e[0] * e[0] + e[1] * e[1] + e[2] * e[2];
  tp.set(flowerCam.value.x - rx, flowerCam.value.y - ry, flowerCam.value.z - rz).applyMatrix3(tm).multiplyScalar(1 / s2);
  const up = tp.y - THREE.MathUtils.clamp(tp.y, 0, PUSH.tall), pd = Math.sqrt(tp.x * tp.x + up * up + tp.z * tp.z), pl = Math.sqrt(tp.x * tp.x + tp.z * tp.z);
  if (pd < PUSH.from && pl > 1e-6) {
    const k = (1 - THREE.MathUtils.smoothstep(pd, PUSH.full, PUSH.from)) * PUSH.most; // (three's smoothstep: x first)
    (x -= (tp.x / pl) * k), (z -= (tp.z / pl) * k);
  }
  const ang = Math.sqrt(x * x + z * z) * THREE.MathUtils.clamp(tip.y / WIND.bend, 0, 1);
  tv.copy(tip);
  if (ang > 1e-5) tv.applyAxisAngle(tax.set(z, 0, -x).normalize(), ang);
  return out.copy(tv).applyMatrix4(m);
}
/** a plant fades into the paper towards its root, over so many cm up from it, so a stem has no cut end: what it fades
 * into (the page sets it: its paper, linear), and how (1: into that colour, drawn; 0: into nothing, transparent, for a
 * page whose post chain lays the picture over its paper by alpha) */
const FADE = 5;
const WHITE = new THREE.Color(1, 1, 1);
/** the field fades into the paper from so much of its tile away to so much (the tile's edge is at a half) */
const FIELD_FADE = [0.2, 0.46];
/** and in the field, how much a plant glows from inside */
const FIELD_GLOW = 0.12;
export const flowerPaper = { value: new THREE.Color(0xffffff) }, flowerPaperDrawn = { value: 1 };
/** what flowers are drawn with: a petal is thin, the light comes through it, so one turned from the sun is not dark */
export function flowerMaterial(turf = false, tile = 0) {
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: turf ? 0.95 : 0.75, side: THREE.DoubleSide });
  material.defines = { ...(turf ? { TURF: '' } : {}), ...(tile > 0 ? { FIELD: tile.toFixed(1) } : {}) };
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uCull = flowerCull;
    shader.uniforms.uTime = flowerTime;
    shader.uniforms.uCam = flowerCam;
    shader.uniforms.uCamWay = flowerCamWay;
    shader.uniforms.uPaper = flowerPaper;
    shader.uniforms.uPaperDrawn = flowerPaperDrawn;
    shader.vertexShader = 'uniform float uCull, uTime;\nuniform vec3 uCam, uCamWay;\nvarying float vUp;\n#ifdef TURF\nvarying vec3 vTurf;\n#endif\n#ifdef FIELD\nvarying float vFar;\n' + GROUND_GLSL + '\n#endif\n' + shader.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
  vUp = position.y; // (how far up the plant, before the wind)
#ifdef TURF
  vTurf = position; // (where in the tuft, before the wind)
#endif
  // the wind: one way across the meadow, gusting slowly, in waves that run over it (the phase by where the plant
  // stands); a plant leans with it about its root, an angle (not pushed sideways: that shakes), bending a little at the
  // foot of it; and each leans across it on its own, slowly, at a rate and a phase of its own. In the meadow's own
  // frame, so the bees at a flower can follow its head (swayed(), the same sums)
#ifdef USE_INSTANCING
  mat4 plantM = instanceMatrix;
#else
  mat4 plantM = mat4(1.0);
#endif
  vec3 root = plantM[3].xyz;
#ifdef FIELD
  // the field: one tile of it, FIELD cm square, again and again; each plant drawn in the copy of the tile that puts it
  // nearest the camera, so wherever the camera goes the field is all round it; fading out far off (the tile's edge
  // is where a plant goes over to the other side)
  vec2 fieldShift = FIELD * floor((uCam.xz - root.xz) / FIELD + 0.5);
  root.xz += fieldShift;
  float rootY = fieldGround(root.xz); // (on the ground's waves)
  root.y += rootY;
  vFar = 1.0 - smoothstep(FIELD * ${glsl(FIELD_FADE[0])}, FIELD * ${glsl(FIELD_FADE[1])}, length(uCam.xz - root.xz));
#endif
  float wave = uTime * ${glsl(WIND.rate)} - dot(root, ${vec3(WIND.wave)});
  float gust = sin(wave) + ${WIND.second[2].toFixed(3)} * sin(wave * ${WIND.second[0].toFixed(3)} + ${WIND.second[1].toFixed(3)});
  float own = fract(dot(root, ${vec3(WIND.hash)}));
  float lean = sin(uTime * (${WIND.lean[0].toFixed(3)} + ${WIND.lean[1].toFixed(3)} * own) + own * 6.2832);
  mat3 toLocal = transpose(mat3(plantM)); // (rotation and scale: only the way is used)
  vec3 windL = toLocal * ${vec3(WIND.way)}, crossL = toLocal * ${vec3(WIND.across)};
  vec2 tilt = normalize(windL.xz + 1e-6) * gust * ${WIND.gust.toFixed(3)} + normalize(crossL.xz + 1e-6) * lean * ${WIND.own.toFixed(3)};
  // and out of the camera's way, as it comes by (by how near it is to the stem; only worked out for a plant near it,
  // the same for all of its vertices)
  float plantS2 = max(dot(plantM[0].xyz, plantM[0].xyz), 1e-4);
  vec3 toCam = uCam - root;
  if (dot(toCam, toCam) < ${glsl((PUSH.from + PUSH.tall) ** 2)} * plantS2) {
    vec3 camL = toLocal * toCam / plantS2;
    float pushD = length(camL - vec3(0.0, clamp(camL.y, 0.0, ${glsl(PUSH.tall)}), 0.0));
    if (pushD < ${glsl(PUSH.from)} && length(camL.xz) > 1e-6) tilt -= normalize(camL.xz) * (1.0 - smoothstep(${glsl(PUSH.full)}, ${glsl(PUSH.from)}, pushD)) * ${glsl(PUSH.most)};
  }
  float ang = length(tilt) * clamp(transformed.y / ${glsl(WIND.bend)}, 0.0, 1.0);
  if (ang > 1e-5) {
    vec3 ax = normalize(vec3(tilt.y, 0.0, -tilt.x)); // (its up turned towards the tilt)
    transformed = transformed * cos(ang) + cross(ax, transformed) * sin(ang) + ax * dot(ax, transformed) * (1.0 - cos(ang));
  }
#ifdef FIELD
  {
    // parted for the camera: curved off to the side of its line the stem is on, as the camera comes up to it
    vec2 way = normalize(uCamWay.xz + 1e-6), across = vec2(-way.y, way.x), rel = root.xz - uCam.xz;
    float ahead = dot(rel, way), side = dot(rel, across);
    float coming = (1.0 - smoothstep(${glsl(PART.full)}, ${glsl(PART.ahead)}, ahead)) * (1.0 - smoothstep(0.0, ${glsl(PART.behind)}, -ahead));
    float part = max(0.0, ${glsl(PART.wide)} - abs(side)) * coming * (side < 0.0 ? -1.0 : 1.0);
    float stemUp = position.y * sqrt(plantS2), camUp = max(uCam.y - rootY, 1.0); // (cm up the stem; the camera over the ground there)
    float bend = smoothstep(camUp * ${glsl(PART.low)}, camUp + ${glsl(PART.over)}, stemUp); // (straight low down, curving off up at the camera)
    vec2 off = across * part * bend;
    if (abs(part) > 1e-4) transformed += toLocal * vec3(off.x, 0.0, off.y) / plantS2;
  }
#endif
#ifdef USE_INSTANCING
  vec3 rootV = (modelViewMatrix * vec4(root, 1.0)).xyz, middleV = modelViewMatrix[3].xyz;
  float toCamera = (rootV.z - middleV.z) / max(length(rootV - middleV), 0.001); // (1: right in front of the middle, between it and the camera)
#ifdef FIELD
  toCamera = 0.0; // (flat: no middle to hide the near side of)
#endif
#ifdef FIELD
  vec2 behind = vec2(-2.0, 1.0); // (in the field only one right at the camera: those in its way have parted)
#else
  vec2 behind = vec2(${glsl(HIDE.behind[0])}, ${glsl(HIDE.behind[1])});
#endif
  transformed *= mix(1.0, (1.0 - smoothstep(${glsl(HIDE.side[0])}, ${glsl(HIDE.side[1])}, toCamera)) * (1.0 - smoothstep(behind.x, behind.y, rootV.z)), uCull);
#endif
#ifdef FIELD
  transformed += toLocal * vec3(fieldShift.x, rootY, fieldShift.y) / plantS2; // (into its copy of the tile, up on the ground: the shift in the plant's own frame)
#endif`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
uniform vec3 uPaper;
uniform float uPaperDrawn;
varying float vUp;
#ifdef FIELD
varying float vFar;
#endif
#ifdef TURF
varying vec3 vTurf;
float turfHash(vec2 c) { return fract(sin(dot(c, vec2(12.9898, 78.233))) * 43758.5453); }
#endif`)
      .replace('#include <color_fragment>', `#include <color_fragment>
#ifdef TURF
  {
    // a blade a cell, set off in it at random, as tall as the tuft is there (a mound: tallest at the stem), thinning to
    // its tip; the lowest shell is the ground under them, all of it but a ragged edge
    float layer = vTurf.y / ${glsl(TURF.tall)}, r = length(vTurf.xz) / ${glsl(TURF.reach)};
    vec2 p = vTurf.xz / ${glsl(TURF.cell)}, cell = floor(p);
    float h = turfHash(cell), k = turfHash(cell + 17.0);
    vec2 off = fract(p) - 0.5 - (vec2(h, k) - 0.5) * 0.5;
    float tall = (0.35 + 0.65 * h) * (1.0 - r * r);
    float ground = step(layer, 0.01) * step(r, 0.45 + 0.25 * turfHash(floor(vTurf.xz * 2.5)));
    if (ground < 0.5 && (layer > tall || length(off) > 0.42 * (1.0 - layer / max(tall, 1e-3)))) discard;
  }
#endif`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
#ifdef FIELD
  totalEmissiveRadiance += diffuseColor.rgb * ${glsl(FIELD_GLOW)}; // (out in the sun less: the green not lit from inside)
#else
  totalEmissiveRadiance += diffuseColor.rgb * 0.35;
#endif`)
      .replace('#include <opaque_fragment>', `#include <opaque_fragment>
#ifdef FIELD
  float fadeK = 1.0; // (none at the root in the field: it stands in its lawn)
#else
  float fadeK = smoothstep(0.0, ${glsl(FADE)}, vUp);
#endif
#ifdef FIELD
  fadeK *= vFar;
#endif
  gl_FragColor = mix(vec4(uPaper * uPaperDrawn, uPaperDrawn), gl_FragColor, fadeK); // (into the paper at the root, and far off in the field)`);
  };
  return material;
}

/** the turf round a plant's root: grass as shells, discs stacked up the stem, the blades cut from each in the fragment
 * shader, so a tuft of hundreds of blades is a few dozen triangles. cm: how far out it reaches, how tall, how wide a
 * blade's cell is, and how many shells */
const TURF = { reach: 2.6, tall: 2.2, cell: 0.26, layers: 8, root: '#4d6e2a', tip: '#a8c862' };
let turfGeometry: THREE.BufferGeometry | undefined;
function turf() {
  if (turfGeometry) return turfGeometry;
  const parts: THREE.BufferGeometry[] = [], c = new THREE.Color(), root = new THREE.Color(TURF.root), tip = new THREE.Color(TURF.tip);
  for (let i = 0; i < TURF.layers; i++) {
    const u = i / (TURF.layers - 1), g = new THREE.CircleGeometry(TURF.reach, 14).rotateX(-Math.PI / 2).translate(0, u * TURF.tall, 0);
    g.deleteAttribute('uv');
    c.copy(root).lerp(tip, Math.pow(u, 0.8));
    g.setAttribute('color', new THREE.Float32BufferAttribute(new Array(g.getAttribute('position').count).fill(0).flatMap(() => [c.r, c.g, c.b]), 3));
    parts.push(g);
  }
  return (turfGeometry = mergeGeometries(parts));
}

/** how far round the hive the meadow grows, in radii of its ball (the hive's ?debug panel moves it live) */
export const MEADOW = 6;
/** how the meadow is laid out: patches, a species leading each, so many plants to one, how wide a patch is (radians),
 * how mixed (the share of a patch's plants that are any other species), and how much longer the stems are than set */
export const LAYOUT = { patches: 70, few: 20, many: 36, spread: 0.36, mix: 0.55, stems: 1.6, turf: 0, lawn: 0 }; // (dense: the patches run into one another)

/** the lawn: the sphere the meadow is rooted in, green all over, seen from inside, mottled a little (two octaves of
 * value noise on where on it, a few cm and a few dm across) */
const LAWN = { color: '#6f9a3c', mottle: 0.22, fine: 0.6, coarse: 0.06 };
/** the field's: deeper, and mottled more (the ground showing through it here and there) */
const FIELD_LAWN = { color: '#4a7029', mottle: 0.3 };
/** so many squares across the field's lawn, for its waves (and it moves a square at a time, so they do not swim) */
const LAWN_SEGMENTS = 160;
/** the lawn round the sphere; or (`tile`) under the field: a square as wide as its tile, flat, that the field moves with
 * the camera, mottled by where in the field (not on the square), fading into the paper far off as the plants do */
function lawn(radius: number, tile = 0) {
  const material = new THREE.MeshStandardMaterial({ color: tile ? FIELD_LAWN.color : LAWN.color, roughness: 0.95, side: tile ? THREE.FrontSide : THREE.BackSide });
  if (tile) material.defines = { FIELD: tile.toFixed(1) };
  const mottle = tile ? FIELD_LAWN.mottle : LAWN.mottle;
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uCam = flowerCam;
    shader.uniforms.uPaper = flowerPaper;
    shader.uniforms.uPaperDrawn = flowerPaperDrawn;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
varying vec3 vLawn;
#ifdef FIELD
${GROUND_GLSL}
#endif`)
      .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>
#ifdef FIELD
  {
    // the ground's waves: its normal from the slope either way
    vec2 w = (modelMatrix * vec4(position, 1.0)).xz;
    float hx = fieldGround(w + vec2(2.0, 0.0)) - fieldGround(w - vec2(2.0, 0.0)), hz = fieldGround(w + vec2(0.0, 2.0)) - fieldGround(w - vec2(0.0, 2.0));
    objectNormal = normalize(vec3(-hx, 4.0, -hz));
  }
#endif`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
#ifdef FIELD
  vLawn = (modelMatrix * vec4(position, 1.0)).xyz; // (where in the field: the fade is worked out a pixel at a time, a corner of the square is past it)
  transformed.y = fieldGround(vLawn.xz); // (up and down on the ground's waves)
#else
  vLawn = position;
#endif`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec3 vLawn;
#ifdef FIELD
uniform vec3 uPaper, uCam;
uniform float uPaperDrawn;
#endif
float lawnHash(vec3 p) { return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453); }
float lawnNoise(vec3 p) {
  vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(lawnHash(i), lawnHash(i + vec3(1, 0, 0)), f.x), mix(lawnHash(i + vec3(0, 1, 0)), lawnHash(i + vec3(1, 1, 0)), f.x), f.y),
             mix(mix(lawnHash(i + vec3(0, 0, 1)), lawnHash(i + vec3(1, 0, 1)), f.x), mix(lawnHash(i + vec3(0, 1, 1)), lawnHash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
  float mottle = 0.6 * lawnNoise(vLawn * ${glsl(LAWN.coarse)}) + 0.4 * lawnNoise(vLawn * ${glsl(LAWN.fine)});
  diffuseColor.rgb *= 1.0 + ${glsl(mottle)} * (mottle * 2.0 - 1.0);
  diffuseColor.g *= 1.0 + 0.08 * (lawnNoise(vLawn * ${glsl(LAWN.coarse)} + 7.0) - 0.5); // (a little yellower here, bluer there)`)
      .replace('#include <opaque_fragment>', `#include <opaque_fragment>
#ifdef FIELD
  gl_FragColor = mix(vec4(uPaper * uPaperDrawn, uPaperDrawn), gl_FragColor, 1.0 - smoothstep(FIELD * ${glsl(FIELD_FADE[0])}, FIELD * ${glsl(FIELD_FADE[1])}, length(vLawn.xz - uCam.xz))); // (into the paper far off)
#endif`);
  };
  if (tile) {
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(tile, tile, LAWN_SEGMENTS, LAWN_SEGMENTS).rotateX(-Math.PI / 2), material);
    mesh.name = 'lawn';
    mesh.frustumCulled = false;
    return mesh;
  }
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(radius * 1.002, 128, 96), material); // (just under the roots)
  mesh.name = 'lawn';
  return mesh;
}

/** the flowers' level of detail: a plant drawn whole once it is `px` pixels tall on the screen, else in fewer
 * triangles; sorted again every `every` s (0 px: all whole; those hidden behind the camera are not drawn either way) */
export const FLOWER_LOD = { px: 300, every: 0.2 };

/** the field is not as even as the meadow: it lies in drifts, a couple of metres across (a second or two of the
 * flight), each its own: mostly grass, thin, as thick as the meadow, or thick, most of its patches led by one species,
 * and the rest of a patch more often of that one than round the hive. So many to the tile; how thick (one picked, a
 * share of the most); the share of a drift's patches its species leads; the share of a patch's plants of any species
 * (the meadow's is more); how much more grass where there are no flowers (times, at the thinnest); cm a place is
 * shaken before its drift is found (ragged, soft edges, not a map of cells) */
const FIELD_DRIFTS = { count: 14, thick: [0.06, 0.45, 1, 1, 1.8], own: 0.65, mix: 0.4, grass: 2.2, ragged: 70 };

/** the meadow round a ball: `species` (the known ones, unless given), in patches on a sphere of `radius`, where `rand`
 * puts them. Or (`tile`, cm) the field: the same patches as wide (a patch's spread in radians of that sphere) on flat
 * ground, y up, in a tile so wide the shader lays again and again round the camera */
export function makeFlowers(radius: number, rand: Rand, species = meadowSpecies(), layout = LAYOUT, tile = 0, scatter: { kind: number; count: number; tints?: THREE.Color[] } = { kind: -1, count: 0 }) {
  const group = new THREE.Group();
  group.name = tile ? 'field' : 'flowers';
  const material = flowerMaterial(false, tile);
  const grown = species.map((sp) => ({ ...sp, height: sp.height * (layout.stems ?? LAYOUT.stems) }));
  const kinds = grown.map((sp) => buildSpecies(sp)), lows = grown.map((sp) => buildSpecies(sp, true));
  // a species drawn by how common it is
  const weights = species.map((sp) => Math.max(0, sp.common ?? 1)), total = weights.reduce((a, b) => a + b, 0) || 1;
  const anyKind = () => {
    let x = rand() * total;
    for (let i = 0; i < weights.length; i++) if ((x -= weights[i]) < 0) return i;
    return weights.length - 1;
  };
  // a patch's lead, the same, only of those that lead (a poppy does not: one here and there, no clumps of them)
  const leading = weights.map((w, i) => w * Math.max(0, species[i].leads ?? 1)), leadTotal = leading.reduce((a, b) => a + b, 0);
  const anyLead = () => {
    if (leadTotal <= 0) return anyKind();
    let x = rand() * leadTotal;
    for (let i = 0; i < leading.length; i++) if ((x -= leading[i]) < 0) return i;
    return anyKind();
  };
  // patches: a species leading each, a couple of dozen plants in it
  const heads: THREE.Vector3[] = [], faces: THREE.Vector3[] = [], colours: THREE.Color[] = [];
  const tips: { tip: THREE.Vector3; m: THREE.Matrix4 }[] = []; // (to follow a head as it sways)
  // a flower's colour, as the comb is filled with it: the most coloured of its petal, base, inner ring and middle (a
  // daisy's is its yellow middle, not its white)
  const hsl = { h: 0, s: 0, l: 0 };
  const colourOf = species.map((sp) => {
    let best = new THREE.Color(0xffc21a), most = -1;
    for (const hex of [sp.petal, sp.base, sp.inner, sp.middle]) {
      const c = new THREE.Color(hex);
      c.getHSL(hsl);
      const vivid = hsl.s * (1 - Math.abs(2 * hsl.l - 1)); // (chroma: grey and white and black are none)
      if (vivid > most) (most = vivid), (best = c);
    }
    return best;
  });
  const places: { kind: number; m: THREE.Matrix4; tint: THREE.Color }[] = [];
  const up = new THREE.Vector3(0, 1, 0), d = new THREE.Vector3(), a = new THREE.Vector3(), b = new THREE.Vector3();
  // the field's drifts (see FIELD_DRIFTS), and the one a place is in: the nearest, in the tile (over its edge is the
  // other side), from the place shaken a little
  const drifts = tile ? Array.from({ length: FIELD_DRIFTS.count }, () => ({ x: (rand() - 0.5) * tile, z: (rand() - 0.5) * tile, thick: FIELD_DRIFTS.thick[Math.floor(rand() * FIELD_DRIFTS.thick.length)], lead: anyLead() })) : [];
  const thickest = Math.max(...FIELD_DRIFTS.thick);
  const driftAt = (x: number, z: number) => {
    const wrap = (v: number) => THREE.MathUtils.euclideanModulo(v + tile / 2, tile) - tile / 2;
    x += (rand() - 0.5) * 2 * FIELD_DRIFTS.ragged;
    z += (rand() - 0.5) * 2 * FIELD_DRIFTS.ragged;
    let best = drifts[0], near = Infinity;
    for (const dr of drifts) {
      const dd = Math.hypot(wrap(dr.x - x), wrap(dr.z - z));
      if (dd < near) (near = dd), (best = dr);
    }
    return best;
  };
  /** a place on the tile: any, or (`keep`) one its drift keeps (tried again till one does, or so many times) */
  const somewhere = (keep: (dr: (typeof drifts)[number]) => boolean) => {
    const c = new THREE.Vector3();
    for (let tries = 0; tries < 40; tries++) if (keep(driftAt(c.set((rand() - 0.5) * tile, 0, (rand() - 0.5) * tile).x, c.z))) break;
    return c;
  };
  for (let p = 0; p < layout.patches; p++) {
    let lead = anyLead(), mix = layout.mix ?? LAYOUT.mix, centre: THREE.Vector3;
    if (tile) {
      // a drift keeps a patch by how thick it is; and its species leads most of them
      let drift = drifts[0];
      centre = somewhere((dr) => ((drift = dr), rand() * thickest < dr.thick));
      if (rand() < FIELD_DRIFTS.own) lead = drift.lead;
      mix = FIELD_DRIFTS.mix;
      a.set(1, 0, 0), b.set(0, 0, 1);
    } else {
      centre = new THREE.Vector3(rand() - 0.5, rand() - 0.5, rand() - 0.5).normalize();
      a.set(centre.y, -centre.x, 0.37).cross(centre).normalize(), b.crossVectors(centre, a);
    }
    const many = layout.few + Math.floor(rand() * (layout.many - layout.few + 1));
    for (let i = 0; i < many; i++) plant(rand() < mix ? anyKind() : lead, centre);
  }
  // and (`scatter`) so many of one kind all over, in no patches: the field's grass, thicker where the flowers are thin
  for (let i = 0; i < scatter.count; i++) {
    const centre = tile ? somewhere((dr) => rand() * FIELD_DRIFTS.grass < 1 + (FIELD_DRIFTS.grass - 1) * (1 - dr.thick / thickest)) : new THREE.Vector3(rand() - 0.5, rand() - 0.5, rand() - 0.5).normalize();
    if (tile) a.set(1, 0, 0), b.set(0, 0, 1);
    else a.set(centre.y, -centre.x, 0.37).cross(centre).normalize(), b.crossVectors(centre, a);
    const tint = scatter.tints?.length ? scatter.tints[Math.floor(rand() * scatter.tints.length)] : undefined;
    plant(scatter.kind, centre, tint);
  }
  /** a plant of `kind` in the patch round `centre` */
  function plant(kind: number, centre: THREE.Vector3, tint?: THREE.Color) {
    const r = layout.spread * Math.sqrt(rand()) * (tile ? radius : 1), th = rand() * Math.PI * 2;
    d.copy(centre).addScaledVector(a, r * Math.cos(th)).addScaledVector(b, r * Math.sin(th));
    if (tile) d.x = THREE.MathUtils.euclideanModulo(d.x + tile / 2, tile) - tile / 2, d.z = THREE.MathUtils.euclideanModulo(d.z + tile / 2, tile) - tile / 2; // (in the tile: over its edge is the other side)
    else d.normalize();
    const s = 0.75 + 0.5 * rand();
    const q = new THREE.Quaternion().setFromUnitVectors(up, tile ? up : d.clone().negate()).multiply(new THREE.Quaternion().setFromAxisAngle(up, rand() * Math.PI * 2));
    const m = new THREE.Matrix4().compose(tile ? d.clone() : d.clone().multiplyScalar(radius), q, new THREE.Vector3(s, s, s));
    places.push({ kind, m, tint: new THREE.Color().setScalar(0.85 + 0.3 * rand()).multiply(tint ?? WHITE) });
    if (species[kind].form === 'grass') return; // (no flower for a bee to fly to)
    heads.push(kinds[kind].tip.clone().applyMatrix4(m));
    tips.push({ tip: kinds[kind].tip, m });
    colours.push(colourOf[kind]);
    faces.push(kinds[kind].look.clone().transformDirection(m));
  }
  // each species twice, whole and in fewer triangles, every plant in one or the other by how big it is on the screen
  // (all whole until the page first asks: lod)
  const sets = kinds.map((k, i) => {
    const mine = places.filter((p) => p.kind === i);
    const [near, far] = [k.geometry, lows[i].geometry].map((g) => {
      const mesh = new THREE.InstancedMesh(g, material, Math.max(1, mine.length));
      mine.forEach((p, j) => (mesh.setMatrixAt(j, p.m), mesh.setColorAt(j, p.tint)));
      mesh.frustumCulled = false;
      mesh.userData.kind = i;
      group.add(mesh);
      return mesh;
    });
    far.count = 0;
    near.count = mine.length;
    const size = grown[i].height + (grown[i].reach ?? 0); // (cm, about: how tall it stands)
    const roots = mine.map((p) => new THREE.Vector3().setFromMatrixPosition(p.m));
    const scales = mine.map((p) => new THREE.Vector3().setFromMatrixScale(p.m).x * size);
    return { mine, near, far, roots, scales, whole: new Uint8Array(mine.length).fill(1) };
  });
  const eye = new THREE.Vector3(), view = new THREE.Matrix4(), local = new THREE.Matrix4(), root = new THREE.Vector3(), middle = new THREE.Vector3(), wrapped = new THREE.Vector3();
  // and not drawn off the picture: a frustum wider than the camera's, and each plant a ball as big as it is tall and
  // more, so none comes in late as the camera turns or goes on between two sorts
  const wide = new THREE.PerspectiveCamera(), frustum = new THREE.Frustum(), seen = new THREE.Sphere(), clip = new THREE.Matrix4();
  let last = -Infinity;
  /** sort the plants: not drawn at all where the vertex shader would hide them whole (flowerCull: on the camera's side
   * of the middle, or behind the camera, with a margin, as the camera moves on between two sorts), else whole or in
   * fewer triangles by how many pixels tall each is from `camera` on a picture `heightPx` tall (whole from
   * FLOWER_LOD.px, with a margin either way so none flickers; 0: all whole); at most every FLOWER_LOD.every s (`now`) */
  const lod = (camera: THREE.PerspectiveCamera, heightPx: number, now: number) => {
    if (ground) {
      // the field's lawn under the camera, wherever it has gone (each frame: it is all the field has under it)
      group.updateWorldMatrix(true, false);
      ground.position.copy(camera.position).applyMatrix4(local.copy(group.matrixWorld).invert());
      const step = tile / LAWN_SEGMENTS;
      ground.position.set(Math.round(ground.position.x / step) * step, 0, Math.round(ground.position.z / step) * step);
    }
    if (now - last < FLOWER_LOD.every) return;
    last = now;
    group.updateWorldMatrix(true, false);
    camera.updateMatrixWorld(); // (and its inverse)
    view.multiplyMatrices(camera.matrixWorldInverse, group.matrixWorld);
    eye.set(0, 0, 0).applyMatrix4(local.copy(view).invert()); // (the camera, where the plants are)
    middle.set(0, 0, 0).applyMatrix4(view);
    const k = heightPx / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2)), px = FLOWER_LOD.px, cull = flowerCull.value > 0;
    Object.assign(wide, { fov: Math.min(150, camera.fov * 1.4 + 20), aspect: camera.aspect, near: camera.near, far: camera.far }).updateProjectionMatrix();
    frustum.setFromProjectionMatrix(clip.multiplyMatrices(wide.projectionMatrix, view));
    for (const set of sets) {
      let changed = false;
      for (let j = 0; j < set.mine.length; j++) {
        const at = set.roots[j];
        if (tile) wrapped.set(at.x + tile * Math.round((eye.x - at.x) / tile), 0, at.z + tile * Math.round((eye.z - at.z) / tile)), (wrapped.y = fieldGround(wrapped.x, wrapped.z)); // (in the copy of the tile the shader draws it in, on the ground)
        const from = tile ? wrapped : at;
        root.copy(from).applyMatrix4(view);
        const toCamera = tile ? 0 : (root.z - middle.z) / Math.max(0.001, root.distanceTo(middle));
        const gone = (cull && (toCamera > HIDE.side[1] + 0.12 || root.z > HIDE.behind[1] + 3)) || !frustum.intersectsSphere(seen.set(from, set.scales[j] * 1.2 + 3)) || (tile > 0 && Math.hypot(from.x - eye.x, from.z - eye.z) > tile * (FIELD_FADE[1] + 0.01));
        const big = px <= 0 ? Infinity : (k * set.scales[j]) / Math.max(0.01, from.distanceTo(eye));
        const was = set.whole[j], on = gone ? 2 : (was === 1 ? big > px * 0.85 : big > px * 1.15) ? 1 : 0;
        if (on !== was) (set.whole[j] = on), (changed = true);
      }
      if (!changed) continue;
      let n = 0, f = 0;
      for (let j = 0; j < set.mine.length; j++) {
        const w = set.whole[j], p = set.mine[j];
        if (w === 2) continue; // (hidden: not drawn)
        const mesh = w ? set.near : set.far, at = w ? n++ : f++;
        mesh.setMatrixAt(at, p.m);
        mesh.setColorAt(at, p.tint);
      }
      set.near.count = n;
      set.far.count = f;
      for (const mesh of [set.near, set.far]) {
        mesh.instanceMatrix.needsUpdate = true;
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      }
    }
  };
  if (!tile && (layout.lawn ?? LAYOUT.lawn) > 0) group.add(lawn(radius));
  const ground = tile ? lawn(radius, tile) : undefined; // (the field's, always: its plants stand in it)
  if (ground) group.add(ground);
  // and a tuft of turf round every root (layout.turf: how big, 0 none)
  const grow = layout.turf ?? LAYOUT.turf;
  if (grow > 0) {
    const sod = new THREE.InstancedMesh(turf(), flowerMaterial(true, tile), places.length), m = new THREE.Matrix4().makeScale(grow, grow, grow);
    places.forEach((p, j) => (sod.setMatrixAt(j, p.m.clone().multiply(m)), sod.setColorAt(j, p.tint)));
    sod.frustumCulled = false;
    sod.name = 'turf';
    group.add(sod);
  }
  /** head j where it is now, in the wind */
  const headNow = (j: number, out: THREE.Vector3) => swayed(tips[j].tip, tips[j].m, out);
  return { group, heads, headNow, faces, colours, species, lod };
}
