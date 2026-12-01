// Ancient open-grown oaks in the clearings (Quercus robur / rubra): procedural 3-tier LOD generator & shader.
//  - Shared gnarled skeleton: massive buttressed bole splitting into 6 crooked elbowed scaffold limbs (3 wide
//    spreading + 3 ascending dome leaders), recursive crooked branches/twigs, and billowing oak-cloud foliage lobes.
//  - LOD 2 (Far,  > 34 m): coarse bole/limbs + billowing multi-leaf oak bouquet cloud cards (~4.5k tris/oak)
//  - LOD 1 (Mid, 16–34 m): detailed gnarled limbs/branches + broken-up 3D multi-sprig oak clusters (~18k tris/oak)
//  - LOD 0 (Close, < 16 m): high-detail buttressed bole + full 4-level twigs + individual 3D lobed oak leaf rosettes (~52k tris/oak)
// Attributes: _part (0 bole, 1 limb, 2 twig, 3 individual oak leaf, 4 oak leaf bouquet cluster),
//             _girth (wood radius in m, or leaf/cluster seed 0..1), _ao (crown interior occlusion 0.25..1.0).
import * as THREE from 'three';
import { mossLighting } from './shaders';
import { clearing, groundHeight, trunkInCell, TREE_CELL } from './world';
import { mulberry32 } from './noise';
import { COARSE } from './perf';

export const OAK_CELL = 36;
const CELL = OAK_CELL; // one oak at most to a cell this big, and only in a clearing
const RANGE = COARSE ? 44 : 68;
const MAX = COARSE ? 5 : 16;

const OAK_NEAR = COARSE ? 0 : 9.5;
const OAK_MID = COARSE ? 20 : 22;

export type OakLod = -1 | 0 | 1 | 2; // -1 auto, 0 close, 1 mid, 2 far
export interface Oak { x: number; z: number; turn: number; s: number }

/** The oak in a cell, if any: where it is most open, away from the start. */
export function oakInCell(ix: number, iz: number): Oak | null {
  const r = mulberry32((Math.imul(ix, 0x2c1b3c6d) ^ Math.imul(iz, 0x297a2d39) ^ 0x0a4) >>> 0);
  if (r() > 0.55) return null;
  let best: { x: number; z: number; o: number } | null = null;
  for (let k = 0; k < 14; k++) {
    const x = (ix + 0.15 + 0.7 * r()) * CELL, z = (iz + 0.15 + 0.7 * r()) * CELL;
    const tix = Math.floor(x / TREE_CELL), tiz = Math.floor(z / TREE_CELL);
    let near = false;
    for (let dz = -1; dz <= 1 && !near; dz++) for (let dx = -1; dx <= 1 && !near; dx++) {
      const t = trunkInCell(tix + dx, tiz + dz);
      if (t && Math.hypot(t.x - x, t.z - z) < 3.6) near = true;
    }
    if (near) continue;
    const o = clearing(x, z);
    if (!best || o > best.o) best = { x, z, o };
  }
  if (!best || best.o < 0.55 || Math.hypot(best.x, best.z) < 12) return null;
  return { x: best.x, z: best.z, turn: r() * Math.PI * 2, s: 1.05 + 0.25 * r() };
}

// ---------------------------------------------------------------------------
// Procedural Gnarled Ancient Oak Skeleton + 3-Tier Geometry Builder (Y-up)
// ---------------------------------------------------------------------------

interface TubeBranch {
  pts: THREE.Vector3[];
  radii: number[];
  part: number; // 0 bole, 1 limb, 2 twig
  depth: number; // 3 leader, 2 secondary, 1 tertiary, 0 twig
  buttress?: number[];
}

interface FoliageLobe {
  pos: THREE.Vector3;
  dir: THREE.Vector3; // outward/upward branch direction
  radius: number; // billowing lobe radius (m)
  ao: number; // 0.35 deep interior .. 1.0 sunlit crown crest
  seed: number;
  depth: number; // 1 tertiary, 0 twig
}

interface OakSkeleton {
  branches: TubeBranch[];
  lobes: FoliageLobe[];
  crownCenter: THREE.Vector3;
  crownRadius: number;
}

