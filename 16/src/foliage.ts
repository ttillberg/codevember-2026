// The crowns, after the splash, where the light seeps down through the leaves: spruce boughs and birch twigs on
// the trunks, from a couple of metres up into the haze. From down in the moss they show mostly ten to thirty metres
// off, so every trunk in range gets them. Each a card with its shape cut in the fragment shader, instanced, one
// mesh for the boughs and one for the birch leaves; the light shafts (post.ts) are counted from the depth, so the
// sun now comes down in beams between the leaves. Not in the shadow map: the floor's light already comes in canopy
// spots (shaders.ts canopyAt).
//  - spruce boughs: in whorls up the trunk, long low down and short high up, drooping and turning up at the tip;
//    a lobed, ragged outline of shoots; dark, the needles' edges glowing gold-green with the sun behind them
//  - birch: hanging curtains of fine twigs with small leaves, yellow-green to gold, thin, so they glow against the
//    sun: the splash's light through the crowns
import * as THREE from 'three';
import { mulberry32 } from './noise';
import { mossLighting } from './shaders';
import { trunkFoot, trunkRadius, type Trunk } from './trees';
import { COARSE } from './perf';

const coarse = COARSE;
const MAX_BOUGH = coarse ? 5500 : 28000, MAX_MID = coarse ? 900 : 4500;
const MAX_LEAF = coarse ? 1500 : 6000, MAX_BIRCH_MID = coarse ? 450 : 1800, MAX_BIRCH_NEAR = coarse ? 1 : 280;
const HEIGHT = 30; // trees.ts
const CROWN_TOP = 28; // a spruce's boughs go nearly to the top of its trunk (trees.ts HEIGHT, 30): no bare pole above

export type FoliageLod = -1 | 0 | 1 | 2; // -1 auto, 0 close (3D needles), 1 mid (3D branched), 2 far (cards)

/**
 * Far conifer bough card (LOD 2): slender arched upper spray along +x (0..1, z -0.34..0.34 — matching the
 * true physical width of the Mid/Close 3D models so it never reads like a broad banana leaf) plus pendulous
 * hanging spruce curtains underneath (part = 1) cut into discrete vertical drapes in the fragment shader.
 */
function boughGeometry() {
  const main = new THREE.PlaneGeometry(1, 0.68, coarse ? 4 : 7, coarse ? 2 : 4);
  main.rotateX(-Math.PI / 2);
  main.translate(0.5, 0, 0);
  // gentle cross-arch & slight upward V-cupping toward outer shoots
  const mp = main.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < mp.count; i++) {
    const u = mp.getX(i);
    const zn = mp.getZ(i) / 0.34;
    mp.setY(i, -0.075 * zn * zn + 0.02 * u);
  }
  main.computeVertexNormals();

  const pos = [...(mp.array as Float32Array)];
  const nor = [...((main.attributes.normal as THREE.BufferAttribute).array as Float32Array)];
  const uv = [...((main.attributes.uv as THREE.BufferAttribute).array as Float32Array)];
  const part = new Array<number>(mp.count).fill(0);
  const idx = Array.from(main.index!.array);

  // shallow outward-sweeping underside conifer skirts (part = 1): add 3D volume from side/below without downward spikes
  const skirt = (zOff: number, tilt: number, NU: number, NV: number) => {
    const base = pos.length / 3;
    for (let j = 0; j <= NV; j++) {
      const v = j / NV;
      for (let i = 0; i <= NU; i++) {
        const u = i / NU;
        const env = Math.sin(Math.PI * Math.pow(u, 0.82));
        const drop = 0.12 * env * v;
        const fwd = 0.08 * env * v;
        pos.push(Math.min(1, u + fwd), -drop - 0.008, zOff + tilt * drop);
        nor.push(0, 0.35, zOff >= 0 ? 0.93 : -0.93);
        uv.push(u, v);
        part.push(1);
      }
    }
    for (let j = 0; j < NV; j++) for (let i = 0; i < NU; i++) {
      const a = base + j * (NU + 1) + i, b = a + NU + 1;
      idx.push(a, b, a + 1, a + 1, b, b + 1);
    }
  };
  if (coarse) {
    skirt(0, 0.45, 5, 1);
  } else {
    skirt(0.04, 1.35, 7, 2);
    skirt(-0.04, -1.35, 7, 2);
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('part', new THREE.Float32BufferAttribute(part, 1));
  g.setIndex(idx);
  return g;
}

/**
 * Mid-range broken-up conifer bough (LOD 1): a genuine 3D branching limb (~210 tris) bridging Far cards and
 * Close 3D bottle-brush needles:
 *  - part 0: crooked tapered primary woody limb + 8 alternating forked secondary limbs
 *  - part 1: 14 distinct 3D V-dihedral needle-shoot sprays along the secondary forks, tertiary forks & leader tip,
 *            with genuine 3D sky gaps between individual sub-branches
 *  - part 2: 7 pendulous vertical Norway spruce drapes (crossed hanging cards underneath the bough; collapsed on pine)
 *  - part 3: 3 tiny elongated hanging spruce cones dangling under outer-mid twigs (collapsed on pine/dead boughs)
 * Attribute `shoot` packs (per-shoot random seed 0..1, along-bough position u 0..1).
 */
