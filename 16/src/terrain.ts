// Pure-math woodland terrain, tree cells, and rainwater puddles (zero Three.js / DOM dependencies so both
// the main thread and chunk.worker.ts share the exact same world functions).
import { fbm3, mulberry32 } from './noise';

export const SPECIES = 5; // feather, star, lichen, cushion, coral
export const CHUNK = 1.0; // world units per chunk side
export const TREE_CELL = 3.6;
export const PUDDLE_CELL = 5.5;

export function ss(x: number, min: number, max: number) {
  if (x <= min) return 0;
  if (x >= max) return 1;
  const t = (x - min) / (max - min);
  return t * t * (3 - 2 * t);
}

export function clamp(x: number, min: number, max: number) {
  return x < min ? min : x > max ? max : x;
}

/**
 * Clearings: where the wood opens, 0 under the ferns and trunks .. 1 in the open. A slow noise, a clearing a few
 * metres across every so often; the ferns stay out of them, the trunks thin out, and the giant fly agarics stand
 * in them (props.ts), so from down in the moss you see out to them, as in the splash.
 */
export function clearing(x: number, z: number) {
  const n = fbm3(x * 0.11, 3.0, z * 0.11, 2, 31) + 0.35 * fbm3(x * 0.3, 4.0, z * 0.3, 2, 32);
  return ss(n, 0.12, 0.3);
}

/**
 * Mossy hummock-boulder groves: recurring patches (~35% of the spruce woodland) where the floor breaks
 * into billowy glacial-moraine moss mounds, shaded hollows, and velvet-blanketed boulders (kept clear
 * of open clearings and the immediate spawn spot, with one hero grove just ahead-right of the start).
 */
export function hummockZone(x: number, z: number) {
  const awayFromStart = ss(Math.hypot(x, z), 2.2, 4.8);
  if (awayFromStart <= 0) return 0;
  const n = fbm3(x * 0.044, 8.0, z * 0.044, 2, 71) + 0.32 * fbm3(x * 0.12, 9.0, z * 0.12, 2, 72);
  const natural = ss(n, 0.04, 0.28);
  // Hero mossy hummock grove just ahead-right of spawn (~6..15 m out) so it is visible along the woodland floor
  const hero = 1 - ss(Math.hypot(x - 4.8, z + 9.2), 4.5, 9.8);
  const raw = Math.max(natural, hero);
  return raw * awayFromStart * (1 - clearing(x, z) * 0.85);
}

/** Broad billowy moraine mounds (2..3.5 m wide) with rounded crowns and narrow tucked hollows. */
function hummockSwell(x: number, z: number, hz: number) {
  if (hz <= 0.001) return 0;
  // Warp coordinates gently so mounds read as organic glacial pillows rather than a regular grid
  const wx = x + fbm3(x * 0.22, 11, z * 0.22, 2, 73) * 1.1;
  const wz = z + fbm3(x * 0.22 + 17, 12, z * 0.22 - 9, 2, 74) * 1.1;
  const n = fbm3(wx * 0.36, 13, wz * 0.36, 2, 75);
  // Broad rounded domes separated by narrower sunken troughs
  const dome = Math.pow(ss(n, -0.22, 0.44), 1.28);
  return hz * (dome * 0.44 - 0.11);
}

/** Finer pillowy moss hummocks & root-knolls (0.6..1.6 m wide) layered over the broad swells in near chunks. */
export function hummockPillows(x: number, z: number) {
  const hz = hummockZone(x, z);
  if (hz <= 0.001) return 0;
  const wx = x + fbm3(x * 0.48, 14, z * 0.48, 2, 76) * 0.45;
  const wz = z + fbm3(x * 0.48 - 11, 15, z * 0.48 + 7, 2, 77) * 0.45;
  const med = Math.pow(ss(fbm3(wx * 0.92, 16, wz * 0.92, 2, 78), -0.18, 0.45), 1.35);
  const small = Math.pow(ss(fbm3(x * 1.85, 17, z * 1.85, 2, 79), -0.1, 0.48), 1.25);
  return hz * (med * 0.23 + small * 0.095 - 0.075);
}

// spruce: among the tall ones, a lower younger spruce, its crown dense to near the ground; h its height to the
// tall ones' 30 m (the unit trunk scaled up and down, trees.ts)
export interface Trunk { x: number; z: number; r: number; turn: number; key: string; birch: boolean; spruce: boolean; h: number }

export function trunkInCell(ix: number, iz: number): Trunk | null {
  const r = mulberry32((Math.imul(ix, 0x5bd1e995) ^ Math.imul(iz, 0x1b873593) ^ 0x7ee5) >>> 0);
  const keepRoll = r();
  const x = (ix + 0.15 + 0.7 * r()) * TREE_CELL, z = (iz + 0.15 + 0.7 * r()) * TREE_CELL;
  const hz = hummockZone(x, z);
  if (keepRoll > 0.7 + 0.16 * hz) return null;
  const r0 = 0.3 + 0.32 * r(), turn = r() * Math.PI * 2;
  // Mossy hummock zones favour tall slender spruce/conifer groves over silver birch
  const birch = r() < 0.36 * (1 - 0.7 * hz);
  const open = clearing(x, z);
  if (open > 0.3 && r() < open * (birch ? 0.7 : 1.0)) return null;
  const spruce = !birch && r() < (0.4 + 0.28 * hz) && Math.hypot(x, z) > 6;
  const h = spruce ? 0.5 + 0.24 * r() : birch ? 0.64 + 0.18 * r() : 0.42 + 0.16 * r();
  return { x, z, r: birch ? r0 * 0.42 : spruce ? r0 * 0.58 : r0 * 0.56 * (1 - 0.12 * hz), turn, key: `${ix},${iz}`, birch, spruce, h };
}

