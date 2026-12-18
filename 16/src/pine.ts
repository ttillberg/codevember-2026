// Sculptural Nordic Scots Pine (Pinus sylvestris / tall): procedural 3-tier LOD generator & shader.
//  - Shared organic curving & forking skeleton: dark furrowed lower trunk curving into muted reddish-copper
//    co-dominant upper trunks & sweeping asymmetrical limbs, gnarled bare lower dead snags, fine dark twig
//    forks, and plush, domed-top / flat-underside layered olive-pine foliage cushions with open sky windows.
//  - LOD 2 (Far,  > 18 m): curving trunk/limbs + billowing 3D multi-angle domed pine-cushion clusters (~4k tris)
//  - LOD 1 (Mid,  8–18 m): detailed crooked limbs & dark twigs + overlapping 3D pine-tuft sprigs (~15k tris)
//  - LOD 0 (Close, < 8 m): buttressed trunk + 4-level crooked twigs + dense 3D pine-needle rosettes (~55k tris)
// Attributes: _part (0 trunk, 1 primary limb, 2 dark twig / dead snag, 3 individual 3D needle, 4 pine tuft cluster),
//             _girth (wood radius in m, or leaf/cluster seed 0..1), _ao (cushion underside 0.25 .. sunlit crest 1.0).
import * as THREE from 'three';
import { mossLighting } from './shaders';
import { trunkFoot, TREE_RANGE, type Trunk } from './trees';
import { mulberry32 } from './noise';
import { COARSE } from './perf';

const MAX = COARSE ? 90 : 220;
// Scots Pine crowns sit 12-19 m overhead so Mid LOD 1 (crooked limbs + bottle-brush pine sprays) is indistinguishable
// from Close 3D needles from the forest floor while saving ~1M+ tris/frame (Preview Studio still uses full Close LOD 0).
const PINE_NEAR = 0;
const PINE_MID = COARSE ? 11 : 13.5;

export type PineLod = -1 | 0 | 1 | 2; // -1 auto, 0 close, 1 mid, 2 far

// ---------------------------------------------------------------------------
// Procedural Curving & Forking Scots Pine Skeleton + 3-Tier Geometry Builder
// ---------------------------------------------------------------------------

interface TubeBranch {
  pts: THREE.Vector3[];
  radii: number[];
  part: number; // 0 trunk, 1 primary limb, 2 dark twig (2.5 = weathered grey dead snag)
  depth: number; // 4 trunk, 3 primary, 2 secondary, 1 tertiary, 0 fine twig
  buttress?: number[];
}

interface PineCushion {
  pos: THREE.Vector3;
  dir: THREE.Vector3;
  rx: number; // horizontal cushion radius (m)
  ry: number; // vertical cushion thickness (m)
  ao: number; // 0.35 shaded lower/inner .. 1.0 sunlit crown top
  seed: number;
  depth: number;
}

interface PineSkeleton {
  branches: TubeBranch[];
  cushions: PineCushion[];
}