function boughMidGeometry(seed: number) {
  const rnd = mulberry32(seed);
  const pos: number[] = [], nor: number[] = [], uv: number[] = [], part: number[] = [], shoot: number[] = [], idx: number[] = [];
  const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

  const pushQuad = (
    a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3,
    n: THREE.Vector3,
    ua: [number, number], ub: [number, number], uc: [number, number], ud: [number, number],
    pt: number, sSeed: number, boughU: number,
  ) => {
    const k = pos.length / 3;
    const pts = [a, b, c, d], uvs = [ua, ub, uc, ud];
    for (let i = 0; i < 4; i++) {
      pos.push(pts[i].x, pts[i].y, pts[i].z);
      nor.push(n.x, n.y, n.z);
      uv.push(uvs[i][0], uvs[i][1]);
      part.push(pt);
      shoot.push(sSeed, boughU);
    }
    idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
  };

  /** Tapered crossed woody twig along p0 -> p1. */
  const woodSeg = (p0: THREE.Vector3, p1: THREE.Vector3, r0: number, r1: number, bU: number) => {
    const dir = p1.clone().sub(p0);
    if (dir.lengthSq() < 1e-6) return;
    dir.normalize();
    const s1 = v(0, 1, 0).cross(dir);
    if (s1.lengthSq() < 1e-4) s1.set(0, 0, 1); else s1.normalize();
    const s2 = dir.clone().cross(s1).normalize();
    for (const s of [s1, s2]) {
      const n = s === s1 ? s2 : s1;
      pushQuad(
        p0.clone().addScaledVector(s, -r0), p0.clone().addScaledVector(s, r0),
        p1.clone().addScaledVector(s, -r1), p1.clone().addScaledVector(s, r1),
        n, [0, 0], [0, 1], [1, 0], [1, 1], 0, 0, bU,
      );
    }
  };

  /** Crossed V-dihedral 3D needle-shoot spray starting at p0 along dir, with gentle upward tip lift. */
  const needleShoot = (
    p0: THREE.Vector3, dir: THREE.Vector3, len: number, halfW: number,
    pt: number, bU: number, tipLift: number, crossAngle = 0.56,
  ) => {
    const d = dir.clone().normalize();
    const side = v(0, 1, 0).cross(d);
    if (side.lengthSq() < 1e-4) side.set(0, 0, 1); else side.normalize();
    const up = d.clone().cross(side).normalize();
    const sSeed = rnd();
    const pMid = p0.clone().addScaledVector(d, len * 0.52).addScaledVector(up, tipLift * 0.25);
    const pTip = p0.clone().addScaledVector(d, len).addScaledVector(up, tipLift);

    for (const sign of [-1, 1]) {
      const ca = Math.cos(sign * crossAngle), sa = Math.sin(sign * crossAngle);
      const wDir = side.clone().multiplyScalar(ca).addScaledVector(up, sa).normalize();
      const nDir = up.clone().multiplyScalar(ca).addScaledVector(side, -sa).normalize();
      const w0 = halfW * 0.72, w1 = halfW * 1.0, w2 = halfW * 0.42;
      pushQuad(
        p0.clone().addScaledVector(wDir, -w0), p0.clone().addScaledVector(wDir, w0),
        pMid.clone().addScaledVector(wDir, -w1), pMid.clone().addScaledVector(wDir, w1),
        nDir, [0, -0.5], [0, 0.5], [0.52, -0.5], [0.52, 0.5], pt, sSeed, bU,
      );
      pushQuad(
        pMid.clone().addScaledVector(wDir, -w1), pMid.clone().addScaledVector(wDir, w1),
        pTip.clone().addScaledVector(wDir, -w2), pTip.clone().addScaledVector(wDir, w2),
        nDir, [0.52, -0.5], [0.52, 0.5], [1, -0.5], [1, 0.5], pt, sSeed, bU,
      );
    }
  };

  /** Tiny elongated hanging Norway spruce cone (3-sided tapered diamond spindle, 6 tris). */
  const hangingCone = (top: THREE.Vector3, len: number, rad: number, bU: number) => {
    const sSeed = rnd();
    const midY = top.y - len * 0.44;
    const bot = v(top.x + 0.004, top.y - len, top.z);
    const ring: THREE.Vector3[] = [];
    for (let k = 0; k < 3; k++) {
      const a = (k / 3) * Math.PI * 2 + sSeed * 2.0;
      ring.push(v(top.x + Math.cos(a) * rad, midY, top.z + Math.sin(a) * rad));
    }
    const pushTri = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, ua: [number, number], ub: [number, number], uc: [number, number]) => {
      const k = pos.length / 3;
      const n = b.clone().sub(a).cross(c.clone().sub(a)).normalize();
      const pts = [a, b, c], uvs = [ua, ub, uc];
      for (let i = 0; i < 3; i++) {
        pos.push(pts[i].x, pts[i].y, pts[i].z);
        nor.push(n.x, n.y, n.z);
        uv.push(uvs[i][0], uvs[i][1]);
        part.push(3);
        shoot.push(sSeed, bU);
      }
      idx.push(k, k + 1, k + 2);
    };
    for (let k = 0; k < 3; k++) {
      const r0 = ring[k], r1 = ring[(k + 1) % 3];
      pushTri(top, r0, r1, [0, 0], [0.45, -0.5], [0.45, 0.5]);
      pushTri(r0, bot, r1, [0.45, -0.5], [1, 0], [0.45, 0.5]);
    }
  };

  // 1. Primary crooked woody limb (x: 0 -> 0.94) — slender natural spruce branch thickness (~3-4 cm at trunk)
  const spinePts: THREE.Vector3[] = [
    v(0, 0, 0),
    v(0.24, 0.008, (rnd() - 0.5) * 0.022),
    v(0.50, 0.012, (rnd() - 0.5) * 0.025),
    v(0.74, 0.015, (rnd() - 0.5) * 0.020),
    v(0.94, 0.018, 0),
  ];
  const spineAt = (u: number) => {
    const f = Math.min(0.999, Math.max(0, u)) * (spinePts.length - 1);
    const i = Math.floor(f), t = f - i;
    return spinePts[i].clone().lerp(spinePts[i + 1], t);
  };
  for (let i = 0; i < spinePts.length - 1; i++) {
    const t0 = i / (spinePts.length - 1), t1 = (i + 1) / (spinePts.length - 1);
    woodSeg(spinePts[i], spinePts[i + 1], 0.0075 * (1 - 0.78 * t0), 0.0075 * (1 - 0.78 * t1), t0);
  }
  // Spiky apical needle shoot extending past the woody limb tip to x ~ 1.03
  needleShoot(spineAt(0.74), v(1, 0.06, 0).normalize(), 0.29, 0.044, 1, 0.95, 0.022, 0.62);

  // 2. Alternating forked secondary limbs + slender 3D V-dihedral needle shoots + tertiary sub-forks
  const uStops = [0.09, 0.17, 0.25, 0.34, 0.43, 0.52, 0.61, 0.70, 0.78, 0.85];
  let side = rnd() < 0.5 ? -1 : 1;
  for (let i = 0; i < uStops.length; i++) {
    side = -side;
    const u = uStops[i] + (rnd() - 0.5) * 0.02;
    const p0 = spineAt(u);
    const len = (0.35 * Math.pow(1 - u, 0.65) + 0.07) * (0.88 + 0.24 * rnd());
    const dir = v(0.70 + 0.12 * rnd(), -0.03 + 0.08 * rnd(), side * (0.62 + 0.18 * rnd())).normalize();
    const lift = 0.016 + 0.014 * rnd();
    const up = dir.clone().cross(v(0, 1, 0).cross(dir).normalize()).normalize();
    const pMid = p0.clone().addScaledVector(dir, len * 0.48).addScaledVector(up, lift * 0.25);
    const pEnd = p0.clone().addScaledVector(dir, len * 0.88).addScaledVector(up, lift * 0.85);
    // 2-segment wood fork matches needleShoot curvature so stems never detach into straight lines
    const rBase = 0.0036 * (1 - 0.45 * u);
    woodSeg(p0, pMid, rBase, rBase * 0.58, u);
    woodSeg(pMid, pEnd, rBase * 0.58, 0.0010, u);
    needleShoot(
      p0.clone().addScaledVector(dir, 0.012),
      dir,
      len * 1.04,
      0.038 + 0.022 * (1 - u),
      1,
      u,
      lift,
      0.56,
    );

    // Forked tertiary sub-shoot on the longer inner/mid secondary branches for crisp broken-up twiglets
    if (i < 6) {
      const q0 = p0.clone().addScaledVector(dir, len * (0.38 + 0.14 * rnd()));
      const subDir = dir.clone().multiplyScalar(0.78).add(v(0.28, -0.04 + 0.07 * rnd(), side * (i % 2 === 0 ? 0.42 : -0.34))).normalize();
      const subLen = len * (0.48 + 0.12 * rnd());
      woodSeg(q0, q0.clone().addScaledVector(subDir, subLen * 0.72), 0.0018, 0.0007, u);
      needleShoot(q0, subDir, subLen, 0.032, 1, Math.min(1, u + 0.08), 0.012, 0.60);
    }
  }

  // 3. Lower-tier outward-sweeping Norway spruce sub-shoots (tucked slightly beneath the main plane for 3D volume,
  // sweeping forward & outward with gently upturned tips — never hanging straight down!)
  const lowerStops = [0.14, 0.26, 0.38, 0.50, 0.62, 0.74];
  for (let i = 0; i < lowerStops.length; i++) {
    const u = lowerStops[i] + (rnd() - 0.5) * 0.03;
    const sgn = i % 2 === 0 ? 1 : -1;
    const zLat = sgn * (0.03 + 0.08 * Math.sin(Math.PI * u) * (0.5 + 0.5 * rnd()));
    const attach = spineAt(u).add(v(0, -0.012, zLat));
    const archEnv = Math.sin(Math.PI * Math.pow(u, 0.82));
    const dLen = (0.13 + 0.13 * archEnv) * (0.82 + 0.36 * rnd());
    const dDir = v(0.78 + 0.10 * rnd(), -0.16 - 0.08 * rnd(), sgn * (0.46 + 0.16 * rnd())).normalize();
    needleShoot(attach, dDir, dLen, 0.034 + 0.014 * archEnv, 2, u, 0.020, 0.68);
  }

  // 4. Subtle hanging Norway spruce cones under outer-mid twigs (compact woody-brown spindles)
  const coneStops = [0.56, 0.71, 0.83];
  for (let i = 0; i < coneStops.length; i++) {
    const u = coneStops[i];
    const sgn = i % 2 === 0 ? 1 : -1;
    const top = spineAt(u).add(v(0, -0.018, sgn * (0.065 + 0.045 * rnd())));
    hangingCone(top, 0.052 + 0.012 * rnd(), 0.011, u);
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('part', new THREE.Float32BufferAttribute(part, 1));
  g.setAttribute('shoot', new THREE.Float32BufferAttribute(shoot, 2));
  g.setIndex(idx);
  return g;
}
// Shared Silver Birch (Betula pendula) branch skeleton: steeply ascending, gracefully arching primary limb
// with 4 ascending secondary forks, 6 fine tertiary twigs, and 7 weeping whip anchor points so Far, Mid,
// and Close LODs match seamlessly in silhouette and branch structure.
type Bez3 = [[number, number, number], [number, number, number], [number, number, number], number, number, number];
const BIRCH_PRIMARY: Bez3 = [[0, 0, 0], [0.46, 0.34, 0.02], [0.98, 0.40, -0.02], 0.014, 0.0022, 0.0];
const BIRCH_FORKS: Bez3[] = [
  [[0.24, 0.16, 0.01], [0.52, 0.38, 0.24], [0.80, 0.44, 0.44], 0.008, 0.0018, 0.24],
  [[0.36, 0.23, 0.01], [0.64, 0.42, -0.22], [0.90, 0.44, -0.42], 0.008, 0.0018, 0.34],
  [[0.54, 0.31, 0.01], [0.76, 0.48, 0.16], [0.98, 0.50, 0.28], 0.006, 0.0014, 0.52],
  [[0.66, 0.35, 0.00], [0.86, 0.49, -0.14], [1.04, 0.48, -0.24], 0.006, 0.0014, 0.62],
];
const BIRCH_TERTIARY: Bez3[] = [
  [[0.52, 0.34, 0.22], [0.68, 0.48, 0.36], [0.84, 0.46, 0.48], 0.0038, 0.0010, 0.58],
  [[0.64, 0.37, -0.20], [0.80, 0.49, -0.34], [0.95, 0.45, -0.46], 0.0038, 0.0010, 0.62],
  [[0.74, 0.43, 0.14], [0.90, 0.54, 0.24], [1.04, 0.48, 0.34], 0.0032, 0.0009, 0.72],
  [[0.84, 0.45, -0.12], [0.98, 0.54, -0.22], [1.10, 0.46, -0.30], 0.0032, 0.0009, 0.76],
  [[0.60, 0.34, 0.00], [0.78, 0.50, 0.04], [0.96, 0.54, 0.08], 0.0036, 0.0010, 0.65],
  [[0.78, 0.38, -0.01], [0.94, 0.46, -0.06], [1.08, 0.40, -0.10], 0.0030, 0.0009, 0.78],
];
// [x, y, z, hangLen, outX, outZ] — weeping pendula tendrils draping off arched outer fork tips
const BIRCH_WHIPS: [number, number, number, number, number, number][] = [
  [0.98, 0.40, -0.02, 0.62, 0.12, -0.04],
  [0.80, 0.44, 0.44, 0.58, 0.08, 0.14],
  [0.90, 0.44, -0.42, 0.60, 0.08, -0.14],
  [0.98, 0.50, 0.28, 0.54, 0.10, 0.10],
  [1.04, 0.48, -0.24, 0.52, 0.10, -0.10],
  [0.64, 0.36, 0.20, 0.48, 0.05, 0.10],
  [0.72, 0.38, -0.22, 0.50, 0.06, -0.10],
];

function evalBez(b: Bez3, t: number, out = new THREE.Vector3()) {
  const s = 1 - t;
  const [p0, p1, p2] = b;
  return out.set(
    p0[0] * s * s + p1[0] * 2 * s * t + p2[0] * t * t,
    p0[1] * s * s + p1[1] * 2 * s * t + p2[1] * t * t,
    p0[2] * s * s + p1[2] * 2 * s * t + p2[2] * t * t,
  );
}

/**
 * Far Silver Birch branch (LOD 2): ascending white-to-dark forked woody limb + airy tilted canopy fans
 * and slender weeping pendula curtains draping off the arched outer tips.
 */
function curtainGeometry() {
  const pos: number[] = [], nor: number[] = [], uv: number[] = [], part: number[] = [], idx: number[] = [];
  const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
  const quad = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3, n: THREE.Vector3, ua: [number, number], ub: [number, number], uc: [number, number], ud: [number, number], pt: number) => {
    const k = pos.length / 3;
    const pts = [a, b, c, d], uvs = [ua, ub, uc, ud];
    for (let i = 0; i < 4; i++) {
      pos.push(pts[i].x, pts[i].y, pts[i].z);
      nor.push(n.x, n.y, n.z);
      uv.push(uvs[i][0], uvs[i][1]);
      part.push(pt);
    }
    idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
  };
  const addLimb = (b: Bez3, segs: number) => {
    const r0 = b[3], r1 = b[4], uOff = b[5];
    for (let i = 0; i < segs; i++) {
      const t0 = i / segs, t1 = (i + 1) / segs;
      const a = evalBez(b, t0), bb = evalBez(b, t1);
      const dir = bb.clone().sub(a).normalize();
      const s1 = v(0, 1, 0).cross(dir);
      if (s1.lengthSq() < 1e-4) s1.set(0, 0, 1); else s1.normalize();
      const s2 = dir.clone().cross(s1).normalize();
      const ra = r0 + (r1 - r0) * t0, rb = r0 + (r1 - r0) * t1;
      const u0 = uOff + (1 - uOff) * t0, u1 = uOff + (1 - uOff) * t1;
      for (const s of [s1, s2]) {
        const n = s === s1 ? s2 : s1;
        quad(
          a.clone().addScaledVector(s, -ra), a.clone().addScaledVector(s, ra),
          bb.clone().addScaledVector(s, -rb), bb.clone().addScaledVector(s, rb),
          n, [0, u0], [1, u0], [0, u1], [1, u1], 0,
        );
      }
    }
  };
  addLimb(BIRCH_PRIMARY, 5);
  for (const fk of BIRCH_FORKS) addLimb(fk, 3);

  const card = (cx: number, cy: number, cz: number, w: number, h: number, rx: number, ry: number, rz: number, curve: number, pt: number) => {
    const e = new THREE.Euler(rx, ry, rz, 'YXZ');
    const q = new THREE.Quaternion().setFromEuler(e);
    const n = v(0, 1, 0).applyQuaternion(q).normalize();
    const NU = 2, NV = 3;
    const base = pos.length / 3;
    for (let j = 0; j <= NV; j++) {
      const vt = j / NV;
      for (let i = 0; i <= NU; i++) {
        const ut = i / NU - 0.5;
        const p = v(ut * w, -vt * h, -vt * vt * curve).applyQuaternion(q);
        pos.push(cx + p.x, cy + p.y, cz + p.z);
        nor.push(n.x, n.y, n.z);
        uv.push(ut, vt);
        part.push(pt);
      }
    }
    for (let j = 0; j < NV; j++) for (let i = 0; i < NU; i++) {
      const a = base + j * (NU + 1) + i, b = a + NU + 1;
      idx.push(a, b, a + 1, a + 1, b, b + 1);
    }
  };
  // airy tilted upper canopy fans along the ascending forks
  card(0.66, 0.48, 0.02, 0.58, 0.64, 0.92, 0.15, 0.12, 0.10, 1);
  card(0.74, 0.46, 0.30, 0.48, 0.56, 0.72, 1.05, -0.22, 0.12, 1);
  card(0.80, 0.46, -0.28, 0.48, 0.56, 0.76, -1.02, 0.18, 0.12, 1);
  card(0.96, 0.52, 0.00, 0.46, 0.52, 0.85, 0.05, -0.10, 0.10, 1);
  // graceful slender weeping pendula curtains draping straight down off the outer arched tips
  card(0.98, 0.42, -0.02, 0.34, 0.66, 0.10, 0.35, 0.05, 0.08, 2);
  card(0.80, 0.46, 0.42, 0.32, 0.62, 0.12, 1.15, -0.08, 0.08, 2);
  card(0.90, 0.46, -0.40, 0.32, 0.64, 0.12, -1.10, 0.08, 0.08, 2);
  card(0.64, 0.38, 0.18, 0.30, 0.54, 0.10, -0.45, 0.04, 0.06, 2);

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('part', new THREE.Float32BufferAttribute(part, 1));
  g.setIndex(idx);
  return g;
}