const trunkCache = new Map<number, Trunk | null>();
function cachedTrunk(ix: number, iz: number) {
  const k = ix * 100003 + iz;
  let t = trunkCache.get(k);
  if (t === undefined) {
    if (trunkCache.size > 4096) trunkCache.clear();
    t = trunkInCell(ix, iz);
    if (t && Math.hypot(t.x, t.z) < 1.6) t = null;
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
    const u = 1 - d / reach;
    h = Math.max(h, (0.07 + 0.12 * t.r) * u * u * (3 - 2 * u));
  }
  return h;
}

const SLOPE = 0.11;
const SLOPE_DIR = [0.89, 0.455];

/** The lie of the land under the moss's own swells: what the moss does not see (it grows by the local relief). */
export function land(x: number, z: number) {
  const slope = -SLOPE * (x * SLOPE_DIR[0] + z * SLOPE_DIR[1]);
  const ridges = fbm3(x * 0.022, 5, z * 0.022, 2, 21) * 2.8;
  const knolls = fbm3(x * 0.068, 6, z * 0.068, 2, 22) * 1.45
    + ss(fbm3(x * 0.095, 7, z * 0.095, 2, 23), 0.0, 0.45) * 1.35;
  const swells = fbm3(x * 0.26, 3, z * 0.26, 2, 13) * 0.36;
  const hz = hummockZone(x, z);
  return slope + ridges + knolls + swells + hummockSwell(x, z, hz);
}

export function rawBaseHeight(x: number, z: number) {
  return fbm3(x * 0.55, 0, z * 0.55, 3, 11) * 0.16
    + fbm3(x * 2.2, 1, z * 2.2, 3, 12) * 0.055
    + hummockPillows(x, z)
    + land(x, z);
}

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
  if (Math.hypot(x, z) < 1.2 + maxR) return null;
  const gx = (land(x + 1, z) - land(x - 1, z)) * 0.5;
  const gz = (land(x, z + 1) - land(x, z - 1)) * 0.5;
  if (Math.hypot(gx, gz) > 0.16) return null;
  const tix = Math.floor(x / TREE_CELL), tiz = Math.floor(z / TREE_CELL);
  for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
    const t = cachedTrunk(tix + dx, tiz + dz);
    if (t && Math.hypot(t.x - x, t.z - z) < t.r + MOUND_OUT + maxR * 1.15) return null;
  }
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
    const micro = fbm3(x * 3.5, 2, z * 3.5, 2, 41) * 0.006 * (1 - u * u);
    return p.y - p.depth * (1 - u * u) + micro;
  }
  const q = Math.min(1, (u - 1.0) / 0.26);
  const lip = p.y + 0.018 * (1 - (1 - q) * (1 - q));
  const rim = lip + (Math.max(lip, raw) - lip) * ss(u, 1.0, 1.35);
  const t = ss(u, 1.16, 1.85);
  return rim * (1 - t) + raw * t;
}

export function groundHeight(x: number, z: number) {
  return baseHeight(x, z) + mound(x, z);
}

/** Moss age at a point (0 = bare humus): a carpet with holes, thick & uninterrupted in hummock groves, bare inside puddles. */
export function mossAt(x: number, y: number, z: number) {
  const pd = puddleAt(x, z);
  const dry = pd ? ss(pd.u, 0.98, 1.24) : 1;
  if (dry < 0.04) return 0;
  const hz = hummockZone(x, z);
  const holes = fbm3(x * 1.3, 0, z * 1.3, 3, 21) + 1.25 * (y - land(x, z) - 0.02) + 0.58 * hz;
  const cover = ss(holes, -0.5, -0.36) * dry;
  if (cover < 0.04) return 0;
  const baseThick = 0.78 + 0.14 * hz;
  return Math.min(1, cover * (baseThick + (1 - baseThick) * (fbm3(x * 4, y * 4, z * 4, 2, 24) * 0.5 + 0.5)));
}

export function pillowField(x: number, y: number, z: number) {
  const v = fbm3(x * 9, y * 9, z * 9, 2, 5) * 0.65 + fbm3(x * 22, y * 22, z * 22, 2, 6) * 0.35;
  return ss(v, -0.35, 0.35);
}

export function deadField(x: number, y: number, z: number) {
  const v = fbm3(x * 3.2, y * 3.2, z * 3.2, 3, 42) + 0.35 * fbm3(x * 11, y * 11, z * 11, 2, 43);
  return ss(v, 0.12, 0.5);
}
