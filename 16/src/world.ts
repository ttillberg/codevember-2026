// An endless moss carpet, built in square chunks around the walker. Every field (height, coverage, species,
// pillows) is a function of the world position, so neighbouring chunks agree at their edges and a chunk
// rebuilt later comes back the same. Near chunks are fine and carry fronds; far ones are coarse shells only;
// chunks behind are thrown away.
import * as THREE from 'three';
import { fbm3 } from './noise';
import { deadAt, pillowAt } from './rock';
import { buildFronds, type Fronds } from './fronds';
import { buildDew } from './dew';
import { mulberry32 } from './noise';

export const SPECIES = 5; // feather, star, lichen, cushion, coral
export const CHUNK = 1.0; // world units per chunk side

// The spruce trunks (trees.ts draws them): one in about seven of ten cells of a coarse grid, by hash (it was under half; more of them give layer behind layer going off into the fog). Here so the
// ground can know where they stand.
export const TREE_CELL = 3.6;
/**
 * Clearings: where the wood opens, 0 under the ferns and trunks .. 1 in the open. A slow noise, a clearing a few
 * metres across every so often; the ferns stay out of them, the trunks thin out, and the giant fly agarics stand
 * in them (props.ts), so from down in the moss you see out to them, as in the splash.
 */
export function clearing(x: number, z: number) {
  const n = fbm3(x * 0.11, 3.0, z * 0.11, 2, 31) + 0.35 * fbm3(x * 0.3, 4.0, z * 0.3, 2, 32);
  return THREE.MathUtils.smoothstep(n, 0.12, 0.3);
}
// spruce: among the tall ones, a lower younger spruce, its crown dense to near the ground; h its height to the
// tall ones' 30 m (the unit trunk scaled up and down, trees.ts)
export interface Trunk { x: number; z: number; r: number; turn: number; key: string; birch: boolean; spruce: boolean; h: number }
export function trunkInCell(ix: number, iz: number): Trunk | null {
  const r = mulberry32((Math.imul(ix, 0x5bd1e995) ^ Math.imul(iz, 0x1b873593) ^ 0x7ee5) >>> 0);
  if (r() > 0.7) return null;
  const x = (ix + 0.15 + 0.7 * r()) * TREE_CELL, z = (iz + 0.15 + 0.7 * r()) * TREE_CELL;
  const r0 = 0.3 + 0.32 * r(), turn = r() * Math.PI * 2;
  // about one in three a birch, white among the dark spruces, and slimmer (drawn after the rest: the spruces
  // stand where they stood)
  const birch = r() < 0.36;
  // in a clearing most trunks are gone (a birch now and then stays, at its edge)
  const open = clearing(x, z);
  if (open > 0.3 && r() < open * (birch ? 0.7 : 1.0)) return null;
  // (drawn last: the tall ones and the birches stand where they stood)
  // (none near the start: its low boughs filled the first view)
  const spruce = !birch && r() < 0.4 && Math.hypot(x, z) > 6;
  const h = spruce ? 0.5 + 0.2 * r() : birch ? 0.64 + 0.18 * r() : 1; // birches ~19–25 m beneath the 30 m pines
  return { x, z, r: birch ? r0 * 0.42 : spruce ? r0 * 0.6 : r0, turn, key: `${ix},${iz}`, birch, spruce, h };
}
const trunkCache = new Map<number, Trunk | null>();
function cachedTrunk(ix: number, iz: number) {
  const k = ix * 100003 + iz;
  let t = trunkCache.get(k);
  if (t === undefined) {
    if (trunkCache.size > 4096) trunkCache.clear();
    t = trunkInCell(ix, iz);
    if (t && Math.hypot(t.x, t.z) < 1.6) t = null; // none right where you start (trees.ts skips it too)
    trunkCache.set(k, t);
  }
  return t;
}
const MOUND_OUT = 0.9; // how far past the bark the hill reaches