function generateOakSkeleton(seed: number): OakSkeleton {
  const R = mulberry32((seed * 2654435761) >>> 0);
  const RL = mulberry32(((seed + 17) * 2246822519) >>> 0);
  const TAU = Math.PI * 2;
  const rand = (a: number, b: number) => a + (b - a) * R();
  const randL = (a: number, b: number) => a + (b - a) * RL();
  const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

  const branches: TubeBranch[] = [];
  const lobes: FoliageLobe[] = [];

  // 1. Massive ancient gnarled bole (Y-up, H = 3.5 m, thick flared root buttresses)
  const H = 3.5;
  const baseR = 0.92;
  const leanX = rand(-0.22, 0.22), leanZ = rand(-0.22, 0.22);
  const bolePts: THREE.Vector3[] = [];
  const boleRadii: number[] = [];
  const buttress = Array.from({ length: 6 }, (_, i) => (i / 6) * TAU + rand(-0.28, 0.28));
  const boleSteps = 12;
  for (let i = 0; i <= boleSteps; i++) {
    const t = i / boleSteps;
    const y = -0.55 + (H + 0.55) * t;
    const x = leanX * t * t + 0.08 * Math.sin(t * 4.5 + seed);
    const z = leanZ * t * t + 0.07 * Math.cos(t * 3.8 + seed * 1.3);
    bolePts.push(v(x, y, z));
    // thick trunk barely tapering, swelling gently into the crotch + gnarly burl bumps
    const burl = 1 + 0.06 * Math.sin(t * 13 + seed) * Math.sin(t * Math.PI);
    const crotch = 0.26 * Math.pow(Math.max(0, (t - 0.65) / 0.35), 2);
    boleRadii.push(baseR * (1.0 - 0.14 * t + crotch) * burl);
  }
  branches.push({ pts: bolePts, radii: boleRadii, part: 0, depth: 4, buttress });

  /** Build a crooked, elbowed ancient-oak branch path (Y-up). */
  const crookedPath = (
    p0: THREE.Vector3, yaw0: number, pitch0: number, pitch1: number,
    length: number, steps: number, elbowAmt: number, minY: number,
  ) => {
    const pts: THREE.Vector3[] = [p0.clone()];
    let p = p0.clone();
    let yaw = yaw0;
    let pitch = pitch0;
    const seg = length / steps;
    const kinkEvery = Math.max(2, Math.floor(steps / 3.5));
    for (let i = 0; i < steps; i++) {
      const t = (i + 0.5) / steps;
      const targetPitch = pitch0 + (pitch1 - pitch0) * Math.pow(t, 1.15);
      pitch += (targetPitch - pitch) * 0.45;
      // gnarled oak elbows: distinct organic directional kinks rather than smooth sine curves
      if (i > 0 && i % kinkEvery === 0) {
        yaw += rand(-elbowAmt, elbowAmt);
        pitch += rand(-elbowAmt * 0.45, elbowAmt * 0.55);
      } else {
        yaw += rand(-elbowAmt * 0.22, elbowAmt * 0.22);
      }
      pitch = THREE.MathUtils.clamp(pitch, -0.55, 1.28);
      const cp = Math.cos(pitch);
      p = p.clone().add(v(cp * Math.cos(yaw) * seg, Math.sin(pitch) * seg, cp * Math.sin(yaw) * seg));
      if (p.y < minY) p.y = minY + (p.y - minY) * 0.25;
      pts.push(p);
    }
    return pts;
  };

  const growLimb = (
    p0: THREE.Vector3, yaw: number, pitch0: number, pitch1: number,
    length: number, r0: number, depth: number, isUpper: boolean,
  ) => {
    const steps = depth === 3 ? 11 : depth === 2 ? 7 : depth === 1 ? 5 : 4;
    const elbow = depth === 3 ? 0.36 : depth === 2 ? 0.44 : 0.52;
    const minY = depth >= 2 ? 2.5 : 2.1;
    const pts = crookedPath(p0, yaw, pitch0, pitch1, length, steps, elbow, minY);
    const radii = pts.map((_, i) => {
      const t = i / steps;
      return r0 * Math.pow(1 - 0.82 * t, 0.88);
    });
    branches.push({ pts, radii, part: depth >= 1 ? 1 : 2, depth });

    // Record billowing oak foliage lobes on outer tertiary branches & twigs (skip ~8% for picturesque dead tips!)
    if (depth <= 1 && RL() > 0.08) {
      const count = depth === 0 ? 2 : 2;
      for (let k = 0; k < count; k++) {
        const f = depth === 0 ? (0.45 + 0.55 * (k / Math.max(1, count - 1))) : (0.55 + 0.42 * k);
        const idx = Math.min(pts.length - 2, Math.floor(f * (pts.length - 1)));
        const dir = pts[idx + 1].clone().sub(pts[idx]).normalize();
        const rad = depth === 0 ? randL(0.95, 1.55) : randL(1.25, 1.85);
        lobes.push({
          pos: pts[idx + 1].clone(),
          dir,
          radius: rad,
          ao: 0.7, // finalized below from crown envelope
          seed: RL(),
          depth,
        });
      }
    }

    if (depth === 0) return;

    const kids = depth === 3 ? (isUpper ? 5 : 5) : depth === 2 ? 4 : 3;
    for (let k = 0; k < kids; k++) {
      const t = 0.28 + 0.68 * ((k + rand(0.15, 0.85)) / kids);
      const idx = Math.min(steps - 1, Math.floor(t * steps));
      const tang = pts[idx + 1].clone().sub(pts[idx]);
      const hYaw = Math.atan2(tang.z, tang.x);
      const side = k % 2 === 0 ? 1 : -1;

      if (depth === 3) {
        const cYaw = hYaw + side * rand(0.45, 1.05);
        const cP0 = isUpper ? rand(0.35, 0.88) : rand(0.05, 0.55);
        const cP1 = isUpper ? rand(0.05, 0.45) : rand(-0.25, 0.22);
        const cLen = length * rand(0.46, 0.66) * (1 - 0.28 * t);
        growLimb(pts[idx], cYaw, cP0, cP1, cLen, radii[idx] * rand(0.58, 0.74), 2, isUpper);
      } else if (depth === 2) {
        const cYaw = hYaw + side * rand(0.42, 1.0);
        const cP0 = isUpper ? rand(0.18, 0.72) : rand(-0.08, 0.48);
        const cP1 = rand(-0.30, 0.35);
        const cLen = length * rand(0.48, 0.70) * (1 - 0.22 * t);
        growLimb(pts[idx], cYaw, cP0, cP1, cLen, radii[idx] * rand(0.56, 0.72), 1, isUpper);
      } else {
        const cYaw = hYaw + side * rand(0.38, 0.95);
        const cP0 = rand(-0.12, 0.65);
        const cP1 = rand(-0.35, 0.35);
        const cLen = length * rand(0.52, 0.75);
        growLimb(pts[idx], cYaw, cP0, cP1, cLen, radii[idx] * rand(0.54, 0.70), 0, isUpper);
      }
    }
  };

  const crotch = bolePts[bolePts.length - 1];
  // 3 wide-spreading lower gnarled scaffold limbs (giving broad majestic reach & visible dark elbows)
  const a0 = rand(0, TAU);
  for (let k = 0; k < 3; k++) {
    const yaw = a0 + (k / 3) * TAU + rand(-0.32, 0.32);
    const start = crotch.clone().add(v(Math.cos(yaw) * 0.30, -0.75 + rand(-0.2, 0.25), Math.sin(yaw) * 0.30));
    growLimb(start, yaw, rand(0.32, 0.56), rand(-0.06, 0.22), rand(7.4, 9.0), baseR * rand(0.54, 0.64), 3, false);
  }
  // 3 tall ascending upper dome leaders (building the towering billowing ancient oak dome like the reference!)
  for (let k = 0; k < 3; k++) {
    const yaw = a0 + ((k + 0.5) / 3) * TAU + rand(-0.32, 0.32);
    const start = crotch.clone().add(v(Math.cos(yaw) * 0.22, -0.35 + rand(-0.15, 0.2), Math.sin(yaw) * 0.22));
    growLimb(start, yaw, rand(0.95, 1.24), rand(0.42, 0.72), rand(10.6, 12.6), baseR * rand(0.56, 0.66), 3, true);
  }
  // 1 tall central crown-heart leader so the ancient oak crowns in a proud rounded billowing dome
  growLimb(
    crotch.clone().add(v(0, -0.15, 0)),
    rand(0, TAU),
    rand(1.22, 1.40),
    rand(0.68, 0.96),
    rand(11.4, 13.0),
    baseR * 0.52,
    3,
    true,
  );

  // Compute crown bounding center & assign sculptural interior-to-crest AO on every foliage lobe
  const crownCenter = v(0, 0, 0);
  for (const lb of lobes) crownCenter.add(lb.pos);
  if (lobes.length) crownCenter.divideScalar(lobes.length);
  let maxR = 1;
  for (const lb of lobes) maxR = Math.max(maxR, lb.pos.distanceTo(crownCenter));
  for (const lb of lobes) {
    const radial = lb.pos.distanceTo(crownCenter) / maxR;
    const heightF = THREE.MathUtils.clamp((lb.pos.y - 3.0) / Math.max(1, maxR * 1.4), 0, 1);
    lb.ao = THREE.MathUtils.clamp(0.30 + 0.48 * radial + 0.32 * heightF, 0.28, 1.0);
  }

  return { branches, lobes, crownCenter, crownRadius: maxR };
}

