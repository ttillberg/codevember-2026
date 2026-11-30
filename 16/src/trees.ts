// Spruce and birch trunks, columns rising out of the moss into the haze. One per cell of a coarse grid, by hash.
// Three levels of detail, each an instanced mesh sharing one material: near trunks have their root flare in
// fine geometry, mid ones a coarser version, far ones are octagonal columns. Trunks are sorted into the
// levels as you move. The bark is a shader: spruce, small round scales overlapping like tiles, their lower edges
// lifted, bump-mapped by finite differences, algae and crust lichen; up close fibres on the scales. Each
// stands on a little hill of the ground's own moss (world.ts).
import * as THREE from 'three';
import { mossLighting } from './shaders';
import { groundHeight, TREE_CELL, trunkInCell, type Trunk } from './world';
import { COARSE } from './perf';

const RANGE = COARSE ? 20 : 25; // full textured trunks + crowns up to here
const FAR_RANGE = COARSE ? 38 : 52; // distant tree silhouettes (trunks + ultra-light lacy crowns) into the golden mist
const LOD_DIST = COARSE ? [3.2, 9] : [4.5, 12]; // fine up to here, mid up to the next, far beyond
const HEIGHT = 30;
const MAX = COARSE ? 240 : 420;
const MAX_SIL = COARSE ? 420 : 1200;

export const TREE_RANGE = RANGE;
export { TREE_CELL, trunkInCell, type Trunk } from './world';

/**
 * A unit trunk (radius 1 at breast height, HEIGHT tall) with its root flare: buttresses spreading out low down
 * and sinking into the ground. Rings are packed towards the foot, where the detail is.
 */
const buttress = (a: number) => Math.pow(Math.abs(Math.sin(a * 2.5 + 0.7)), 3) * 0.7 + Math.pow(Math.abs(Math.sin(a * 1.5 + 2.1)), 4) * 0.5;
/** The unit trunk's radius at an angle (its own) and a height over its foot. */
const radius = (a: number, y: number, fl = 1) => {
  const flare = (Math.exp(-Math.max(y, 0) / 0.28) * (0.15 + 0.7 * buttress(a)) + Math.exp(-Math.max(y, 0) / 2.5) * 0.1) * fl;
  const taper = 1 - 0.65 * (y / HEIGHT);
  return taper * (1 + flare);
};
/** Where a trunk's foot is: the bottom of the unit trunk, a little into the ground. */
export const trunkFoot = (t: Trunk) => groundHeight(t.x, t.z) - 0.03;
/** A trunk's bark, from its middle, at a world angle round it (atan2 of z, x) and a height over its foot. */
export const trunkRadius = (t: Trunk, phi: number, y: number) => t.r * radius(phi + t.turn, y / t.h, t.birch ? BIRCH_FLARE : 1);
/** a birch's foot spreads less: a swelling, not buttresses */
const BIRCH_FLARE = 0.45;

function trunkGeometry(radial: number, rings: number, fl = 1) {
  const pos: number[] = [], nrm: number[] = [], uvs: number[] = [], idx: number[] = [];
  const ys: number[] = [];
  // ring 0 extends deep below ground so wide root flares never float on steep hillsides,
  // while keeping the remaining rings packed around the visible foot (0..2 m)
  for (let j = 0; j <= rings; j++) ys.push(j === 0 ? -0.65 : -0.05 + (HEIGHT + 0.05) * Math.pow((j - 1) / (rings - 1), 2.6));
  for (let j = 0; j <= rings; j++) {
    const y = ys[j];
    for (let i = 0; i <= radial; i++) {
      const a = (i / radial) * Math.PI * 2;
      const r = radius(a, y, fl);
      pos.push(Math.cos(a) * r, y, Math.sin(a) * r);
      // normal from the radius' change around and up
      const e = 0.01;
      const dra = (radius(a + e, y, fl) - radius(a - e, y, fl)) / (2 * e);
      const dry = (radius(a, y + e, fl) - radius(a, y - e, fl)) / (2 * e);
      const n = new THREE.Vector3(Math.cos(a) * r + Math.sin(a) * dra, -dry * r, Math.sin(a) * r - Math.cos(a) * dra).normalize();
      nrm.push(n.x, n.y, n.z);
      uvs.push(i / radial, y);
    }
  }
  for (let j = 0; j < rings; j++) for (let i = 0; i < radial; i++) {
    const a = j * (radial + 1) + i, b = a + radial + 1;
    idx.push(a, b, a + 1, a + 1, b, b + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2)); // around 0..1, height in units
  g.setIndex(idx);
  return g;
}

export function buildPreviewTrunk(
  setup: (m: THREE.ShaderMaterial) => void,
  opts: { birch?: boolean; radius?: number; height?: number; turn?: number } = {},
) {
  const birch = !!opts.birch;
  const r = opts.radius ?? (birch ? 0.16 : 0.28);
  const h = opts.height ?? (birch ? 0.65 : 0.72);
  const turn = opts.turn ?? 0;
  const mat = new THREE.ShaderMaterial({ vertexShader, fragmentShader, side: THREE.DoubleSide, uniforms: {}, defines: birch ? { BIRCH: 1, NO_SIL_FADE: 1 } : { NO_SIL_FADE: 1 } });
  setup(mat);
  const fl = birch ? BIRCH_FLARE : 1;
  const m = new THREE.Matrix4().compose(
    new THREE.Vector3(0, 0, 0),
    new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), turn),
    new THREE.Vector3(r, h, r),
  );
  const group = new THREE.Group();
  const geos = [
    trunkGeometry(48, 40, fl),
    trunkGeometry(16, 14, fl),
    trunkGeometry(8, 3, fl),
  ];
  const meshes = geos.map((geo, i) => {
    const mesh = new THREE.InstancedMesh(geo, mat, 1);
    mesh.setMatrixAt(0, m);
    mesh.instanceMatrix.needsUpdate = true;
    mesh.frustumCulled = false;
    mesh.visible = i === 0;
    group.add(mesh);
    return mesh;
  });
  return {
    mesh: group,
    setLod(lod: 0 | 1 | 2) {
      meshes[0].visible = lod === 0;
      meshes[1].visible = lod === 1;
      meshes[2].visible = lod === 2;
    },
    dispose() {
      for (const g of geos) g.dispose();
      mat.dispose();
      for (const mm of meshes) mm.dispose();
    },
  };
}