/** A little hill where a trunk stands: the moss heaped up over its roots, so it climbs the foot a little. */
function mound(x: number, z: number) {
  const ix = Math.floor(x / TREE_CELL), iz = Math.floor(z / TREE_CELL);
  let h = 0;
  for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
    const t = cachedTrunk(ix + dx, iz + dz);
    if (!t) continue;
    const d = Math.hypot(x - t.x, z - t.z);
    const reach = t.r + MOUND_OUT;
    if (d >= reach) continue;
    // rounded, steepest near the bark; a bit over ten centimetres at the foot of a big one
    const u = 1 - d / reach;
    h = Math.max(h, (0.07 + 0.12 * t.r) * u * u * (3 - 2 * u));
  }
  return h;
}

/** The ground without the hills at the trunks: for the far floor, whose coarse grid made tents of them that cut
 * into the trunks' feet. */
// the hillside: falling to the right of the way to the sun (main.ts's lightDir, (0.45, 0.16, -0.88), flat on
// the ground: (0.455, -0.89); its right hand: (0.89, 0.455)), by SLOPE a metre
const SLOPE = 0.11;
const SLOPE_DIR = [0.89, 0.455];
/** The lie of the land under the moss's own swells: what the moss does not see (it grows by the local relief). */
export function land(x: number, z: number) {
  // rolling Nordic woodland hills: a broad sweeping hillside, big ridges and valleys (~40–50 m across),
  // medium mossy knolls (~12–15 m), and near-scale swells (~3–4 m) you actually climb up and look down from
  const slope = -SLOPE * (x * SLOPE_DIR[0] + z * SLOPE_DIR[1]);
  const ridges = fbm3(x * 0.022, 5, z * 0.022, 2, 21) * 2.8;
  const knolls = fbm3(x * 0.068, 6, z * 0.068, 2, 22) * 1.45
    + THREE.MathUtils.smoothstep(fbm3(x * 0.095, 7, z * 0.095, 2, 23), 0.0, 0.45) * 1.35;
  const swells = fbm3(x * 0.26, 3, z * 0.26, 2, 13) * 0.36;
  return slope + ridges + knolls + swells;
}
export function rawBaseHeight(x: number, z: number) {
  // mossy cushions and hummocks riding over the hills
  return fbm3(x * 0.55, 0, z * 0.55, 3, 11) * 0.16 + fbm3(x * 2.2, 1, z * 2.2, 3, 12) * 0.055 + land(x, z);
}