/** Build one LOD BufferGeometry (0 = Close, 1 = Mid, 2 = Far) from a shared OakSkeleton. */
function buildOakLodGeometry(skel: OakSkeleton, lod: 0 | 1 | 2, seed: number): THREE.BufferGeometry {
  const rnd = mulberry32(((seed + 97 + lod * 31) * 1597334677) >>> 0);
  const TAU = Math.PI * 2;
  const pos: number[] = [], nor: number[] = [], uv: number[] = [];
  const part: number[] = [], girth: number[] = [], aoAttr: number[] = [], idx: number[] = [];
  const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

  // 1. Wood tubes (radial detail & branch depth scaled cleanly by LOD)
  const addTube = (b: TubeBranch) => {
    if (lod === 2 && b.depth < 2) return; // Far: bole + primary + secondary scaffold limbs
    if (lod === 1 && b.depth < 1) return; // Mid: bole + primary + secondary + tertiary
    const sides = b.part === 0
      ? (lod === 0 ? 20 : lod === 1 ? 12 : 7)
      : b.depth === 3
        ? (lod === 0 ? 10 : lod === 1 ? 7 : 5)
        : b.depth === 2
          ? (lod === 0 ? 7 : lod === 1 ? 5 : 4)
          : (lod === 0 ? 5 : 4);

    const pts = b.pts, radii = b.radii;
    const n = pts.length;
    const t0 = pts[1].clone().sub(pts[0]).normalize();
    const ref = Math.abs(t0.y) < 0.9 ? v(0, 1, 0) : v(1, 0, 0);
    let u = t0.clone().cross(ref).normalize();
    const start = pos.length / 3;
    let along = 0;
    const ring = sides + 1;

    for (let i = 0; i < n; i++) {
      if (i > 0) along += pts[i].distanceTo(pts[i - 1]);
      const t = pts[Math.min(i + 1, n - 1)].clone().sub(pts[Math.max(i - 1, 0)]).normalize();
      u = u.clone().addScaledVector(t, -u.dot(t)).normalize();
      const w = t.clone().cross(u).normalize();
      const lowFlare = b.buttress ? Math.exp(-Math.max(pts[i].y, 0) / 0.72) : 0;

      for (let k = 0; k < ring; k++) {
        const a = (k / sides) * TAU;
        let flare = 1;
        if (b.buttress && lowFlare > 0.005) {
          let sum = 0;
          for (const ba of b.buttress) sum += Math.pow(Math.max(0, Math.cos(a - ba)), 5);
          flare = 1 + lowFlare * (0.28 + 0.82 * sum);
        }
        const r = radii[i] * flare;
        const dir = u.clone().multiplyScalar(Math.cos(a)).addScaledVector(w, Math.sin(a));
        const p = pts[i].clone().addScaledVector(dir, r);
        pos.push(p.x, p.y, p.z);
        nor.push(dir.x, dir.y, dir.z);
        uv.push(k / sides, along);
        part.push(b.part);
        girth.push(radii[i]);
        aoAttr.push(1.0);
      }
    }
    for (let i = 0; i < n - 1; i++) {
      for (let k = 0; k < sides; k++) {
        const a = start + i * ring + k;
        idx.push(a, a + 1, a + 1 + ring, a, a + 1 + ring, a + ring);
      }
    }
  };
  for (const b of skel.branches) addTube(b);

  // Helper: push a cupped 3D foliage bouquet card (part = 4) or single oak leaf card (part = 3)
  const pushBouquetCard = (
    center: THREE.Vector3, radius: number, rx: number, ry: number, rz: number,
    cardSeed: number, lobeAo: number,
  ) => {
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'YXZ'));
    // outward-biased normal pointing away from crown center so each billowing lobe shades like a 3D cloud!
    const cloudN = center.clone().sub(skel.crownCenter).normalize();
    const cardN = v(0, 1, 0).applyQuaternion(q);
    const n = cloudN.multiplyScalar(0.68).addScaledVector(cardN, 0.32).normalize();
    const k = pos.length / 3;
    const corners: [number, number][] = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
    for (const [cx, cy] of corners) {
      const p = v(cx * radius, -0.14 * radius, cy * radius).applyQuaternion(q).add(center);
      pos.push(p.x, p.y, p.z);
      nor.push(n.x, n.y, n.z);
      uv.push(cx, cy);
      part.push(4); // multi-leaf oak bouquet cluster
      girth.push(cardSeed);
      aoAttr.push(lobeAo);
    }
    idx.push(k, k + 1, k + 2, k, k + 2, k + 3);
  };

  const pushSingleLeaf = (
    base: THREE.Vector3, dir: THREE.Vector3, size: number, leafSeed: number, lobeAo: number,
  ) => {
    const d = dir.clone().normalize();
    let side = v(0, 1, 0).cross(d);
    if (side.lengthSq() < 1e-4) side = v(1, 0, 0).cross(d);
    side.normalize();
    const up = d.clone().cross(side).normalize();
    const roll = (rnd() - 0.5) * 1.1;
    const s = side.clone().multiplyScalar(Math.cos(roll)).addScaledVector(up, Math.sin(roll));
    const nLocal = d.clone().cross(s).normalize();
    const cloudN = base.clone().sub(skel.crownCenter).normalize();
    const n = nLocal.multiplyScalar(0.55).addScaledVector(cloudN, 0.45).normalize();

    const k = pos.length / 3;
    const halfW = size * 0.42;
    const pts = [
      base.clone().addScaledVector(s, -halfW),
      base.clone().addScaledVector(s, halfW),
      base.clone().addScaledVector(d, size).addScaledVector(s, halfW),
      base.clone().addScaledVector(d, size).addScaledVector(s, -halfW),
    ];
    const uvs: [number, number][] = [[-1, 0], [1, 0], [1, 1], [-1, 1]];
    for (let i = 0; i < 4; i++) {
      pos.push(pts[i].x, pts[i].y, pts[i].z);
      nor.push(n.x, n.y, n.z);
      uv.push(uvs[i][0], uvs[i][1]);
      part.push(3); // individual lobed oak leaf
      girth.push(leafSeed);
      aoAttr.push(lobeAo);
    }
    idx.push(k, k + 1, k + 2, k, k + 2, k + 3);
  };

  // Helper: slender crossed-strip woody shootlet (p0 -> p1 -> p2) so Close LOD 0 oak leaves ALWAYS grow directly off twigs!
  const pushTwigSeg = (a: THREE.Vector3, b: THREE.Vector3, r0: number, r1: number, along0: number, along1: number) => {
    const dir = b.clone().sub(a);
    if (dir.lengthSq() < 1e-6) return;
    dir.normalize();
    let s1 = v(0, 1, 0).cross(dir);
    if (s1.lengthSq() < 1e-4) s1 = v(1, 0, 0).cross(dir);
    s1.normalize();
    const s2 = dir.clone().cross(s1).normalize();
    for (const s of [s1, s2]) {
      const n = s === s1 ? s2 : s1;
      const k = pos.length / 3;
      const pts = [
        a.clone().addScaledVector(s, -r0),
        a.clone().addScaledVector(s, r0),
        b.clone().addScaledVector(s, r1),
        b.clone().addScaledVector(s, -r1),
      ];
      const uvs: [number, number][] = [[0, along0], [1, along0], [1, along1], [0, along1]];
      for (let i = 0; i < 4; i++) {
        pos.push(pts[i].x, pts[i].y, pts[i].z);
        nor.push(n.x, n.y, n.z);
        uv.push(uvs[i][0], uvs[i][1]);
        part.push(2); // twig wood
        girth.push(i < 2 ? r0 : r1);
        aoAttr.push(1.0);
      }
      idx.push(k, k + 1, k + 2, k, k + 2, k + 3);
    }
  };

  // 2. Foliage across LOD 2 (Far), LOD 1 (Mid), and LOD 0 (Close)
  for (let i = 0; i < skel.lobes.length; i++) {
    const lb = skel.lobes[i];
    if (lod === 2) {
      // Far LOD 2: every ~2nd lobe gets 2 crossed billowing oak-bouquet clouds (~500 quads total!)
      if (lb.depth === 0 && i % 2 === 1) continue;
      const rad = lb.radius * 1.38;
      const yaw = lb.seed * TAU;
      pushBouquetCard(lb.pos, rad, 0.42, yaw, 0.15, lb.seed, lb.ao);
      pushBouquetCard(lb.pos, rad * 0.94, 1.35, yaw + 1.57, -0.20, (lb.seed + 0.37) % 1, lb.ao * 0.94);
    } else if (lod === 1) {
      // Mid LOD 1: every lobe breaks into 4-5 smaller 3D crisscrossing oak-sprig clusters (~2.5k quads total!)
      const sprigs = lb.depth === 1 ? 5 : 4;
      for (let k = 0; k < sprigs; k++) {
        const a = (k / sprigs) * TAU + lb.seed * 6.0 + rnd() * 0.6;
        const elev = (rnd() - 0.35) * 0.9;
        const dist = lb.radius * (0.28 + 0.45 * rnd());
        const c = lb.pos.clone().add(v(Math.cos(a) * dist, elev * lb.radius * 0.52, Math.sin(a) * dist));
        const rCard = lb.radius * (0.58 + 0.24 * rnd());
        const subAo = THREE.MathUtils.clamp(lb.ao * (0.82 + 0.28 * (elev + 0.5)), 0.26, 1.0);
        pushBouquetCard(c, rCard, 0.35 + rnd() * 1.15, a + rnd(), (rnd() - 0.5) * 0.7, rnd(), subAo);
      }
    } else {
      // Close LOD 0: sprout 4-5 real crooked 3D woody shootlets from every lobe anchor on the branch, and attach
      // properly scaled oak leaves (~17-25 cm) directly along each twig & terminal rosette — ZERO floating leaves!
      const shootlets = lb.depth === 1 ? 5 : 4;
      for (let s = 0; s < shootlets; s++) {
        const a = (s / shootlets) * TAU + lb.seed * 6.0 + (rnd() - 0.5) * 0.65;
        const elev = (rnd() - 0.28) * 0.85;
        const sLen = lb.radius * (0.58 + 0.36 * rnd());
        const d1 = v(Math.cos(a) * Math.cos(elev), Math.sin(elev), Math.sin(a) * Math.cos(elev))
          .addScaledVector(lb.dir, 0.38).normalize();
        const pMid = lb.pos.clone().addScaledVector(d1, sLen * 0.52);
        const d2 = d1.clone().add(v((rnd() - 0.5) * 0.5, 0.14 + (rnd() - 0.5) * 0.45, (rnd() - 0.5) * 0.5)).normalize();
        const pEnd = pMid.clone().addScaledVector(d2, sLen * 0.48);

        pushTwigSeg(lb.pos, pMid, 0.015, 0.0085, 0, sLen * 0.52);
        pushTwigSeg(pMid, pEnd, 0.0085, 0.0038, sLen * 0.52, sLen);

        // 4 alternating leaves attached directly along the shootlet + 3-leaf terminal oak rosette at pEnd
        const alongLeaves = 4;
        for (let j = 0; j < alongLeaves; j++) {
          const f = 0.26 + (j / alongLeaves) * 0.72;
          const onFirst = f < 0.52;
          const attach = onFirst
            ? lb.pos.clone().lerp(pMid, f / 0.52)
            : pMid.clone().lerp(pEnd, (f - 0.52) / 0.48);
          const tang = onFirst ? d1 : d2;
          let lat = v(0, 1, 0).cross(tang);
          if (lat.lengthSq() < 1e-4) lat = v(1, 0, 0).cross(tang);
          lat.normalize();
          const sideSign = j % 2 === 0 ? 1 : -1;
          const lDir = tang.clone().multiplyScalar(0.55 + 0.25 * rnd())
            .addScaledVector(lat, sideSign * (0.65 + 0.30 * rnd()))
            .add(v(0, 0.18 + (rnd() - 0.5) * 0.45, 0));
          const lSize = 0.17 + 0.08 * rnd();
          const leafAo = THREE.MathUtils.clamp(lb.ao * (0.80 + 0.26 * f), 0.26, 1.0);
          pushSingleLeaf(attach, lDir, lSize, rnd(), leafAo);
        }
        // 3-leaf oak terminal rosette radiating right off the twig tip pEnd
        for (let r = 0; r < 3; r++) {
          const ra = (r / 3) * TAU + rnd() * 0.8;
          const rDir = d2.clone().multiplyScalar(0.65).add(v(Math.cos(ra) * 0.58, 0.12 + (rnd() - 0.4) * 0.4, Math.sin(ra) * 0.58));
          const lSize = 0.16 + 0.08 * rnd();
          const leafAo = THREE.MathUtils.clamp(lb.ao * 1.05, 0.30, 1.0);
          pushSingleLeaf(pEnd, rDir, lSize, rnd(), leafAo);
        }
      }
    }
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('_part', new THREE.Float32BufferAttribute(part, 1));
  g.setAttribute('_girth', new THREE.Float32BufferAttribute(girth, 1));
  g.setAttribute('_ao', new THREE.Float32BufferAttribute(aoAttr, 1));
  g.setIndex(idx);
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return g;
}