/** Pointed-taper silhouette trunk (20 tris) that thins cleanly to a fine tip inside the distant crown. */
function silTrunkGeometry() {
  const radial = 5, rings = 2;
  const pos: number[] = [], nrm: number[] = [], uvs: number[] = [], idx: number[] = [];
  const ys = [-0.65, HEIGHT * 0.52, HEIGHT];
  const rs = [1.05, 0.56, 0.06];
  for (let j = 0; j <= rings; j++) {
    const y = ys[j], r = rs[j];
    for (let i = 0; i <= radial; i++) {
      const a = (i / radial) * Math.PI * 2;
      pos.push(Math.cos(a) * r, y, Math.sin(a) * r);
      nrm.push(Math.cos(a), 0.08, Math.sin(a));
      uvs.push(i / radial, y);
    }
  }
  for (let j = 0; j < rings; j++) for (let i = 0; i < radial; i++) {
    const a = j * (radial + 1) + i, b = a + radial + 1;
    idx.push(a, b, a + 1, a + 1, b, b + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(idx);
  return g;
}

/**
 * Ultra-lightweight 3D crown silhouette for distant mist trees (25..52 m): 3 crossed vertical star planes
 * (0°, 60°, 120°) plus 3 gently drooped canopy discs (at v = 0.24, 0.56, 0.84) so distant trees read as lush
 * feathery spruce spires, high umbrella Scots pines, and airy golden birches from EVERY angle — including
 * looking steeply upward through gaps in the foreground canopy (~18 tris/tree, 1 single instanced draw call).
 */
function silCrownGeometry() {
  const pos: number[] = [], nrm: number[] = [], uv: number[] = [], meta: number[] = [], idx: number[] = [];
  const pushQuad = (
    pts: [number, number, number][],
    n: [number, number, number],
    uvs: [number, number][],
    isDisc: number,
    tierV: number,
  ) => {
    const k = pos.length / 3;
    for (let i = 0; i < 4; i++) {
      pos.push(pts[i][0], pts[i][1], pts[i][2]);
      nrm.push(n[0], n[1], n[2]);
      uv.push(uvs[i][0], uvs[i][1]);
      meta.push(isDisc, tierV);
    }
    idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
  };

  // 3 vertical crossed star planes (u: -1..1 across width, v: 0..1 bottom..top)
  for (let p = 0; p < 3; p++) {
    const a = (p * Math.PI) / 3;
    const ca = Math.cos(a), sa = Math.sin(a);
    pushQuad(
      [[-ca, 0, -sa], [ca, 0, sa], [-ca, 1, -sa], [ca, 1, sa]],
      [-sa, 0.25, ca],
      [[-1, 0], [1, 0], [-1, 1], [1, 1]],
      0,
      p / 3,
    );
  }

  // 3 gently drooped 4-tri umbrella canopy tiers (u, v in -1..1) so looking straight up shows lacy bough whorls
  const tiers = [0.24, 0.56, 0.84];
  for (const tv of tiers) {
    const k = pos.length / 3;
    const droop = 0.08;
    // center vertex slightly higher than 4 outer corners
    pos.push(0, tv + 0.03, 0);
    nrm.push(0, 1, 0);
    uv.push(0, 0);
    meta.push(1, tv);
    const corners: [number, number][] = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
    for (const [cx, cz] of corners) {
      pos.push(cx, tv - droop, cz);
      nrm.push(cx * 0.25, 0.94, cz * 0.25);
      uv.push(cx, cz);
      meta.push(1, tv);
    }
    idx.push(k, k + 1, k + 2, k, k + 2, k + 3, k, k + 3, k + 4, k, k + 4, k + 1);
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('aMeta', new THREE.Float32BufferAttribute(meta, 2));
  g.setIndex(idx);
  return g;
}

export class Trees {
  readonly root = new THREE.Group();
  trunks: Trunk[] = []; // full-detail trunks within RANGE (for foliage, collisions, autofocus)
  changed = false;
  readonly levels: THREE.InstancedMesh[];
  readonly birches: THREE.InstancedMesh[];
  readonly silhouettes: THREE.InstancedMesh;
  readonly silCrowns: THREE.InstancedMesh;
  private silData: Float32Array;
  private farTrunks: Trunk[] = [];
  private cellKey = '';
  private lastSort = new THREE.Vector2(Infinity, Infinity);

  constructor(setup: (m: THREE.ShaderMaterial) => void) {
    const make = (birch: boolean) => {
      const mat = new THREE.ShaderMaterial({ vertexShader, fragmentShader, side: THREE.DoubleSide, uniforms: {}, defines: birch ? { BIRCH: 1 } : {} });
      setup(mat);
      const fl = birch ? BIRCH_FLARE : 1;
      return [trunkGeometry(COARSE ? 22 : 48, COARSE ? 16 : 40, fl), trunkGeometry(COARSE ? 12 : 16, COARSE ? 10 : 14, fl), trunkGeometry(COARSE ? 6 : 8, 3, fl)].map((g) => {
        const m = new THREE.InstancedMesh(g, mat, MAX);
        m.count = 0;
        m.frustumCulled = false;
        this.root.add(m);
        return m;
      });
    };
    this.levels = make(false);
    this.birches = make(true);

    // Ultra-lightweight dark silhouette trunks (20 tris/trunk, 1 draw call) extending deep into the distant mist
    const silMat = new THREE.ShaderMaterial({ vertexShader, fragmentShader, side: THREE.DoubleSide, uniforms: {}, defines: { SILHOUETTE: 1 } });
    setup(silMat);
    this.silhouettes = new THREE.InstancedMesh(silTrunkGeometry(), silMat, MAX_SIL);
    this.silhouettes.count = 0;
    this.silhouettes.frustumCulled = false;
    this.root.add(this.silhouettes);

    // Matching ultra-light lacy silhouette crowns (18 tris/tree, 1 draw call) so distant trunks NEVER look like bare poles when looking up!
    const crownGeo = silCrownGeometry();
    this.silData = new Float32Array(MAX_SIL * 4);
    crownGeo.setAttribute('aSil', new THREE.InstancedBufferAttribute(this.silData, 4));
    const crownMat = new THREE.ShaderMaterial({ vertexShader: silCrownVert, fragmentShader: silCrownFrag, side: THREE.DoubleSide, uniforms: {} });
    setup(crownMat);
    this.silCrowns = new THREE.InstancedMesh(crownGeo, crownMat, MAX_SIL);
    this.silCrowns.count = 0;
    this.silCrowns.frustumCulled = false;
    this.root.add(this.silCrowns);
  }

  update(px: number, pz: number) {
    const ix0 = Math.floor(px / TREE_CELL), iz0 = Math.floor(pz / TREE_CELL);
    const key = `${ix0},${iz0}`;
    if (key !== this.cellKey) {
      this.cellKey = key;
      const R = Math.ceil(FAR_RANGE / TREE_CELL);
      this.trunks = [];
      this.farTrunks = [];
      for (let dz = -R; dz <= R; dz++) for (let dx = -R; dx <= R; dx++) {
        const t = trunkInCell(ix0 + dx, iz0 + dz);
        if (!t) continue;
        const d = Math.hypot(t.x - px, t.z - pz);
        if (d > FAR_RANGE) continue;
        if (Math.hypot(t.x, t.z) < 1.6) continue; // none right where you start
        if (d <= RANGE) this.trunks.push(t);
        else this.farTrunks.push(t);
      }
      this.lastSort.set(Infinity, Infinity);
    }
    // sort into the levels every half step
    if (Math.hypot(px - this.lastSort.x, pz - this.lastSort.y) < 0.5) return;
    this.lastSort.set(px, pz);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3();
    const counts = [0, 0, 0], bcounts = [0, 0, 0];
    for (const t of this.trunks) {
      // Scots Pines (!t.birch && !t.spruce) are rendered as full organic curving/forking procedural trees in pine.ts
      if (!t.birch && !t.spruce) continue;
      const d = Math.hypot(t.x - px, t.z - pz) - t.r;
      const lod = d < LOD_DIST[0] ? 0 : d < LOD_DIST[1] ? 1 : 2;
      const lvl = (t.birch ? this.birches : this.levels)[lod];
      const cn = t.birch ? bcounts : counts;
      if (cn[lod] >= MAX) continue;
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), t.turn);
      s.set(t.r, t.h, t.r); // a spruce shorter: the unit trunk squashed
      p.set(t.x, trunkFoot(t), t.z);
      lvl.setMatrixAt(cn[lod]++, m.compose(p, q, s));
    }
    let ns = 0;
    for (const t of this.farTrunks) {
      if (ns >= MAX_SIL) break;
      const foot = trunkFoot(t);
      const seed = Math.abs(Math.sin(t.x * 12.9898 + t.z * 78.233) * 43758.5453) % 1;
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), t.turn);

      // Species-matched distant height & crown envelope (seamlessly matching foliage.ts & pine.ts at RANGE!)
      let trunkScaleY: number, cLow: number, cTop: number, cRad: number, species: number;
      if (t.spruce) {
        const topH = HEIGHT * t.h;
        trunkScaleY = t.h * 0.84; // tapers cleanly inside the dense upper spire foliage
        cLow = 2.0 + seed * 1.1;
        cTop = topH + 0.7;
        cRad = (2.6 + 1.1 * t.r) * (0.88 + 0.24 * seed);
        species = 0;
      } else if (t.birch) {
        const topH = HEIGHT * t.h;
        trunkScaleY = t.h * 0.72; // real birches fork into slender twigs inside the upper lacy crown
        cLow = 3.2 + seed * 1.2;
        cTop = topH + 0.6;
        cRad = (2.5 + 1.3 * t.r) * (0.86 + 0.28 * seed);
        species = 2;
      } else {
        // Scots Pine: soaring bare column with high billowing flat-topped umbrella crown (matching pine.ts ~13.5..19.5 m!)
        const sy = THREE.MathUtils.clamp(t.h * 2.02, 0.84, 1.24);
        const pineH = 15.6 * sy;
        trunkScaleY = (pineH * 0.74) / HEIGHT; // ends inside the high umbrella limbs so bare poles never poke out above!
        cLow = pineH * (0.56 + 0.06 * seed);
        cTop = pineH * 1.04;
        cRad = (2.9 + 1.4 * t.r) * (0.86 + 0.28 * seed);
        species = 1;
      }

      s.set(t.r, trunkScaleY, t.r);
      p.set(t.x, foot, t.z);
      this.silhouettes.setMatrixAt(ns, m.compose(p, q, s));

      s.set(cRad, Math.max(cTop - cLow, 2.5), cRad);
      p.set(t.x, foot + cLow, t.z);
      this.silCrowns.setMatrixAt(ns, m.compose(p, q, s));
      this.silData[ns * 4] = species;
      this.silData[ns * 4 + 1] = seed;
      this.silData[ns * 4 + 2] = 0;
      this.silData[ns * 4 + 3] = 0;
      ns++;
    }
    this.levels.forEach((l, i) => { l.count = counts[i]; l.instanceMatrix.needsUpdate = true; });
    this.birches.forEach((l, i) => { l.count = bcounts[i]; l.instanceMatrix.needsUpdate = true; });
    this.silhouettes.count = ns;
    this.silhouettes.instanceMatrix.needsUpdate = true;
    this.silCrowns.count = ns;
    this.silCrowns.instanceMatrix.needsUpdate = true;
    (this.silCrowns.geometry.getAttribute('aSil') as THREE.InstancedBufferAttribute).needsUpdate = true;
    this.changed = true;
  }

  /** Is the point inside a trunk? For the autofocus. */
  hit(x: number, y: number, z: number, among: Trunk[] = this.trunks) {
    // the root flare, about its average: the full buttress was too wide, and standing by a trunk the focus fell
    // in the air in front of it
    for (const t of among) {
      const dy = Math.max(0, y - groundHeight(t.x, t.z));
      if (Math.hypot(x - t.x, z - t.z) < t.r * (1.02 + 0.5 * Math.exp(-dy / 0.28))) return true;
    }
    return false;
  }

  /** Trunks are solid: the pushed-out position. */
  collide(x: number, z: number, pad: number) {
    for (const t of this.trunks) {
      const dx = x - t.x, dz = z - t.z, d = Math.hypot(dx, dz), min = t.r * 1.5 + pad; // the root flare
      if (d < min && d > 1e-6) { x = t.x + (dx / d) * min; z = t.z + (dz / d) * min; }
    }
    return [x, z];
  }
}