// Rainwater puddles: shallow level basins carved into the moss carpet on a coarse grid, away from trunks and
// the start. Each has an organic outline (three low Fourier harmonics) and a gentle mossy lip holding the water
// even on the hillside slope, so neighbouring chunks agree and puddles scale endlessly.
export const PUDDLE_CELL = 5.5;
export interface Puddle {
  x: number; z: number; y: number;
  rx: number; rz: number; rot: number;
  depth: number;
  a2: number; p2: number; a3: number; p3: number; a4: number; p4: number;
  seed: number; key: string;
}
/** Organic normalised radius from a puddle's centre: < 1 inside the water, 1 at the shoreline, > 1 on the bank. */
export function puddleNorm(p: Puddle, x: number, z: number) {
  const dx = x - p.x, dz = z - p.z;
  const c = Math.cos(p.rot), s = Math.sin(p.rot);
  const lx = c * dx - s * dz, lz = s * dx + c * dz;
  const ex = lx / p.rx, ez = lz / p.rz;
  const r = Math.hypot(ex, ez);
  if (r < 1e-6) return 0;
  const th = Math.atan2(ez, ex);
  const wob = 1 + p.a2 * Math.cos(2 * th + p.p2) + p.a3 * Math.cos(3 * th + p.p3) + p.a4 * Math.cos(4 * th + p.p4);
  return r / wob;
}
export function puddleInCell(ix: number, iz: number): Puddle | null {
  const r = mulberry32((Math.imul(ix, 0x4cf5ad43) ^ Math.imul(iz, 0x27d4eb2d) ^ 0x900d) >>> 0);
  if (r() > 0.65) return null;
  const x = (ix + 0.24 + 0.52 * r()) * PUDDLE_CELL, z = (iz + 0.24 + 0.52 * r()) * PUDDLE_CELL;
  const rx = 0.52 + 0.62 * r();
  const rz = rx * (0.62 + 0.36 * r());
  const rot = r() * Math.PI * 2;
  const depth = 0.036 + 0.034 * r();
  const a2 = (r() - 0.5) * 0.28, p2 = r() * Math.PI * 2;
  const a3 = (r() - 0.5) * 0.16, p3 = r() * Math.PI * 2;
  const a4 = (r() - 0.5) * 0.09, p4 = r() * Math.PI * 2;
  const seed = Math.floor(r() * 1e9);
  const maxR = Math.max(rx, rz) * 1.28;
  // keep clear of where you start (the opening fungi and fern stand there)
  if (Math.hypot(x, z) < 1.2 + maxR) return null;
  // puddles collect in flatter hollows and valley bottoms, never on steep hillsides
  const gx = (land(x + 1, z) - land(x - 1, z)) * 0.5;
  const gz = (land(x, z + 1) - land(x, z - 1)) * 0.5;
  if (Math.hypot(gx, gz) > 0.16) return null;
  // keep clear of trunks and their root mounds
  const tix = Math.floor(x / TREE_CELL), tiz = Math.floor(z / TREE_CELL);
  for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
    const t = cachedTrunk(tix + dx, tiz + dz);
    if (t && Math.hypot(t.x - x, t.z - z) < t.r + MOUND_OUT + maxR * 1.15) return null;
  }
  // water surface sits nearly flush with the local floor so a worm's eye sees right across the mirror
  const h0 = rawBaseHeight(x, z);
  let rimSum = 0;
  for (let k = 0; k < 6; k++) {
    const a = (k / 6) * Math.PI * 2;
    rimSum += rawBaseHeight(x + Math.cos(a) * maxR, z + Math.sin(a) * maxR);
  }
  const y = Math.min(h0, rimSum / 6) - 0.008;
  return { x, z, y, rx, rz, rot, depth, a2, p2, a3, p3, a4, p4, seed, key: `${ix},${iz}` };
}
const puddleCache = new Map<number, Puddle | null>();
function cachedPuddle(ix: number, iz: number) {
  const k = ix * 100003 + iz;
  let p = puddleCache.get(k);
  if (p === undefined) {
    if (puddleCache.size > 4096) puddleCache.clear();
    p = puddleInCell(ix, iz);
    puddleCache.set(k, p);
  }
  return p;
}
/** Closest puddle affecting (x, z) (u < 1.85), or null. `depth` is > 0 inside the water. */
export function puddleAt(x: number, z: number): { puddle: Puddle; u: number; depth: number } | null {
  const ix = Math.floor(x / PUDDLE_CELL), iz = Math.floor(z / PUDDLE_CELL);
  let best: { puddle: Puddle; u: number; depth: number } | null = null;
  for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
    const p = cachedPuddle(ix + dx, iz + dz);
    if (!p) continue;
    const maxR = Math.max(p.rx, p.rz) * 2.4;
    if (Math.abs(x - p.x) > maxR || Math.abs(z - p.z) > maxR) continue;
    const u = puddleNorm(p, x, z);
    if (u >= 1.85) continue;
    if (!best || u < best.u) {
      const depth = u < 1 ? p.depth * (1 - u * u) : 0;
      best = { puddle: p, u, depth };
    }
  }
  return best;
}

export function baseHeight(x: number, z: number) {
  const raw = rawBaseHeight(x, z);
  const pd = puddleAt(x, z);
  if (!pd) return raw;
  const { puddle: p, u } = pd;
  if (u <= 1.0) {
    // shallow submerged bowl with slight micro-relief on the bed
    const micro = fbm3(x * 3.5, 2, z * 3.5, 2, 41) * 0.006 * (1 - u * u);
    return p.y - p.depth * (1 - u * u) + micro;
  }
  // gentle shoreline lip rising cleanly above p.y before easing back into the natural hillside
  const q = Math.min(1, (u - 1.0) / 0.26);
  const lip = p.y + 0.018 * (1 - (1 - q) * (1 - q));
  const rim = THREE.MathUtils.lerp(lip, Math.max(lip, raw), ss(u, 1.0, 1.35));
  const t = ss(u, 1.16, 1.85);
  return rim * (1 - t) + raw * t;
}

