// Boulders, after the splash: if there are little stones in the moss there should be big ones too. Day 05's
// boulder (rock.ts: a convex hull of points on a squashed sphere, subdivided, its edges rounded), grown over with
// the same moss as the ground (world.ts's dressSurface: the shells, and fronds near you): moss over the top and
// down the sides, pincushion domes on the crown, the grey stone showing on the steep and the under sides.
//
// A few templates are built once (the hull, the subdivision and the baked cavity are the slow part); each boulder
// placed is one of them turned, scaled and set half sunk in the ground, its moss fields worked out where it stands.
// By hash on a coarse grid out to RANGE, one a frame; fronds only on the near ones (added as you come close).
import * as THREE from 'three';
import { buildRock, deadAt, pillowAt, domeAt, type Surface } from './rock';
import { fbm3, mulberry32 } from './noise';
import { groundHeight, dressSurface, shellsForShadow, trunkInCell, puddleAt, clearing, hummockZone, SPECIES, TREE_CELL, type WorldHooks } from './world';
import { oakInCell, OAK_CELL } from './oak';
import { COARSE } from './perf';

const coarse = COARSE;
const CELL = 5.5;
const RANGE = coarse ? 10 : 15;
const DROP = RANGE + 3;
const FROND_NEAR = coarse ? 0 : 3.6; // fronds on the ones this near (phones & distant boulders rely on moss shells)
const FROND_DENSITY = coarse ? 1500 : 2000; // per square metre of moss
const BOULDER_LOD = [3.8, 8.5] as const; // < 3.8 m close (full rock + fronds + all shells), < 8.5 m mid (4x fewer rock tris + 4 shells), far (16x fewer + 1 shell)
const ss = THREE.MathUtils.smoothstep;

interface Boulder {
  key: string; x: number; z: number; r: number; seed: number;
  group: THREE.Group; disposables: { dispose(): void }[]; lod: 0 | 1 | 2;
}

/** Build a standalone mossy woodland boulder centered at (0, 0, 0) with its flat base on y = 0. */
export function buildPreviewBoulder(
  hooks: WorldHooks,
  opts: { seed?: number; size?: number; fronds?: boolean; mossCoverage?: number; linearLevels?: number; smoothLevels?: number } = {},
) {
  const seed = opts.seed ?? 23;
  const size = opts.size ?? 0.85;
  const mossCoverage = opts.mossCoverage ?? 1.0;
  const T = buildRock(seed, opts.linearLevels ?? 3, opts.smoothLevels ?? 1);
  const src = T.geometry;
  const n = src.attributes.position.count;
  const r = mulberry32(seed);
  const yaw = r() * Math.PI * 2, sy = 0.78 + 0.28 * r(), sk = 0.92 + 0.16 * r();
  const c = Math.cos(yaw), sn = Math.sin(yaw);
  const y0 = 0.62 * size * sy;
  const P = src.attributes.position.array as Float32Array, N = src.attributes.normal.array as Float32Array;
  const MN = src.attributes.mossNormal.array as Float32Array, cav = src.attributes.cavity.array as Float32Array;
  const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), mnor = new Float32Array(n * 3);
  const surf = new Float32Array(n * 3), fields = new Float32Array(n * 4), moss = new Float32Array(n);
  const species = new Float32Array(n * SPECIES), w = new Float32Array(SPECIES);
  const frondW = new Float32Array(n);
  const rot = (a: Float32Array, o: Float32Array, i: number) => {
    const x = a[i * 3], y = a[i * 3 + 1], z = a[i * 3 + 2];
    o[i * 3] = c * x + sn * z; o[i * 3 + 1] = y; o[i * 3 + 2] = -sn * x + c * z;
  };
  let mossArea = 0;
  for (let i = 0; i < n; i++) {
    const lx = P[i * 3] * size * sk, ly = P[i * 3 + 1] * size * sy, lz = P[i * 3 + 2] * size;
    const x = c * lx + sn * lz, y = y0 + ly, z = -sn * lx + c * lz;
    pos[i * 3] = x; pos[i * 3 + 1] = y; pos[i * 3 + 2] = z;
    rot(N, nor, i); rot(MN, mnor, i);
    const ny = nor[i * 3 + 1];
    surf[i * 3] = 2; surf[i * 3 + 1] = x + 0.4 * y; surf[i * 3 + 2] = z - 0.4 * y;
    fields[i * 4] = deadAt(x, y, z); fields[i * 4 + 1] = pillowAt(x, y, z); fields[i * 4 + 2] = domeAt(x, y, z); fields[i * 4 + 3] = cav[i];
    const patch = fbm3(x * 2.4, y * 2.4, z * 2.4, 3, seed % 97) * 0.5 + 0.5;
    const m = ss(ny, -0.25, 0.45) * ss(patch, 0.18, 0.42) * mossCoverage;
    moss[i] = m;
    frondW[i] = ss(m, 0.55, 0.85) * ss(ny, 0.05, 0.45);
    if (m > 0.3) mossArea += T.area[i] * size * size;
    const f = (k: number, s2: number) => fbm3(x * k, y * k, z * k, 2, s2);
    w[0] = 1.0;
    w[1] = 0.8 * ss(f(1.6, 61), 0.05, 0.3);
    w[2] = 0.5 * ss(f(2.2, 62), 0.15, 0.35) * ss(ny, 0.3, 0.8);
    w[3] = 1.5 * ss(ny, 0.55, 0.9) * ss(f(1.8, 63), -0.1, 0.25);
    w[4] = 0.4 * ss(f(2.0, 64), 0.2, 0.35);
    let sum = 0;
    for (let k = 0; k < SPECIES; k++) { w[k] = w[k] ** 3; sum += w[k]; }
    for (let k = 0; k < SPECIES; k++) species[i * SPECIES + k] = w[k] / sum;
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
  geo.setIndex(src.index ? src.index.clone() : null);
  src.dispose();
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, y0, 0), size * 1.5 + 0.2);
  const count = opts.fronds !== false && mossCoverage > 0.05 ? Math.min(24000, Math.round(mossArea * 3500)) : 0;
  const d = dressSurface(hooks, geo, moss, species, n, count, seed, frondW);
  return {
    group: d.group,
    dispose() { for (const x of d.disposables) x.dispose(); },
  };
}