// noise
const common = /* glsl */ `
float h21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float n21(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), f.x), f.y);
}
`;

const vertexShader = /* glsl */ `
varying vec3 vWorldPos;
varying vec3 vNormal;
varying vec2 vBark; // around (in units of circumference at the trunk's radius), height
varying float vR;
void main() {
  vec4 lp = vec4(position, 1.0);
  vec3 ln = normal;
  #ifdef USE_INSTANCING
  lp = instanceMatrix * lp;
  ln = mat3(instanceMatrix) * ln;
  float r = length(instanceMatrix[0].xyz), sy = length(instanceMatrix[1].xyz);
  #else
  float r = 1.0, sy = 1.0;
  #endif
  vec4 wp = modelMatrix * lp;
  vNormal = normalize(mat3(modelMatrix) * ln);
  vBark = vec2(uv.x * 6.2831853 * r, uv.y * sy); // in metres on a squashed trunk too
  vWorldPos = wp.xyz;
  vR = r;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const fragmentShader = /* glsl */ `
precision highp float;
uniform vec3 uLightDir;
${mossLighting}
varying vec3 vWorldPos;
varying vec3 vNormal;
varying vec2 vBark;
varying float vR;
#ifdef SILHOUETTE
void main() {
  DEPTH_ONLY
  vec3 N = normalize(vNormal);
  vec3 sil = vec3(0.008, 0.009, 0.008) * (0.65 + 0.35 * skyTint(N, 1.0));
  sil *= mix(0.55, 1.0, smoothstep(-0.2, 0.4, vBark.y));
  gl_FragColor = vec4(tonemap(grade(sil)), 1.0);
  #include <colorspace_fragment>
}
#else
${common}
// Up close, the grain on a plate: fine vertical fibres, hairline cracks and subtle micro-pitting.
float grain(vec2 b) {
  float fib = n21(b * vec2(210.0, 22.0)) * 0.55 + n21(b * vec2(460.0, 55.0)) * 0.45;
  float pit = n21(b * vec2(120.0, 85.0));
  return fib * 0.68 + pit * 0.32;
}

// Mature Scots pine / spruce bark (after reference): crisp, predominantly vertical dark rough charcoal-grey
// fissures with heavily shredded vertical bark fibres, separating tall jagged jigsaw-like papery plates
// (~5 cm wide x 16 cm tall) in dusty ash-taupe and warm cinnamon-terracotta peeling in sharp thin layers,
// with olive moss clinging inside the crevices. All horizontal frequencies wrap cleanly round the trunk.
float CIRC; // trunk circumference in metres
float wNoise(vec2 b, float around, float up, vec2 off) {
  float u = fract(b.x / CIRC);
  float x = u * around;
  vec2 q = vec2(x, b.y * up) + off;
  vec2 q2 = vec2(x - around, b.y * up) + off;
  return mix(n21(q), n21(q2), smoothstep(0.88, 1.0, u));
}