export function groundHeight(x: number, z: number) {
  // and a hill at the foot of each trunk
  return baseHeight(x, z) + mound(x, z);
}

const ss = THREE.MathUtils.smoothstep;

/** Moss age at a point (0 = bare humus): a carpet with holes, thicker on the hummocks, bare inside puddles. */
export function mossAt(x: number, y: number, z: number) {
  // (the hollows go bare, the hummocks are covered: by the height over the lie of the land, not over y = 0, or
  // a hillside went bare all the way down)
  const pd = puddleAt(x, z);
  const dry = pd ? ss(pd.u, 0.98, 1.24) : 1;
  if (dry < 0.04) return 0;
  const holes = fbm3(x * 1.3, 0, z * 1.3, 3, 21) + 1.25 * (y - land(x, z) - 0.02);
  const cover = ss(holes, -0.5, -0.36) * dry;
  if (cover < 0.04) return 0;
  return cover * (0.78 + 0.22 * (fbm3(x * 4, y * 4, z * 4, 2, 24) * 0.5 + 0.5));
}

// level of detail by distance from the walker: grid step and fronds
interface Lod { step: number; fronds: number }
export function makeLods(coarse: boolean): Lod[] {
  return [
    { step: coarse ? 0.024 : 0.016, fronds: coarse ? 5000 : 13000 },
    { step: 0.03, fronds: coarse ? 1200 : 3000 },
    { step: 0.06, fronds: 0 },
  ];
}
// distance (to the chunk's nearest point) up to which each level is used; past the last, dropped. Phones see less.
const LOD_RANGES = { fine: [2.0, 3.4, 6.0], coarse: [1.5, 2.6, 4.5] };
const LOD_HOLD = 0.35; // a chunk keeps its level this far past a boundary: no flip-flop as you turn

export interface Chunk {
  key: string;
  cx: number;
  cz: number;
  lod: number;
  group: THREE.Group;
  geo: THREE.BufferGeometry;
  fronds: Fronds | null;
  dispose(): void;
}

