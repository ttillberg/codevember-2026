// An endless moss carpet, built in square chunks around the walker. Every field (height, coverage, species,
// pillows) is a function of the world position, so neighbouring chunks agree at their edges and a chunk
// rebuilt later comes back the same. Near chunks are fine and carry fronds; far ones are coarse shells only;
// live walking chunks build off the main thread in chunk.worker.ts and mount zero-copy in < 1 ms.
import * as THREE from 'three';
import { fbm3, mulberry32 } from './noise';
import { deadAt, pillowAt } from './rock';
import { buildFronds, buildFrondsFromData, type Fronds } from './fronds';
import { buildDew } from './dew';
import type { ChunkJob, ChunkResult } from './chunk.worker';
import {
  SPECIES, CHUNK, TREE_CELL, PUDDLE_CELL, ss,
  clearing, trunkInCell, land, rawBaseHeight, puddleNorm, puddleInCell, puddleAt, baseHeight, groundHeight, mossAt,
  type Trunk, type Puddle,
} from './terrain';

export {
  SPECIES, CHUNK, TREE_CELL, PUDDLE_CELL,
  clearing, trunkInCell, land, rawBaseHeight, puddleNorm, puddleInCell, puddleAt, baseHeight, groundHeight, mossAt,
  type Trunk, type Puddle,
};

// level of detail by distance from the walker: grid step and fronds
interface Lod { step: number; fronds: number }
export function makeLods(coarse: boolean): Lod[] {
  return [
    { step: coarse ? 0.025 : 0.016, fronds: coarse ? 3200 : 13000 },
    { step: coarse ? 0.038 : 0.03, fronds: coarse ? 700 : 3000 },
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
    const oct = step >= 0.024 ? 2 : 3;
    const f = (s: number, kk: number) => fbm3(x * kk, y * kk, z * kk, oct, s);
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
  sharedFrondMat?: THREE.ShaderMaterial; // cached once so walking into new chunks never allocates/validates a new ShaderMaterial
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
    const hadShared = !!hooks.sharedFrondMat;
    fronds = buildFronds(geo, weight, frondCount, seed, { dome: false, straws: false }, hooks.sharedFrondMat);
    const mat = fronds.mesh.material as THREE.ShaderMaterial;
    if (!hadShared) {
      hooks.setupFronds(mat);
      hooks.sharedFrondMat = mat;
      // bind the very first chunk's textures via onBeforeRender too so subsequent chunks never stomp them
      const ageT = fronds.ageTexture, puffT = fronds.puffTexture;
      const sz = (mat.uniforms.uAgeSize.value as THREE.Vector2).clone();
      fronds.mesh.onBeforeRender = () => {
        mat.uniforms.uAge.value = ageT;
        mat.uniforms.uPuff.value = puffT;
        mat.uniforms.uAgeSize.value.copy(sz);
        mat.uniformsNeedUpdate = true;
      };
    }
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
    disposables.push(fronds.mesh.geometry, fronds.ageTexture, fronds.puffTexture);
  }
  return { group, fronds, disposables };
}

export class World {
  readonly root = new THREE.Group();
  chunks = new Map<string, Chunk>();
  changed = false; // set when chunks came or went: the shadow map is stale
  maxShells: number;
  showFronds = true;
  private lods: Lod[];
  private range: number[];
  private worker: Worker | null = null;
  private pending = new Map<string, number>(); // key -> lod currently in-flight on worker
  private ready: ChunkResult[] = [];
  constructor(private hooks: WorldHooks, private coarse: boolean) {
    this.maxShells = hooks.shells;
    this.lods = makeLods(coarse);
    this.range = coarse ? LOD_RANGES.coarse : LOD_RANGES.fine;
    try {
      if (typeof Worker !== 'undefined') {
        this.worker = new Worker(new URL('./chunk.worker.ts', import.meta.url), { type: 'module' });
        this.worker.onmessage = (e: MessageEvent<ChunkResult>) => {
          const res = e.data;
          this.pending.delete(res.key);
          this.ready.push(res);
        };
        this.worker.onerror = () => {
          this.worker?.terminate();
          this.worker = null;
          this.pending.clear();
        };
      }
    } catch {
      this.worker = null;
    }
  }

  /** Live diagnostic helper (?bench): cap active moss shells and toggle frond meshes without rebuilding chunks. */
  applyPerf() {
    for (const ch of this.chunks.values()) {
      for (const o of ch.group.children) {
        if (o.userData.fronds) o.visible = this.showFronds;
        const n = o.userData.shells as number | undefined;
        if (n) (o as THREE.InstancedMesh).count = Math.min(n, this.maxShells);
      }
    }
  }