// Deep vertical fissure & ridge field: returns (ridge 0 in chasm .. 1 on plateau, rough shredded crevice bark).
vec2 fissureField(vec2 b, float px) {
  float nA = max(10.0, floor(CIRC * 13.0 + 0.5)); // vertical ridges ~7.5 cm apart
  float nB = max(18.0, floor(CIRC * 24.0 + 0.5)); // branching secondary vertical cracks
  float nC = max(36.0, floor(CIRC * 58.0 + 0.5)); // sharp torn-edge crags
  // subtle vertical meander (keeps furrows running predominantly straight up and down like pine bark)
  float wx = (wNoise(b, max(6.0, floor(CIRC * 7.0)), 1.4, vec2(1.7, 3.1)) - 0.5) * 0.05
           + (wNoise(b, nB, 5.5, vec2(7.3, 2.4)) - 0.5) * 0.018;
  vec2 bw = vec2(b.x + wx, b.y);
  // tall vertical channels (6-8x taller than wide)
  float f1 = abs(wNoise(bw, nA, 1.5, vec2(4.2, 1.1)) - 0.5) * 2.0;
  float f2 = abs(wNoise(bw, nB, 3.2, vec2(13.5, 6.7)) - 0.5) * 2.0;
  // high-frequency splintered wall edge so fissures look craggy and chipped, never smooth curves
  float jag = (wNoise(bw, nC, 16.0, vec2(9.1, 4.3)) - 0.5) * 0.28 * (1.0 - smoothstep(0.008, 0.032, px));
  float ch = min(f1, f2 * 1.15 + 0.1) + jag;
  float aa = max(0.025, px * 3.5);
  float ridge = smoothstep(0.20 - aa, 0.38 + aa, ch);
  // rough, craggy, vertically shredded bark inside the fissures (strong contrast between splinters and deep gaps)
  float s1 = wNoise(bw, max(36.0, floor(CIRC * 68.0)), 18.0, vec2(2.1, 8.8));
  float s2 = wNoise(bw, max(72.0, floor(CIRC * 150.0)), 42.0, vec2(11.4, 3.2));
  float s3 = wNoise(bw, max(120.0, floor(CIRC * 280.0)), 90.0, vec2(5.7, 1.9));
  float shred = s1 * 0.45 + s2 * 0.35 + s3 * 0.20;
  return vec2(ridge, shred);
}