/** One chunk's surface: a grid with every per-vertex field the shell shader reads. */
function chunkGeometry(cx: number, cz: number, step: number) {
  const n = Math.round(CHUNK / step);
  const x0 = cx * CHUNK, z0 = cz * CHUNK;
  const count = (n + 1) * (n + 1);
  const pos = new Float32Array(count * 3);
  const nor = new Float32Array(count * 3);
  const mnor = new Float32Array(count * 3);
  const surf = new Float32Array(count * 3);
  const fields = new Float32Array(count * 4);
  const moss = new Float32Array(count);
  const species = new Float32Array(count * SPECIES);
  const w = new Float32Array(SPECIES);
  // heights once, on the grid plus a border wide enough for the moss normal's stencil, so normals are
  // differences of numbers already there instead of eight more noise lookups per vertex
  const B = Math.max(1, Math.round(0.08 / step)); // the moss grows along a smoother normal, over ±0.08
  const G = n + 1 + 2 * B;
  const hgt = new Float32Array(G * G);
  for (let j = 0; j < G; j++) for (let k = 0; k < G; k++) hgt[j * G + k] = groundHeight(x0 + (k - B) * step, z0 + (j - B) * step);
  const H = (k: number, j: number) => hgt[(j + B) * G + (k + B)];
  const setN = (arr: Float32Array, i: number, k: number, j: number, e: number) => {
    const dx = (H(k + e, j) - H(k - e, j)) / (2 * e * step), dz = (H(k, j + e) - H(k, j - e)) / (2 * e * step);
    const l = Math.hypot(dx, 1, dz);
    arr[i * 3] = -dx / l; arr[i * 3 + 1] = 1 / l; arr[i * 3 + 2] = -dz / l;
  };
  for (let j = 0, i = 0; j <= n; j++) for (let k = 0; k <= n; k++, i++) {
    const x = x0 + k * step, z = z0 + j * step;
    const y = H(k, j);
    pos[i * 3] = x; pos[i * 3 + 1] = y; pos[i * 3 + 2] = z;
    setN(nor, i, k, j, 1);
    setN(mnor, i, k, j, B);
    surf[i * 3 + 1] = x; surf[i * 3 + 2] = z;
    // no pincushion on the ground, so its clump field is not needed: 1 everywhere.
    // cavity darkens the soaked humus bed and the damp moss rim around puddles for free.
    const pd = puddleAt(x, z);
    const wet = pd ? 1 - ss(pd.u, 0.96, 1.24) : 0;
    fields[i * 4] = deadAt(x, y, z); fields[i * 4 + 1] = pillowAt(x, y, z); fields[i * 4 + 2] = 1; fields[i * 4 + 3] = wet * 0.65;
    const m = mossAt(x, y, z);
    moss[i] = m;
    // species, from fields: glittering wood-moss is the carpet; pincushion domes in their own patches,
    // haircap in damp clumps, a little green reindeer moss
    const f = (s: number, kk: number) => fbm3(x * kk, y * kk, z * kk, 3, s);
    w[0] = 1.0;
    w[1] = 1.4 * ss(f(31, 1.4), 0.05, 0.3);
    w[2] = 0; // reindeer lichen: on stones and dry logs, not in a damp carpet
    w[3] = 0; // pincushion: only on boulder crowns; in big ground patches its bare shells read as flat facets
    w[4] = 0.6 * ss(f(34, 2.0), 0.15, 0.35);
    let sum = 0;
    for (let c = 0; c < SPECIES; c++) { w[c] = w[c] ** 3; sum += w[c]; }
    for (let c = 0; c < SPECIES; c++) species[i * SPECIES + c] = w[c] / sum;
  }
  const idx = new Uint32Array(n * n * 6);
  for (let j = 0, t = 0; j < n; j++) for (let k = 0; k < n; k++) {
    const a = j * (n + 1) + k, b = a + 1, c = a + n + 1, d = c + 1;
    idx.set([a, c, b, b, c, d], t);
    t += 6;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  geo.setAttribute('mossNormal', new THREE.BufferAttribute(mnor, 3));
  geo.setAttribute('surf', new THREE.BufferAttribute(surf, 3));
  geo.setAttribute('fields', new THREE.BufferAttribute(fields, 4));
  geo.setAttribute('moss', new THREE.BufferAttribute(moss, 1));
  const ib = new THREE.InterleavedBuffer(species, SPECIES);
  geo.setAttribute('speciesW', new THREE.InterleavedBufferAttribute(ib, 4, 0));
  geo.setAttribute('speciesW2', new THREE.InterleavedBufferAttribute(ib, 1, 4));
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  // radius: half the diagonal, padded for steeper hills, swells, moss and fronds standing on it
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(x0 + CHUNK / 2, baseHeight(x0 + CHUNK / 2, z0 + CHUNK / 2), z0 + CHUNK / 2), CHUNK * 0.71 + 0.75);
  return { geo, moss, species, count };
}

export interface WorldHooks {
  shellMat: THREE.ShaderMaterial;
  shells: number;
  setupFronds(m: THREE.ShaderMaterial): void; // shared uniforms and moss size
  dewMaterial: THREE.Material;
}

/**
 * Grow moss on a surface: the shells, and fronds where there is moss.
 * The geometry needs the shell attributes (see chunkGeometry); moss and species are per vertex.
 */
/** the shadow pass draws only the moss's lowest layer, the dense one: its shade on itself is millimetres, and every
 * layer covers the whole map with a noise before its discard (all ten had been most of the shadow map's cost) */