function generatePineSkeleton(seed: number): PineSkeleton {
  const R = mulberry32((seed * 2654435761) >>> 0);
  const RL = mulberry32(((seed + 31) * 2246822519) >>> 0);
  const TAU = Math.PI * 2;
  const rand = (a: number, b: number) => a + (b - a) * R();
  const randL = (a: number, b: number) => a + (b - a) * RL();
  const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

  const branches: TubeBranch[] = [];
  const cushions: PineCushion[] = [];

  // Wind-sculpted leeward axis (points primarily toward +X in local space; tree yaw rotates it naturally in forest)
  const windYaw = rand(-0.22, 0.22);
  const wx = Math.cos(windYaw), wz = Math.sin(windYaw);

  /** Build a smoothly curving, organically crooked Scots Pine trunk or limb path (Y-up). */
  const curvePath = (
    p0: THREE.Vector3, yaw0: number, pitch0: number, pitch1: number,
    length: number, steps: number, wander: number, yawDrift = 0, minY = 1.6,
  ) => {
    const pts: THREE.Vector3[] = [p0.clone()];
    let p = p0.clone();
    let yaw = yaw0;
    let pitch = pitch0;
    const seg = length / steps;
    for (let i = 0; i < steps; i++) {
      const t = (i + 0.5) / steps;
      const targetPitch = pitch0 + (pitch1 - pitch0) * Math.pow(t, 1.1);
      pitch = pitch * 0.62 + targetPitch * 0.38 + rand(-wander * 0.45, wander * 0.45);
      yaw += yawDrift / steps + rand(-wander * 0.72, wander * 0.72);
      const cp = Math.cos(pitch);
      p = p.clone().add(v(Math.cos(yaw) * cp * seg, Math.sin(pitch) * seg, Math.sin(yaw) * cp * seg));
      if (p.y < minY) p.y = minY;
      pts.push(p);
    }
    return pts;
  };

  const makeRadii = (r0: number, r1: number, steps: number, exp = 1.05) => {
    const out: number[] = [];
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      out.push(r0 + (r1 - r0) * Math.pow(t, exp));
    }
    return out;
  };

  /** Recursively grow dark crooked secondary branches & fine twig fans that cradle each domed foliage cushion. */
  const growLimb = (
    p0: THREE.Vector3, yaw0: number, pitch0: number, pitch1: number,
    length: number, r0: number, depth: number, yawDrift = 0, cushionScale = 1.0,
  ) => {
    const steps = depth >= 3 ? 9 : depth === 2 ? 6 : depth === 1 ? 4 : 3;
    const wander = depth >= 3 ? 0.16 : depth === 2 ? 0.22 : 0.26;
    const pts = curvePath(p0, yaw0, pitch0, pitch1, length, steps, wander, yawDrift, depth >= 3 ? 2.4 : 2.1);
    const rEnd = r0 * (depth >= 3 ? 0.36 : depth === 2 ? 0.40 : 0.44);
    const radii = makeRadii(r0, rEnd, steps);
    const part = depth >= 3 ? 1 : 2;
    branches.push({ pts, radii, part, depth });

    // Place plump, billowing cloudy pine bough sprays along terminal twigs (depth 0) and outer tips of depth 1
    // anchored directly at the woody twig point so forward-sweeping forked shoots grow naturally off every branch!
    if (depth === 0) {
      const tip = pts[pts.length - 1];
      const prev = pts[Math.max(0, pts.length - 2)];
      const dir = tip.clone().sub(prev).normalize();
      const baseRx = randL(0.84, 1.20) * cushionScale;
      const baseRy = baseRx * randL(0.50, 0.64);
      const ao = THREE.MathUtils.clamp(0.46 + (tip.y - 10.0) / 6.2 * 0.54, 0.42, 1.0);
      cushions.push({ pos: prev.clone().lerp(tip, 0.65), dir, rx: baseRx, ry: baseRy, ao, seed: RL(), depth });
    } else if (depth === 1) {
      const mid = pts[Math.max(1, pts.length - 2)];
      const prev = pts[Math.max(0, pts.length - 3)];
      const dir = mid.clone().sub(prev).normalize();
      const baseRx = randL(0.68, 0.94) * cushionScale;
      const baseRy = baseRx * randL(0.48, 0.60);
      const ao = THREE.MathUtils.clamp(0.42 + (mid.y - 10.0) / 6.2 * 0.52, 0.38, 0.95);
      cushions.push({ pos: mid.clone(), dir, rx: baseRx, ry: baseRy, ao, seed: RL(), depth: 1 });
    }

    if (depth <= 0) return;

    // Fork into slimmer crooked sub-branches toward the outer half (leaving inner 45% bare reddish-copper wood!)
    const nChild = depth === 3 ? 2 : depth === 2 ? 2 : 1;
    for (let i = 0; i < nChild; i++) {
      const frac = depth >= 3
        ? 0.48 + (i / Math.max(1, nChild - 1)) * 0.40 + rand(-0.04, 0.04)
        : depth === 2
          ? 0.52 + (i / Math.max(1, nChild - 1)) * 0.38
          : 0.62 + rand(-0.06, 0.06);
      const idx = Math.min(steps - 1, Math.max(1, Math.round(frac * steps)));
      const childStart = pts[idx];
      const parentDir = pts[Math.min(steps, idx + 1)].clone().sub(pts[Math.max(0, idx - 1)]).normalize();
      const pYaw = Math.atan2(parentDir.z, parentDir.x);
      const pPitch = Math.asin(THREE.MathUtils.clamp(parentDir.y, -0.85, 0.95));
      const side = ((i + (depth % 2)) % 2 === 0 ? 1 : -1) * (depth === 3 ? rand(0.48, 0.82) : rand(0.52, 0.88));
      const cYaw = pYaw + side;
      const cPitch0 = THREE.MathUtils.clamp(pPitch + rand(-0.04, 0.22), -0.15, 0.72);
      const cPitch1 = THREE.MathUtils.clamp(cPitch0 + rand(0.08, 0.28), 0.02, 0.80);
      const cLen = length * (depth === 3 ? rand(0.46, 0.60) : rand(0.48, 0.64)) * (1.04 - 0.18 * frac);
      const cR0 = Math.min(radii[idx] * 0.70, r0 * 0.64);
      growLimb(childStart, cYaw, cPitch0, cPitch1, cLen, Math.max(0.009, cR0), depth - 1, side * 0.25, cushionScale);
    }

    // Terminal continuation fork at branch tip so every outer limb splits into a lacy dark twig fork beneath its cushion
    const tipIdx = steps;
    const tipPos = pts[tipIdx];
    const tipDir = tipPos.clone().sub(pts[tipIdx - 1]).normalize();
    const tYaw = Math.atan2(tipDir.z, tipDir.x);
    const tPitch = Math.asin(THREE.MathUtils.clamp(tipDir.y, -0.8, 0.9));
    growLimb(
      tipPos,
      tYaw + rand(-0.32, 0.32),
      THREE.MathUtils.clamp(tPitch + rand(0.06, 0.20), 0.02, 0.72),
      THREE.MathUtils.clamp(tPitch + rand(0.14, 0.32), 0.06, 0.82),
      length * rand(0.42, 0.56),
      Math.max(0.008, radii[tipIdx] * 0.86),
      depth - 1,
      rand(-0.2, 0.2),
      cushionScale,
    );
  };

  // -------------------------------------------------------------------------
  // 1. Tall, Slender, Gently Sinuous Woodland Scots Pine Trunk (H ~ 15.8 m)
  //    Clean soaring lower/mid column transitioning from dark fissured base bark to glowing salmon-copper!
  // -------------------------------------------------------------------------
  const H = 15.6 + rand(-1.0, 1.4);
  const baseR = 0.245;
  const buttress = Array.from({ length: 5 }, (_, i) => (i / 5) * TAU + rand(-0.25, 0.25));
  const trunkSteps = 22;
  const trunkPts: THREE.Vector3[] = [];
  const trunkRadii: number[] = [];
  const bendX = wx * rand(0.32, 0.72);
  const bendZ = wz * rand(0.18, 0.42) + rand(-0.28, 0.28);
  const sCurve = rand(0.16, 0.34) * (R() < 0.5 ? 1 : -1);
  for (let i = 0; i <= trunkSteps; i++) {
    const t = i / trunkSteps;
    const y = -0.55 + (H + 0.55) * t;
    // Gentle organic woodland curvature (soaring pine column, never a stiff pole or low bonsai!)
    const sway = Math.sin(t * Math.PI * 1.65) * sCurve;
    const x = bendX * Math.pow(t, 1.45) + sway * wx - Math.sin(t * Math.PI) * 0.14 * wz;
    const z = bendZ * Math.pow(t, 1.45) + sway * wz + Math.sin(t * Math.PI * 1.35) * 0.18;
    trunkPts.push(v(x, y, z));
    trunkRadii.push(baseR * (1.0 - 0.78 * Math.pow(t, 0.88)));
  }
  branches.push({ pts: trunkPts, radii: trunkRadii, part: 0, depth: 4, buttress });

  const trunkAt = (frac: number) => {
    const idx = THREE.MathUtils.clamp(Math.round(frac * trunkSteps), 1, trunkSteps);
    return { pos: trunkPts[idx], r: trunkRadii[idx] };
  };

  // -------------------------------------------------------------------------
  // 2. Crisp Gnarled Bare Dead Twig Stubs Dotting the Clean Sunlit Mid-Trunk (42%..68% height)
  //    Signature woodland Scots Pine detail visible looking straight up the copper columns!
  // -------------------------------------------------------------------------
  const snagCount = 5 + Math.floor(R() * 3);
  for (let k = 0; k < snagCount; k++) {
    const frac = 0.40 + (k / Math.max(1, snagCount - 1)) * 0.27 + rand(-0.02, 0.02);
    const sAt = trunkAt(frac);
    const sYaw = k * 2.39996 + rand(-0.4, 0.4);
    const sLen = rand(0.28, 0.78);
    const sPts = curvePath(sAt.pos, sYaw, rand(-0.18, 0.24), rand(0.15, 0.65), sLen, 4, 0.28, rand(-0.35, 0.35), 4.0);
    const sRadii = makeRadii(Math.min(sAt.r * 0.26, 0.032), 0.006, 4);
    branches.push({ pts: sPts, radii: sRadii, part: 2.35, depth: 2 });
  }

  // -------------------------------------------------------------------------
  // 3. Subtle Upper-Crown Co-Dominant Fork (~76% height) so the high canopy dissolves organically
  // -------------------------------------------------------------------------
  {
    const fork = trunkAt(rand(0.74, 0.80));
    const coYaw = windYaw + rand(-0.65, 0.65);
    const coLen = rand(3.4, 4.4);
    const coPts = curvePath(fork.pos, coYaw, rand(0.72, 0.95), rand(0.45, 0.75), coLen, 9, 0.18, rand(-0.28, 0.28), 9.5);
    const coRadii = makeRadii(fork.r * 0.72, 0.028, 9);
    branches.push({ pts: coPts, radii: coRadii, part: 1, depth: 3 });

    // Crooked lacy sub-limbs fanning off the upper fork with generous sky breathing room
    const fMid = coPts[4];
    growLimb(fMid, coYaw + rand(-0.55, 0.55), rand(0.08, 0.28), rand(-0.04, 0.16), rand(1.9, 2.7), coRadii[4] * 0.68, 2, rand(-0.25, 0.25), 0.84);
    const fTip = coPts[coPts.length - 1];
    growLimb(fTip, coYaw + rand(-0.45, 0.45), rand(0.16, 0.38), rand(0.02, 0.20), rand(1.7, 2.4), coRadii[coRadii.length - 1] * 0.90, 2, rand(-0.25, 0.25), 0.88);
    growLimb(fTip, coYaw + (R() < 0.5 ? 1.15 : -1.15) + rand(-0.3, 0.3), rand(0.18, 0.36), rand(0.04, 0.20), rand(1.5, 2.2), coRadii[coRadii.length - 1] * 0.82, 2, rand(-0.2, 0.2), 0.84);
  }

  // -------------------------------------------------------------------------
  // 4. High Lacy Crown Limbs (66%..88% height): slender, crooked, irregular boughs with open sky windows!
  // -------------------------------------------------------------------------
  const crownFracs = [0.66, 0.71, 0.76, 0.81, 0.85];
  const crownBaseAz = windYaw + rand(-0.4, 0.4);
  for (let i = 0; i < crownFracs.length; i++) {
    const mAt = trunkAt(crownFracs[i] + rand(-0.015, 0.015));
    const az = crownBaseAz + i * 2.39996 + rand(-0.35, 0.35);
    const lee = 0.5 + 0.5 * Math.cos(az - windYaw);
    const len = rand(2.0, 3.0) * (0.80 + 0.30 * lee);
    const rLimb = Math.min(mAt.r * rand(0.50, 0.62), 0.068);
    const p0 = rand(0.06, 0.28);
    const p1 = rand(-0.04, 0.18);
    growLimb(mAt.pos, az, p0, p1, len, rLimb, 2, rand(-0.30, 0.30), 0.84);
  }

  // -------------------------------------------------------------------------
  // 5. High Airy Umbrella Crown Cap (88%..100% height): 5 lacy ascending limbs framing sky gaps from below!
  // -------------------------------------------------------------------------
  const topN = 5;
  const topBaseAz = windYaw + rand(-0.3, 0.3);
  for (let k = 0; k < topN; k++) {
    const frac = 0.88 + (k / (topN - 1)) * 0.115;
    const tAt = trunkAt(frac);
    const az = topBaseAz + (k / topN) * TAU + rand(-0.30, 0.30);
    const lee = 0.5 + 0.5 * Math.cos(az - windYaw);
    const len = rand(1.7, 2.5) * (0.82 + 0.28 * lee);
    const p0 = rand(0.28, 0.54);
    const p1 = rand(0.06, 0.26);
    growLimb(tAt.pos, az, p0, p1, len, Math.max(0.028, tAt.r * 0.78), 2, rand(-0.25, 0.25), 0.88);
  }

  return { branches, cushions };
}