export interface OakLodGeos {
  far: THREE.BufferGeometry;
  mid: THREE.BufferGeometry;
  close: THREE.BufferGeometry;
  dispose: () => void;
}

/** Build all 3 LOD geometries for an Ancient Oak from a seed. */
export function buildOakLods(seed = 7): OakLodGeos {
  const skel = generateOakSkeleton(seed);
  const far = buildOakLodGeometry(skel, 2, seed);
  const mid = buildOakLodGeometry(skel, 1, seed);
  const close = buildOakLodGeometry(skel, 0, seed);
  return {
    far,
    mid,
    close,
    dispose() {
      far.dispose();
      mid.dispose();
      close.dispose();
    },
  };
}

let cachedForestLods: OakLodGeos | null = null;
function getForestOakLods(): OakLodGeos {
  if (!cachedForestLods) cachedForestLods = buildOakLods(11);
  return cachedForestLods;
}

export function createOakMaterial(setup: (m: THREE.ShaderMaterial) => void) {
  const material = new THREE.ShaderMaterial({ vertexShader, fragmentShader, side: THREE.DoubleSide, uniforms: {} });
  setup(material);
  return material;
}

export class Oaks {
  readonly root = new THREE.Group();
  oaks: Oak[] = [];
  private farMesh: THREE.InstancedMesh;
  private midMesh: THREE.InstancedMesh;
  private closeMesh: THREE.InstancedMesh;
  private cellKey = '';
  private lastSort = new THREE.Vector2(Infinity, Infinity);
  changed = false;