const SHADOW_SHELLS = 1;
export function shellsForShadow(group: THREE.Object3D, on: boolean) {
  for (const o of group.children) {
    const n = o.userData.shells as number | undefined;
    if (n) (o as THREE.InstancedMesh).count = on ? Math.min(n, SHADOW_SHELLS) : n;
  }
}

export function dressSurface(
  hooks: WorldHooks, geo: THREE.BufferGeometry, moss: Float32Array, species: Float32Array, count: number,
  frondCount: number, seed: number, frondWeight?: Float32Array, // where the fronds stand (by default, where there is moss)
) {
  const group = new THREE.Group();
  const shells = new THREE.InstancedMesh(geo, hooks.shellMat, hooks.shells);
  shells.userData.shells = hooks.shells; // all its layers (the shadow pass draws only the lowest)
  // culled by the chunk's bounding sphere, padded for what the vertex shaders push out
  shells.boundingSphere = geo.boundingSphere ? geo.boundingSphere.clone() : null;
  group.add(shells);
  let fronds: Fronds | null = null;
  const disposables: { dispose(): void }[] = [geo, shells]; // the shells' instance buffer too
  if (frondCount > 0) {
    let weight = frondWeight;
    if (!weight) {
      weight = new Float32Array(count);
      for (let i = 0; i < count; i++) weight[i] = ss(moss[i], 0.05, 0.4);
    }
    fronds = buildFronds(geo, weight, frondCount, seed, { dome: false, straws: false });
    const mat = fronds.mesh.material as THREE.ShaderMaterial;
    hooks.setupFronds(mat);
    const tex = fronds.ageTexture.image.data as Float32Array;
    const ptex = fronds.puffTexture.image.data as Float32Array;
    const pillow = geo.attributes.fields as THREE.BufferAttribute;
    for (let i = 0; i < count; i++) {
      tex[i * 4] = moss[i];
      tex[i * 4 + 1] = species[i * SPECIES];
      tex[i * 4 + 2] = species[i * SPECIES + 1];
      tex[i * 4 + 3] = species[i * SPECIES + 2];
      ptex[i * 4 + 1] = pillow.getY(i);
      ptex[i * 4 + 2] = species[i * SPECIES + 3];
    }
    fronds.ageTexture.needsUpdate = true;
    fronds.puffTexture.needsUpdate = true;
    fronds.mesh.userData.fronds = true;
    fronds.mesh.geometry.boundingSphere = geo.boundingSphere!.clone();
    fronds.mesh.frustumCulled = true;
    group.add(fronds.mesh);
    disposables.push(fronds.mesh.geometry, mat, fronds.ageTexture, fronds.puffTexture);
  }
  return { group, fronds, disposables };
}

export class World {
  readonly root = new THREE.Group();
  chunks = new Map<string, Chunk>();
  changed = false; // set when chunks came or went: the shadow map is stale
  private lods: Lod[];
  private range: number[];
  constructor(private hooks: WorldHooks, private coarse: boolean) {
    this.lods = makeLods(coarse);
    this.range = coarse ? LOD_RANGES.coarse : LOD_RANGES.fine;
  }

  private build(cx: number, cz: number, lod: number): Chunk {
    const L = this.lods[lod];
    const { geo, moss, species, count } = chunkGeometry(cx, cz, L.step);
    const seed = (Math.imul(cx, 73856093) ^ Math.imul(cz, 19349663)) >>> 0;
    const { group, fronds, disposables } = dressSurface(this.hooks, geo, moss, species, count, L.fronds, seed);
    if (lod === 0) {
      // dew in the moss: drops caught at the frond tips, thickest on the full, mature carpet
      const r = mulberry32(seed + 9);
      const drops: number[] = [];
      for (let k = 0; k < (this.coarse ? 500 : 1400); k++) {
        const x = cx * CHUNK + r() * CHUNK, z = cz * CHUNK + r() * CHUNK;
        const y = groundHeight(x, z), m = mossAt(x, y, z);
        if (m < 0.35 || r() > m) continue;
        drops.push(x, y + 0.055 * m * (0.75 + 0.45 * r()) + 0.008, z, 0.0022 + 0.0045 * Math.pow(r(), 2));
      }
      if (drops.length) {
        const dew = buildDew(drops, this.hooks.dewMaterial);
        dew.geometry.boundingSphere = geo.boundingSphere!.clone();
        dew.frustumCulled = true;
        dew.userData.fronds = true; // (out of the shadow pass with the fronds, as forShadow says)
        group.add(dew);
        disposables.push(dew.geometry);
      }
    }
    return {
      key: `${cx},${cz}`, cx, cz, lod, group, geo, fronds,
      dispose() { for (const d of disposables) d.dispose(); },
    };
  }