// Tall jagged flaky plates sitting on the ridges (single 3x3 Voronoi pass, wrapped around the trunk).
// Outputs: plate mask (0 in crack .. 1 on flat plate), peeling flake depth (0..1), plate id, flake lip, bevel.
void barkPlates(vec2 b, float px, out float plate, out float flake, out float cellId, out float lip, out vec2 bevel) {
  float around = max(14.0, floor(CIRC * 16.5 + 0.5)); // plates ~6 cm wide
  float perY = 6.2;                                    // plates ~16 cm tall (tall vertical slabs)
  float ang = b.x / CIRC;
  vec2 p = vec2(ang * around, b.y * perY);
  // crisp multi-scale torn-paper warp: modest macro curve + sharp fine jagged edges
  float wFade = 1.0 - smoothstep(0.008, 0.032, px);
  float w1 = wNoise(b, around * 0.6, 2.4, vec2(2.3, 5.1)) - 0.5;
  float w2 = wNoise(b, around * 1.8, 7.5, vec2(8.7, 1.9)) - 0.5;
  float w3 = wNoise(b, around * 5.0, 22.0, vec2(4.5, 9.2)) - 0.5;
  p += vec2(w1 * 0.42 + w2 * 0.24 + w3 * 0.14 * wFade, w1 * 0.35 + w2 * 0.22 + w3 * 0.12 * wFade);
  vec2 i = floor(p), f = fract(p);
  float f1 = 9.0, f2 = 9.0;
  vec2 id = vec2(0.0), q1 = vec2(0.0), q2 = vec2(0.0);
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 o = vec2(float(x), float(y));
    vec2 c = i + o;
    c.x = mod(c.x, around);
    vec2 pt = o + 0.14 + 0.72 * vec2(h21(c), h21(c + 17.3));
    float l = length((pt - f) * vec2(1.0, 0.9));
    if (l < f1) { f2 = f1; q2 = q1; f1 = l; q1 = pt; id = c; } else if (l < f2) { f2 = l; q2 = pt; }
  }
  float edge = f2 - f1;
  float rag = ((n21(p * vec2(7.0, 6.0)) - 0.5) * 0.12 + (n21(p * vec2(19.0, 15.0)) - 0.5) * 0.07) * wFade;
  float aa = max(0.014, px * 4.0);
  plate = smoothstep(0.025, 0.085 + aa, edge + rag);
  vec2 dq = q2 - q1;
  float bevelMask = (1.0 - smoothstep(0.015, 0.11 + aa, edge + rag)) * smoothstep(0.0, 0.03, edge + rag);
  bevel = normalize(dq + 1e-5) * bevelMask;
  cellId = h21(id + 3.1);
  // sharp, torn papery peeling layers on each plate (3 distinct overlapping flakes with thin dark shadow edges)
  vec2 fp = b * vec2(26.0, 14.0) + vec2(cellId * 17.3, cellId * 11.1);
  fp += (vec2(n21(fp * 0.4), n21(fp * 0.4 + 5.7)) - 0.5) * 2.4
      + (vec2(n21(fp * 1.8 + 2.3), n21(fp * 1.8 + 8.1)) - 0.5) * 0.75 * wFade;
  float fl = n21(fp) * 0.62 + n21(fp * 2.8 + 3.1) * 0.38;
  float flAa = max(0.008, px * 6.5);
  float s1 = smoothstep(0.34 - flAa, 0.34 + flAa, fl);
  float s2 = smoothstep(0.58 - flAa, 0.58 + flAa, fl);
  float s3 = smoothstep(0.76 - flAa, 0.76 + flAa, fl);
  flake = (s1 + s2 + s3) / 3.0;
  // razor-thin dark shadow right along each peeling flake step
  lip = (smoothstep(0.34 - flAa * 2.8, 0.34, fl) * (1.0 - s1)
       + smoothstep(0.58 - flAa * 2.8, 0.58, fl) * (1.0 - s2)
       + smoothstep(0.76 - flAa * 2.8, 0.76, fl) * (1.0 - s3)) * wFade;
}
#ifdef BIRCH
// Birch bark, in metres along it (round, up), drawn from what is there rather than from soft noise:
//  - the white: chalky, going cream, faintly streaked round the trunk by the paper's own fibres, mottled grey
//  - lenticels: short dark dashes in rows round the trunk, lens-shaped, of all lengths, each a little raised
//  - the paper peeling: thin strips going round part of the trunk, a shade pinker, lifted, their lower edge
//    curled out (a bright lip, a dark line under it)
//  - black marks: crusty, rough-edged, in broken bands and chevrons, cracked across inside
//  - at the foot an old birch's black bark, split in vertical fissures, low and uneven
// The relief is a height, its normal by finite differences, eased out where it is smaller than a pixel.
float BR; // this trunk's radius
float BU, BC; // where round the trunk (0..1) and its circumference
// Noise round the trunk at k (times six) per metre round, o up it: straight round, so a mark is level (a circle
// in the noise with the height added to one axis sheared it, diagonal on the side facing you); the last tenth
// round crossfades into the first, so it closes without a seam.
float nw(float k, vec2 o) {
  float L = BC * 6.0 * k, x = BU * L;
  return mix(n21(vec2(x, 0.0) + o), n21(vec2(x - L, 0.0) + o), smoothstep(0.9, 1.0, BU));
}
float nw(float k, float o) { return nw(k, vec2(o)); }
float PX; // a pixel's size on the bark, in metres: detail finer than it is eased out (it aliased into stripes)
// the bark at b: its colour (out) and its height
float birchAt(vec2 b, out vec3 col, out float dark) {
  float C = 6.2831853 * BR;
  float u = b.x / C; // 0..1 round
  BU = u; BC = C;
  float h = 0.0;
  // the white
  col = vec3(0.82, 0.8, 0.75) * (0.88 + 0.14 * nw(2.0, vec2(0.0, b.y * 3.0)));
  col *= 0.95 + 0.05 * n21(vec2(floor(u * max(8.0, floor(C * 60.0))) * 1.7, b.y * 500.0)) * (1.0 - smoothstep(0.0005, 0.002, PX)); // fibres, round
  col = mix(col, vec3(0.62, 0.62, 0.6), smoothstep(0.6, 0.85, nw(4.0, vec2(2.0, b.y * 9.0))) * 0.25); // grey mottling
  // the paper peeling in strips
  float py = b.y * 7.0 + 0.6 * nw(1.5, 11.0);
  float pid = floor(py), pf = fract(py);
  float has = step(h21(vec2(pid, 5.0)), 0.5) * smoothstep(0.45, 0.6, nw(2.0, vec2(pid * 3.1, 1.0)));
  float strip = has * smoothstep(0.5, 0.53, pf) * (1.0 - smoothstep(0.84, 0.86, pf));
  col = mix(col, vec3(0.88, 0.78, 0.7), strip * 0.6);
  float lip = has * smoothstep(0.82, 0.85, pf) * (1.0 - smoothstep(0.85, 0.87, pf)); // the curled edge
  float under = has * smoothstep(0.86, 0.875, pf) * (1.0 - smoothstep(0.875, 0.91, pf)); // its shadow
  col = mix(col, vec3(0.96, 0.92, 0.86), lip * 0.6);
  col = mix(col, vec3(0.32, 0.27, 0.24), under * 0.7);
  h += strip * 0.4 + lip * 0.9 - under * 0.3;
  // lenticels: rows about two centimetres apart, cells about four round, a dash in about half
  float NA = max(6.0, floor(C * 25.0));
  float ry = b.y * 55.0 + 0.35 * nw(3.0, 0.0);
  float rid = floor(ry);
  float x = u * NA + h21(vec2(rid, 2.0)) * NA; // each row shifted round
  float cid = mod(floor(x), NA), fx = fract(x);
  float fy = fract(ry) - 0.5 - (h21(vec2(cid, rid + 7.0)) - 0.5) * 0.4;
  float k1 = h21(vec2(cid, rid)), k2 = h21(vec2(cid + 3.3, rid)), k3 = h21(vec2(cid, rid + 1.9));
  float cx = 0.3 + 0.4 * k2, hl = min(0.08 + 0.42 * k3 * k3, min(cx, 1.0 - cx) - 0.02);
  float dx = abs(fx - cx) / hl;
  float th = (0.06 + 0.05 * k2) * sqrt(max(0.0, 1.0 - dx * dx)); // lens-shaped: thin at the ends
  float len = step(k1, 0.7) * (1.0 - smoothstep(th * 0.6, th, abs(fy))) * step(dx, 1.0);
  float lrim = step(k1, 0.7) * (1.0 - smoothstep(th, th * 1.9, abs(fy))) * step(dx, 1.05) * (1.0 - len);
  float lfade = 1.0 - smoothstep(0.003, 0.008, PX); // rows two centimetres apart: further off, a faint grey
  len *= lfade; lrim *= lfade;
  col = mix(col, vec3(0.26, 0.21, 0.18), len);
  col = mix(col, col * 0.86, lrim * 0.5);
  col *= 1.0 - 0.06 * (1.0 - lfade);
  h += len * 0.6 + lrim * 0.25;
  // black marks: rough edged, crusty, cracked across
  // (horizontal: wider than tall, dashes and bands round the trunk)
  float m = nw(0.7, vec2(3.0, b.y * 24.0)) * 0.6 + nw(1.8, vec2(1.0, b.y * 55.0)) * 0.4; // thin: a few centimetres tall, a hand or more wide
  m += 0.12 * (nw(10.0, vec2(0.0, b.y * 55.0)) - 0.5) * (1.0 - smoothstep(0.004, 0.012, PX));
  m += 0.06 * (nw(30.0, vec2(0.0, b.y * 160.0)) - 0.5) * (1.0 - smoothstep(0.0015, 0.005, PX));
  m += 0.1 * smoothstep(0.55, 0.85, n21(vec2(b.y * 1.4, 9.0))); // in bands
  float me = 0.0075 + PX * 1.5; // the edge as soft as a pixel, no softer
  float mk = smoothstep(0.685 - me, 0.685 + me, m);
  float crack = (1.0 - smoothstep(0.03, 0.09, abs(fract(b.y * 70.0 + 1.5 * nw(9.0, vec2(0.0, b.y * 20.0))) - 0.5)))
    * (1.0 - smoothstep(0.002, 0.006, PX)); // fourteen millimetres apart: off before they alias
  vec3 crust = mix(vec3(0.07, 0.065, 0.06), vec3(0.16, 0.15, 0.14), mix(nw(30.0, vec2(0.0, b.y * 90.0)), 0.5, smoothstep(0.002, 0.006, PX)));
  crust = mix(crust, vec3(0.015), crack);
  col = mix(col, crust, mk);
  h += mk * (0.5 + 0.4 * nw(25.0, vec2(0.0, b.y * 70.0)) - 0.6 * crack);
  // the foot: black fissured bark, low and uneven, here and there a spike climbing a fissure
  float reach = 0.1 + 0.3 * nw(1.2, 4.0) + 0.45 * pow(nw(5.0, 2.0), 4.0) + 0.06 * nw(14.0, vec2(0.0, b.y * 3.0));
  float foot = 1.0 - smoothstep(0.0, 0.08, b.y - reach);
  foot = max(foot, step(0.72, nw(7.0, vec2(0.0, b.y * 12.0))) * (1.0 - smoothstep(reach, reach + 0.5, b.y)));
  // plates split by deep cracks running up, uneven: the cracks where a noise stretched up the trunk crosses
  // its middle, two of them, so they branch and join
  float n1 = nw(7.0, vec2(0.0, b.y * 2.2)), n2 = nw(13.0, vec2(5.0, b.y * 4.0));
  float cr = min(abs(n1 - 0.5) * 2.0, abs(n2 - 0.5) * 2.0 + 0.15);
  float plate = smoothstep(0.04, 0.16, cr);
  vec3 black = mix(vec3(0.012, 0.011, 0.01), mix(vec3(0.045, 0.04, 0.036), vec3(0.1, 0.09, 0.08), nw(24.0, vec2(0.0, b.y * 30.0))), plate);
  col = mix(col, black, foot);
  h = mix(h, plate * (0.4 + 0.2 * nw(20.0, vec2(0.0, b.y * 25.0))), foot);
  dark = max(mk, foot);
  return h;
}
void main() {
  DEPTH_ONLY // the shadow pass: past the discards, nothing more to work out
  vec3 N = normalize(vNormal);
  vec3 L = normalize(uLightDir);
  vec3 V = normalize(cameraPosition - vWorldPos);
  BR = vR;
  PX = length(fwidth(vBark));
  vec2 b = vBark;
  vec3 col; float dark;
  float h = birchAt(b, col, dark);
  // far: the detail smaller than a pixel goes to its average, a soft white with a little grey
  float px = length(fwidth(vBark));
  float fine = 1.0 - smoothstep(0.002, 0.006, px);
  col = mix(col, mix(vec3(0.74, 0.72, 0.68), col, 0.55), (1.0 - fine) * (1.0 - dark)); // the black marks stay black far off
  // the relief: a millimetre or two, by finite differences round and up (skipped on phones: 3x cheaper birch bark)
  #ifndef MOBILE_FAST
  if (fine > 0.01) {
    vec3 c1; float d1;
    float e = 0.0008;
    float hx = birchAt(b + vec2(e, 0.0), c1, d1), hy = birchAt(b + vec2(0.0, e), c1, d1);
    vec3 T = normalize(cross(N, vec3(0.0, 1.0, 0.0)) + 1e-5), B = cross(T, N);
    N = normalize(N - (T * (hx - h) + B * (hy - h)) / e * 0.0012 * fine);
  }
  #endif
  // green-grey algae low on the shaded side
  float side = 0.5 + 0.5 * dot(normalize(vec3(vNormal.x, 0.0, vNormal.z) + 1e-4), normalize(vec3(-L.x, 0.0, -L.z)));
  col = mix(col, col * vec3(0.72, 0.8, 0.62), side * (1.0 - smoothstep(0.3, 1.6, b.y)) * smoothstep(0.4, 0.7, n21(vBark * vec2(6.0, 3.0))) * 0.6 * (1.0 - dark));
  col *= mix(0.7, 1.0, smoothstep(-0.2, 0.3, b.y)); // into the moss
  float shadow = shadowAt(vWorldPos, N);
  float diff = max(dot(N, L), 0.0);
  float wrap = max(dot(N, L) * 0.5 + 0.5, 0.0);
  // white bark is lit by everything round it: a strong fill, so it stays white in the shade (not the black: lit as
  // much, the black went a lilac grey)
  vec3 c = col * (mix(0.62, 0.3, dark) * skyTint(N, 1.0) + 1.5 * diff * shadow + mix(0.25, 0.1, dark) * wrap);
  // the low sun warms the white where it reaches
  c += col * vec3(0.55, 0.3, 0.1) * diff * shadow;
  // backlit, the edge glows; a little sheen on the paper
  c += col * pow(1.0 - max(dot(N, V), 0.0), 4.0) * max(dot(-V, L), 0.0) * 1.2;
  c += vec3(1.0, 0.9, 0.75) * pow(max(dot(reflect(-L, N), V), 0.0), 30.0) * 0.12 * shadow * (1.0 - dark);
  c += rimLight(N, V) * col * 0.8;
  #ifndef NO_SIL_FADE
  vec3 sil = vec3(0.008, 0.009, 0.008) * (0.65 + 0.35 * skyTint(N, 1.0)) * mix(0.55, 1.0, smoothstep(-0.2, 0.4, b.y));
  c = mix(c, sil, smoothstep(${(RANGE - 6.0).toFixed(1)}, ${(RANGE - 0.5).toFixed(1)}, distance(cameraPosition, vWorldPos)));
  #endif
  gl_FragColor = vec4(tonemap(grade(c)), 1.0);
  #include <colorspace_fragment>
}
#else
void main() {
  DEPTH_ONLY // the shadow pass: past the discards, nothing more to work out
  vec3 N0 = normalize(vNormal);
  vec3 N = N0;
  vec3 L = normalize(uLightDir);
  vec3 V = normalize(cameraPosition - vWorldPos);
  vec3 T0 = normalize(cross(N0, vec3(0.0, 1.0, 0.0)) + 1e-5), B0 = cross(T0, N0);

  CIRC = 6.2831853 * vR;
  float px = length(fwidth(vBark)); // world metres per pixel on the bark: prevents crack shimmering at distance
  float macroFade = 1.0 - smoothstep(0.025, 0.075, px);
  float midFade = 1.0 - smoothstep(0.010, 0.034, px);
  float fineFade = 1.0 - smoothstep(0.004, 0.016, px);

  vec2 fis = fissureField(vBark, px);
  float ridge = fis.x;  // 0 deep chasm .. 1 ridge plateau
  float shred = fis.y;  // rough vertical shredded fibres inside fissures

  float plate, flake, cell, lip;
  vec2 bevel;
  barkPlates(vBark, px, plate, flake, cell, lip, bevel);
  // plates sit on the ridge plateaus; where a fissure cuts through, the rough crevice bark shows instead
  float onPlate = ridge * plate;
  float h = ridge * (0.45 + 0.4 * plate + 0.15 * flake) + (1.0 - ridge) * shred * 0.28;

  // pixel-width-aware bump normal: deep chasms & rough shredded crevices cast crisp relief without aliasing
  #ifdef MOBILE_FAST
  if (midFade > 0.01) {
    vec2 grad = bevel * ridge * 0.65 * midFade;
    N = normalize(N - (T0 * grad.x + B0 * grad.y));
  }
  float g = 0.5;
  #else
  if (macroFade > 0.01) {
    float e = max(0.0022, px * 0.65);
    vec2 fx = fissureField(vBark + vec2(e, 0.0), px);
    vec2 fy = fissureField(vBark + vec2(0.0, e), px);
    float hx = fx.x * 0.85 + (1.0 - fx.x) * fx.y * 0.45;
    float hy = fy.x * 0.85 + (1.0 - fy.x) * fy.y * 0.45;
    float hc = ridge * 0.85 + (1.0 - ridge) * shred * 0.45;
    vec2 grad = vec2(hx - hc, hy - hc) / e * 0.015 * macroFade;
    // crisp bevel normal along each plate's stepped jagged rim
    grad += bevel * ridge * 0.65 * midFade;
    N = normalize(N - (T0 * grad.x + B0 * grad.y));
  }
  // crisp micro-grain and shredded splinters up close (stays active through 2–3 m closeups)
  float g = 0.5;
  if (fineFade > 0.01) {
    float e = max(0.0012, px * 0.55);
    g = grain(vBark);
    float gx = grain(vBark + vec2(e, 0.0)) - g, gy = grain(vBark + vec2(0.0, e)) - g;
    float gk = mix(0.0038, 0.0011, onPlate) * fineFade; // very craggy in crevices, smooth papery plates
    N = normalize(N - (T0 * gx + B0 * gy) / e * gk);
  }
  #endif

  // ---- colours calibrated to the reference pine bark photo:
  // 1. Deep crevices: textured, weathered charcoal-grey shredded bark (pale grey splinter ridges over near-black cracks)
  vec3 chasm = vec3(0.006, 0.006, 0.007);
  float splinter = smoothstep(0.28, 0.78, shred);
  vec3 roughGrey = mix(vec3(0.024, 0.025, 0.028), vec3(0.135, 0.132, 0.130), splinter);
  roughGrey *= 0.65 + 0.65 * n21(vBark * vec2(48.0, 12.0));
  vec3 creviceCol = mix(chasm, roughGrey, smoothstep(0.02, 0.36, ridge + shred * 0.32));

  // 2. Large flaky plates: layered papery slabs mixing pale weathered ash-taupe and dusty terracotta-cinnamon
  float warmth = smoothstep(0.12, 0.88, cell * 0.55 + n21(vBark * vec2(5.5, 2.6) + 2.1) * 0.45);
  vec3 ashTaupe = mix(vec3(0.115, 0.105, 0.10), vec3(0.19, 0.165, 0.15), cell);
  vec3 cinnamon = mix(vec3(0.145, 0.072, 0.042), vec3(0.22, 0.112, 0.062), warmth);
  vec3 rustChip = vec3(0.175, 0.078, 0.038);
  // outer weathered papery flakes are paler taupe/ash-brown; peeled layers reveal warm dusty cinnamon
  vec3 plateCol = mix(rustChip, cinnamon, smoothstep(0.0, 0.5, flake));
  plateCol = mix(plateCol, ashTaupe, smoothstep(0.42, 0.95, flake) * (0.48 + 0.52 * (1.0 - warmth)));
  // subtle vertical papery marbling across each slab
  plateCol *= 0.84 + 0.32 * n21(vBark * vec2(22.0, 6.5) + cell * 11.0);
  // fine dark hairline cracks crossing the flat plates + tiny bark pits
  float fineCrack = (1.0 - smoothstep(0.018, 0.065, abs(n21(vBark * vec2(32.0, 18.0) + cell * 7.0) - 0.5))) * midFade;
  plateCol *= 1.0 - 0.5 * fineCrack;
  plateCol *= mix(1.0, 0.78 + 0.44 * g, fineFade);
  // crisp thin dark drop-shadow along each peeling papery flake edge
  plateCol *= 1.0 - 0.62 * clamp(lip, 0.0, 1.0);

  // combine rough charcoal-grey crevices with dusty cinnamon/taupe flaky plates
  vec3 col = mix(creviceCol, plateCol, onPlate);
  // crisp dark cliff shadow right where a raised plate drops into a crevice
  float cliffAO = smoothstep(0.0, 0.32, ridge) * mix(0.32, 1.0, smoothstep(0.0, 0.35, plate));
  col *= mix(1.0, 0.45 + 0.55 * cliffAO, macroFade);
  // far away: ease smoothly to the average weathered grey-cinnamon furrowed tone
  col = mix(vec3(0.085, 0.072, 0.064), col, mix(0.45, 1.0, macroFade));

  // olive-green moss & algae nestled inside the damp vertical crevices (never washing across dry plates)
  float side = 0.5 + 0.5 * dot(normalize(vec3(N0.x, 0.0, N0.z) + 1e-4), normalize(vec3(-L.x, 0.0, -L.z)));
  float creviceMoss = (1.0 - onPlate * 0.92) * smoothstep(0.36, 0.72, n21(vBark * vec2(4.2, 1.8) + 3.0) * (0.45 + 0.7 * side));
  float lowMoss = (1.0 - smoothstep(0.0, 1.6, max(vBark.y, 0.0))) * 0.42;
  float mossAmt = clamp(creviceMoss * (0.45 + lowMoss), 0.0, 0.78);
  col = mix(col, mix(vec3(0.036, 0.058, 0.016), vec3(0.08, 0.11, 0.028), splinter), mossAmt);
  // sparse pale-grey crust lichen flecks on weathered plates
  float speck = smoothstep(0.42, 0.78, n21(vBark * vec2(65.0, 48.0) + 3.0)) * midFade;
  col = mix(col, vec3(0.20, 0.21, 0.19), smoothstep(0.65, 0.77, n21(vBark * vec2(2.6, 1.6) + 7.0)) * onPlate * 0.42 * speck);

  float shadow = shadowAt(vWorldPos, N);
  float diff = max(dot(N, L), 0.0);
  // deep fissures self-shadow so the recessed cracks stay dark against sunlit plates
  float cavity = mix(0.22, 1.0, smoothstep(0.06, 0.58, ridge) * mix(0.35, 1.0, plate));
  diff *= mix(1.0, cavity, macroFade);
  vec3 c = col * (0.40 * skyTint(N, 1.0) * mix(0.48, 1.0, cavity) + 2.0 * diff * shadow);
  // subtle warm sun catch on sunlit plates without turning crevices orange
  float sway = 0.7 + 0.3 * n21(vec2(vBark.y * 0.15, vWorldPos.x * 0.3 + vWorldPos.z * 0.7));
  c += vec3(0.36, 0.19, 0.07) * col * 1.4 * diff * mix(0.35, 1.0, shadow) * sway * (0.2 + 0.8 * onPlate);
  // backlit rough silhouette rim
  c += col * pow(1.0 - max(dot(N, V), 0.0), 4.0) * max(dot(-V, L), 0.0) * 1.15 * (0.3 + 0.7 * onPlate) * (0.4 + 0.6 * h);
  c *= mix(0.45, 1.0, smoothstep(-0.2, 0.25, vBark.y)); // dark where it sinks into the moss
  #ifndef NO_SIL_FADE
  vec3 sil = vec3(0.008, 0.009, 0.008) * (0.65 + 0.35 * skyTint(N, 1.0)) * mix(0.55, 1.0, smoothstep(-0.2, 0.4, vBark.y));
  c = mix(c, sil, smoothstep(${(RANGE - 6.0).toFixed(1)}, ${(RANGE - 0.5).toFixed(1)}, distance(cameraPosition, vWorldPos)));
  #endif
  gl_FragColor = vec4(tonemap(grade(c)), 1.0);
  #include <colorspace_fragment>
}
#endif
#endif
`;

const silCrownVert = /* glsl */ `
attribute vec2 aMeta; // (isDisc 0/1, planeOrTierV)
attribute vec4 aSil;  // (species: 0 spruce / 1 pine / 2 birch, seed, 0, 0)
uniform float uTime;
varying vec3 vWorldPos;
varying vec3 vNormal;
varying vec2 vUv;
varying vec2 vMeta;
varying vec2 vSil;
void main() {
  vec4 lp = instanceMatrix * vec4(position, 1.0);
  vec3 ln = mat3(instanceMatrix) * normal;
  vec4 wp = modelMatrix * lp;
  // Gentle slow woodland sway high up in the distant crowns
  float swayAmt = (aMeta.x > 0.5 ? aMeta.y : uv.y) * 0.14;
  float ph = aSil.y * 25.0 + wp.x * 0.12 + wp.z * 0.10;
  wp.x += sin(uTime * 0.72 + ph) * swayAmt;
  wp.z += cos(uTime * 0.61 + ph * 1.15) * swayAmt * 0.75;
  vWorldPos = wp.xyz;
  vNormal = normalize(mat3(modelMatrix) * ln);
  vUv = uv;
  vMeta = aMeta;
  vSil = aSil.xy;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const silCrownFrag = /* glsl */ `
precision highp float;
uniform vec3 uLightDir;
${mossLighting}
${common}
varying vec3 vWorldPos;
varying vec3 vNormal;
varying vec2 vUv;
varying vec2 vMeta;
varying vec2 vSil;
void main() {
  float species = vSil.x;
  float seed = vSil.y;
  float isDisc = vMeta.x;
  float edge = 0.0;
  float yFrac = 0.5;

  if (isDisc < 0.5) {
    // Vertical crossed star plane (u: -1..1 across crown width, v: 0..1 bottom..top)
    float x = vUv.x, y = vUv.y, ax = abs(x);
    float planeOff = vMeta.y * 13.7;
    yFrac = y;

    if (species < 0.5) {
      // Norway Spruce distant silhouette: ragged tiered conical spire with drooping bough whorls & spiky tip
      float env = mix(0.96, 0.07, pow(y, 0.86));
      float yDroop = y + ax * 0.11;
      float whorl = 0.5 + 0.5 * sin(yDroop * 38.0 + seed * 19.0 + planeOff + n21(vec2(x * 3.5 + planeOff, y * 10.0 + seed * 7.0)) * 2.2);
      float ragged = n21(vec2(x * 7.0 + seed * 11.0 + planeOff, yDroop * 15.0)) * 0.55
                   + n21(vec2(x * 22.0 + planeOff, yDroop * 34.0 + seed * 5.0)) * 0.45;
      float maxW = env * (0.58 + 0.42 * whorl) * (0.74 + 0.50 * ragged);
      if (ax > maxW) discard;
      // Open sky gaps between outer bough whorls so distant spruces stay feathery instead of solid triangles
      if (ax > 0.14 && y < 0.88 && whorl < 0.28 && ragged < 0.58) discard;
      edge = clamp(ax / max(maxW, 0.05), 0.0, 1.0);
    } else if (species < 1.5) {
      // Scots Pine distant silhouette: high billowing irregular flat-topped umbrella cloud with lacy sky windows
      float env = pow(sin(3.14159 * clamp(y * 0.94 + 0.05, 0.0, 1.0)), 0.48) * mix(0.72, 1.06, smoothstep(0.22, 0.72, y));
      float lobe = n21(vec2(x * 3.6 + seed * 13.0 + planeOff, y * 4.4 + seed * 7.0));
      float tuft = n21(vec2(x * 16.0 + seed * 5.0 + planeOff, y * 17.0));
      float maxW = env * (0.68 + 0.52 * lobe) * (0.78 + 0.40 * tuft);
      float density = (1.0 - ax / max(maxW, 0.05)) + (lobe - 0.5) * 0.65 + (tuft - 0.5) * 0.48;
      if (ax > maxW || density < 0.22) discard;
      edge = clamp(1.0 - density * 0.85, 0.0, 1.0);
    } else {
      // Silver Birch distant silhouette: graceful airy weeping oval fountain with delicate stippled autumn leaves
      float env = pow(sin(3.14159 * clamp(y * 0.94 + 0.05, 0.0, 1.0)), 0.56);
      float curtain = n21(vec2(x * 11.0 + seed * 17.0 + planeOff, y * 3.8 + seed * 3.0));
      float leaf = n21(vec2(x * 26.0 + seed * 9.0 + planeOff, y * 28.0));
      float maxW = env * (0.66 + 0.52 * curtain) * (0.76 + 0.44 * leaf);
      float density = (1.0 - ax / max(maxW, 0.05)) * 0.96 + (curtain - 0.5) * 0.54 + (leaf - 0.5) * 0.58;
      if (ax > maxW || density < 0.28) discard;
      edge = clamp(1.0 - density * 0.80, 0.0, 1.0);
    }
  } else {
    // Horizontal arched canopy tier disc (seen cleanly when looking steeply UP through foreground canopy gaps!)
    float tv = vMeta.y;
    yFrac = tv;
    float r = length(vUv);
    float ang = atan(vUv.y, vUv.x);
    float env = species < 0.5
      ? mix(0.94, 0.14, pow(tv, 0.86))
      : (species < 1.5
        ? pow(sin(3.14159 * clamp(tv * 0.94 + 0.05, 0.0, 1.0)), 0.48)
        : pow(sin(3.14159 * clamp(tv * 0.94 + 0.05, 0.0, 1.0)), 0.56));
    float lobes = 0.5 + 0.5 * sin(ang * (species < 0.5 ? 7.0 : 5.0) + seed * 21.0 + tv * 9.0);
    float fine = n21(vUv * (species < 1.5 ? 11.0 : 16.0) + seed * 17.0 + tv * 5.0);
    float maxR = env * (0.64 + 0.42 * lobes) * (0.78 + 0.40 * fine);
    float density = (1.0 - r / max(maxR, 0.05)) + (fine - 0.5) * 0.62 + (lobes - 0.5) * 0.25;
    if (r > maxR || density < (species >= 1.5 ? 0.30 : 0.22)) discard;
    edge = clamp(r / max(maxR, 0.05), 0.0, 1.0);
  }

  DEPTH_ONLY

  vec3 N = normalize(vNormal);
  vec3 V = normalize(cameraPosition - vWorldPos);
  if (dot(N, V) < 0.0) N = -N;
  vec3 L = normalize(uLightDir);
  float backSun = pow(max(dot(-V, L), 0.0), 2.2);
  float topLit = 0.55 + 0.45 * yFrac;

  vec3 col;
  if (species < 1.5) {
    // Atmospheric dark Nordic spruce / Scots pine crown matching the misty silhouettes + warm backlit needle fringe
    col = vec3(0.009, 0.014, 0.009) * (0.65 + 0.35 * skyTint(N, 1.0)) * topLit;
    col += vec3(0.036, 0.044, 0.011) * (0.25 + 0.75 * edge) * backSun;
  } else {
    // Misty golden autumn birch foliage extending the near golden crowns naturally into the haze
    col = vec3(0.038, 0.030, 0.010) * (0.60 + 0.40 * skyTint(N, 1.0)) * topLit;
    col += vec3(0.095, 0.062, 0.013) * (0.35 + 0.65 * backSun) * (0.45 + 0.55 * edge);
  }
  gl_FragColor = vec4(tonemap(grade(col)), 1.0);
  #include <colorspace_fragment>
}
`;