export class Boulders {
  readonly root = new THREE.Group();
  private templates: [Surface[], Surface[], Surface[]];
  private list = new Map<string, Boulder | null>();
  changed = false;

  constructor(private hooks: WorldHooks) {
    const seeds = [11, 23, 37, 51];
    // 3-tier rock LOD templates: Close (linear 3), Mid (linear 2 = 4x fewer tris), Far (linear 1 = 16x fewer tris)
    this.templates = [
      seeds.map((s) => buildRock(s, coarse ? 2 : 3, 1)),
      seeds.map((s) => buildRock(s, coarse ? 1 : 2, 1)),
      seeds.map((s) => buildRock(s, 1, 1)),
    ];
  }

  /** One boulder in a grid cell, or none: away from the start and from trunks, richer mossy mounds in hummock groves. */
  private spot(ix: number, iz: number) {
    const r = mulberry32((Math.imul(ix, 0x6b43a9b5) ^ Math.imul(iz, 0x2545f491) ^ 0xb01d) >>> 0);
    const x = (ix + 0.2 + 0.6 * r()) * CELL, z = (iz + 0.2 + 0.6 * r()) * CELL;
    const hz = hummockZone(x, z);
    if (r() > 0.24 + 0.24 * clearing(x, z) + 0.56 * hz) return null;
    // boulders, not stones: broader pillowy moss-draped mounds inside hummock groves
    const size = 0.58 + 0.58 * r() * r() + (r() < 0.15 + 0.22 * hz ? 0.55 : 0) + 0.18 * hz;
    if (Math.hypot(x, z) < 3 + size) return null;
    const tix = Math.floor(x / TREE_CELL), tiz = Math.floor(z / TREE_CELL);
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
      const t = trunkInCell(tix + dx, tiz + dz);
      if (t && Math.hypot(t.x - x, t.z - z) < t.r * 1.6 + size * 1.4) return null;
    }
    // nor in an oak's foot
    const oix = Math.floor(x / OAK_CELL), oiz = Math.floor(z / OAK_CELL);
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
      const o = oakInCell(oix + dx, oiz + dz);
      if (o && Math.hypot(o.x - x, o.z - z) < 2.0 + size * 1.4) return null;
    }
    // nor sitting in a puddle
    const pd = puddleAt(x, z);
    if (pd && pd.u < 1.35) return null;
    return { x, z, size, seed: Math.floor(r() * 1e9) };
  }

  private build(key: string, s: { x: number; z: number; size: number; seed: number }, lod: 0 | 1 | 2): Boulder {
    const r = mulberry32(s.seed);
    const tier = this.templates[lod];
    const T = tier[Math.floor(r() * tier.length)];
    const src = T.geometry;
    const n = src.attributes.position.count;
    const hz = hummockZone(s.x, s.z);
    const yaw = r() * Math.PI * 2;
    // In mossy hummock groves, boulders sit lower, broader and more pillowy — draped almost completely in velvet moss
    const sy = THREE.MathUtils.lerp(0.75 + 0.35 * r(), 0.56 + 0.22 * r(), hz);
    const sk = 0.9 + 0.22 * r() + 0.08 * hz;
    const c = Math.cos(yaw), sn = Math.sin(yaw);
    // set in the ground: sunk deeper in hummock groves so the mossy crown emerges naturally from the moss pillows
    const y0 = groundHeight(s.x, s.z) + 0.62 * s.size * sy - (0.22 + 0.11 * hz) * s.size * sy;
    const P = src.attributes.position.array as Float32Array, N = src.attributes.normal.array as Float32Array;
    const MN = src.attributes.mossNormal.array as Float32Array, cav = src.attributes.cavity.array as Float32Array;
    const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), mnor = new Float32Array(n * 3);
    const surf = new Float32Array(n * 3), fields = new Float32Array(n * 4), moss = new Float32Array(n);
    const species = new Float32Array(n * SPECIES), w = new Float32Array(SPECIES);
    // fronds only in the thick of the moss and facing up: at its thin edge, down a steep side, they hung like a
    // dark curtain of hair
    const frondW = new Float32Array(n);
    const rot = (a: Float32Array, o: Float32Array, i: number) => {
      const x = a[i * 3], y = a[i * 3 + 1], z = a[i * 3 + 2];
      o[i * 3] = c * x + sn * z; o[i * 3 + 1] = y; o[i * 3 + 2] = -sn * x + c * z;
    };
    let mossArea = 0;
    for (let i = 0; i < n; i++) {
      const lx = P[i * 3] * s.size * sk, ly = P[i * 3 + 1] * s.size * sy, lz = P[i * 3 + 2] * s.size;
      const x = s.x + c * lx + sn * lz, y = y0 + ly, z = s.z - sn * lx + c * lz;
      pos[i * 3] = x; pos[i * 3 + 1] = y; pos[i * 3 + 2] = z;
      rot(N, nor, i); rot(MN, mnor, i);
      const ny = nor[i * 3 + 1];
      surf[i * 3] = 2; surf[i * 3 + 1] = x + 0.4 * y; surf[i * 3 + 2] = z - 0.4 * y;
      const pil = pillowAt(x, y, z);
      fields[i * 4] = deadAt(x, y, z) * (1 - 0.65 * hz);
      fields[i * 4 + 1] = pil + (1 - pil) * 0.42 * hz;
      fields[i * 4 + 2] = domeAt(x, y, z);
      fields[i * 4 + 3] = cav[i];
      // moss over the top and down the sides; in hummock groves it drapes far down, leaving only a dark granite cheek low down
      const patch = fbm3(x * 2.4, y * 2.4, z * 2.4, coarse ? 2 : 3, s.seed % 97) * 0.5 + 0.5;
      const m = ss(ny, -0.25 - 0.18 * hz, 0.45 - 0.28 * hz) * ss(patch, 0.18 - 0.12 * hz, 0.42 - 0.22 * hz);
      moss[i] = m;
      frondW[i] = ss(m, 0.55 - 0.12 * hz, 0.85 - 0.08 * hz) * ss(ny, 0.05 - 0.12 * hz, 0.45 - 0.15 * hz);
      if (m > 0.3) mossArea += T.area[i] * s.size * s.size;
      // species: lush feather + sunlit haircap moss blanket in hummock groves, pincushion domes on standard boulders
      const f = (k: number, seed: number) => fbm3(x * k, y * k, z * k, coarse ? 1 : 2, seed);
      w[0] = 1.0 + 0.25 * hz;
      w[1] = (0.8 + 0.75 * hz) * ss(f(1.6, 61), 0.05 - 0.08 * hz, 0.3);
      w[2] = 0.5 * (1 - 0.7 * hz) * ss(f(2.2, 62), 0.15, 0.35) * ss(ny, 0.3, 0.8);
      w[3] = 1.5 * (1 - 0.55 * hz) * ss(ny, 0.55, 0.9) * ss(f(1.8, 63), -0.1, 0.25);
      w[4] = 0.4 * (1 - 0.5 * hz) * ss(f(2.0, 64), 0.2, 0.35);
      let sum = 0;
      for (let k = 0; k < SPECIES; k++) { w[k] = w[k] ** 3; sum += w[k]; }
      for (let k = 0; k < SPECIES; k++) species[i * SPECIES + k] = w[k] / sum;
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
    geo.setIndex(src.index);
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(s.x, y0, s.z), s.size * 1.5 + 0.2);
    const wantFronds = lod === 0 && FROND_NEAR > 0;
    const count = wantFronds ? Math.min(20000, Math.round(mossArea * FROND_DENSITY * (1 + 0.35 * hz))) : 0;
    const shells = lod === 0 ? this.hooks.shells : lod === 1 ? Math.min(this.hooks.shells, 4) : 1;
    const d = dressSurface(this.hooks, geo, moss, species, n, count, s.seed, frondW, shells);
    this.root.add(d.group);
    return { key, x: s.x, z: s.z, r: s.size * 1.25, seed: s.seed, group: d.group, disposables: d.disposables, lod };
  }

  private drop(b: Boulder) {
    this.root.remove(b.group);
    for (const d of b.disposables) d.dispose();
  }

  private lodFor(dist: number): 0 | 1 | 2 {
    return dist < BOULDER_LOD[0] ? 0 : dist < BOULDER_LOD[1] ? 1 : 2;
  }

  /** Place one coming into range (or swap LOD cleanly with hysteresis), take away the ones gone out. */
  update(px: number, pz: number) {
    const i0 = Math.floor(px / CELL), k0 = Math.floor(pz / CELL);
    const R = Math.ceil(RANGE / CELL);
    let done = false;
    for (let dz = -R; dz <= R && !done; dz++) for (let dx = -R; dx <= R && !done; dx++) {
      const ix = i0 + dx, iz = k0 + dz;
      const key = `${ix},${iz}`;
      const have = this.list.get(key);
      if (have === null) continue;
      if (have) {
        const dist = Math.hypot(have.x - px, have.z - pz);
        // Hysteresis (+/-0.7 m) prevents flip-flopping on LOD borders while walking
        const want: 0 | 1 | 2 =
          have.lod === 0 ? (dist > BOULDER_LOD[0] + 0.7 ? this.lodFor(dist) : 0)
            : have.lod === 1 ? (dist < BOULDER_LOD[0] - 0.5 ? 0 : dist > BOULDER_LOD[1] + 0.8 ? 2 : 1)
              : (dist < BOULDER_LOD[1] - 0.7 ? this.lodFor(dist) : 2);
        if (want !== have.lod) {
          const s = { x: have.x, z: have.z, size: have.r / 1.25, seed: have.seed };
          this.drop(have);
          this.list.set(key, this.build(key, s, want));
          this.changed = done = true;
        }
        continue;
      }
      if (Math.hypot((ix + 0.5) * CELL - px, (iz + 0.5) * CELL - pz) > RANGE + CELL * 0.5) continue;
      const s = this.spot(ix, iz);
      this.list.set(key, s ? this.build(key, s, this.lodFor(Math.hypot(s.x - px, s.z - pz))) : null);
      if (s) this.changed = done = true;
    }
    for (const [key, b] of this.list) {
      const [ix, iz] = key.split(',').map(Number);
      if (Math.hypot((ix + 0.5) * CELL - px, (iz + 0.5) * CELL - pz) < DROP + CELL * 0.5) continue;
      if (b) { this.drop(b); this.changed = true; }
      this.list.delete(key);
    }
    return done;
  }

  /** Boulders are solid: the pushed-out position. */
  collide(x: number, z: number, pad: number) {
    for (const b of this.list.values()) {
      if (!b) continue;
      const dx = x - b.x, dz = z - b.z, d = Math.hypot(dx, dz), min = b.r + pad;
      if (d < min && d > 1e-6) { x = b.x + (dx / d) * min; z = b.z + (dz / d) * min; }
    }
    return [x, z];
  }

  /** Active boulders for field annotations. */
  items() {
    const out: { key: string; x: number; z: number; r: number }[] = [];
    for (const b of this.list.values()) if (b) out.push({ key: b.key, x: b.x, z: b.z, r: b.r });
    return out;
  }

  /** For the shadow map: the stone and its shells, not the fronds. */
  forShadow(on: boolean) {
    for (const b of this.list.values()) if (b) { for (const o of b.group.children) if (o.userData.fronds) o.visible = !on; shellsForShadow(b.group, on); }
  }
}