  constructor(setup: (m: THREE.ShaderMaterial) => void) {
    const material = createOakMaterial(setup);
    const lods = getForestOakLods();
    const make = (geo: THREE.BufferGeometry) => {
      const m = new THREE.InstancedMesh(geo, material, MAX);
      m.count = 0;
      m.frustumCulled = false;
      this.root.add(m);
      return m;
    };
    this.farMesh = make(lods.far);
    this.midMesh = make(lods.mid);
    this.closeMesh = make(lods.close);
  }

  update(px: number, pz: number) {
    const ix0 = Math.floor(px / CELL), iz0 = Math.floor(pz / CELL);
    const key = `${ix0},${iz0}`;
    if (key !== this.cellKey) {
      this.cellKey = key;
      const R = Math.ceil(RANGE / CELL);
      this.oaks = [];
      for (let dz = -R; dz <= R; dz++) for (let dx = -R; dx <= R; dx++) {
        const o = oakInCell(ix0 + dx, iz0 + dz);
        if (o && Math.hypot(o.x - px, o.z - pz) < RANGE && this.oaks.length < MAX) this.oaks.push(o);
      }
      this.lastSort.set(Infinity, Infinity);
    }
    if (Math.hypot(px - this.lastSort.x, pz - this.lastSort.y) < 1.5) return;
    this.lastSort.set(px, pz);

    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3();
    let nf = 0, nm = 0, nc = 0;
    for (const o of this.oaks) {
      const d = Math.hypot(o.x - px, o.z - pz);
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), o.turn);
      s.setScalar(o.s);
      p.set(o.x, groundHeight(o.x, o.z) - 0.1, o.z);
      m.compose(p, q, s);
      if (OAK_NEAR > 0 && d < OAK_NEAR) this.closeMesh.setMatrixAt(nc++, m);
      else if (d < OAK_MID) this.midMesh.setMatrixAt(nm++, m);
      else this.farMesh.setMatrixAt(nf++, m);
    }
    this.farMesh.count = nf;
    this.midMesh.count = nm;
    this.closeMesh.count = nc;
    this.farMesh.instanceMatrix.needsUpdate = this.midMesh.instanceMatrix.needsUpdate = this.closeMesh.instanceMatrix.needsUpdate = true;
    this.changed = true;
  }

  /** The bole is solid. */
  collide(x: number, z: number, pad: number) {
    for (const o of this.oaks) {
      const dx = x - o.x, dz = z - o.z, d = Math.hypot(dx, dz), min = 0.92 * o.s * 1.25 + pad;
      if (d < min && d > 1e-6) { x = o.x + (dx / d) * min; z = o.z + (dz / d) * min; }
    }
    return [x, z];
  }
}