/**
 * Mid-range Silver Birch branch (LOD 1): full 3D ascending primary + 4 secondary + 6 tertiary woody twigs,
 * 10 smaller tilted airy leaf-spray clusters, and 7 crossed narrow weeping pendula curtains hanging off the
 * arched outer tips for crisp 3D parallax and airy sky cutouts (~270 tris/branch).
 */
function birchMidGeometry(seed: number) {
  const rnd = mulberry32(seed);
  const pos: number[] = [], nor: number[] = [], uv: number[] = [], part: number[] = [], shoot: number[] = [], idx: number[] = [];
  const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
  const pushQuad = (
    a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3, n: THREE.Vector3,
    ua: [number, number], ub: [number, number], uc: [number, number], ud: [number, number], pt: number, sSeed: number,
  ) => {
    const k = pos.length / 3;
    const pts = [a, b, c, d], uvs = [ua, ub, uc, ud];
    for (let i = 0; i < 4; i++) {
      pos.push(pts[i].x, pts[i].y, pts[i].z);
      nor.push(n.x, n.y, n.z);
      uv.push(uvs[i][0], uvs[i][1]);
      part.push(pt);
      shoot.push(sSeed, pt > 1.5 ? 1 : 0);
    }
    idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
  };
  const addLimb = (b: Bez3, segs: number) => {
    const r0 = b[3], r1 = b[4], uOff = b[5];
    for (let i = 0; i < segs; i++) {
      const t0 = i / segs, t1 = (i + 1) / segs;
      const a = evalBez(b, t0), bb = evalBez(b, t1);
      const dir = bb.clone().sub(a).normalize();
      const s1 = v(0, 1, 0).cross(dir);
      if (s1.lengthSq() < 1e-4) s1.set(0, 0, 1); else s1.normalize();
      const s2 = dir.clone().cross(s1).normalize();
      const ra = r0 + (r1 - r0) * t0, rb = r0 + (r1 - r0) * t1;
      const u0 = uOff + (1 - uOff) * t0, u1 = uOff + (1 - uOff) * t1;
      for (const s of [s1, s2]) {
        const n = s === s1 ? s2 : s1;
        pushQuad(
          a.clone().addScaledVector(s, -ra), a.clone().addScaledVector(s, ra),
          bb.clone().addScaledVector(s, -rb), bb.clone().addScaledVector(s, rb),
          n, [0, u0], [1, u0], [0, u1], [1, u1], 0, 0,
        );
      }
    }
  };
  addLimb(BIRCH_PRIMARY, 5);
  for (const fk of BIRCH_FORKS) addLimb(fk, 3);
  for (const tt of BIRCH_TERTIARY) addLimb(tt, 2);

  const sprayCard = (cx: number, cy: number, cz: number, w: number, h: number, rx: number, ry: number, rz: number, curve: number, pt: number, sSeed: number) => {
    const e = new THREE.Euler(rx, ry, rz, 'YXZ');
    const q = new THREE.Quaternion().setFromEuler(e);
    const n = v(0, 1, 0).applyQuaternion(q).normalize();
    const NU = 1, NV = 2;
    const base = pos.length / 3;
    for (let j = 0; j <= NV; j++) {
      const vt = j / NV;
      for (let i = 0; i <= NU; i++) {
        const ut = i / NU - 0.5;
        const p = v(ut * w, -vt * h, -vt * vt * curve).applyQuaternion(q);
        pos.push(cx + p.x, cy + p.y, cz + p.z);
        nor.push(n.x, n.y, n.z);
        uv.push(ut, vt);
        part.push(pt);
        shoot.push(sSeed, pt > 1.5 ? 1 : 0);
      }
    }
    for (let j = 0; j < NV; j++) for (let i = 0; i < NU; i++) {
      const a = base + j * (NU + 1) + i, b = a + NU + 1;
      idx.push(a, b, a + 1, a + 1, b, b + 1);
    }
  };

  // 10 delicate, broken-up lacy leaf clusters distributed along the secondary & tertiary twigs
  const upperAnchors: [Bez3, number][] = [
    [BIRCH_FORKS[0], 0.65], [BIRCH_FORKS[1], 0.65], [BIRCH_FORKS[2], 0.65], [BIRCH_FORKS[3], 0.65],
    [BIRCH_TERTIARY[0], 0.6], [BIRCH_TERTIARY[1], 0.6], [BIRCH_TERTIARY[2], 0.6], [BIRCH_TERTIARY[3], 0.6],
    [BIRCH_TERTIARY[4], 0.65], [BIRCH_TERTIARY[5], 0.65],
  ];
  for (let i = 0; i < upperAnchors.length; i++) {
    const [bez, t] = upperAnchors[i];
    const c = evalBez(bez, t);
    const sSeed = rnd();
    const ry = (i % 2 === 0 ? 1 : -1) * (0.45 + 0.9 * rnd());
    sprayCard(c.x, c.y + 0.04, c.z, 0.30 + 0.10 * rnd(), 0.36 + 0.10 * rnd(), 0.72 + 0.35 * rnd(), ry, (rnd() - 0.5) * 0.45, 0.08, 1, sSeed);
  }

  // 7 crossed slender weeping pendula curtains hanging down from arched outer tips
  for (let i = 0; i < BIRCH_WHIPS.length; i++) {
    const [wx, wy, wz, hang, ox, oz] = BIRCH_WHIPS[i];
    const sSeed = rnd();
    const ry0 = Math.atan2(oz, ox) + (rnd() - 0.5) * 0.4;
    const wCard = 0.22 + 0.06 * rnd();
    sprayCard(wx, wy + 0.02, wz, wCard, hang, 0.08, ry0, 0.04, 0.07, 2, sSeed);
    sprayCard(wx, wy + 0.02, wz, wCard, hang, 0.08, ry0 + Math.PI * 0.5, -0.04, 0.07, 2, sSeed + 0.37);
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('part', new THREE.Float32BufferAttribute(part, 1));
  g.setAttribute('shoot', new THREE.Float32BufferAttribute(shoot, 2));
  g.setIndex(idx);
  return g;
}

/**
 * Close-up Silver Birch branch (LOD 0): genuine 3D forked woody branches + 7 curved hanging weeping whip
 * tendrils carrying ~270 individual 3D diamond/deltoid birch leaves (4-vertex cupped diamonds, 2 tris/leaf,
 * zero alpha-discard, independent wind-flutter phase & autumn leaf hue!).
 */
function birchModelGeometry(seed: number) {
  const rnd = mulberry32(seed);
  const pos: number[] = [], nor: number[] = [], uv: number[] = [], leafInfo: number[] = [], idx: number[] = [];
  const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

  const pushWoodQuad = (
    a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3, n: THREE.Vector3, u0: number, u1: number,
  ) => {
    const k = pos.length / 3;
    const pts = [a, b, c, d];
    const uvs: [number, number][] = [[0, u0], [1, u0], [0, u1], [1, u1]];
    for (let i = 0; i < 4; i++) {
      pos.push(pts[i].x, pts[i].y, pts[i].z);
      nor.push(n.x, n.y, n.z);
      uv.push(uvs[i][0], uvs[i][1]);
      leafInfo.push(0, 0, 0); // part = 0 (wood)
    }
    idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
  };

  /** Single 3D cupped ovate-rounded birch leaf quad (uv.x: -1..1 across, uv.y: 0 base .. 1 tip, shaped round in frag). */
  const pushLeaf = (base: THREE.Vector3, dir: THREE.Vector3, len: number, halfW: number) => {
    const d = dir.clone().normalize();
    let side = v(0, 1, 0).cross(d);
    if (side.lengthSq() < 1e-4) side = v(1, 0, 0).cross(d);
    side.normalize();
    const up = d.clone().cross(side).normalize();
    // slight random roll so neighbouring leaves catch sun & sky from varied 3D facets
    const roll = (rnd() - 0.5) * 1.3;
    const cr = Math.cos(roll), sr = Math.sin(roll);
    const s = side.clone().multiplyScalar(cr).addScaledVector(up, sr);
    const n = up.clone().multiplyScalar(cr).addScaledVector(side, -sr).normalize();

    const p0L = base.clone().addScaledVector(s, -halfW);
    const p0R = base.clone().addScaledVector(s, halfW);
    const tip = base.clone().addScaledVector(d, len).addScaledVector(n, len * 0.06);
    const p1L = tip.clone().addScaledVector(s, -halfW);
    const p1R = tip.clone().addScaledVector(s, halfW);

    const tone = rnd(), phase = rnd();
    const k = pos.length / 3;
    const pts = [p0L, p0R, p1R, p1L];
    const uvs: [number, number][] = [[-1, 0], [1, 0], [1, 1], [-1, 1]];
    for (let i = 0; i < 4; i++) {
      pos.push(pts[i].x, pts[i].y, pts[i].z);
      nor.push(n.x, n.y, n.z);
      uv.push(uvs[i][0], uvs[i][1]);
      leafInfo.push(1, tone, phase); // part = 1 (3D leaf)
    }
    idx.push(k, k + 1, k + 2, k, k + 2, k + 3);
  };

  const addWoodBez = (b: Bez3, segs: number, leafCount: number, leafSize: number) => {
    const r0 = b[3], r1 = b[4], uOff = b[5];
    for (let i = 0; i < segs; i++) {
      const t0 = i / segs, t1 = (i + 1) / segs;
      const a = evalBez(b, t0), bb = evalBez(b, t1);
      const dir = bb.clone().sub(a).normalize();
      const s1 = v(0, 1, 0).cross(dir);
      if (s1.lengthSq() < 1e-4) s1.set(0, 0, 1); else s1.normalize();
      const s2 = dir.clone().cross(s1).normalize();
      const ra = r0 + (r1 - r0) * t0, rb = r0 + (r1 - r0) * t1;
      const u0 = uOff + (1 - uOff) * t0, u1 = uOff + (1 - uOff) * t1;
      for (const s of [s1, s2]) {
        const n = s === s1 ? s2 : s1;
        pushWoodQuad(
          a.clone().addScaledVector(s, -ra), a.clone().addScaledVector(s, ra),
          bb.clone().addScaledVector(s, -rb), bb.clone().addScaledVector(s, rb),
          n, u0, u1,
        );
      }
    }
    for (let i = 0; i < leafCount; i++) {
      const t = 0.22 + (i / Math.max(1, leafCount - 1)) * 0.78;
      const p = evalBez(b, t);
      const pNext = evalBez(b, Math.min(1, t + 0.05));
      const tang = pNext.sub(p).normalize();
      const side = (i % 2 === 0 ? 1 : -1);
      const lDir = tang.clone().multiplyScalar(0.55 + 0.3 * rnd())
        .add(v((rnd() - 0.5) * 0.45, -0.25 + 0.55 * rnd(), side * (0.55 + 0.35 * rnd())))
        .normalize();
      const len = leafSize * (0.78 + 0.44 * rnd());
      pushLeaf(p.clone().addScaledVector(lDir, 0.008), lDir, len, len * 0.42);
    }
  };

  // Primary limb, 4 ascending secondary forks, and 6 tertiary twigs with delicate birch leaves
  addWoodBez(BIRCH_PRIMARY, 6, 14, 0.052);
  for (const fk of BIRCH_FORKS) addWoodBez(fk, 4, 22, 0.048);
  for (const tt of BIRCH_TERTIARY) addWoodBez(tt, 3, 20, 0.046);

  // 7 actual 3D slender hanging weeping whip twigs dotted with delicate fluttering diamond leaves
  for (let i = 0; i < BIRCH_WHIPS.length; i++) {
    const [wx, wy, wz, hang, ox, oz] = BIRCH_WHIPS[i];
    const whipBez: Bez3 = [
      [wx, wy, wz],
      [wx + ox, wy - hang * 0.36, wz + oz],
      [wx + ox * 0.85 + (rnd() - 0.5) * 0.06, wy - hang, wz + oz * 0.85 + (rnd() - 0.5) * 0.06],
      0.0018,
      0.0005,
      0.85,
    ];
    addWoodBez(whipBez, 5, 22, 0.042);
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('leafInfo', new THREE.Float32BufferAttribute(leafInfo, 3));
  g.setIndex(idx);
  return g;
}

/**
 * A spruce bough near you, as it is: a branch along +x (0..1, drooped by the vertex shader as the card is), side
 * shoots out and forward, alternating, short toward the tip, and on the long ones shoots of their own; needles all
 * round every twig (a bottle brush, not a comb), pointing forward. Some shoots gone gold at their outer ends, as in
 * autumn. Built once. Attributes: part (0 wood, 1 needle), t (along a needle, base 0 .. tip 1), gold (0..1).
 */
function boughModel(seed: number) {
  const rnd = mulberry32(seed);
  const pos: number[] = [], nor: number[] = [], part: number[] = [], tt: number[] = [], gold: number[] = [], idx: number[] = [];
  const step = coarse ? 0.018 : 0.012, round = coarse ? 3 : 5;
  const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
  const quad = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3, n: THREE.Vector3, pt: number, t0: number, t1: number, g: number) => {
    const i = pos.length / 3;
    for (const [p, t] of [[a, t0], [b, t0], [c, t1], [d, t1]] as [THREE.Vector3, number][]) {
      pos.push(p.x, p.y, p.z); nor.push(n.x, n.y, n.z); part.push(pt); tt.push(t); gold.push(g);
    }
    idx.push(i, i + 1, i + 2, i + 1, i + 3, i + 2);
  };
  /** a twig from p0 along dir, its wood a subdivided strip (so it bends along the bough's J-curve!) and needles all round it */
  const twig = (p0: THREE.Vector3, dir: THREE.Vector3, len: number, r0: number, g: number) => {
    const side = v(0, 1, 0).cross(dir).normalize(); // across the twig, flat
    const up = dir.clone().cross(side).normalize();
    // the wood: two crossed strips, subdivided along len so the vertex shader's J-curve bends the wood with the needles
    const segs = Math.max(2, Math.ceil(len * 8));
    for (let si = 0; si < segs; si++) {
      const f0 = si / segs, f1 = (si + 1) / segs;
      const a = p0.clone().addScaledVector(dir, len * f0);
      const b = p0.clone().addScaledVector(dir, len * f1);
      const ra = r0 * (1 - 0.7 * f0), rb = r0 * (1 - 0.7 * f1);
      for (const s of [side, up]) {
        quad(
          a.clone().addScaledVector(s, ra), a.clone().addScaledVector(s, -ra),
          b.clone().addScaledVector(s, rb), b.clone().addScaledVector(s, -rb),
          up, 0, 0, 0, 0,
        );
      }
    }
    for (let d = step * 0.5; d < len; d += step * (0.8 + 0.4 * rnd())) {
      const at = p0.clone().addScaledVector(dir, d);
      const outer = d / len;
      const nl = 0.034 * (0.85 + 0.3 * rnd()) * (1 - 0.35 * outer * outer); // shorter at the tip
      const gg = g * THREE.MathUtils.smoothstep(outer, 0.35, 0.9);
      for (let k = 0; k < round; k++) {
        const ph = (k + rnd() * 0.6) / round * Math.PI * 2;
        const radial = side.clone().multiplyScalar(Math.cos(ph)).addScaledVector(up, Math.sin(ph));
        const nd = dir.clone().multiplyScalar(0.65).addScaledVector(radial, 0.76).normalize();
        const w = v(0, 0, 0).crossVectors(nd, dir).normalize().multiplyScalar(0.003);
        const base = at.clone().addScaledVector(radial, r0 * 0.6), tip = base.clone().addScaledVector(nd, nl);
        const n = v(0, 0, 0).crossVectors(w, nd).normalize();
        quad(base.clone().add(w), base.clone().sub(w), tip.clone().addScaledVector(w, 0.25), tip.clone().addScaledVector(w, -0.25), n, 1, 0, 1, gg);
      }
    }
  };
  // the branch, a little crooked
  const dir0 = v(1, 0.02, 0).normalize();
  twig(v(0, 0, 0), dir0, 1.0, 0.012, rnd() < 0.5 ? 0.6 * rnd() : 0);
  // side shoots, alternating, out and forward, shorter toward the tip
  let left = rnd() < 0.5;
  for (let u = 0.07; u < 0.93; u += 0.05 + 0.025 * rnd()) {
    left = !left;
    const len = 0.32 * Math.pow(1 - u, 0.6) + 0.05;
    const dir = v(0.75, -0.08 + 0.1 * rnd(), (left ? -1 : 1) * (0.62 + 0.15 * rnd())).normalize();
    const g = rnd() < 0.45 ? 0.55 + 0.45 * rnd() : 0.15 * rnd();
    const p0 = v(u, 0.02 * u, 0);
    twig(p0, dir, len, 0.006, g);
    // and on the long ones, shoots of their own
    if (len > 0.16) for (let s = 0.3; s < 0.85; s += 0.28) {
      const q0 = p0.clone().addScaledVector(dir, len * s);
      const sd = dir.clone().multiplyScalar(0.8).add(v(0.3, 0, (left ? 1 : -1) * 0.35 * (rnd() < 0.5 ? -1 : 1))).normalize();
      twig(q0, sd, len * 0.35, 0.004, g);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  geo.setAttribute('part', new THREE.Float32BufferAttribute(part, 1));
  geo.setAttribute('nt', new THREE.Float32BufferAttribute(tt, 1));
  geo.setAttribute('gold', new THREE.Float32BufferAttribute(gold, 1));
  geo.setIndex(idx);
  return geo;
}

// 3-tier conifer LOD:
//  - LOD 0 (MODEL): individual 3D bottle-brush needles (< NEAR)
//  - LOD 1 (MID):   3D forked woody limbs + 17 slender V-shoots + lower sub-shoots + cones (NEAR..MID)
//  - LOD 2 (BOUGH): slender upturned J-curve card + forward-raked underside tufts (> MID)
const NEAR = coarse ? 0 : 7.5;
const MID = coarse ? 13.0 : 17.0;
const FADE0 = 1.4;
const FADE1 = 2.6;
const MAX_NEAR = coarse ? 1 : 340;
const CANOPY_SIZE = 96, CANOPY_PX = coarse ? 192 : 384; // metres, pixels: a quarter metre a pixel

export class Foliage {
  readonly root = new THREE.Group();
  readonly boughs: THREE.InstancedMesh;
  readonly midBoughs: THREE.InstancedMesh;
  readonly model: THREE.InstancedMesh;
  readonly leaves: THREE.InstancedMesh;
  readonly birchMid: THREE.InstancedMesh;
  readonly birchModel: THREE.InstancedMesh;
  private bdata: THREE.InstancedBufferAttribute;
  private midData: THREE.InstancedBufferAttribute;
  private mdata: THREE.InstancedBufferAttribute;
  private ldata: THREE.InstancedBufferAttribute;
  private bMidData: THREE.InstancedBufferAttribute;
  private bModelData: THREE.InstancedBufferAttribute;
  private placed: Trunk[] | null = null;
  // every conifer bough & birch branch placed: matrices + data, sorted into LOD 0 / 1 / 2 as you move
  private allM: Float32Array;
  private allD: Float32Array;
  private allN = 0;
  private allLM: Float32Array;
  private allLD: Float32Array;
  private allLN = 0;
  private sortedAt = new THREE.Vector3(Infinity, 0, 0);
  private lastCam = new THREE.Vector3();
  private lodOverride: FoliageLod = -1;
  private uLodForce = { value: -1 };
  private uFadeFar = { value: 0 };
  // the crowns' shade on the floor, seen from above: the crowns are too high to see from a worm's eye, but their
  // shade is what lies on the ground. Every bough card and birch curtain a soft dark spot, moved along the sun by
  // its height (where its shadow falls on the plane y = 0); drawn again when the crowns or the sun move.
  // shaders.ts canopyAt reads it under its fine spots of sun.
  readonly canopyCanvas = document.createElement('canvas');
  readonly canopyMap: THREE.CanvasTexture;
  readonly canopyBox = new THREE.Vector3(0, 0, CANOPY_SIZE); // x, z of its corner, its size in metres
  private canopyAt = new THREE.Vector2(Infinity, Infinity);
  canopyDirty = true;

  private maxBough: number;
  private maxMid: number;
  private maxNear: number;
  private maxLeaf: number;
  private maxBirchMid: number;
  private maxBirchNear: number;

  constructor(
    setup: (m: THREE.ShaderMaterial) => void,
    private light: THREE.Vector3,
    caps?: { bough?: number; mid?: number; leaf?: number; birchMid?: number; birchNear?: number; near?: number; fadeFar?: number },
  ) {
    this.maxBough = caps?.bough ?? MAX_BOUGH;
    this.maxMid = caps?.mid ?? MAX_MID;
    this.maxNear = caps?.near ?? MAX_NEAR;
    this.maxLeaf = caps?.leaf ?? MAX_LEAF;
    this.maxBirchMid = caps?.birchMid ?? MAX_BIRCH_MID;
    this.maxBirchNear = caps?.birchNear ?? MAX_BIRCH_NEAR;
    this.uFadeFar.value = caps?.fadeFar ?? 0;
    this.allM = new Float32Array(this.maxBough * 16);
    this.allD = new Float32Array(this.maxBough * 4);
    this.allLM = new Float32Array(this.maxLeaf * 16);
    this.allLD = new Float32Array(this.maxLeaf * 4);
    this.canopyCanvas.width = this.canopyCanvas.height = CANOPY_PX;
    this.canopyMap = new THREE.CanvasTexture(this.canopyCanvas);
    this.canopyMap.flipY = false;
    this.canopyMap.colorSpace = THREE.NoColorSpace;
    const make = (geo: THREE.BufferGeometry, max: number, kind: string) => {
      const data = new THREE.InstancedBufferAttribute(new Float32Array(max * 4), 4);
      geo.setAttribute('iData', data);
      const mat = new THREE.ShaderMaterial({
        vertexShader,
        fragmentShader,
        side: THREE.DoubleSide,
        uniforms: { uLodForce: this.uLodForce, uFadeFar: this.uFadeFar },
        defines: { [kind]: 1 },
      });
      setup(mat);
      const m = new THREE.InstancedMesh(geo, mat, max);
      m.count = 0;
      m.frustumCulled = false;
      this.root.add(m);
      return [m, data] as const;
    };
    [this.boughs, this.bdata] = make(boughGeometry(), this.maxBough, 'BOUGH');
    [this.midBoughs, this.midData] = make(boughMidGeometry(19), this.maxMid, 'MID');
    [this.model, this.mdata] = make(boughModel(7), this.maxNear, 'MODEL');
    [this.leaves, this.ldata] = make(curtainGeometry(), this.maxLeaf, 'LEAVES');
    [this.birchMid, this.bMidData] = make(birchMidGeometry(23), this.maxBirchMid, 'BIRCH_MID');
    [this.birchModel, this.bModelData] = make(birchModelGeometry(31), this.maxBirchNear, 'BIRCH_MODEL');
  }

  /** Lock all conifer & birch foliage to a specific LOD step (0 = Close, 1 = Mid, 2 = Far) or -1 for distance-based Auto. */
  setLodOverride(lod: FoliageLod) {
    if (this.lodOverride === lod) return;
    this.lodOverride = lod;
    this.uLodForce.value = lod;
    if (this.placed) this.sort(this.lastCam);
  }

  dispose() {
    this.canopyMap.dispose();
    for (const m of [this.boughs, this.midBoughs, this.model, this.leaves, this.birchMid, this.birchModel]) {
      m.geometry.dispose();
      (m.material as THREE.Material).dispose();
      m.dispose();
    }
  }

  /** Sort conifer boughs & birch branches into LOD 0 (3D close), LOD 1 (3D branched mid), and LOD 2 (far cards). */
  private sort(cam: THREE.Vector3) {
    this.sortedAt.copy(cam);
    this.lastCam.copy(cam);
    const sortSet = (
      srcM: Float32Array, srcD: Float32Array, srcN: number,
      farMesh: THREE.InstancedMesh, farData: THREE.InstancedBufferAttribute, maxFar: number,
      midMesh: THREE.InstancedMesh, midData: THREE.InstancedBufferAttribute, maxMid: number,
      nearMesh: THREE.InstancedMesh, nearData: THREE.InstancedBufferAttribute, maxNear: number,
    ) => {
      const FM = farMesh.instanceMatrix.array as Float32Array, FD = farData.array as Float32Array;
      const XM = midMesh.instanceMatrix.array as Float32Array, XD = midData.array as Float32Array;
      const NM = nearMesh.instanceMatrix.array as Float32Array, ND = nearData.array as Float32Array;
      let nf = 0, nx = 0, nn = 0;

      if (this.lodOverride === 2) {
        const count = Math.min(srcN, maxFar);
        FM.set(srcM.subarray(0, count * 16));
        FD.set(srcD.subarray(0, count * 4));
        nf = count;
      } else if (this.lodOverride === 1) {
        const count = Math.min(srcN, maxMid);
        XM.set(srcM.subarray(0, count * 16));
        XD.set(srcD.subarray(0, count * 4));
        nx = count;
      } else if (this.lodOverride === 0) {
        if (srcN <= maxNear) {
          NM.set(srcM.subarray(0, srcN * 16));
          ND.set(srcD.subarray(0, srcN * 4));
          nn = srcN;
        } else {
          const order = Array.from({ length: srcN }, (_, i) => i);
          order.sort((a, b) => {
            const oa = a * 16, ob = b * 16;
            const da = Math.hypot(srcM[oa] * 0.5 + srcM[oa + 12] - cam.x, srcM[oa + 1] * 0.5 + srcM[oa + 13] - cam.y, srcM[oa + 2] * 0.5 + srcM[oa + 14] - cam.z);
            const db = Math.hypot(srcM[ob] * 0.5 + srcM[ob + 12] - cam.x, srcM[ob + 1] * 0.5 + srcM[ob + 13] - cam.y, srcM[ob + 2] * 0.5 + srcM[ob + 14] - cam.z);
            return da - db;
          });
          const count = Math.min(srcN, maxNear);
          for (let k = 0; k < count; k++) {
            const i = order[k], o = i * 16;
            NM.set(srcM.subarray(o, o + 16), nn * 16);
            ND.set(srcD.subarray(i * 4, i * 4 + 4), nn * 4);
            nn++;
          }
        }
      } else {
        const nearLo = NEAR > 0 ? NEAR - FADE0 * 0.5 : -1;
        const nearHi = NEAR > 0 ? NEAR + FADE0 * 0.5 : -1;
        const midLo = MID - FADE1 * 0.5;
        const midHi = MID + FADE1 * 0.5;
        for (let i = 0; i < srcN; i++) {
          const o = i * 16;
          const mx = srcM[o] * 0.5 + srcM[o + 12];
          const my = srcM[o + 1] * 0.5 + srcM[o + 13];
          const mz = srcM[o + 2] * 0.5 + srcM[o + 14];
          const d = Math.hypot(mx - cam.x, my - cam.y, mz - cam.z);
          const wantNear = NEAR > 0 && d < nearHi && nn < maxNear;
          const wantMid = d > nearLo && d < midHi && nx < maxMid;
          const wantFar = d > midLo || (!wantMid && !wantNear);
          if (wantNear) {
            NM.set(srcM.subarray(o, o + 16), nn * 16);
            ND.set(srcD.subarray(i * 4, i * 4 + 4), nn * 4);
            nn++;
          }
          if (wantMid) {
            XM.set(srcM.subarray(o, o + 16), nx * 16);
            XD.set(srcD.subarray(i * 4, i * 4 + 4), nx * 4);
            nx++;
          }
          if (wantFar && nf < maxFar) {
            FM.set(srcM.subarray(o, o + 16), nf * 16);
            FD.set(srcD.subarray(i * 4, i * 4 + 4), nf * 4);
            nf++;
          }
        }
      }

      farMesh.count = nf;
      midMesh.count = nx;
      nearMesh.count = nn;
      farMesh.instanceMatrix.needsUpdate = midMesh.instanceMatrix.needsUpdate = nearMesh.instanceMatrix.needsUpdate = true;
      farData.needsUpdate = midData.needsUpdate = nearData.needsUpdate = true;
    };

    sortSet(this.allM, this.allD, this.allN, this.boughs, this.bdata, this.maxBough, this.midBoughs, this.midData, this.maxMid, this.model, this.mdata, this.maxNear);
    sortSet(this.allLM, this.allLD, this.allLN, this.leaves, this.ldata, this.maxLeaf, this.birchMid, this.bMidData, this.maxBirchMid, this.birchModel, this.bModelData, this.maxBirchNear);
  }

  /** The crowns' shade into the map, around the eye. */
  private drawCanopy(cam: THREE.Vector3) {
    this.canopyDirty = false;
    const S = CANOPY_SIZE, N = CANOPY_PX, k = N / S;
    const x0 = Math.round(cam.x / 4) * 4 - S / 2, z0 = Math.round(cam.z / 4) * 4 - S / 2;
    this.canopyAt.set(cam.x, cam.z);
    this.canopyBox.set(x0, z0, S);
    const L = this.light, sx = L.x / Math.max(L.y, 0.05), sz = L.z / Math.max(L.y, 0.05);
    const ctx = this.canopyCanvas.getContext('2d')!;
    ctx.globalAlpha = 1;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, N, N);
    ctx.fillStyle = '#000';
    const spot = (M: Float32Array, o: number, lx: number, ly: number, size: number, alpha: number) => {
      // the card's middle in the world, and its size from its matrix
      const x = M[o] * lx + M[o + 4] * ly + M[o + 12], y = M[o + 1] * lx + M[o + 5] * ly + M[o + 13], z = M[o + 2] * lx + M[o + 6] * ly + M[o + 14];
      const len = Math.hypot(M[o], M[o + 1], M[o + 2]);
      // (heights squeezed toward the crowns' middle: projected at their own, each tree's boughs from 1 to 28 m
      // up lay along the sun in one streak 25 m long, the floor in stripes; this way a tree is a patch, gaps between)
      const yp = 10 + (y - 10) * 0.3;
      // each spot a little bigger or smaller, thicker or thinner: a crown in clumps
      const j = Math.sin(o * 12.9898 + y * 78.233) * 43758.5453, jr = j - Math.floor(j);
      const px = (x - yp * sx - x0) * k, pz = (z - yp * sz - z0) * k, r = Math.max(0.6, len * size * k * (0.6 + 0.8 * jr));
      if (px < -r || pz < -r || px > N + r || pz > N + r) return;
      ctx.globalAlpha = alpha * (0.5 + jr);
      ctx.beginPath();
      ctx.arc(px, pz, r, 0, Math.PI * 2);
      ctx.fill();
    };
    // (lightly each: thousands overlap, at 0.28 the floor under the wood had gone all one shade)
    // On phones draw every 2nd bough at 2x alpha and skip software Canvas2D blur (GPU mipmaps blur it for free)
    const step = coarse ? 2 : 1;
    for (let i = 0; i < this.allN; i += step) spot(this.allM, i * 16, 0.5, 0, 0.4, 0.11 * step);
    for (let i = 0; i < this.allLN; i += step) spot(this.allLM, i * 16, 0.65, 0.25, 0.48, 0.055 * step); // birch: airy, light lets through
    // soften: a blurred copy over itself (desktop only — software ctx.filter blur stalls iOS Safari)
    ctx.globalAlpha = 1;
    if (!coarse) {
      ctx.filter = 'blur(1.5px)';
      ctx.drawImage(this.canopyCanvas, 0, 0);
      ctx.filter = 'none';
    }
    this.canopyMap.needsUpdate = true;
  }

  /** Hang the crowns on the trunks in range: again only when the trees' set of trunks has changed. */
  update(trunks: Trunk[], cam: THREE.Vector3) {
    this.lastCam.copy(cam);
    if (this.canopyDirty || Math.hypot(cam.x - this.canopyAt.x, cam.z - this.canopyAt.y) > 12) {
      if (trunks === this.placed) this.drawCanopy(cam);
    }
    if (trunks === this.placed) {
      if (this.lodOverride === -1 && cam.distanceTo(this.sortedAt) > (coarse ? 1.5 : 0.4)) this.sort(cam);
      return;
    }
    // On phones the 96m canopy map stays valid for 12m of walking; don't force a full redraw on every 3.6m tree cell
    if (!coarse || !Number.isFinite(this.canopyAt.x)) this.canopyDirty = true;
    this.placed = trunks;
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), s = new THREE.Vector3(), p = new THREE.Vector3();
    let nb = 0, nl = 0;
    // nearest trunks first so if MAX_BOUGH or MAX_LEAF ever fills on far trees, near/mid crowns stay complete
    const ordered = trunks.slice().sort((a, b) => Math.hypot(a.x - cam.x, a.z - cam.z) - Math.hypot(b.x - cam.x, b.z - cam.z));
    for (const t of ordered) {
      const r = mulberry32((Math.imul(Math.round(t.x * 100), 0x7feb352d) ^ Math.imul(Math.round(t.z * 100), 0x846ca68b) ^ 0xf011) >>> 0);
      const foot = trunkFoot(t);
      if (t.spruce) {
        // Norway Spruce (Picea abies): sturdy full-bodied ragged conical crown matching the reference photo —
        // distinct irregular whorls, sweeping J-curve boughs curving up at their spiky outer tips, bushy hanging
        // secondary drapes underneath, and a lush pointed leader spire completely enveloping the trunk tip.
        const top = HEIGHT * t.h - 0.15;
        const low = 1.85 + r() * 1.15;
        const span = Math.max(top - low, 1);
        for (let h = low; h < top && nb < this.maxBough; ) {
          const u = (h - low) / span; // 0 bottom skirt .. 1 spire tip
          const isSpire = u > 0.78;
          // generous whorls with organic vertical breathing room (slightly tighter near top spire so trunk never looks bare!)
          const n = isSpire ? (5 + Math.floor(r() * 2)) : (5 + Math.floor(r() * 3));
          const a0 = r() * Math.PI * 2;
          // natural Nordic woodland Norway spruce spire (fits cleanly within 3.6m tree spacing without swallowing neighbours)
          const skirt = u < 0.07 ? (0.88 + (u / 0.07) * 0.12) : 1.0;
          const cone = Math.pow(Math.max(0, 1 - u), 0.92);
          const reach = (0.26 + 2.65 * cone * skirt) * (0.86 + 0.28 * r()) * (0.76 + t.r);

          for (let k = 0; k < n && nb < this.maxBough; k++) {
            const az = a0 + (k / n) * Math.PI * 2 + (r() - 0.5) * 0.48;
            const hJit = h + (r() - 0.5) * (isSpire ? 0.12 : 0.24);
            const rad = trunkRadius(t, az, Math.max(0.2, hJit)) * 0.78;
            p.set(t.x + Math.cos(az) * rad, foot + hJit, t.z + Math.sin(az) * rad);

            // pitch: sweeping slightly down-out low, horizontal mid, progressively ascending into the spire
            const pitch = u < 0.30
              ? -0.20 - 0.12 * r()
              : u < 0.72
                ? THREE.MathUtils.lerp(-0.12, 0.18, (u - 0.30) / 0.42) + (r() - 0.5) * 0.14
                : THREE.MathUtils.lerp(0.20, 0.68, (u - 0.72) / 0.28) + (r() - 0.5) * 0.14;
            const roll = (r() - 0.5) * 0.16;
            q.setFromEuler(e.set(roll, -az, pitch, 'YXZ'));

            // ragged irregular branch reach (some jut boldly into the sky like the reference photo!)
            const L = reach * (0.76 + 0.48 * r());
            s.set(L, L * (0.92 + 0.22 * r()), L * (0.88 + 0.26 * r()));
            m.compose(p, q, s).toArray(this.allM, nb * 16);

            // J-curve: gentle mid-bough sag + clear upward flick at outer spiky tip
            const droop = u < 0.75 ? (0.18 + 0.16 * (1 - u) + 0.08 * r()) : (0.04 + 0.07 * r());
            const turnUp = u < 0.75 ? (0.26 + 0.16 * (1 - u * 0.45) + 0.10 * r()) : (0.10 + 0.10 * r());
            const dead = Math.max(0, 1 - (h - low) / 1.0) * r() * 0.55;
            // encode crown height band in iData.z (0.01..0.50 = lower/no cones, 0.51..1.00 = upper-mid/cone-bearing!)
            const seedBand = u > 0.34 ? (0.51 + 0.49 * r()) : (0.01 + 0.48 * r());
            this.allD.set([droop, turnUp, seedBand, dead], nb * 4);
            nb++;
          }

          // occasional shorter inter-whorl sub-branch between major tiers for natural organic fullness
          if (r() < 0.72 && nb < this.maxBough) {
            const subN = 1 + (r() < 0.45 ? 1 : 0);
            for (let j = 0; j < subN && nb < this.maxBough; j++) {
              const az = r() * Math.PI * 2;
              const hm = h + (isSpire ? 0.12 : 0.20) + 0.14 * r();
              const rad = trunkRadius(t, az, hm) * 0.78;
              p.set(t.x + Math.cos(az) * rad, foot + hm, t.z + Math.sin(az) * rad);
              q.setFromEuler(e.set((r() - 0.5) * 0.16, -az, -0.08 + 0.28 * u + (r() - 0.5) * 0.14, 'YXZ'));
              const L = reach * (0.54 + 0.26 * r());
              s.set(L, L * 0.92, L * 0.92);
              m.compose(p, q, s).toArray(this.allM, nb * 16);
              const seedBand = u > 0.34 ? (0.51 + 0.49 * r()) : (0.01 + 0.48 * r());
              this.allD.set([0.14 + 0.08 * r(), 0.20 + 0.10 * r(), seedBand, 0], nb * 4);
              nb++;
            }
          }

          h += isSpire ? (0.20 + 0.12 * r()) : (0.38 + 0.24 * r());
        }

        // lush pointed apical leader spire wrapping completely over & above the trunk top (no bare blunt pole!)
        for (let k = 0; k < 7 && nb < this.maxBough; k++) {
          const az = (k / 7) * Math.PI * 2 + r() * 0.45;
          const frac = k / 6;
          const ht = top - 0.65 + frac * 0.75;
          p.set(t.x, foot + ht, t.z);
          q.setFromEuler(e.set((r() - 0.5) * 0.12, -az, 0.72 + 0.62 * frac, 'YXZ'));
          const L = (1.15 - 0.42 * frac) * (0.9 + 0.2 * r());
          s.set(L, L * 0.95, L * 0.95);
          m.compose(p, q, s).toArray(this.allM, nb * 16);
          this.allD.set([0.03, 0.08, 0.55 + 0.45 * r(), 0], nb * 4);
          nb++;
        }
        // vertical terminal leader shoot right at the crown peak
        if (nb < this.maxBough) {
          p.set(t.x, foot + top - 0.15, t.z);
          q.setFromEuler(e.set(0, r() * Math.PI * 2, Math.PI * 0.48, 'YXZ'));
          s.set(1.05, 0.95, 0.95);
          m.compose(p, q, s).toArray(this.allM, nb * 16);
          this.allD.set([0.0, 0.0, 0.25, 0], nb * 4);
          nb++;
        }
      } else if (!t.birch) {
        // a pine, after the reference: branches from eight to twelve metres up, but few and open, two or three a
        // whorl a metre or more apart, turned up toward the light; the lowest grey and bare, the needles thicker
        // toward the top (dense whorls to the ground made it a spruce)
        const low = 8 + r() * 4;
        for (let h = low; h < CROWN_TOP && nb < this.maxBough; h += 0.9 + 0.8 * r()) {
          const n = 2 + Math.floor(r() * 2), a0 = r() * Math.PI * 2;
          const u = (h - low) / (CROWN_TOP - low);
          const reach = (0.6 + 2.4 * Math.pow(Math.sin(Math.PI * Math.min(1, 0.2 + u * 0.9)), 0.7)) * (0.8 + 0.4 * r()) * (0.6 + t.r);
          for (let k = 0; k < n && nb < this.maxBough; k++) {
            const az = a0 + (k / n) * Math.PI * 2 + (r() - 0.5) * 1.0;
            const rad = trunkRadius(t, az, h) * 0.9;
            p.set(t.x + Math.cos(az) * rad, foot + h, t.z + Math.sin(az) * rad);
            // out along az, tipped up: a pine's branches climb
            q.setFromEuler(e.set(0, -az, 0.15 + 0.3 * r(), 'YXZ'));
            const L = reach * (0.75 + 0.5 * r());
            s.set(L, L, L * (0.8 + 0.3 * r()));
            m.compose(p, q, s).toArray(this.allM, nb * 16);
            // negative iData.z flags Scots Pine (no spruce hanging curtains or hanging spruce cones)
            this.allD.set([0.1 + 0.2 * r(), 0.3 * r(), -(0.01 + 0.99 * r()), Math.max(0, 1 - u * 3) * (0.5 + 0.5 * r())], nb * 4);
            nb++;
          }
        }
      } else {
        // Silver Birch (Betula pendula): graceful open ascending white-to-dark forked limbs sweeping steeply
        // upward & outward into a broad, billowy-airy oval crown, with delicate weeping whip tendrils draping
        // off the outer arched tips and an airy feathery top dome completely enveloping the trunk peak.
        const top = HEIGHT * t.h - 0.30;
        const low = 3.1 + r() * 1.1;
        const span = Math.max(top - low, 1);
        for (let h = low; h < top && nl < this.maxLeaf; ) {
          const u = (h - low) / span; // 0 lower crown .. 1 top dome
          const high = u > 0.68;
          const branches = high ? 2 : (2 + (r() < 0.45 ? 1 : 0));
          const a0 = r() * Math.PI * 2;
          // broad airy oval fountain (widest across mid-crown 0.25..0.72, tapering gently to a feathery rounded dome)
          const oval = Math.sin(Math.PI * Math.min(1, 0.14 + u * 0.82));
          const reach = (0.95 + 2.05 * Math.pow(oval, 0.62)) * (0.82 + 0.36 * r());
          for (let k = 0; k < branches && nl < this.maxLeaf; k++) {
            const az = a0 + (k / branches) * Math.PI * 2 + (r() - 0.5) * 0.82;
            const hJit = h + (r() - 0.5) * 0.35;
            const rad = trunkRadius(t, az, Math.max(0.5, hJit)) * 0.78;
            p.set(t.x + Math.cos(az) * rad, foot + hJit, t.z + Math.sin(az) * rad);
            // steeply ascending limbs matching real Betula pendula (steeper higher up into the fountain crown)
            const lift = THREE.MathUtils.lerp(0.10, 0.62, Math.pow(u, 0.85)) + (r() - 0.5) * 0.18;
            q.setFromEuler(e.set((r() - 0.5) * 0.16, -az, lift, 'YXZ'));
            const L = reach * (0.82 + 0.38 * r());
            s.set(L, L * (0.95 + 0.25 * r()), L * (0.92 + 0.28 * r()));
            m.compose(p, q, s).toArray(this.allLM, nl * 16);
            this.allLD.set([r(), r(), r(), r()], nl * 4);
            nl++;
          }
          h += high ? (0.75 + 0.48 * r()) : (0.58 + 0.46 * r());
        }
        // feathery ascending crown-top dome: 6 forked shoots enveloping the white trunk peak
        for (let k = 0; k < 6 && nl < this.maxLeaf; k++) {
          const az = (k / 6) * Math.PI * 2 + r() * 0.5;
          const frac = k / 5;
          const ht = top - 1.15 + frac * 1.10;
          p.set(t.x, foot + ht, t.z);
          q.setFromEuler(e.set((r() - 0.5) * 0.14, -az, 0.58 + 0.46 * frac, 'YXZ'));
          const L = (1.65 - 0.42 * frac) * (0.88 + 0.26 * r());
          s.set(L, L * 1.05, L * 1.05);
          m.compose(p, q, s).toArray(this.allLM, nl * 16);
          this.allLD.set([r(), r(), r(), r()], nl * 4);
          nl++;
        }
      }
    }
    this.allN = nb;
    this.allLN = nl;
    this.sort(cam);
  }

  /** Not in the shadow map: the floor's light comes in canopy spots already. */
  forShadow(on: boolean) { this.root.visible = !on; }
}

const vertexShader = /* glsl */ `
attribute vec4 iData;
uniform float uTime;
uniform float uLodForce;
#ifdef MODEL
attribute float part;
attribute float nt;
attribute float gold;
varying vec3 vModel; // part, along a needle, gold
#elif defined(MID)
attribute float part;
attribute vec2 shoot;
varying float vPart;
varying vec2 vShoot;
#elif defined(BOUGH)
attribute float part;
varying float vPart;
#elif defined(BIRCH_MODEL)
attribute vec3 leafInfo; // (part: 0 wood / 1 leaf, leafTone 0..1, flutterPhase 0..1)
varying vec3 vLeafInfo;
#elif defined(BIRCH_MID)
attribute float part;
attribute vec2 shoot; // (spraySeed, isWhip)
varying float vPart;
varying vec2 vShoot;
#elif defined(LEAVES)
attribute float part;
varying float vPart;
#endif
varying vec2 vFade; // (fade0: Close->Mid, fade1: Mid->Far)
varying vec2 vUv;
varying vec3 vWorldPos;
varying vec3 vNormal;
varying vec4 vData;
void main() {
  vec3 p = position;
  vec3 midPt = (modelMatrix * instanceMatrix * vec4(0.5, 0.0, 0.0, 1.0)).xyz;
  float dist = distance(cameraPosition, midPt);
  float fade0 = ${NEAR > 0 ? `clamp((dist - (${NEAR.toFixed(1)} - ${(FADE0 * 0.5).toFixed(2)})) / ${FADE0.toFixed(2)}, 0.0, 1.0)` : '1.0'};
  float fade1 = clamp((dist - (${MID.toFixed(1)} - ${(FADE1 * 0.5).toFixed(2)})) / ${FADE1.toFixed(2)}, 0.0, 1.0);
  vFade = vec2(fade0, fade1);

  float isSpruce = step(0.0, iData.z);
  float seedVal = abs(iData.z);

  #if defined(BOUGH) || defined(MID) || defined(MODEL)
  // Sweeping J-curve out from the trunk: gentle sag through the middle, turning cleanly UPWARD at the tip!
  float u = clamp(p.x, 0.0, 1.0);
  float curveY = -iData.x * u * u + iData.y * u * u * u * u;
  float sway = sin(uTime * 0.8 + seedVal * 30.0) * 0.015 * u * u;
  #ifdef MODEL
  p.y += curveY + sway;
  vUv = vec2(u, p.z);
  vModel = vec3(part, nt, gold);
  #elif defined(MID)
  vPart = part;
  vShoot = shoot;
  if (part > 1.5 && part < 2.5) {
    // Pendulous hanging spruce drapes: collapse cleanly on Scots Pine; subtle pendulum flutter on Norway Spruce
    if (isSpruce < 0.5) {
      p = vec3(0.0);
    } else {
      p.y += curveY + sway;
      p.z += sin(uTime * 1.15 + seedVal * 40.0 + shoot.x * 12.0) * 0.016 * uv.x * uv.x;
    }
  } else if (part > 2.5) {
    // Hanging Norway spruce cones: only on healthy upper & upper-mid spruce boughs (iData.z > 0.50)
    float hasCone = step(0.50, iData.z) * step(iData.w, 0.16) * step(fract(seedVal * 17.3 + shoot.x * 3.1), 0.52);
    if (hasCone < 0.5) {
      p = vec3(0.0);
    } else {
      p.y += curveY + sway;
    }
  } else {
    p.y += curveY + sway;
  }
  vUv = uv;
  #else
  vPart = part;
  if (part > 0.5) {
    // On Scots Pine keep underside curtain shallow; full hanging drapes on Norway Spruce
    p.y *= mix(0.28, 1.0, isSpruce);
    p.y += curveY + sway;
    p.z += sin(uTime * 1.1 + seedVal * 35.0 + uv.x * 6.0) * 0.014 * uv.y * uv.y * isSpruce;
    vUv = uv; // (u along bough 0..1, v drop 0..1)
  } else {
    p.y += curveY + sway;
    vUv = vec2(uv.x, uv.y - 0.5); // (u 0..1, across -0.5..0.5)
  }
  #endif
  #else
  // Silver Birch branch anchored at trunk (x = 0): gentle breeze sway increasing toward outer tips & hanging whips
  float tip = clamp(p.x, 0.0, 1.15);
  float hang = max(0.0, 0.42 - p.y);
  float bSway = sin(uTime * 1.05 + iData.z * 40.0 + p.x * 2.0) * (0.022 * tip * tip + 0.032 * hang * hang);
  p.z += bSway;
  p.y += bSway * 0.30;
  #ifdef BIRCH_MODEL
  vLeafInfo = leafInfo;
  if (leafInfo.x > 0.5) {
    // subtle individual birch leaf flutter in the breeze
    float flutter = sin(uTime * 3.4 + leafInfo.z * 28.0 + iData.z * 20.0) * 0.012 * uv.y;
    p += normal * flutter;
  }
  #elif defined(BIRCH_MID)
  vPart = part;
  vShoot = shoot;
  #else
  vPart = part;
  #endif
  vUv = uv;
  #endif
  vec4 wp = modelMatrix * instanceMatrix * vec4(p, 1.0);
  vWorldPos = wp.xyz;
  vNormal = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
  vData = iData;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const fragmentShader = /* glsl */ `
precision highp float;
uniform vec3 uLightDir;
uniform float uLodForce;
uniform float uFadeFar;
${mossLighting}
varying vec2 vUv;
varying vec3 vWorldPos;
varying vec3 vNormal;
varying vec4 vData;
varying vec2 vFade;
#ifdef MODEL
varying vec3 vModel;
#elif defined(MID)
varying float vPart;
varying vec2 vShoot;
#elif defined(BOUGH)
varying float vPart;
#elif defined(BIRCH_MODEL)
varying vec3 vLeafInfo;
#elif defined(BIRCH_MID)
varying float vPart;
varying vec2 vShoot;
#elif defined(LEAVES)
varying float vPart;
#endif
float h21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float n21(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), f.x), f.y);
}
void main() {
  vec3 col;
  float thin;
  float isSpruce = step(0.0, vData.z);
  float seed = abs(vData.z) * 50.0;
  vec2 dq = fract(gl_FragCoord.xy * vec2(0.1031, 0.1030));
  dq += dot(dq, dq.yx + 33.33);
  float dh = fract((dq.x + dq.y) * dq.x);
  // In the real forest, smoothly dissolve outer crowns into the distant trunk-only silhouette ring (zero pop!)
  if (uFadeFar > 0.5 && uLodForce < -0.5) {
    float farOut = smoothstep(uFadeFar - 5.5, uFadeFar - 0.5, distance(cameraPosition, vWorldPos));
    if (dh < farOut) discard;
  }
  bool autoLod = uLodForce < -0.5;
  #if defined(BOUGH) || defined(MID) || defined(MODEL)
  vec3 Ntuft = normalize(vNormal);
  #endif
  #ifdef MODEL
  if (autoLod && dh < vFade.x) discard;
  // cohesive deep Scandinavian spruce green matching Far & Mid LODs, with crisp backlit needle tip highlights
  col = mix(vec3(0.018, 0.042, 0.018), vec3(0.068, 0.125, 0.040), vModel.y * 0.8 + 0.2 * h21(vec2(vUv.x * 300.0, seed)));
  col = mix(col, mix(vec3(0.32, 0.24, 0.055), vec3(0.46, 0.34, 0.085), vModel.y), vModel.z * 0.45);
  col = mix(col, vec3(0.095, 0.062, 0.038), step(vModel.x, 0.5));
  col = mix(col, vec3(0.08, 0.072, 0.064), vData.w * 0.85);
  thin = 0.52 * step(0.5, vModel.x) * (1.0 - vData.w);
  #elif defined(MID)
  if (autoLod && (dh >= vFade.x || dh < vFade.y)) discard;
  if (vPart < 0.5) {
    // Part 0: crooked woody primary & secondary spruce limbs
    float bark = n21(vec2(vUv.x * 16.0, vUv.y * 6.0 + seed));
    col = mix(vec3(0.068, 0.045, 0.028), vec3(0.115, 0.076, 0.048), bark);
    col = mix(col, vec3(0.085, 0.078, 0.070), vData.w * 0.75);
    thin = 0.0;
  } else if (vPart > 2.5) {
    // Part 3: subtle muted woody-brown hanging Norway spruce cones with overlapping diamond scales
    float u = vUv.x, a = vUv.y;
    float sc = sin(u * 38.0 + a * 18.0) * sin(u * 38.0 - a * 18.0);
    float scaleShade = 0.72 + 0.36 * smoothstep(-0.3, 0.6, sc);
    col = mix(vec3(0.095, 0.058, 0.030), vec3(0.185, 0.115, 0.058), scaleShade * (0.75 + 0.25 * u));
    thin = 0.0;
  } else {
    // Part 1 (3D forked sub-shoots) & Part 2 (pendulous hanging Norway spruce drapes)
    float u = vUv.x, a = vUv.y, aa = abs(a);
    float sSeed = seed + vShoot.x * 37.7;
    float isDrape = step(1.5, vPart);
    float px = length(fwidth(vUv));
    float detail = 1.0 - smoothstep(0.015, 0.09, px);

    // slender tapered spiky bottle-brush envelope along each individual twig shoot (pointed tip at u -> 1!)
    float asym = 0.76 + 0.44 * n21(vec2(u * 7.0, sSeed + (a >= 0.0 ? 5.1 : 17.9)));
    float taper = pow(clamp(1.0 - u * 0.92, 0.0, 1.0), 0.52) * smoothstep(0.0, 0.08, u);
    float env = 0.47 * (0.16 + 0.84 * taper) * asym;
    float e = aa / max(env, 1e-3);
    if (e > 1.05 || u > 0.99) discard;

    // fine central twig + dense high-frequency bottle-brush spruce needles bristling off both sides
    float sideSign = a >= 0.0 ? 1.0 : -1.0;
    float twigW = mix(0.042, 0.010, u);
    float isWood = 1.0 - smoothstep(twigW * 0.4, twigW + px, aa);
    // crisp high-frequency forward-sweeping conifer needle bristles (reads as feathery needles, never a solid paper blade!)
    vec2 np = vec2((u - aa * 0.58) * 72.0, a * 96.0 + u * 24.0 * sideSign);
    float bristles = n21(np + sSeed) * 0.54 + n21(np * 2.35 + sSeed * 1.9) * 0.46;
    float needles = mix(0.50, bristles, detail);
    // deep feathery sub-tuft breaks along the shoot so sky filters between needle clusters
    float subGap = 0.48 + 0.65 * n21(vec2((u - aa * 0.45) * 18.0, a * 8.0 + sSeed));
    float core = (1.0 - smoothstep(0.04, 0.68, e)) * 0.44;
    float cut = core + subGap * 0.36 + (needles - 0.5) * 0.72 - mix(0.46, 0.80, smoothstep(0.06, 0.88, e));
    if (cut < 0.0 && isWood < 0.5) discard;

    // deep rich cool-emerald Norway spruce foliage: dark shadowed core near trunk, fresh olive-spruce tips
    float outerLit = clamp(vShoot.y * 0.46 + u * 0.34 + needles * 0.30 - isDrape * 0.16, 0.0, 1.0);
    vec3 deepSpruce = vec3(0.013, 0.032, 0.015);
    vec3 freshTip = vec3(0.052, 0.102, 0.032);
    vec3 needleCol = mix(deepSpruce, freshTip, outerLit);
    // subtle warm golden needle tips on a few outer shoots
    float autumn = smoothstep(0.80, 0.97, vShoot.x) * smoothstep(0.42, 0.95, u) * 0.18;
    needleCol = mix(needleCol, vec3(0.28, 0.20, 0.05), autumn);
    vec3 woodCol = vec3(0.085, 0.056, 0.034);
    col = mix(needleCol, woodCol, isWood * (1.0 - smoothstep(0.03, 0.16, cut)));
    col = mix(col, vec3(0.08, 0.072, 0.064), vData.w * 0.85);
    thin = (1.0 - isWood) * (1.0 - vData.w) * (0.18 + 0.42 * smoothstep(0.25, 0.95, e)) * (0.7 + 0.3 * u);

    float nx = (n21(np * 0.7 + sSeed + 1.3) - 0.5) * 0.65 * detail;
    float nz = (n21(np * 0.7 + sSeed + 6.7) - 0.5) * 0.65 * detail;
    Ntuft = normalize(vNormal + vec3(nx, 0.25 * sideSign * (needles - 0.5), nz));
  }
  #elif defined(BOUGH)
  if (autoLod && dh >= vFade.y) discard;
  if (vPart > 0.5) {
    // Far LOD 2 underside conifer foliage skirt: forward-sweeping feathery side-tufts tucked beneath the limb
    // (sweeping outward along +u, never vertical downward-pointing spikes)
    float u = vUv.x, v = vUv.y; // u along bough 0..1, v inner spine 0 -> outer underside edge 1
    float px = length(fwidth(vUv));
    float detail = 1.0 - smoothstep(0.012, 0.075, px);
    if (u < 0.06 || u > 0.94 || v > 0.94) discard;

    // forward-raked side-shoot ribs along u (matching the upper bough's outward sweep!)
    float uAng = u - v * 0.36;
    float shootWave = 0.5 + 0.5 * sin(uAng * 38.0 + n21(vec2(uAng * 9.0, v * 5.0 + seed)) * 2.2);
    float envV = (0.48 + 0.48 * pow(shootWave, 0.8)) * sin(3.14159 * clamp(u, 0.0, 1.0)) * (0.78 + 0.38 * n21(vec2(u * 7.0, seed + 5.3)));
    float vn = v / max(envV, 0.05);
    if (vn > 1.04) discard;

    // fine forward-sweeping conifer needles along the underside tufts
    vec2 np = vec2((u - v * 0.42) * 56.0, v * 48.0);
    float bristles = n21(np + seed) * 0.55 + n21(np * 2.2 + seed * 2.1) * 0.45;
    float needles = mix(0.5, bristles, detail);
    float cut = (1.0 - smoothstep(0.12, 0.98, vn)) * 0.62 + shootWave * 0.28 + (needles - 0.5) * 0.56 - 0.48;
    if (cut < 0.0) discard;

    vec3 deepSpruce = vec3(0.012, 0.030, 0.014);
    vec3 freshTip = vec3(0.048, 0.094, 0.030);
    col = mix(deepSpruce, freshTip, clamp(0.18 + needles * 0.40 + u * 0.24 - vn * 0.14, 0.0, 1.0));
    col = mix(col, vec3(0.08, 0.072, 0.064), vData.w * 0.85);
    thin = (1.0 - vData.w) * (0.14 + 0.32 * smoothstep(0.2, 0.9, vn));
    Ntuft = normalize(vNormal + vec3((needles - 0.5) * 0.45 * detail, -0.10, (n21(np + 7.1) - 0.5) * 0.45 * detail));
  } else {
    // Far LOD 2 upper bough spray: slender tapering spiky silhouette with DEEP V-notched cutouts between
    // alternating side-shoots so sky shines right between sub-branches (never a broad solid banana-leaf paddle!)
    float u = vUv.x, a = vUv.y, aa = abs(a);
    float px = length(fwidth(vUv));
    float detail = 1.0 - smoothstep(0.008, 0.055, px);

    vec2 asymUv = vec2(u, a);
    float sideSign = a >= 0.0 ? 1.0 : -1.0;
    float sideBlend = smoothstep(-0.04, 0.04, a);

    // alternating angled side-shoots (~44 deg forward) that carve deep V-bays into the outer silhouette
    float uAng = u - aa * 0.74 + (a >= 0.0 ? 0.0 : 0.068);
    vec2 warp = (vec2(n21(asymUv * 8.5 + seed), n21(asymUv * 8.5 + seed + 17.3)) - 0.5) * 0.075;
    vec2 sp = vec2(uAng, a) + warp;
    float shootWave = 0.5 + 0.5 * sin(sp.x * 40.0 + n21(sp * 9.0 + seed) * 2.2);
    // deep bay indentations between shoots break the outer outline into spiky separated fingers!
    float bayIndent = mix(0.48, 1.08, pow(shootWave, 0.82));

    float envL = 0.70 + 0.38 * n21(vec2(u * 5.2, seed + 19.3)) + 0.18 * n21(vec2(u * 13.0, seed + 41.7));
    float envR = 0.70 + 0.38 * n21(vec2(u * 5.2, seed + 3.1))  + 0.18 * n21(vec2(u * 13.0, seed + 8.9));
    // sharp conical taper to a slender spiky upturned tip at u -> 1 (no broad blunt banana end!)
    float tipTaper = pow(clamp(1.0 - u * 0.92, 0.0, 1.0), 0.68) * smoothstep(0.0, 0.08, u);
    float env = (0.075 + 0.42 * tipTaper) * mix(envL, envR, sideBlend) * bayIndent;
    float e = aa / max(env, 1e-3);
    if (e > 1.06 || u > 0.995) discard;

    // crooked woody central stem peeking through between needle shoots
    float spineOff = (n21(vec2(u * 4.8, seed + 2.0)) - 0.5) * 0.05;
    float stemW = mix(0.024, 0.005, u);
    float isWood = 1.0 - smoothstep(stemW * 0.4, stemW + px, abs(a - spineOff));

    // discrete broken shoot ribs with genuine negative-space sky gaps between sub-branches!
    float shootMask = mix(0.22, 1.0, pow(shootWave, 0.92)) * (0.60 + 0.52 * n21(sp * vec2(15.0, 10.0) + seed * 1.7));
    vec2 np = vec2((u - aa * 0.48) * 56.0, a * 92.0 + u * 22.0 * sideSign);
    float bristles = n21(np + seed * 1.3) * 0.54 + n21(np * 2.25 + seed * 3.1) * 0.46;
    float fineNeedles = mix(0.5, bristles, detail);

    // tighter spine core + deeper shoot gaps = airy, ragged, feathery spruce branch
    float core = (1.0 - smoothstep(0.06, 0.80, e)) * 0.45;
    float density = core + shootMask * 0.55 + (fineNeedles - 0.5) * 0.58;
    float thresh = mix(0.46, 0.74, smoothstep(0.06, 0.86, e));
    float cut = density - thresh;
    if (cut < 0.0 && isWood < 0.5) discard;

    float tuftLight = fineNeedles * 0.44 + smoothstep(0.0, 0.28, cut) * 0.18 + u * 0.24 + smoothstep(0.35, 0.95, e) * 0.18;
    vec3 deepPine = vec3(0.013, 0.032, 0.015);
    vec3 freshTip = vec3(0.050, 0.098, 0.031);
    vec3 needleCol = mix(deepPine, freshTip, clamp(tuftLight, 0.0, 1.0));
    float autumn = smoothstep(0.78, 0.96, n21(sp * 10.0 + seed + 7.1)) * smoothstep(0.48, 0.95, e) * 0.16;
    needleCol = mix(needleCol, vec3(0.28, 0.20, 0.05), autumn);
    vec3 woodCol = vec3(0.082, 0.054, 0.034);
    col = mix(needleCol, woodCol, isWood * (1.0 - smoothstep(0.04, 0.18, cut)));
    col = mix(col, vec3(0.08, 0.072, 0.064), vData.w * 0.85);
    thin = (1.0 - isWood) * (1.0 - vData.w) * (0.14 + 0.42 * (1.0 - smoothstep(0.0, 0.22, cut))) * (0.3 + 0.7 * smoothstep(0.25, 0.92, e));
    float nx = (n21(sp * 26.0 + seed + 1.1) - 0.5) * 0.65 * detail;
    float nz = (n21(sp * 26.0 + seed + 5.7) - 0.5) * 0.65 * detail;
    Ntuft = normalize(vNormal + vec3(nx, 0.25 * sideSign * (fineNeedles - 0.5), nz));
  }
  #elif defined(BIRCH_MODEL)
  if (autoLod && dh < vFade.x) discard;
  if (vLeafInfo.x < 0.5) {
    // Silver Birch limb: white papery bark near trunk join with dark lenticel streaks -> dark purplish-brown twigs
    float whiteMask = 1.0 - smoothstep(0.18, 0.42, vUv.y);
    float lenticel = smoothstep(0.68, 0.80, n21(vec2(vUv.x * 4.0, vUv.y * 42.0 + seed)));
    vec3 whiteBark = mix(vec3(0.56, 0.53, 0.47), vec3(0.08, 0.065, 0.055), lenticel * 0.72);
    vec3 darkTwig = vec3(0.068, 0.048, 0.038);
    col = mix(darkTwig, whiteBark, whiteMask);
    thin = 0.0;
  } else {
    // Individual 3D rounded-ovate birch leaf: plump curved cheeks, fine birch margin serration & dainty tip
    float v = vUv.y;
    float rounded = sin(3.14159 * pow(clamp(v, 0.0, 1.0), 0.72));
    float heartBase = smoothstep(0.0, 0.22, v);
    float serrate = 1.0 - 0.065 * pow(0.5 + 0.5 * sin(v * 34.0), 2.0) * smoothstep(0.16, 0.36, v) * (1.0 - smoothstep(0.84, 0.98, v));
    float hw = rounded * (0.30 + 0.70 * heartBase) * serrate;
    if (abs(vUv.x) > hw) discard;

    float leafTone = vLeafInfo.y;
    vec3 olive = vec3(0.14, 0.21, 0.042);
    vec3 gold = vec3(0.46, 0.30, 0.042);
    vec3 amber = vec3(0.32, 0.13, 0.028);
    col = mix(olive, gold, smoothstep(0.10, 0.72, leafTone * 0.72 + vData.x * 0.42));
    col = mix(col, amber, step(0.80, leafTone) * 0.68);
    // subtle central midrib & delicate lateral birch leaf veins
    float rib = 1.0 - smoothstep(0.0, 0.06, abs(vUv.x));
    float veins = 0.5 + 0.5 * sin((v - abs(vUv.x) * 0.45) * 32.0);
    col *= 0.84 + 0.20 * v + 0.09 * rib + 0.05 * veins;
    thin = 0.88;
  }
  #else
  // Silver Birch Far (LEAVES, LOD 2) & Mid (BIRCH_MID, LOD 1)
  #ifdef BIRCH_MID
  if (autoLod && (dh >= vFade.x || dh < vFade.y)) discard;
  float bSeed = seed + vShoot.x * 37.3;
  float isWhip = vShoot.y;
  #else
  if (autoLod && dh >= vFade.y) discard;
  float bSeed = seed;
  float isWhip = step(1.5, vPart);
  #endif
  if (vPart < 0.5) {
    // Silver Birch limb: white papery bark near trunk join with dark lenticel streaks -> dark purplish-brown twigs
    float whiteMask = 1.0 - smoothstep(0.18, 0.42, vUv.y);
    float lenticel = smoothstep(0.68, 0.80, n21(vec2(vUv.x * 4.0, vUv.y * 42.0 + seed)));
    vec3 whiteBark = mix(vec3(0.56, 0.53, 0.47), vec3(0.08, 0.065, 0.055), lenticel * 0.72);
    vec3 darkTwig = vec3(0.068, 0.048, 0.038);
    col = mix(darkTwig, whiteBark, whiteMask);
    thin = 0.0;
  } else {
    float x = vUv.x, d = vUv.y; // x: -0.5..0.5 across, d: 0 top (twig) .. 1 outer/hanging tip
    float px = length(fwidth(vUv));
    // soft organic cluster envelope (slender tapered curtain on weeping whips, airy spray fan on upper twigs)
    float envBase = mix(0.46, 0.40, isWhip);
    float env = envBase * pow(sin(3.14159 * clamp(d * 0.96 + 0.02, 0.0, 1.0)), mix(0.55, 0.42, isWhip))
              * (0.76 + 0.34 * n21(vec2(d * 4.5, bSeed)));
    if (abs(x) > env || d < 0.02 || d > 0.97) discard;

    // hair-thin gently swaying weeping twigs (fewer & sleeker on narrow whip curtains!)
    float twigs = mix(2.4, 1.5, isWhip);
    float curve = 0.07 * sin(d * 3.0 + bSeed) + 0.035 * sin(d * 7.2 + bSeed * 1.7);
    float tx = (x + 0.5) * twigs + curve;
    float ti = floor(tx), tf = fract(tx) - 0.5;
    float twigW = mix(0.013, 0.0045, d);
    float twig = (1.0 - smoothstep(twigW * 0.5, twigW + px * 1.4, abs(tf))) * step(d, 0.94);

    // small crisp diamond/deltoid birch leaves (aspect-corrected so leaves are never stretched into horizontal bars!)
    float hitLeaf = 0.0;
    float leafTone = 0.5;
    float leafAspect = mix(2.35, 1.95, isWhip);
    for (int lay = 0; lay < 2; lay++) {
      float fl = float(lay);
      float rowFreq = mix(10.0, 13.0, isWhip) + fl * 3.5;
      float row = d * rowFreq + h21(vec2(ti + fl * 5.0, bSeed)) * 3.0;
      float ri = floor(row), rf = fract(row) - 0.5;
      float side = mod(ri + fl, 2.0) < 1.0 ? -1.0 : 1.0;
      float k = h21(vec2(ti * 7.0 + ri + fl * 19.0, bSeed));
      float k2 = h21(vec2(ri + fl * 11.0, ti * 3.0 + bSeed));
      if (k < mix(0.24, 0.28, isWhip)) continue; // lacy open birch airiness so sky shines through!
      vec2 lp = vec2((tf - side * (0.10 + 0.06 * k2)) * leafAspect, rf - (k - 0.5) * 0.30);
      float ang = side * (0.55 + 0.35 * k2) + (k - 0.5) * 0.55;
      lp = mat2(cos(ang), -sin(ang), sin(ang), cos(ang)) * lp;
      float sz = (0.32 + 0.16 * k) * mix(1.0, 0.88, isWhip);
      float uL = lp.y / sz;
      float wL = (1.0 - smoothstep(-0.30, 1.0, uL)) * smoothstep(-0.95, -0.30, uL) * 0.68;
      float inside = step(abs(lp.x / sz), wL) * step(-0.95, uL) * step(uL, 1.0);
      if (inside > 0.5) {
        hitLeaf = 1.0;
        leafTone = h21(vec2(ri + fl * 13.0, ti * 5.0 + bSeed));
      }
    }
    if (hitLeaf < 0.5 && twig < 0.5) discard;
    vec3 olive = vec3(0.14, 0.21, 0.042);
    vec3 gold = vec3(0.46, 0.30, 0.042);
    vec3 amber = vec3(0.32, 0.13, 0.028);
    col = mix(olive, gold, smoothstep(0.10, 0.72, leafTone * 0.72 + vData.x * 0.42));
    col = mix(col, amber, step(0.80, leafTone) * 0.68);
    col *= 0.84 + 0.26 * n21(vUv * 24.0 + bSeed);
    col = mix(col, vec3(0.070, 0.050, 0.038), twig * (1.0 - hitLeaf * 0.7));
    thin = hitLeaf * 0.88;
  }
  #endif
  #if defined(BOUGH) || defined(MID)
  vec3 N = Ntuft;
  #else
  vec3 N = normalize(vNormal);
  #endif
  vec3 V = normalize(cameraPosition - vWorldPos);
  if (dot(N, V) < 0.0) N = -N;
  vec3 L = normalize(uLightDir);
  // up there the canopy's own spots light it (no shadow map reaches that high)
  float lit = canopyAt(vWorldPos);
  float diff = max(dot(N, L), 0.0) * 0.6 + 0.4;
  // the sun through it from behind: thin leaves and the needles' edges glow
  float thru = pow(max(dot(-V, L), 0.0), 3.0) * thin;
  vec3 c = col * (0.35 * skyTint(N, 1.0) + 1.1 * diff * lit)
         + col * vec3(1.7, 1.35, 0.6) * thru * (0.35 + 0.65 * lit) * 2.2;
  c += rimLight(N, V) * col * 1.2;
  gl_FragColor = vec4(tonemap(grade(c)), 1.0);
  #include <colorspace_fragment>
}
`;