/** Build one LOD BufferGeometry for a procedural Scots Pine (lod: 2 = Far, 1 = Mid, 0 = Close). */
function buildPineLodGeometry(skel: PineSkeleton, lod: 0 | 1 | 2, seed: number): THREE.BufferGeometry {
  const R = mulberry32(((seed + 71) * 1597334677 + lod * 997) >>> 0);
  const TAU = Math.PI * 2;
  const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

  const pos: number[] = [];
  const nor: number[] = [];
  const uv: number[] = [];
  const part: number[] = [];
  const girth: number[] = [];
  const aoAttr: number[] = [];
  const idx: number[] = [];

  const minBranchDepth = lod === 2 ? 2 : lod === 1 ? 1 : 0;

  // 1. Curved tapered tubular trunk, co-dominant limbs, dead snags & fine dark twigs
  const T = v(0, 1, 0), N = v(1, 0, 0), B = v(0, 0, 1), P = v(0, 0, 0);
  for (const br of skel.branches) {
    if (br.depth < minBranchDepth) continue;
    const nPts = br.pts.length;
    if (nPts < 2) continue;
    const radial = br.depth === 4
      ? (lod === 0 ? 14 : lod === 1 ? 9 : 6)
      : br.depth === 3
        ? (lod === 0 ? 9 : lod === 1 ? 6 : 4)
        : br.depth === 2
          ? (lod === 0 ? 6 : 4)
          : 3;

    const ringStride = radial + 1;
    const baseVert = pos.length / 3;
    let dist = 0;

    T.subVectors(br.pts[1], br.pts[0]).normalize();
    N.set(Math.abs(T.y) > 0.9 ? 1 : 0, Math.abs(T.y) > 0.9 ? 0 : 1, 0);
    N.addScaledVector(T, -N.dot(T)).normalize();

    for (let i = 0; i < nPts; i++) {
      if (i > 0) dist += br.pts[i].distanceTo(br.pts[i - 1]);
      if (i === nPts - 1) T.subVectors(br.pts[i], br.pts[i - 1]).normalize();
      else if (i > 0) T.subVectors(br.pts[i + 1], br.pts[i - 1]).normalize();
      N.addScaledVector(T, -N.dot(T));
      if (N.lengthSq() < 1e-6) N.set(1, 0, 0).addScaledVector(T, -T.x);
      N.normalize();
      B.crossVectors(T, N).normalize();

      const rBase = br.radii[i];
      const frac = i / (nPts - 1);
      for (let j = 0; j <= radial; j++) {
        const u = j / radial;
        const a = u * TAU;
        let r = rBase;
        if (br.buttress && frac < 0.25) {
          let flare = 0;
          for (const ba of br.buttress) flare += Math.pow(Math.max(0, Math.cos(a - ba)), 5);
          const fEnv = Math.pow(1 - frac / 0.25, 2.0);
          r *= 1 + fEnv * (0.14 + 0.34 * flare);
        }
        const ca = Math.cos(a), sa = Math.sin(a);
        const nx = N.x * ca + B.x * sa;
        const ny = N.y * ca + B.y * sa;
        const nz = N.z * ca + B.z * sa;
        P.set(br.pts[i].x + nx * r, br.pts[i].y + ny * r, br.pts[i].z + nz * r);
        pos.push(P.x, P.y, P.z);
        nor.push(nx, ny, nz);
        uv.push(u, dist);
        part.push(br.part);
        girth.push(rBase);
        aoAttr.push(1.0);
      }
    }

    for (let i = 0; i < nPts - 1; i++) {
      for (let j = 0; j < radial; j++) {
        const a = baseVert + i * ringStride + j;
        const b = a + ringStride;
        idx.push(a, a + 1, b, a + 1, b + 1, b);
      }
    }
  }

  // 2. Helper: crossed 3D V-dihedral bottle-brush Scots Pine spray (part = 4), modeled after Norway spruce shoots
  //    in foliage.ts but bushier, slightly longer-needled, and arching gently upward into cloudy pine cushions!
  const pushPineSpray = (
    p0: THREE.Vector3, dir: THREE.Vector3, len: number, halfW: number,
    tipLift: number, ao: number, sSeed: number, crossAngle = 0.62,
  ) => {
    const d = dir.clone().normalize();
    let side = v(0, 1, 0).cross(d);
    if (side.lengthSq() < 1e-4) side = v(1, 0, 0).cross(d);
    side.normalize();
    const up = d.clone().cross(side).normalize();
    const pMid = p0.clone().addScaledVector(d, len * 0.52).addScaledVector(up, tipLift * 0.28);
    const pTip = p0.clone().addScaledVector(d, len).addScaledVector(up, tipLift);

    const pushQ = (
      a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, dd: THREE.Vector3,
      n: THREE.Vector3, u0: number, u1: number, ao0: number, ao1: number,
    ) => {
      const k = pos.length / 3;
      const pts = [a, b, c, dd];
      const uvs: [number, number][] = [[u0, -0.5], [u0, 0.5], [u1, -0.5], [u1, 0.5]];
      const aos = [ao0, ao0, ao1, ao1];
      for (let i = 0; i < 4; i++) {
        pos.push(pts[i].x, pts[i].y, pts[i].z);
        nor.push(n.x, n.y, n.z);
        uv.push(uvs[i][0], uvs[i][1]);
        part.push(4);
        girth.push(sSeed);
        aoAttr.push(aos[i]);
      }
      idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
    };

    for (const sign of [-1, 1]) {
      const ca = Math.cos(sign * crossAngle), sa = Math.sin(sign * crossAngle);
      const wDir = side.clone().multiplyScalar(ca).addScaledVector(up, sa).normalize();
      const nDir = up.clone().multiplyScalar(ca).addScaledVector(side, -sa).add(v(0, 0.25, 0)).normalize();
      const w0 = halfW * 0.78, w1 = halfW * 1.04, w2 = halfW * 0.68;
      const ao0 = THREE.MathUtils.clamp(ao * 0.76, 0.28, 1.0);
      const ao1 = THREE.MathUtils.clamp(ao * 0.94, 0.32, 1.0);
      const ao2 = THREE.MathUtils.clamp(ao * 1.06, 0.36, 1.0);
      pushQ(
        p0.clone().addScaledVector(wDir, -w0), p0.clone().addScaledVector(wDir, w0),
        pMid.clone().addScaledVector(wDir, -w1), pMid.clone().addScaledVector(wDir, w1),
        nDir, 0, 0.52, ao0, ao1,
      );
      pushQ(
        pMid.clone().addScaledVector(wDir, -w1), pMid.clone().addScaledVector(wDir, w1),
        pTip.clone().addScaledVector(wDir, -w2), pTip.clone().addScaledVector(wDir, w2),
        nDir, 0.52, 1.0, ao1, ao2,
      );
    }
  };

  // Helper: slender crooked woody twig segment (part = 2) connecting forked conifer shoots
  const pushShootlet = (p0: THREE.Vector3, p1: THREE.Vector3, r0: number, r1: number) => {
    const d = p1.clone().sub(p0);
    if (d.lengthSq() < 1e-6) return;
    d.normalize();
    const s1 = v(0, 1, 0).cross(d);
    if (s1.lengthSq() < 1e-4) s1.set(1, 0, 0); else s1.normalize();
    const s2 = d.clone().cross(s1).normalize();
    for (const s of [s1, s2]) {
      const n = s === s1 ? s2 : s1;
      const k = pos.length / 3;
      const quad = [
        p0.clone().addScaledVector(s, -r0), p0.clone().addScaledVector(s, r0),
        p1.clone().addScaledVector(s, -r1), p1.clone().addScaledVector(s, r1),
      ];
      for (let i = 0; i < 4; i++) {
        pos.push(quad[i].x, quad[i].y, quad[i].z);
        nor.push(n.x, n.y, n.z);
        uv.push(i % 2, i < 2 ? 0 : 0.25);
        part.push(2);
        girth.push(r0);
        aoAttr.push(0.75);
      }
      idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
    }
  };

  // Helper: compact oval woody Scots Pine cone (part = 2.65, 6 tris) hanging tucked under outer twig forks
  const pushPineCone = (top: THREE.Vector3, len: number, rad: number, cSeed: number) => {
    const midY = top.y - len * 0.46;
    const bot = v(top.x + 0.005, top.y - len, top.z);
    const ring: THREE.Vector3[] = [];
    for (let k = 0; k < 3; k++) {
      const a = (k / 3) * TAU + cSeed * TAU;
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
        part.push(2.65);
        girth.push(cSeed);
        aoAttr.push(0.78);
      }
      idx.push(k, k + 1, k + 2);
    };
    for (let k = 0; k < 3; k++) {
      const r0 = ring[k], r1 = ring[(k + 1) % 3];
      pushTri(top, r0, r1, [0, 0], [0.46, -0.5], [0.46, 0.5]);
      pushTri(r0, bot, r1, [0.46, -0.5], [1, 0], [0.46, 0.5]);
    }
  };

  // Helper: individual 3D slender pine needle blade (part = 3) for Close LOD 0 bottle-brush shoots
  const pushNeedle = (base: THREE.Vector3, dir: THREE.Vector3, len: number, halfW: number, ao: number, tone: number) => {
    const upRef = Math.abs(dir.y) > 0.9 ? v(1, 0, 0) : v(0, 1, 0);
    const side = upRef.clone().cross(dir).normalize();
    const nVec = dir.clone().cross(side).normalize().add(v(0, 0.40, 0)).normalize();
    const tip = base.clone().addScaledVector(dir, len);
    const k = pos.length / 3;
    const pts = [
      base.clone().addScaledVector(side, -halfW),
      base.clone().addScaledVector(side, halfW),
      tip.clone().addScaledVector(side, -halfW * 0.22),
      tip.clone().addScaledVector(side, halfW * 0.22),
    ];
    const uvs: [number, number][] = [[-1, 0], [1, 0], [-1, 1], [1, 1]];
    for (let i = 0; i < 4; i++) {
      pos.push(pts[i].x, pts[i].y, pts[i].z);
      nor.push(nVec.x, nVec.y, nVec.z);
      uv.push(uvs[i][0], uvs[i][1]);
      part.push(3);
      girth.push(tone);
      aoAttr.push(ao);
    }
    idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
  };

  // Helper: wrap a 3D woody pine twig segment (p0 -> pMid -> pEnd) in true forward-sweeping bottle-brush pine needles!
  const populateBottleBrushTwig = (
    p0: THREE.Vector3, pMid: THREE.Vector3, pEnd: THREE.Vector3,
    nNeedles: number, ao: number,
  ) => {
    const dirA = pMid.clone().sub(p0).normalize();
    const dirB = pEnd.clone().sub(pMid).normalize();
    let sRef = v(0, 1, 0).cross(dirA);
    if (sRef.lengthSq() < 1e-4) sRef = v(1, 0, 0).cross(dirA);
    sRef.normalize();
    const uRef = dirA.clone().cross(sRef).normalize();

    for (let k = 0; k < nNeedles; k++) {
      // Cluster needles dense along the outer 85% of the shoot, sweeping forward at ~44 deg all round the stem!
      const u = 0.14 + 0.86 * ((k + 0.35 + 0.30 * R()) / nNeedles);
      const base = u < 0.5 ? p0.clone().lerp(pMid, u * 2) : pMid.clone().lerp(pEnd, (u - 0.5) * 2);
      const dStem = u < 0.5 ? dirA : dirB;
      const phi = k * 2.39996 + R() * 0.45;
      const radial = sRef.clone().multiplyScalar(Math.cos(phi)).addScaledVector(uRef, Math.sin(phi));
      const nDir = dStem.clone().multiplyScalar(0.62 + 0.16 * u).addScaledVector(radial, 0.78 - 0.14 * u).normalize();
      const nLen = (0.064 + 0.032 * R()) * (1.0 - 0.22 * u * u); // true Scots pine needles (~6-9.5 cm, bushier than spruce)
      const nW = 0.0050 + 0.0020 * R();
      const nAo = THREE.MathUtils.clamp(ao * (0.76 + 0.28 * Math.max(0, radial.y * 0.5 + 0.5)), 0.30, 1.0);
      pushNeedle(base.clone().addScaledVector(radial, 0.004), nDir, nLen, nW, nAo, R());
    }
  };

  // 3. Populate forked, forward-sweeping bottle-brush Scots Pine shoots across all 3 LODs
  //    (matching Norway spruce's botanical shoot anatomy, knitted horizontally into lush, slightly cloudy pine boughs!)
  for (let li = 0; li < skel.cushions.length; li++) {
    const lobe = skel.cushions[li];
    // Gently horizontal forward spray basis so overlapping bottle-brush shoots knit into tiered pine clouds!
    const fwd = v(lobe.dir.x, THREE.MathUtils.clamp(lobe.dir.y * 0.24 + 0.04, -0.08, 0.22), lobe.dir.z).normalize();
    let side = v(0, 1, 0).cross(fwd);
    if (side.lengthSq() < 1e-4) side = v(1, 0, 0).cross(fwd);
    side.normalize();
    const up = fwd.clone().cross(side).normalize();

    const mainLen = lobe.rx * (1.16 + 0.22 * R());
    const mainLift = lobe.ry * (0.20 + 0.14 * R());
    const p0 = lobe.pos.clone();
    const pMid = p0.clone().addScaledVector(fwd, mainLen * 0.50).addScaledVector(up, mainLift * 0.28);
    const pTip = p0.clone().addScaledVector(fwd, mainLen).addScaledVector(up, mainLift);

    // Alternating forward-angled secondary pine shoot forks + broad horizontal flanking & domed upper crown shoots
    const sideStops: [number, number, number, number][] = [
      // [u along leader, sideSign, yawSpread, pitchLift]
      [0.14, 1, 0.86, 0.05],
      [0.28, -1, 0.84, 0.07],
      [0.46, 1, 0.72, 0.14],
      [0.62, -1, 0.68, 0.13],
      [0.34, 0, 0.24, 0.28],  // domed upper-mid cloudy pine shoot
      [0.58, 0, -0.24, 0.24], // domed upper-outer cloudy pine shoot
    ];

    const pointOnMain = (u: number) =>
      u < 0.5 ? p0.clone().lerp(pMid, u * 2) : pMid.clone().lerp(pTip, (u - 0.5) * 2);

    if (lod === 2) {
      // Far LOD 2 (> 13.5 m): 1 broad central bushy V-dihedral pine spray + 2 wide flanking sprays (~2.3x fewer tris!)
      pushPineSpray(p0, fwd, mainLen * 1.12, lobe.rx * 0.52, mainLift, lobe.ao * 0.96, R(), 0.64);
      const farStops: [number, number, number, number][] = [
        [0.24, 1, 0.84, 0.12],
        [0.36, -1, 0.82, 0.14],
      ];
      for (let i = 0; i < farStops.length; i++) {
        const [u, sgn, spread, liftP] = farStops[i];
        const q0 = pointOnMain(u);
        const sDir = fwd.clone().multiplyScalar(0.76)
          .addScaledVector(side, sgn * (spread + (R() - 0.5) * 0.18))
          .addScaledVector(up, liftP + (R() - 0.5) * 0.08)
          .normalize();
        const sLen = mainLen * (0.82 - 0.14 * u) * (0.88 + 0.24 * R());
        const sLift = lobe.ry * (0.16 + 0.14 * R());
        const sAo = lobe.ao * (0.90 + 0.14 * u);
        pushPineSpray(q0, sDir, sLen, lobe.rx * 0.44, sLift, sAo, R(), 0.66);
      }
    } else if (lod === 1) {
      // Mid LOD 1 (0..13.5 m): primary woody shoot + 4 broad overlapping V-dihedral bottle-brush sprays + occasional cone
      pushShootlet(p0, pTip, 0.010, 0.003);
      pushPineSpray(p0, fwd, mainLen * 1.08, lobe.rx * 0.42, mainLift, lobe.ao * 0.96, R(), 0.62);

      const nForks = COARSE ? 3 : 4;
      for (let i = 0; i < nForks; i++) {
        const [u, sgn, spread, liftP] = sideStops[i];
        const q0 = pointOnMain(u);
        const sDir = fwd.clone().multiplyScalar(0.74)
          .addScaledVector(side, sgn * (spread + (R() - 0.5) * 0.18))
          .addScaledVector(up, liftP + (R() - 0.5) * 0.09)
          .normalize();
        const sLen = mainLen * (0.80 - 0.16 * u) * (0.88 + 0.24 * R());
        const sLift = lobe.ry * (0.14 + 0.14 * R());
        const sAo = lobe.ao * (0.88 + 0.16 * u);
        pushPineSpray(q0, sDir, sLen * 1.08, lobe.rx * (0.37 + 0.07 * (1 - u)), sLift, sAo, R(), 0.64);
      }

      // Occasional compact oval woody Scots Pine cone tucked under outer forks
      if (!COARSE && R() < 0.25) {
        const cPos = pointOnMain(0.45 + 0.25 * R()).add(v(0, -0.014, 0));
        pushPineCone(cPos, 0.056 + 0.016 * R(), 0.022 + 0.005 * R(), R());
      }
    } else {
      // Close LOD 0: the EXACT same forked forward-sweeping woody twigs wrapped in genuine 3D bottle-brush pine
      // needles pointing forward along every twig + soft inner V-dihedral pine volume + tucked pine cones!
      pushShootlet(p0, pMid, 0.011, 0.007);
      pushShootlet(pMid, pTip, 0.007, 0.003);
      pushPineSpray(p0, fwd, mainLen * 1.00, lobe.rx * 0.32, mainLift, lobe.ao * 0.92, R(), 0.62);
      populateBottleBrushTwig(p0, pMid, pTip, COARSE ? 12 : 24, lobe.ao * 0.98);

      const nForks = COARSE ? 4 : sideStops.length;
      for (let i = 0; i < nForks; i++) {
        const [u, sgn, spread, liftP] = sideStops[i];
        const q0 = pointOnMain(u);
        const sDir = fwd.clone().multiplyScalar(0.74)
          .addScaledVector(side, sgn * (spread + (R() - 0.5) * 0.18))
          .addScaledVector(up, liftP + (R() - 0.5) * 0.09)
          .normalize();
        const sLen = mainLen * (0.74 - 0.18 * u) * (0.88 + 0.26 * R());
        const sLift = lobe.ry * (0.14 + 0.14 * R());
        const qMid = q0.clone().addScaledVector(sDir, sLen * 0.50).addScaledVector(up, sLift * 0.28);
        const qEnd = q0.clone().addScaledVector(sDir, sLen * 0.92).addScaledVector(up, sLift * 0.88);
        pushShootlet(q0, qMid, 0.006, 0.0035);
        pushShootlet(qMid, qEnd, 0.0035, 0.0018);
        const sAo = lobe.ao * (sgn === 0 ? 1.08 : 0.88 + 0.16 * u);
        // Inner soft pine spray preserves full cloudy silhouette across LOD transitions
        pushPineSpray(q0, sDir, sLen * 0.98, lobe.rx * (0.28 + 0.06 * (1 - u)), sLift, sAo * 0.92, R(), 0.64);
        // True 3D bottle-brush pine needles sweeping forward around every forked twig!
        populateBottleBrushTwig(q0, qMid, qEnd, COARSE ? 10 : 20, sAo);
      }

      if (!COARSE && R() < 0.45) {
        const cPos = pointOnMain(0.42 + 0.28 * R()).add(v(0, -0.014, 0));
        pushPineCone(cPos, 0.058 + 0.018 * R(), 0.023 + 0.005 * R(), R());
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

export interface PineLodGeos {
  far: THREE.BufferGeometry;
  mid: THREE.BufferGeometry;
  close: THREE.BufferGeometry;
  dispose: () => void;
}

/** Build all 3 LOD geometries for a sculptural Nordic Scots Pine from a seed. */
export function buildPineLods(seed = 27): PineLodGeos {
  const skel = generatePineSkeleton(seed);
  const far = buildPineLodGeometry(skel, 2, seed);
  const mid = buildPineLodGeometry(skel, 1, seed);
  const close = buildPineLodGeometry(skel, 0, seed);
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

let cachedForestPineLods: { far: THREE.BufferGeometry; mid: THREE.BufferGeometry; close: THREE.BufferGeometry | null }[] | null = null;
function getForestPineLods() {
  if (!cachedForestPineLods) {
    // Live forest never uses 100k-tri Close LOD 0 overhead; skip building it to save ~300k tris of startup build & VRAM!
    cachedForestPineLods = [27, 63, 91].map((s) => {
      const skel = generatePineSkeleton(s);
      return {
        far: buildPineLodGeometry(skel, 2, s),
        mid: buildPineLodGeometry(skel, 1, s),
        close: PINE_NEAR > 0 ? buildPineLodGeometry(skel, 0, s) : null,
      };
    });
  }
  return cachedForestPineLods;
}

export function createPineMaterial(setup: (m: THREE.ShaderMaterial) => void, preview = false) {
  const material = new THREE.ShaderMaterial({
    vertexShader,
    fragmentShader,
    side: THREE.DoubleSide,
    uniforms: {},
    defines: preview ? { NO_SIL_FADE: 1 } : {},
  });
  setup(material);
  return material;
}

/**
 * Live-forest Scots Pine manager: renders all pine trunks (`!t.birch && !t.spruce`) from `trees.trunks`
 * using 2 organic curving/forking procedural variants × 3 true instanced LODs (far / mid / close).
 */
export class Pines {
  readonly root = new THREE.Group();
  private variants: { far: THREE.InstancedMesh; mid: THREE.InstancedMesh; close: THREE.InstancedMesh | null }[];
  private placed: Trunk[] | null = null;
  private sortedAt = new THREE.Vector2(Infinity, Infinity);

  constructor(setup: (m: THREE.ShaderMaterial) => void) {
    const material = createPineMaterial(setup, false);
    const lodSets = getForestPineLods();
    const make = (geo: THREE.BufferGeometry) => {
      const m = new THREE.InstancedMesh(geo, material, MAX);
      m.count = 0;
      m.frustumCulled = false;
      this.root.add(m);
      return m;
    };
    this.variants = lodSets.map((lods) => ({
      far: make(lods.far),
      mid: make(lods.mid),
      close: lods.close ? make(lods.close) : null,
    }));
  }

  update(trunks: Trunk[], px: number, pz: number) {
    if (trunks === this.placed && Math.hypot(px - this.sortedAt.x, pz - this.sortedAt.y) < 0.75) return;
    this.placed = trunks;
    this.sortedAt.set(px, pz);

    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3();
    const counts = this.variants.map(() => [0, 0, 0]);
    for (const t of trunks) {
      if (t.birch || t.spruce) continue;
      const hash = Math.abs(Math.imul(Math.round(t.x * 10), 0x45d9f3b) ^ Math.imul(Math.round(t.z * 10), 0x119de1f3));
      const vi = hash % this.variants.length;
      const d = Math.hypot(t.x - px, t.z - pz);
      const lv = (PINE_NEAR > 0 && this.variants[vi].close && d < PINE_NEAR) ? 0 : d < PINE_MID ? 1 : 2;
      const slot = counts[vi];
      if (slot[lv] >= MAX) continue;
      // Scale naturally from trunk's height/radius (~13.5..19.5 m tall cathedral woodland Scots Pines!)
      const sy = THREE.MathUtils.clamp(t.h * 2.02, 0.84, 1.24);
      const sr = THREE.MathUtils.clamp((t.r / 0.22) * 0.94, 0.78, 1.24);
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), t.turn);
      s.set(sr, sy, sr);
      p.set(t.x, trunkFoot(t), t.z);
      m.compose(p, q, s);
      const mesh = lv === 0 ? this.variants[vi].close! : lv === 1 ? this.variants[vi].mid : this.variants[vi].far;
      mesh.setMatrixAt(slot[lv]++, m);
    }
    for (let vi = 0; vi < this.variants.length; vi++) {
      const vSet = this.variants[vi];
      if (vSet.close) { vSet.close.count = counts[vi][0]; vSet.close.instanceMatrix.needsUpdate = true; }
      vSet.mid.count = counts[vi][1];
      vSet.far.count = counts[vi][2];
      vSet.mid.instanceMatrix.needsUpdate = vSet.far.instanceMatrix.needsUpdate = true;
    }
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
  // Gentle slow woodland breeze swaying outer pine-needle sprays & needles
  if (_part > 2.85) {
    float ph = _girth * 35.0 + wp.x * 0.4 + wp.z * 0.3;
    float amp = _part > 3.5 ? 0.018 * uv.x : 0.014 * uv.y;
    wp.xyz += vec3(sin(uTime * 0.95 + ph), sin(uTime * 1.25 + ph * 1.3) * 0.4, cos(uTime * 0.85 + ph)) * amp;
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
float nb(float k, vec2 b, float C, vec2 o) {
  return mix(n21(b * k + o), n21((b - vec2(C, 0.0)) * k + o), smoothstep(0.9, 1.0, vUv.x));
}

// Feathery forward-sweeping Scots Pine bottle-brush shoot shader (modeled directly on Norway spruce's needle
// shader in foliage.ts, slightly bushier/rounder at the tip so overlapping shoots form cloudy pine cushions!).
// UV: u (0..1 along twig from base to bushy tip), a (-0.5..0.5 across needle brush).
// Returns vec4(hit, isWood, needleLight 0..1, outerEdge 0..1).
vec4 pineSpray(vec2 uv, float seed, out vec2 bump) {
  bump = vec2(0.0);
  float u = uv.x, a = uv.y, aa = abs(a);
  if (u < 0.01 || u > 0.99 || aa > 0.50) return vec4(0.0);
  float px = length(fwidth(uv));
  float detail = 1.0 - smoothstep(0.014, 0.09, px);
  float sSeed = seed * 43.7;
  float sideSign = a >= 0.0 ? 1.0 : -1.0;

  // Bushy, rounded-tip bottle-brush silhouette (fuller & slightly cloudier than spruce's sharp spire!)
  float asym = 0.78 + 0.40 * n21(vec2(u * 6.5, sSeed + (a >= 0.0 ? 5.1 : 17.9)));
  float tipRound = sqrt(clamp(1.0 - pow(max(0.0, (u - 0.62) / 0.38), 2.0), 0.0, 1.0));
  float baseRamp = smoothstep(0.0, 0.14, u);
  // Subtle billowing side-tuft undulations along the shoot (like forked bottle-brush pine clusters!)
  float uAng = u - aa * 0.56 + (a >= 0.0 ? 0.0 : 0.08);
  float tuftWave = 0.5 + 0.5 * sin(uAng * 26.0 + n21(vec2(uAng * 7.0, a * 5.0 + sSeed)) * 2.2);
  float env = 0.47 * (0.20 + 0.80 * baseRamp * (0.35 + 0.65 * tipRound)) * asym * mix(0.76, 1.08, tuftWave);
  float e = aa / max(env, 1e-3);
  if (e > 1.04) return vec4(0.0);

  // Central dark woody pine shoot stem
  float twigW = mix(0.036, 0.010, u);
  float isWood = (1.0 - smoothstep(twigW * 0.4, twigW + px, aa)) * step(u, 0.90);

  // Dense forward-sweeping pine-needle bristles (~45 deg forward along the shoot, just like Norway spruce!)
  vec2 np = vec2((u - aa * 0.64) * 58.0, a * 86.0 + u * 20.0 * sideSign);
  float b1 = n21(np + sSeed);
  float b2 = n21(np * 2.25 + sSeed * 1.9);
  float needles = mix(0.50, b1 * 0.54 + b2 * 0.46, detail);

  // Airy, lacy pine core near the twig so sky shines crisply through outer feathery needles when seen from below!
  float subLobe = 0.50 + 0.60 * n21(vec2((u - aa * 0.42) * 14.0, a * 7.0 + sSeed));
  float core = (1.0 - smoothstep(0.06, 0.74, e)) * 0.48;
  float cut = core + subLobe * 0.34 + tuftWave * 0.14 + (needles - 0.5) * 0.70 - mix(0.46, 0.80, smoothstep(0.08, 0.88, e));
  if (cut < 0.0 && isWood < 0.5) return vec4(0.0);

  bump = vec2(b1 - 0.5, b2 - 0.5) * 0.72 * detail;
  float lit = clamp(0.18 + u * 0.32 + needles * 0.40 + smoothstep(0.25, 0.95, e) * 0.16, 0.0, 1.0);
  return vec4(1.0, isWood * (1.0 - smoothstep(0.04, 0.18, cut)), lit, clamp(e, 0.0, 1.0));
}

void main() {
  vec4 bq = vec4(0.0);
  vec2 sprayBump = vec2(0.0);
  if (vPart > 3.5) {
    bq = pineSpray(vUv, vGirth, sprayBump);
    if (bq.x < 0.5) discard;
  }
  DEPTH_ONLY
  vec3 N = normalize(vNormal);
  vec3 V = normalize(cameraPosition - vWorldPos);
  vec3 L = normalize(uLightDir);
  if (dot(N, V) < 0.0) N = -N;
  if (vPart > 3.5) {
    vec3 T = normalize(cross(N, abs(N.y) > 0.9 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0)));
    vec3 B = cross(N, T);
    N = normalize(N + T * sprayBump.x * 0.60 + B * sprayBump.y * 0.60 + vec3(0.0, 0.18, 0.0));
  }
  float shadow = shadowAt(vWorldPos, N);
  float sun = sunIn(shadow);
  vec3 c;

  if (vPart > 2.85) {
    // Authentic Scots Pine blue-sage / forest-pine needles (matching Norway spruce's crisp natural needles, slightly sage-pine!)
    vec3 deepPine = vec3(0.011, 0.026, 0.015);
    vec3 midPine = vec3(0.026, 0.058, 0.026);
    vec3 litPine = vec3(0.056, 0.098, 0.036);
    vec3 twigCol = vec3(0.068, 0.046, 0.030);
    float hFactor = clamp(vAo, 0.28, 1.0);
    vec3 col;
    float thin = 0.35;
    if (vPart > 3.5) {
      col = mix(deepPine, midPine, bq.z);
      col = mix(col, litPine, smoothstep(0.45, 0.95, hFactor) * bq.z * 0.72);
      col = mix(col, twigCol, bq.y);
      thin = (1.0 - bq.y) * (0.16 + 0.38 * smoothstep(0.25, 0.95, bq.w));
    } else {
      col = mix(deepPine, midPine, clamp(vUv.y * 0.65 + vGirth * 0.35, 0.0, 1.0));
      col = mix(col, litPine, smoothstep(0.46, 0.95, hFactor) * vUv.y * 0.74);
      thin = 0.42;
    }
    float occ = mix(0.56, 1.08, hFactor);
    float diff = max(dot(N, L), 0.0) * 0.74 + 0.26;
    float thru = pow(max(dot(-V, L), 0.0), 3.0) * thin * (0.45 + 0.55 * hFactor);
    c = col * occ * (0.46 * skyTint(N, 1.0) * mix(0.68, 1.0, sun) + 1.22 * diff * shadow)
      + col * vec3(1.30, 1.12, 0.52) * thru * shadow * 1.15;
    c += rimLight(N, V) * col * 0.80 * hFactor * rimShade(shadow);
  } else if (vPart > 2.50) {
    // Compact oval woody Scots Pine cones with overlapping diamond scales (matching media_1796036343463_e358ab9f.jpg!)
    float sc = sin(vUv.x * 34.0 + vUv.y * 16.0) * sin(vUv.x * 34.0 - vUv.y * 16.0);
    float scaleShade = 0.70 + 0.38 * smoothstep(-0.3, 0.6, sc);
    vec3 col = mix(vec3(0.085, 0.052, 0.028), vec3(0.185, 0.118, 0.062), scaleShade * (0.72 + 0.28 * vUv.x));
    float diff = max(dot(N, L), 0.0) * 0.75 + 0.25;
    c = col * (0.38 * skyTint(N, 1.0) + 1.30 * diff * shadow);
  } else {
    // Scots Pine bark: dark charcoal-brown furrowed lower trunk -> muted flaky reddish-copper upper trunk & limbs
    // -> deep charcoal-umber fine dark twigs silhouetted under every foliage cushion (matching scots_pine_ref.jpg!)
    float C = 6.2831853 * max(vGirth, 0.004) * vScale;
    vec2 b = vec2(vUv.x * C, vUv.y * vScale);
    float hAbove = vWorldPos.y - vFootY;
    float barkN = nb(10.0, b * vec2(1.0, 0.22), C, vec2(2.3, 1.1));
    float plate = smoothstep(0.24, 0.68, barkN);
    float crack = smoothstep(0.18, 0.44, abs(nb(16.0, b * vec2(1.0, 0.14), C, vec2(7.1, 3.4)) - 0.5) * 2.0);

    vec3 darkLower = mix(vec3(0.028, 0.024, 0.022), vec3(0.115, 0.098, 0.082), plate * crack);
    // Luminous flaky golden-ochre / warm salmon-copper upper woodland pine bark (glows in sun looking up!)
    vec3 upperCopper = mix(vec3(0.135, 0.068, 0.034), vec3(0.310, 0.168, 0.078), plate * (0.42 + 0.58 * crack));
    // Deep charcoal-umber fine twigs silhouetted cleanly against the sky under the high lacy crowns
    vec3 darkTwig = mix(vec3(0.028, 0.022, 0.018), vec3(0.064, 0.048, 0.036), plate);
    vec3 deadSnag = mix(vec3(0.075, 0.070, 0.064), vec3(0.145, 0.132, 0.118), plate);

    float copperZone = smoothstep(3.2 * vScale, 6.0 * vScale, hAbove);
    vec3 col = mix(darkLower, upperCopper, copperZone);
    if (vPart > 2.25) {
      col = deadSnag;
    } else if (vPart > 1.5) {
      // Fine branches & twigs darken cleanly to deep charcoal-umber under the foliage pads
      col = mix(upperCopper * 0.72, darkTwig, smoothstep(0.048, 0.018, vGirth));
    } else if (vPart > 0.5) {
      // Primary limbs carry muted copper near trunk, darkening smoothly toward outer forks
      col = mix(upperCopper, darkTwig, smoothstep(0.095, 0.028, vGirth) * 0.62);
    }

    // Subtle olive moss clinging low on shaded trunk base
    float side = 0.5 + 0.5 * dot(normalize(vec3(N.x, 0.0, N.z) + 1e-4), normalize(vec3(-L.x, 0.0, -L.z)));
    float low = 1.0 - smoothstep(0.3, 1.8 * vScale, hAbove);
    col = mix(col, vec3(0.048, 0.076, 0.020), side * low * (1.0 - crack * 0.5) * 0.55);

    float diff = max(dot(N, L), 0.0) * 0.78 + 0.22;
    c = col * (mix(0.34, 0.48, sun) * skyTint(N, 1.0) + 1.38 * diff * shadow);
    c += rimLight(N, V) * col * 0.7 * rimShade(shadow);
  }

  #ifndef NO_SIL_FADE
  vec3 sil = vec3(0.008, 0.009, 0.008) * (0.65 + 0.35 * skyTint(N, 1.0));
  c = mix(c, sil, smoothstep(${(TREE_RANGE - 6.0).toFixed(1)}, ${(TREE_RANGE - 0.5).toFixed(1)}, distance(cameraPosition, vWorldPos)));
  #endif
  gl_FragColor = vec4(tonemap(grade(c)), 1.0);
  #include <colorspace_fragment>
}
`;