  /**
   * Keep the chunks around the walker: build what is missing, swap the level of detail where it changed,
   * drop what is out of range. At most `budget` builds per call, nearest and in front first, so a step
   * across a chunk border never stalls a frame for long.
   */
  update(px: number, pz: number, fx: number, fz: number, budget = 2) {
    const want: { cx: number; cz: number; lod: number; prio: number }[] = [];
    const LOD_RANGE = this.range;
    const R = LOD_RANGE[LOD_RANGE.length - 1];
    const c0x = Math.floor(px / CHUNK), c0z = Math.floor(pz / CHUNK);
    const r = Math.ceil(R / CHUNK) + 1;
    const keep = new Set<string>();
    for (let dz = -r; dz <= r; dz++) for (let dx = -r; dx <= r; dx++) {
      const cx = c0x + dx, cz = c0z + dz;
      // distance to the chunk's nearest point, not its centre: the one you stand in is always near
      const nx = THREE.MathUtils.clamp(px, cx * CHUNK, cx * CHUNK + CHUNK), nz = THREE.MathUtils.clamp(pz, cz * CHUNK, cz * CHUNK + CHUNK);
      const d = Math.hypot(nx - px, nz - pz);
      // behind the walker the range is short: nothing back there is seen for long
      const ahead = ((cx + 0.5) * CHUNK - px) * fx + ((cz + 0.5) * CHUNK - pz) * fz;
      const range = ahead < -1.2 ? 1.5 : R;
      const key = `${cx},${cz}`;
      const have = this.chunks.get(key);
      if (d > range + (have ? LOD_HOLD : 0)) continue;
      const lod = LOD_RANGE.findIndex((m) => d <= m);
      keep.add(key);
      if (have && (have.lod === lod || (lod >= 0 && Math.abs(d - LOD_RANGE[Math.min(have.lod, lod)]) < LOD_HOLD))) continue;
      if (lod < 0) continue;
      want.push({ cx, cz, lod, prio: d - Math.max(0, ahead) * 0.5 });
    }
    for (const [key, ch] of this.chunks) {
      if (keep.has(key)) continue;
      this.root.remove(ch.group);
      ch.dispose();
      this.chunks.delete(key);
      this.changed = true;
    }
    want.sort((a, b) => a.prio - b.prio);
    for (const w of want.slice(0, budget)) {
      const key = `${w.cx},${w.cz}`;
      const old = this.chunks.get(key);
      const ch = this.build(w.cx, w.cz, w.lod);
      if (old) { this.root.remove(old.group); old.dispose(); }
      this.chunks.set(key, ch);
      this.root.add(ch.group);
      this.changed = true;
    }
    return want.length; // still to build
  }

  /**
   * Set up for the shadow pass (or back): the fronds and dew go, and so does every chunk farther than `reach`
   * from the shadow map's centre, which it would only draw outside its own box.
   */
  forShadow(on: boolean, cx = 0, cz = 0, reach = 0) {
    for (const ch of this.chunks.values()) {
      for (const o of ch.group.children) if (o.userData.fronds) o.visible = !on;
      shellsForShadow(ch.group, on);
      ch.group.visible = !on || Math.hypot((ch.cx + 0.5) * CHUNK - cx, (ch.cz + 0.5) * CHUNK - cz) < reach;
    }
  }
}