const vertexShader = /* glsl */ `
attribute float _part;
attribute float _girth;
attribute float _ao;
uniform float uTime;
varying vec3 vWorldPos;
varying vec3 vNormal;
varying vec2 vUv;
varying float vPart;
varying float vGirth;
varying float vAo;
varying float vScale;
varying float vFootY;
void main() {
  vec4 lp = instanceMatrix * vec4(position, 1.0);
  vec3 ln = mat3(instanceMatrix) * normal;
  float s = length(instanceMatrix[0].xyz);
  vec4 wp = modelMatrix * lp;
  // gentle autumn breeze rustling the oak leaves & bouquet clusters
  if (_part > 2.5) {
    float ph = _girth * 40.0 + wp.x * 0.35 + wp.z * 0.25;
    float amp = _part > 3.5 ? 0.032 : 0.024 * uv.y;
    wp.xyz += vec3(sin(uTime * 1.25 + ph), sin(uTime * 1.6 + ph * 1.3) * 0.55, cos(uTime * 1.05 + ph)) * amp;
  }
  vNormal = normalize(mat3(modelMatrix) * ln);
  vWorldPos = wp.xyz;
  vUv = uv;
  vPart = _part;
  vGirth = _girth;
  vAo = _ao;
  vScale = s;
  vFootY = (modelMatrix * vec4(instanceMatrix[3].xyz, 1.0)).y;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const fragmentShader = /* glsl */ `