  private mountWorkerChunk(res: ChunkResult): Chunk {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(res.pos, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(res.nor, 3));
    geo.setAttribute('mossNormal', new THREE.BufferAttribute(res.mnor, 3));
    geo.setAttribute('surf', new THREE.BufferAttribute(res.surf, 3));
    geo.setAttribute('fields', new THREE.BufferAttribute(res.fields, 4));
    geo.setAttribute('moss', new THREE.BufferAttribute(res.moss, 1));
    const ib = new THREE.InterleavedBuffer(res.species, SPECIES);
    geo.setAttribute('speciesW', new THREE.InterleavedBufferAttribute(ib, 4, 0));
    geo.setAttribute('speciesW2', new THREE.InterleavedBufferAttribute(ib, 1, 4));
    geo.setIndex(new THREE.BufferAttribute(res.idx, 1));
    geo.boundingSphere = new THREE.Sphere(
      new THREE.Vector3(res.cx * CHUNK + CHUNK / 2, res.centerY, res.cz * CHUNK + CHUNK / 2),
      CHUNK * 0.71 + 0.75,
    );

    const group = new THREE.Group();
    const shells = new THREE.InstancedMesh(geo, this.hooks.shellMat, this.hooks.shells);
    shells.userData.shells = this.hooks.shells;
    shells.count = Math.min(this.hooks.shells, this.maxShells);
    shells.boundingSphere = geo.boundingSphere.clone();
    group.add(shells);

    const disposables: { dispose(): void }[] = [geo, shells];
    let fronds: Fronds | null = null;
    if (res.fronds) {
      const hadShared = !!this.hooks.sharedFrondMat;
      fronds = buildFrondsFromData(res.fronds, this.hooks.sharedFrondMat);
      const mat = fronds.mesh.material as THREE.ShaderMaterial;
      if (!hadShared) {
        this.hooks.setupFronds(mat);
        this.hooks.sharedFrondMat = mat;
        const ageT = fronds.ageTexture, puffT = fronds.puffTexture;
        const sz = new THREE.Vector2(res.fronds.texW, res.fronds.texH);
        fronds.mesh.onBeforeRender = () => {
          mat.uniforms.uAge.value = ageT;
          mat.uniforms.uPuff.value = puffT;
          mat.uniforms.uAgeSize.value.copy(sz);
          mat.uniformsNeedUpdate = true;
        };
      }
      fronds.mesh.userData.fronds = true;
      fronds.mesh.visible = this.showFronds;
      fronds.mesh.geometry.boundingSphere = geo.boundingSphere.clone();
      fronds.mesh.frustumCulled = true;
      group.add(fronds.mesh);
      disposables.push(fronds.mesh.geometry, fronds.ageTexture, fronds.puffTexture);
    }

    if (res.drops && res.drops.length) {
      const dew = buildDew(res.drops, this.hooks.dewMaterial);
      dew.geometry.boundingSphere = geo.boundingSphere.clone();
      dew.frustumCulled = true;
      dew.visible = this.showFronds;
      dew.userData.fronds = true;
      group.add(dew);
      disposables.push(dew.geometry);
    }

    return {
      key: res.key, cx: res.cx, cz: res.cz, lod: res.lod, group, geo, fronds,
      dispose() { for (const d of disposables) d.dispose(); },
    };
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
      for (let k = 0; k < (this.coarse ? 160 : 1400); k++) {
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
   * drop what is out of range. Startup (budget > 1) builds synchronously; live walking (budget === 1) builds
   * off-thread in chunk.worker.ts and mounts at most one ready chunk per frame (< 1 ms on main thread).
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
      const nx = THREE.MathUtils.clamp(px, cx * CHUNK, cx * CHUNK + CHUNK), nz = THREE.MathUtils.clamp(pz, cz * CHUNK, cz * CHUNK + CHUNK);
      const d = Math.hypot(nx - px, nz - pz);
      const ahead = ((cx + 0.5) * CHUNK - px) * fx + ((cz + 0.5) * CHUNK - pz) * fz;
      const range = this.coarse ? R : (ahead < -1.2 ? 1.5 : R);
      const dropRange = this.coarse ? R + 1.2 : range + LOD_HOLD;
      const key = `${cx},${cz}`;
      const have = this.chunks.get(key);
      if (d > (have ? dropRange : range)) continue;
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

    // Live walking path: mount at most 1 worker-finished chunk per frame (< 1 ms) and keep 1-2 jobs in flight
    if (budget === 1 && this.worker) {
      while (this.ready.length > 0) {
        const res = this.ready.shift()!;
        if (!keep.has(res.key)) continue;
        const old = this.chunks.get(res.key);
        if (old && old.lod === res.lod) continue;
        const ch = this.mountWorkerChunk(res);
        if (old) { this.root.remove(old.group); old.dispose(); }
        this.chunks.set(res.key, ch);
        this.root.add(ch.group);
        this.changed = true;
        break; // at most 1 mount per frame
      }
      if (want.length > 0 && this.pending.size < 2) {
        want.sort((a, b) => a.prio - b.prio);
        for (const w of want) {
          if (this.pending.size >= 2) break;
          const key = `${w.cx},${w.cz}`;
          if (this.pending.get(key) === w.lod) continue;
          const L = this.lods[w.lod];
          const job: ChunkJob = {
            key, cx: w.cx, cz: w.cz, lod: w.lod,
            step: L.step, frondCount: L.fronds,
            seed: (Math.imul(w.cx, 73856093) ^ Math.imul(w.cz, 19349663)) >>> 0,
            dewCount: w.lod === 0 ? (this.coarse ? 160 : 1400) : 0,
            coarse: this.coarse,
          };
          this.pending.set(key, w.lod);
          this.worker.postMessage(job);
        }
      }
      return want.length;
    }

    want.sort((a, b) => a.prio - b.prio);
    for (const w of want.slice(0, budget)) {
      const key = `${w.cx},${w.cz}`;
      const old = this.chunks.get(key);
      const ch = this.build(w.cx, w.cz, w.lod);
      if (old) { this.root.remove(old.group); old.dispose(); }
      for (const o of ch.group.children) {
        if (o.userData.fronds) o.visible = this.showFronds;
        const n = o.userData.shells as number | undefined;
        if (n) (o as THREE.InstancedMesh).count = Math.min(n, this.maxShells);
      }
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
      for (const o of ch.group.children) {
        if (o.userData.fronds) o.visible = !on && this.showFronds;
        const n = o.userData.shells as number | undefined;
        if (n) (o as THREE.InstancedMesh).count = on ? Math.min(n, SHADOW_SHELLS) : Math.min(n, this.maxShells);
      }
      ch.group.visible = !on || Math.hypot((ch.cx + 0.5) * CHUNK - cx, (ch.cz + 0.5) * CHUNK - cz) < reach;
    }
  }
}