precision highp float;
uniform vec3 uLightDir;
${mossLighting}
varying vec3 vWorldPos;
varying vec3 vNormal;
varying vec2 vUv;
varying float vPart;
varying float vGirth;
varying float vAo;
varying float vScale;
varying float vFootY;
float h21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float n21(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), f.x), f.y);
}
// noise round the tube at k per metre: x in metres round, C the girth's circumference
float nb(float k, vec2 b, float C, vec2 o) {
  return mix(n21(b * k + o), n21((b - vec2(C, 0.0)) * k + o), smoothstep(0.9, 1.0, vUv.x));
}
// gnarled ancient oak bark: predominantly vertical meandering furrows broken gently into dark blocky ridges
float barkAt(vec2 b, float C, out vec3 col) {
  float warp = nb(2.2, b * vec2(1.0, 0.3), C, vec2(0.0)) * 0.28 + nb(5.0, b * vec2(1.0, 0.5), C, vec2(4.0, 1.0)) * 0.10;
  float f = nb(11.0, b * vec2(1.0, 0.08) + vec2(warp, 0.0), C, vec2(3.0, 0.0));
  float ridge = smoothstep(0.10, 0.42, abs(f - 0.5) * 2.0);
  float id = floor(f * 6.0 + warp * 3.0);
  float sp = 2.0 + 3.0 * h21(vec2(id, 1.7));
  float cut = abs(fract(b.y * sp + h21(vec2(id, 4.1)) + nb(3.0, b, C, vec2(9.0, 2.0)) * 0.8) - 0.5) * 2.0;
  // subtle cross-cracks only dim the ridge tops instead of cutting dark horizontal rings around limbs
  float block = ridge * mix(0.52, 1.0, smoothstep(0.03, 0.18, cut));
  float h = block * (0.74 + 0.26 * nb(28.0, b, C, vec2(1.0)));
  vec3 grey = mix(vec3(0.10, 0.086, 0.072), vec3(0.22, 0.20, 0.17), h21(vec2(id, floor(b.y * sp + h21(vec2(id, 4.1))))) * 0.6 + nb(6.0, b, C, vec2(5.0)) * 0.4);
  col = mix(vec3(0.022, 0.018, 0.015), grey, h);
  return h;
}
// lobed oak leaf silhouette: deep rounded-to-pointed oak lobes & sinuses; c across (-1..1), v along (0..1)
float leafEdge(float c, float v) {
  float env = pow(max(sin(3.14159 * min(1.0, v * 1.06)), 0.0), 0.65);
  float lobe = 0.5 + 0.5 * cos((v * 3.4 - 0.25) * 6.28318);
  float hw = env * (0.34 + 0.66 * pow(lobe, 0.85));
  hw = max(hw, 0.07 * step(v, 0.14)); // stalk
  return abs(c) - hw;
}
// autumn oak palette (matching reference): deep moss-olive -> burnished honey-gold -> glowing amber -> copper-russet
vec3 oakLeafCol(float k) {
  if (k < 0.30) return mix(vec3(0.085, 0.145, 0.026), vec3(0.26, 0.25, 0.038), k / 0.30);
  if (k < 0.76) return mix(vec3(0.36, 0.26, 0.036), vec3(0.48, 0.28, 0.036), (k - 0.30) / 0.46);
  return mix(vec3(0.44, 0.20, 0.034), vec3(0.29, 0.095, 0.026), (k - 0.76) / 0.24);
}
// multi-leaf billowing oak bouquet cluster (for Mid & Far LODs + Close inner core)
// returns vec3(hit, localLeafTone, localDepth)
vec3 oakBouquet(vec2 p, float seed) {
  float r = length(p);
  float ang = atan(p.y, p.x);
  // ragged, scalloped oak-lobe outer boundary (never a round disc or square card!)
  float boundary = 0.82 + 0.16 * sin(ang * 5.0 + seed * 19.0) + 0.10 * sin(ang * 9.0 - seed * 31.0);
  if (r > boundary) return vec3(0.0);

  // tiled bouquet of small overlapping lobed oak leaves radiating outward with tiny bright sky pinholes
  float hit = 0.0;
  float tone = 0.5;
  float depth = 0.5;
  for (int lay = 0; lay < 2; lay++) {
    float fl = float(lay);
    vec2 q = p * (3.1 + fl * 1.1) + vec2(seed * 17.3 + fl * 5.1, seed * 29.7 - fl * 3.7);
    vec2 ci = floor(q), cf = fract(q) - 0.5;
    float h1 = h21(ci + seed * 11.0 + fl * 23.0);
    float h2 = h21(ci.yx + seed * 7.0 + fl * 13.0);
    // airy sky gaps toward outer perimeter of the bouquet
    if (h1 < mix(0.10, 0.38, smoothstep(0.35, 0.95, r / boundary))) continue;
    vec2 lp = cf + (vec2(h1, h2) - 0.5) * 0.38;
    float rot = atan(p.y, p.x) + (h2 - 0.5) * 1.4;
    lp = mat2(cos(rot), -sin(rot), sin(rot), cos(rot)) * lp;
    float sz = 0.42 + 0.22 * h1;
    vec2 lv = vec2(lp.x / (sz * 0.55), lp.y / sz + 0.5);
    if (lv.y >= 0.0 && lv.y <= 1.0 && leafEdge(lv.x, lv.y) <= 0.0) {
      hit = 1.0;
      tone = fract(h1 * 0.65 + h2 * 0.35 + seed * 0.5);
      depth = 0.38 + 0.62 * fl + 0.18 * (1.0 - r);
    }
  }
  return vec3(hit, tone, clamp(depth, 0.25, 1.0));
}
void main() {
  vec3 bq = vec3(0.0);
  if (vPart > 3.5) {
    bq = oakBouquet(vUv, vGirth);
    if (bq.x < 0.5) discard;
  } else if (vPart > 2.5) {
    if (leafEdge(vUv.x, vUv.y) > 0.0) discard;
  }
  DEPTH_ONLY
  vec3 N = normalize(vNormal);
  vec3 V = normalize(cameraPosition - vWorldPos);
  vec3 L = normalize(uLightDir);
  if (dot(N, V) < 0.0) N = -N;
  float shadow = shadowAt(vWorldPos, N);
  float sun = sunIn(shadow);
  vec3 c;
  if (vPart > 2.5) {
    float k = vPart > 3.5 ? bq.y : vGirth;
    vec3 col = oakLeafCol(k);
    if (vPart > 3.5) {
      // sculptural cloud shading: darker shaded pockets inside each bouquet, brighter sunlit outer oak leaves
      col *= (0.58 + 0.52 * bq.z) * (0.86 + 0.28 * n21(vUv * 8.0 + vGirth * 23.0));
    } else {
      float rib = 1.0 - smoothstep(0.0, 0.045, abs(vUv.x));
      col = mix(col, col * 1.32 + 0.015, rib * 0.55);
      col *= 0.85 + 0.30 * n21(vUv * vec2(6.0, 9.0) + k * 17.0);
    }
    // crown interior occlusion: deep shadowed bronze-olive core under the boughs, glowing golden crests above
    float occ = mix(0.45, 1.12, vAo);
    float diff = max(dot(N, L), 0.0);
    float thru = pow(max(dot(-V, L), 0.0), 3.0) * (0.45 + 0.55 * vAo);
    c = col * occ * (0.26 * skyTint(N, 1.0) * mix(0.55, 1.0, sun) + 1.35 * diff * shadow)
      + col * vec3(1.65, 1.18, 0.45) * thru * shadow * 1.5;
    c += rimLight(N, V) * col * 1.15 * vAo * rimShade(shadow);
  } else {
    float C = 6.2831853 * max(vGirth, 0.004) * vScale;
    vec2 b = vec2(vUv.x * C, vUv.y * vScale);
    vec3 col;
    float h = barkAt(b, C, col);
    vec3 dp = dFdx(vWorldPos), dq = dFdy(vWorldPos);
    float dh1 = dFdx(h), dh2 = dFdy(h);
    vec3 grad = (cross(dq, N) * dh1 + cross(N, dp) * dh2) / max(dot(dp, cross(dq, N)), 1e-6);
    float fine = 1.0 - smoothstep(0.004, 0.02, length(fwidth(b)));
    N = normalize(N - grad * 0.014 * fine);
    // lush mossy base on the shaded side of the ancient bole, pale grey-green crust lichen on heavy limbs
    float side = 0.5 + 0.5 * dot(normalize(vec3(N.x, 0.0, N.z) + 1e-4), normalize(vec3(-L.x, 0.0, -L.z)));
    float low = 1.0 - smoothstep(0.5, 2.8, vWorldPos.y - vFootY);
    col = mix(col, vec3(0.075, 0.125, 0.032), side * low * (0.4 + 0.6 * h) * 0.85);
    col = mix(col, vec3(0.22, 0.24, 0.18), smoothstep(0.60, 0.76, n21(b * vec2(1.6, 0.8) + 7.0)) * 0.35 * (vPart > 0.5 ? 1.0 : 0.4));
    float diff = max(dot(N, L), 0.0);
    c = col * (mix(0.14, 0.32, sun) * skyTint(N, 1.0) + 1.45 * diff * shadow);
    c += rimLight(N, V) * col * 0.8 * rimShade(shadow);
  }
  gl_FragColor = vec4(tonemap(grade(c)), 1.0);
  #include <colorspace_fragment>
}
`;
