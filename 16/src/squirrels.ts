// Eurasian red squirrels (ekorre, Sciurus vulgaris): shy woodland squirrels foraging on the mossy hills
// and spiralling up spruce trunks. Uses a 14-bone linear-blend-skinned rig, one seamless body-neck-head
// mesh, fine anisotropic 24-layer shell fur with realistic agouti autumn/winter coloration, and true
// squirrel wildlife motion (4-phase half-bound gallop, saccadic twitchy idle, bark scramble, head-down perch).
import * as THREE from 'three';
import { mossLighting } from './shaders';
import { groundHeight, mossAt, puddleAt } from './world';
import { trunkFoot, trunkRadius, type Trunk } from './trees';
import { COARSE } from './perf';

const coarse = COARSE;
const COUNT = coarse ? 1 : 3;
const FUR_SHELLS = coarse ? 6 : 24;
const BONE_COUNT = 14;
const ALERT_DIST = 4.4;
const FLEE_DIST = 3.4;

type State = 'forage' | 'alert' | 'flee' | 'climb' | 'perch';
export type AnimMode = 'sit' | 'alert' | 'bound' | 'climb' | 'perch';

// ---- 14-bone hierarchical squirrel rig (neutral semi-crouched bind pose, facing +Z, feet at y = 0)
const B_PELVIS = 0, B_SPINE = 1, B_CHEST = 2, B_NECK = 3, B_HEAD = 4;
const B_TAIL0 = 5, B_TAIL1 = 6, B_TAIL2 = 7;
const B_THIGH_L = 8, B_FOOT_L = 9, B_THIGH_R = 10, B_FOOT_R = 11;
const B_ARM_L = 12, B_ARM_R = 13;

const BONE_PARENT = [-1, 0, 1, 2, 3, 0, 5, 6, 0, 8, 0, 10, 2, 2];
const BONE_REST: [number, number, number][] = [
  [0, 0.068, -0.050],       // 0 pelvis
  [0, 0.084, -0.008],       // 1 spine
  [0, 0.094, 0.034],        // 2 chest
  [0, 0.108, 0.062],        // 3 neck
  [0, 0.124, 0.082],        // 4 head
  [0, 0.060, -0.076],       // 5 tail0
  [0, 0.122, -0.144],       // 6 tail1
  [0, 0.208, -0.136],       // 7 tail2
  [0.018, 0.062, -0.044],   // 8 thighL
  [0.024, 0.014, -0.050],   // 9 footL
  [-0.018, 0.062, -0.044],  // 10 thighR
  [-0.024, 0.014, -0.050],  // 11 footR
  [0.016, 0.082, 0.040],    // 12 armL
  [-0.016, 0.082, 0.040],   // 13 armR
];

interface PoseParams {
  mode: AnimMode;
  phase: number;
  time: number;
  headYaw: number;
  headPitch: number;
  headRoll: number;
  tailFlick: number;
  spored: number;
  seed: number;
}

// Reusable scratch objects for zero-allocation bone evaluation
const _local = Array.from({ length: BONE_COUNT }, () => new THREE.Matrix4());
const _world = Array.from({ length: BONE_COUNT }, () => new THREE.Matrix4());
const _invBind = BONE_REST.map(([x, y, z]) => new THREE.Matrix4().makeTranslation(-x, -y, -z));
const _rot = Array.from({ length: BONE_COUNT }, () => new THREE.Euler(0, 0, 0, 'YXZ'));
const _off = Array.from({ length: BONE_COUNT }, () => new THREE.Vector3());
const _q = new THREE.Quaternion();
const _v = new THREE.Vector3();
const _s1 = new THREE.Vector3(1, 1, 1);

/** Evaluate all 14 hierarchical skinning matrices for the requested wildlife pose/animation. */
function evalBones(out: THREE.Matrix4[], p: PoseParams) {
  for (let i = 0; i < BONE_COUNT; i++) {
    _rot[i].set(0, 0, 0, 'YXZ');
    _off[i].set(0, 0, 0);
  }
  const { mode, phase: ph, time: t, headYaw, headPitch, headRoll, tailFlick, spored, seed } = p;
  const breath = Math.sin(t * 4.2 + seed) * 0.028;
  const shiver = Math.sin(t * 54 + seed) * 0.09 * THREE.MathUtils.smoothstep(spored, 0.65, 1.0);

  // Crisp red-squirrel tail flick wave (short sharp whip bursts instead of constant slow sine)
  const flickWave = (lag: number) => {
    const w = Math.sin(t * (7.5 + tailFlick * 5.5) + seed - lag);
    return Math.sign(w) * Math.pow(Math.abs(w), 1.8) * (0.06 + 0.34 * tailFlick);
  };

  if (mode === 'sit' || mode === 'alert') {
    const al = mode === 'alert' ? 1 : 0;
    // Cozy curved squirrel sitting C-arch (haunches settled low, rounded back, head tucked comfortably over paws)
    const sitTilt = -0.58 - al * 0.10;
    _off[B_PELVIS].set(0, -0.014 + al * 0.006, 0);
    _rot[B_PELVIS].set(sitTilt, 0, shiver * 0.4);
    _rot[B_SPINE].set(0.18 + breath - al * 0.06, 0, shiver);
    _rot[B_CHEST].set(0.24 - al * 0.04 - breath * 0.5, 0, -shiver * 0.7);
    _rot[B_NECK].set(0.12 + al * 0.08 + headPitch * 0.35, headYaw * 0.38, headRoll * 0.3);
    _rot[B_HEAD].set(0.06 + headPitch * 0.65, headYaw * 0.62, headRoll * 0.7 + shiver * 0.6);

    // Hind legs tucked naturally beneath the rounded haunches with feet planted flat on y = 0
    _rot[B_THIGH_L].set(-sitTilt - 0.04, -0.10, 0.08);
    _rot[B_THIGH_R].set(-sitTilt - 0.04, 0.10, -0.08);
    _rot[B_FOOT_L].set(0.04, -0.08, -0.06);
    _rot[B_FOOT_R].set(0.04, 0.08, 0.06);

    // Forepaws tucked naturally near the chest/chin; cute rapid nibbling fidgets when foraging
    const nibCycle = Math.max(0, Math.sin(t * 0.85 + seed * 1.7) - 0.15) * (1 - al);
    const nibL = Math.sin(t * 16 + seed) * 0.10 * nibCycle;
    const nibR = Math.sin(t * 16 + seed + 1.4) * 0.10 * nibCycle;
    _rot[B_ARM_L].set(-0.32 - al * 0.16 + nibL, -0.22, -0.10);
    _rot[B_ARM_R].set(-0.32 - al * 0.16 + nibR, 0.22, 0.10);

    // Tail rises gracefully behind the curved back with crisp alert flicks
    const f0 = flickWave(0), f1 = flickWave(0.7), f2 = flickWave(1.4);
    const sway = Math.sin(t * 3.2 + seed) * (0.04 + 0.12 * tailFlick);
    _rot[B_TAIL0].set(-sitTilt * 0.82 + f0 * 0.55, sway, 0);
    _rot[B_TAIL1].set(0.10 + f1 * 0.75, sway * 0.8, 0);
    _rot[B_TAIL2].set(0.14 + f2 * 0.95, sway * 0.6, 0);
  } else if (mode === 'bound') {
    // True 4-phase squirrel half-bound gallop:
    // ext = +1 -> stretched airborne extension; ext = -1 -> tightly coiled C-curve gather
    const ext = Math.sin(ph);
    const vel = Math.cos(ph);
    const air = Math.max(0, Math.sin(ph - 0.35));

    // Horizontal running posture: pelvis drops low in gather, springs up in airborne stretch
    _off[B_PELVIS].set(0, -0.008 + air * 0.050, ext * 0.012);
    _rot[B_PELVIS].set(0.06 - vel * 0.20 - ext * 0.14, 0, shiver * 0.3);
    // Spine arches tightly when coiled (ext = -1) and flattens completely straight when airborne (ext = +1)
    _rot[B_SPINE].set(0.14 - ext * 0.34, 0, shiver * 0.5);
    _rot[B_CHEST].set(0.10 - ext * 0.18, 0, 0);
    // Neck + head counter-stabilize so the eyes stay locked level straight ahead!
    _rot[B_NECK].set(-0.14 + ext * 0.28 + vel * 0.10, headYaw * 0.3, 0);
    _rot[B_HEAD].set(-0.14 + ext * 0.24 + vel * 0.08, headYaw * 0.5, 0);

    // Hind legs: +rx kicks backward on push-off, -rx tucks forward beneath belly on gather!
    // Foot ALWAYS counter-pitches positively (+rx) so toes never stab upward into the belly!
    const hL = Math.sin(ph - 0.20);
    const hR = Math.sin(ph - 0.42);
    _rot[B_THIGH_L].set(0.12 + hL * 0.82, -0.06, 0.06);
    _rot[B_THIGH_R].set(0.12 + hR * 0.82, 0.06, -0.06);
    _rot[B_FOOT_L].set(0.42 - Math.min(0, hL) * 0.55 + Math.max(0, hL) * 0.50, 0, 0);
    _rot[B_FOOT_R].set(0.42 - Math.min(0, hR) * 0.55 + Math.max(0, hR) * 0.50, 0, 0);

    // Forelimbs: -rx reaches far forward ahead of shoulders to catch landing, +rx sweeps back beneath chest
    const aL = Math.sin(ph + 0.65);
    const aR = Math.sin(ph + 0.38);
    _rot[B_ARM_L].set(0.18 - aL * 0.68, -0.08, 0.08);
    _rot[B_ARM_R].set(0.18 - aR * 0.68, 0.08, -0.08);

    // Tail streams horizontally behind as an aerodynamic rudder with a fluid travelling wave!
    _rot[B_TAIL0].set(-0.76 + Math.sin(ph - 0.7) * 0.18, Math.sin(ph * 0.5) * 0.08, 0);
    _rot[B_TAIL1].set(-0.24 + Math.sin(ph - 1.4) * 0.22, Math.sin(ph * 0.5 - 0.6) * 0.10, 0);
    _rot[B_TAIL2].set(-0.04 + Math.sin(ph - 2.1) * 0.26, Math.sin(ph * 0.5 - 1.2) * 0.12, 0);
  } else if (mode === 'climb') {
    // Flattened body pressed tight against tree bark, limbs splayed wide, rapid alternating scramble!
    const sc = Math.sin(ph);
    _off[B_PELVIS].set(0, -0.022, 0);
    _rot[B_PELVIS].set(0.06, sc * 0.10, 0);
    _rot[B_SPINE].set(-0.08 - Math.cos(ph) * 0.14, -sc * 0.16, 0);
    _rot[B_CHEST].set(-0.04 + Math.cos(ph) * 0.12, sc * 0.14, 0);
    _rot[B_NECK].set(-0.12, -sc * 0.08, 0);
    _rot[B_HEAD].set(-0.10, headYaw * 0.4, 0);

    // Splayed limbs gripping curved bark
    _rot[B_THIGH_L].set(0.05 + Math.sin(ph) * 0.68, -0.22, 0.46);
    _rot[B_THIGH_R].set(0.05 + Math.sin(ph + 1.1) * 0.68, 0.22, -0.46);
    _rot[B_FOOT_L].set(0.24 + Math.sin(ph - 0.5) * 0.35, -0.15, -0.22);
    _rot[B_FOOT_R].set(0.24 + Math.sin(ph + 0.6) * 0.35, 0.15, 0.22);

    _rot[B_ARM_L].set(-0.45 - Math.sin(ph + 0.5) * 0.68, -0.25, 0.48);
    _rot[B_ARM_R].set(-0.45 - Math.sin(ph + 1.6) * 0.68, 0.25, -0.48);

    // Tail pressed straight down along the bark for balance
    _rot[B_TAIL0].set(-1.02 + Math.sin(ph - 0.6) * 0.10, -sc * 0.14, 0);
    _rot[B_TAIL1].set(-0.32, -sc * 0.16, 0);
    _rot[B_TAIL2].set(-0.12, -sc * 0.18, 0);
  } else {
    // 'perch': classic squirrel head-down trunk cling! Hind legs anchor wide on bark, head cranes out to watch you
    _off[B_PELVIS].set(0, -0.020, 0);
    _rot[B_PELVIS].set(0.06, 0, 0);
    _rot[B_SPINE].set(-0.22 + breath, 0, 0);
    _rot[B_CHEST].set(-0.28, 0, 0);
    _rot[B_NECK].set(-0.34 + headPitch * 0.3, headYaw * 0.4, headRoll * 0.3);
    _rot[B_HEAD].set(-0.26 + headPitch * 0.6, headYaw * 0.6, headRoll * 0.6);

    _rot[B_THIGH_L].set(0.55, -0.28, 0.42);
    _rot[B_THIGH_R].set(0.55, 0.28, -0.42);
    _rot[B_FOOT_L].set(0.65, -0.15, -0.18);
    _rot[B_FOOT_R].set(0.65, 0.15, 0.18);

    _rot[B_ARM_L].set(-0.38, -0.24, 0.44);
    _rot[B_ARM_R].set(-0.38, 0.24, -0.44);

    const f0 = flickWave(0), f1 = flickWave(0.7), f2 = flickWave(1.4);
    _rot[B_TAIL0].set(-0.35 + f0 * 0.55, Math.sin(t * 3 + seed) * 0.1, 0);
    _rot[B_TAIL1].set(0.28 + f1 * 0.75, 0, 0);
    _rot[B_TAIL2].set(0.22 + f2 * 0.95, 0, 0);
  }

  for (let i = 0; i < BONE_COUNT; i++) {
    const par = BONE_PARENT[i];
    const rx = BONE_REST[i][0] - (par >= 0 ? BONE_REST[par][0] : 0) + _off[i].x;
    const ry = BONE_REST[i][1] - (par >= 0 ? BONE_REST[par][1] : 0) + _off[i].y;
    const rz = BONE_REST[i][2] - (par >= 0 ? BONE_REST[par][2] : 0) + _off[i].z;
    _q.setFromEuler(_rot[i]);
    _local[i].compose(_v.set(rx, ry, rz), _q, _s1);
    if (par >= 0) _world[i].multiplyMatrices(_world[par], _local[i]);
    else _world[i].copy(_local[i]);
    out[i].multiplyMatrices(_world[i], _invBind[i]);
  }
}

// ---- Seamless sculpted Eurasian red squirrel mesh with 14-bone smooth skin weights
// Attributes:
//   aBoneI / aBoneW: up to 4 bone indices & normalized weights
//   aPart:  0 body/head, 1 ear, 2 tail, 3 limbs/feet, 5 tiny sprouted mushroom on back
//   aMask:  vec4(ivoryBelly/eyeRing 0..1, darkSpine/tuft 0..1, glossyEye/nose 0|0.85|1, innerEarOrShroomPart)
//   aFur:   fur thickness in metres
//   aFlow:  unit direction the fur sweeps toward as shells step outward
type BoneWeights = [number, number, number, number, number, number, number, number]; // i0,i1,i2,i3, w0,w1,w2,w3

function bw1(i: number): BoneWeights { return [i, 0, 0, 0, 1, 0, 0, 0]; }
function bw2(i0: number, w0: number, i1: number, w1: number): BoneWeights {
  const s = w0 + w1 || 1;
  return [i0, i1, 0, 0, w0 / s, w1 / s, 0, 0];
}
function bwChain(bones: number[], centers: number[], sigma: number, t: number): BoneWeights {
  const pairs: [number, number][] = bones.map((b, k) => {
    const d = (t - centers[k]) / sigma;
    return [b, Math.exp(-d * d)];
  });
  pairs.sort((a, b) => b[1] - a[1]);
  const top = pairs.slice(0, 4);
  const sum = top.reduce((acc, p) => acc + p[1], 0) || 1;
  return [
    top[0]?.[0] ?? 0, top[1]?.[0] ?? 0, top[2]?.[0] ?? 0, top[3]?.[0] ?? 0,
    (top[0]?.[1] ?? 0) / sum, (top[1]?.[1] ?? 0) / sum, (top[2]?.[1] ?? 0) / sum, (top[3]?.[1] ?? 0) / sum,
  ];
}

function squirrelGeometry() {
  const pos: number[] = [], nrm: number[] = [], part: number[] = [], mask: number[] = [];
  const fur: number[] = [], flow: number[] = [], boneI: number[] = [], boneW: number[] = [], idx: number[] = [];
  const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
  const pushTri = (a: number, b: number, c: number) => idx.push(a, b, c);

  const pushVert = (
    px: number, py: number, pz: number,
    nx: number, ny: number, nz: number,
    pt: number, mk: [number, number, number, number],
    fLen: number, fl: THREE.Vector3, bw: BoneWeights,
  ) => {
    pos.push(px, py, pz);
    nrm.push(nx, ny, nz);
    part.push(pt);
    mask.push(mk[0], mk[1], mk[2], mk[3]);
    fur.push(fLen);
    flow.push(fl.x, fl.y, fl.z);
    boneI.push(bw[0], bw[1], bw[2], bw[3]);
    boneW.push(bw[4], bw[5], bw[6], bw[7]);
  };

  const seg = (n: number) => Math.max(4, Math.round(n * (coarse ? 0.58 : 1)));
  // Right-side-out closed ellipsoid helper
  const addEllipsoid = (
    cx: number, cy: number, cz: number, rx: number, ry: number, rz: number,
    pt: number,
    mkFn: (x: number, y: number, z: number) => [number, number, number, number],
    furLen: number,
    flowVec: THREE.Vector3,
    bw: BoneWeights,
    rotX = 0, rotY = 0, rotZ = 0, segU = 12, segV = 8,
  ) => {
    segU = seg(segU); segV = seg(segV);
    const base = pos.length / 3;
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rotX, rotY, rotZ, 'YXZ'));
    for (let j = 0; j <= segV; j++) {
      const v = (j / segV) * Math.PI, sv = Math.sin(v), cv = Math.cos(v);
      for (let i = 0; i <= segU; i++) {
        const u = (i / segU) * Math.PI * 2, su = Math.sin(u), cu = Math.cos(u);
        const lx = cu * sv * rx, ly = cv * ry, lz = su * sv * rz;
        const p = V(lx, ly, lz).applyQuaternion(q);
        const n = V(cu * sv / Math.max(rx, 1e-4), cv / Math.max(ry, 1e-4), su * sv / Math.max(rz, 1e-4)).applyQuaternion(q).normalize();
        pushVert(cx + p.x, cy + p.y, cz + p.z, n.x, n.y, n.z, pt, mkFn(lx / rx, ly / ry, lz / rz), furLen, flowVec, bw);
      }
    }
    for (let j = 0; j < segV; j++) for (let i = 0; i < segU; i++) {
      const a = base + j * (segU + 1) + i, b = a + segU + 1;
      pushTri(a, a + 1, b); pushTri(a + 1, b + 1, b);
    }
  };

  // Right-side-out closed organic loft with smooth parallel-transport frames and optional cross-section shaping
  const addLoft = (
    pts: THREE.Vector3[],
    rxFn: (t: number, ca: number, sa: number) => number,
    ryFn: (t: number, ca: number, sa: number) => number,
    pt: number,
    mkFn: (t: number, ca: number, sa: number, px: number, py: number, pz: number) => [number, number, number, number],
    furFn: (t: number, ca: number, sa: number) => number,
    flowFn: (tan: THREE.Vector3, side: THREE.Vector3, up: THREE.Vector3, ca: number, sa: number, t: number) => THREE.Vector3,
    bwFn: (t: number) => BoneWeights,
    segs: number, round: number,
    initSide = V(1, 0, 0),
  ) => {
    segs = seg(segs); round = seg(round);
    const curve = new THREE.CatmullRomCurve3(pts);
    const base = pos.length / 3;
    const p = V(0, 0, 0), tan = V(0, 0, 0), prevTan = V(0, 0, 0);
    const side = initSide.clone().normalize();
    const up = V(0, 0, 0);
    const rotQ = new THREE.Quaternion();
    for (let j = 0; j <= segs; j++) {
      const t = j / segs;
      curve.getPointAt(t, p);
      curve.getTangentAt(t, tan).normalize();
      if (j === 0) {
        side.addScaledVector(tan, -side.dot(tan)).normalize();
      } else {
        rotQ.setFromUnitVectors(prevTan, tan);
        side.applyQuaternion(rotQ).normalize();
      }
      prevTan.copy(tan);
      up.crossVectors(tan, side).normalize();
      const cap = Math.sin(Math.PI * THREE.MathUtils.clamp(t, 0, 1));
      const capScale = Math.pow(cap, 0.34);
      const endN = t < 0.008 ? tan.clone().negate() : t > 0.992 ? tan.clone() : null;
      const bw = bwFn(t);
      for (let i = 0; i <= round; i++) {
        const a = (i / round) * Math.PI * 2;
        const ca = Math.cos(a), sa = Math.sin(a);
        const rx = Math.max(0.0004, rxFn(t, ca, sa) * capScale);
        const ry = Math.max(0.0004, ryFn(t, ca, sa) * capScale);
        const off = V(0, 0, 0).addScaledVector(side, ca * rx).addScaledVector(up, sa * ry);
        const vx = p.x + off.x, vy = p.y + off.y, vz = p.z + off.z;
        const n = endN ? endN : V(0, 0, 0).addScaledVector(side, ca / Math.max(rx, 1e-4)).addScaledVector(up, sa / Math.max(ry, 1e-4)).normalize();
        const fl = flowFn(tan, side, up, ca, sa, t).normalize();
        pushVert(vx, vy, vz, n.x, n.y, n.z, pt, mkFn(t, ca, sa, vx, vy, vz), furFn(t, ca, sa), fl, bw);
      }
    }
    for (let j = 0; j < segs; j++) for (let i = 0; i < round; i++) {
      const a = base + j * (round + 1) + i, b = a + round + 1;
      pushTri(a, a + 1, b); pushTri(a + 1, b + 1, b);
    }
  };

  // 1. ONE SEAMLESS BODY -> WAIST -> CHEST -> NECK -> DOMED SQUIRREL HEAD -> BLUNT ROUNDED MUZZLE
  const eyePosL = V(0.023, 0.128, 0.104);
  const eyePosR = V(-0.023, 0.128, 0.104);
  addLoft(
    [
      V(0, 0.056, -0.080),  // 0.00 rump / tail root
      V(0, 0.070, -0.048),  // 0.14 pelvis / haunch arch
      V(0, 0.084, -0.008),  // 0.30 sleek mid-back / waist
      V(0, 0.094, 0.032),   // 0.46 ribcage / shoulders
      V(0, 0.107, 0.060),   // 0.58 distinct slender neck / nape dip
      V(0, 0.125, 0.080),   // 0.70 high rounded cranium / ear crown
      V(0, 0.128, 0.100),   // 0.81 full domed forehead & chubby squirrel cheeks
      V(0, 0.121, 0.118),   // 0.92 short softly curved Roman nose bridge
      V(0, 0.114, 0.128),   // 1.00 blunt rounded squirrel muzzle tip
    ],
    (t, ca, sa) => {
      // Real squirrel silhouette: plump rump, tapered waist, pinched neck, round chubby head, short blunt muzzle!
      const rump = 0.033 * Math.exp(-Math.pow((t - 0.16) / 0.17, 2));
      const chest = 0.026 * Math.exp(-Math.pow((t - 0.44) / 0.16, 2));
      const neck = 0.011 * Math.exp(-Math.pow((t - 0.58) / 0.08, 2));
      const head = 0.0275 * Math.exp(-Math.pow((t - 0.77) / 0.14, 2));
      const snout = 0.0145 * Math.exp(-Math.pow((t - 0.94) / 0.10, 2));
      // Rounded chubby cheeks on the lower sides of the face
      const cheek = 1 + 0.15 * Math.exp(-Math.pow((t - 0.80) / 0.09, 2)) * Math.max(0, -sa) * Math.abs(ca);
      return Math.max(0.008, (rump + chest + neck + head + snout) * cheek);
    },
    (t, _ca, sa) => {
      const rump = 0.036 * Math.exp(-Math.pow((t - 0.17) / 0.18, 2));
      const chest = 0.030 * Math.exp(-Math.pow((t - 0.44) / 0.16, 2));
      const neck = 0.012 * Math.exp(-Math.pow((t - 0.58) / 0.08, 2));
      const head = 0.028 * Math.exp(-Math.pow((t - 0.77) / 0.14, 2));
      const snout = 0.014 * Math.exp(-Math.pow((t - 0.93) / 0.10, 2));
      // Tall domed forehead on top (sa > 0) + soft full rounded chin/jaw underneath (not a razor wedge!)
      const dome = sa > 0 ? 1 + 0.14 * Math.exp(-Math.pow((t - 0.76) / 0.11, 2)) : 1 - 0.06 * THREE.MathUtils.smoothstep(t, 0.72, 0.95);
      return Math.max(0.0075, (rump + chest + neck + head + snout) * dome);
    },
    0,
    (t, _ca, sa, vx, vy, vz) => {
      // Crisp warm-ivory belly from under-pelvis through chest, throat, and lower chin
      const bellyBand = THREE.MathUtils.smoothstep(-sa, 0.36, 0.72) * THREE.MathUtils.smoothstep(t, 0.14, 0.28) * (1 - THREE.MathUtils.smoothstep(t, 0.84, 0.95));
      // Delicate pale buff eye-ring around both glossy dark eyes (signature Sciurus vulgaris mark!)
      const dL = Math.hypot(vx - eyePosL.x, vy - eyePosL.y, vz - eyePosL.z);
      const dR = Math.hypot(vx - eyePosR.x, vy - eyePosR.y, vz - eyePosR.z);
      const eyeRing = 1 - THREE.MathUtils.smoothstep(Math.min(dL, dR), 0.0062, 0.0102);
      // Darker mahogany-chestnut dorsal spine stripe along the back
      const dorsal = THREE.MathUtils.smoothstep(sa, 0.35, 0.85) * THREE.MathUtils.smoothstep(t, 0.05, 0.25) * (1 - THREE.MathUtils.smoothstep(t, 0.68, 0.88));
      return [Math.max(bellyBand, eyeRing * 0.68), dorsal * 0.72, 0, eyeRing * 0.5];
    },
    (t) => {
      // Velvety fine body fur (3.5-4.6 mm) tapering smoothly to plush short velvet (1.4 mm) on the muzzle
      const bodyF = 0.0046 * (1 - 0.25 * Math.exp(-Math.pow((t - 0.58) / 0.08, 2)));
      const headTap = 1 - 0.70 * THREE.MathUtils.smoothstep(t, 0.68, 0.96);
      return Math.max(0.0012, bodyF * headTap);
    },
    (tan) => tan.clone().negate(),
    (t) => {
      if (t >= 0.72) return bw1(B_HEAD);
      return bwChain([B_PELVIS, B_SPINE, B_CHEST, B_NECK, B_HEAD], [0.14, 0.32, 0.47, 0.58, 0.72], 0.11, t);
    },
    36, 20,
  );

  // 2. Glossy dark eyes nestled in the chubby cheeks + soft dark leathery nose + cupped pointed tufted ears
  const headW = bw1(B_HEAD);
  addEllipsoid(0, 0.1145, 0.129, 0.0044, 0.0034, 0.0034, 0, () => [0, 0, 0.85, 0], 0, V(0, 0, -1), headW, 0, 0, 0, 8, 6);
  for (const s of [-1, 1]) {
    addEllipsoid(s * 0.023, 0.128, 0.104, 0.0048, 0.0056, 0.0054, 0, () => [0, 0, 1, 0], 0, V(0, 0, -1), headW, 0, 0, 0, 10, 8);
    // Wide triangular cupped ear pinna tapering sharply to a feathery upward-swept winter tuft (zero Q-tip bulge!)
    addLoft(
      [
        V(s * 0.013, 0.144, 0.082),
        V(s * 0.018, 0.159, 0.079),
        V(s * 0.021, 0.174, 0.076),
        V(s * 0.022, 0.184, 0.074),
      ],
      (t) => 0.0095 * Math.pow(1 - t, 0.85),   // wide cupped ear base -> needle point
      (t) => 0.0038 * Math.pow(1 - t, 0.75),   // thin front-to-back pinna
      1,
      (t, _ca, sa) => {
        const innerCup = THREE.MathUtils.smoothstep(sa * s, 0.15, 0.75) * (1 - THREE.MathUtils.smoothstep(t, 0.45, 0.80));
        const darkTuft = THREE.MathUtils.smoothstep(t, 0.45, 0.90);
        return [0, darkTuft, 0, innerCup];
      },
      (t) => (0.0014 + 0.012 * Math.pow(t, 2.2)) * THREE.MathUtils.smoothstep(t, 0.08, 0.28),
      (tan) => tan.clone(),
      () => headW,
      10, 12, V(s * 0.35, 0, 0.94),
    );
  }

  // 3. ONE CONTINUOUS SEAMLESS HIND LEG: Pelvis -> Muscular Haunch -> Slender Ankle -> Long Foot (NEVER detaches!)
  for (const s of [-1, 1]) {
    const bThigh = s > 0 ? B_THIGH_L : B_THIGH_R;
    const bFoot = s > 0 ? B_FOOT_L : B_FOOT_R;
    addLoft(
      [
        V(s * 0.014, 0.068, -0.040),  // 0.00 deep inside pelvis
        V(s * 0.025, 0.048, -0.044),  // 0.22 muscular haunch
        V(s * 0.025, 0.022, -0.052),  // 0.46 slender shin / heel
        V(s * 0.024, 0.010, -0.042),  // 0.62 ankle bend
        V(s * 0.023, 0.007, -0.014),  // 0.82 midfoot resting flat on ground
        V(s * 0.022, 0.006, 0.012),   // 1.00 forefoot / toes
      ],
      (t) => 0.018 * Math.exp(-Math.pow((t - 0.22) / 0.20, 2)) + 0.0062 * (1 - 0.18 * t),
      (t) => 0.022 * Math.exp(-Math.pow((t - 0.22) / 0.20, 2)) + 0.0052 * (1 - 0.25 * t),
      3,
      (t) => [0, 0.18 * THREE.MathUtils.smoothstep(t, 0.55, 0.9), 0, 0],
      (t) => 0.0044 * THREE.MathUtils.smoothstep(t, 0.08, 0.24) * (1 - 0.62 * THREE.MathUtils.smoothstep(t, 0.45, 0.90)),
      (tan) => tan.clone().negate(),
      (t) => {
        if (t < 0.22) return bw2(B_PELVIS, 1 - t / 0.22, bThigh, t / 0.22);
        if (t < 0.46) return bw1(bThigh);
        if (t < 0.66) return bw2(bThigh, 1 - (t - 0.46) / 0.20, bFoot, (t - 0.46) / 0.20);
        return bw1(bFoot);
      },
      22, 12, V(1, 0, 0),
    );
    // 3 little hind toes overlapped cleanly into the forefoot (zero floating gap!)
    for (const toe of [-1, 0, 1]) {
      addEllipsoid(s * 0.022 + toe * 0.0032, 0.0048, 0.0125 + (toe === 0 ? 0.0022 : 0), 0.0022, 0.0021, 0.0048, 3, () => [0, 0.28, 0, 0], 0.0005, V(0, 0, -1), bw1(bFoot), 0, toe * 0.16, 0, 6, 5);
    }
  }

  // 4. Naturally Bent Tucked Forelimbs & Dainty Multi-Toed Paws (tucked shoulder + furred elbow, zero bald cap!)
  for (const s of [-1, 1]) {
    const bArm = s > 0 ? B_ARM_L : B_ARM_R;
    addLoft(
      [
        V(s * 0.011, 0.086, 0.036),  // deep inside chest shoulder
        V(s * 0.022, 0.068, 0.036),  // furred upper arm tucked along ribcage
        V(s * 0.021, 0.048, 0.046),  // bent elbow tucked close to flank
        V(s * 0.017, 0.036, 0.064),  // slender forearm angling forward
        V(s * 0.013, 0.030, 0.078),  // dainty wrist
      ],
      (t) => 0.0105 * (1 - 0.50 * t),
      (t) => 0.0110 * (1 - 0.52 * t),
      3,
      (t, ca) => [THREE.MathUtils.smoothstep(-ca * s, 0.2, 0.7) * 0.48 * (1 - t), 0.14 * t, 0, 0],
      (t) => 0.0042 * (1 - 0.65 * t), // full velvety fur right over the shoulder & elbow!
      (tan) => tan.clone().negate(),
      (t) => t < 0.34 ? bw2(B_CHEST, 1 - t / 0.34, bArm, t / 0.34) : bw1(bArm),
      14, 10, V(1, 0, 0),
    );
    // Dainty forepaw overlapped cleanly into wrist + 3 tiny fingers
    addEllipsoid(s * 0.013, 0.029, 0.079, 0.0046, 0.0036, 0.0054, 3, () => [0, 0.22, 0, 0], 0.0008, V(0, 0, -1), bw1(bArm), 0, 0, 0, 8, 6);
    for (const f of [-1, 0, 1]) {
      addEllipsoid(s * 0.013 + f * 0.0024, 0.0285, 0.083 + (f === 0 ? 0.0014 : 0), 0.0016, 0.0015, 0.0038, 3, () => [0, 0.28, 0, 0], 0, V(0, 0, -1), bw1(bArm), 0.15, f * 0.2, 0, 5, 4);
    }
  }

  // 5. Graceful Distichous (Feathered-Plume) Bushy Tail: wider side-to-side, silky flowing fur, zero spiky cones!
  addLoft(
    [
      V(0, 0.060, -0.072),  // smoothly inside rump
      V(0, 0.078, -0.118),
      V(0, 0.124, -0.148),
      V(0, 0.188, -0.146),
      V(0, 0.236, -0.114),
      V(0, 0.244, -0.072),
    ],
    (t) => 0.0095 + 0.0155 * Math.sin(Math.PI * THREE.MathUtils.clamp(t, 0, 1)),  // wider distichous plume width
    (t) => 0.0085 + 0.0110 * Math.sin(Math.PI * THREE.MathUtils.clamp(t, 0, 1)),  // flatter feathered profile
    2,
    (t, ca) => [0, THREE.MathUtils.smoothstep(t, 0.18, 0.85) * (0.45 + 0.55 * (1 - Math.abs(ca))), 0, 0],
    (t, ca) => {
      // Feathered distichous squirrel tail: longer wispy hairs fanning off the left/right edges!
      const edgeFan = 0.72 + 0.55 * Math.abs(ca);
      return (0.006 + 0.0165 * Math.sin(Math.PI * Math.pow(THREE.MathUtils.clamp(t, 0.02, 0.98), 0.72))) * edgeFan * THREE.MathUtils.smoothstep(t, 0.02, 0.14);
    },
    (tan, side, _up, ca) => tan.clone().multiplyScalar(0.85).addScaledVector(side, ca * 0.45),
    (t) => bwChain([B_PELVIS, B_TAIL0, B_TAIL1, B_TAIL2], [-0.05, 0.20, 0.55, 0.90], 0.22, t),
    30, 18, V(1, 0, 0),
  );

  // 6. Three whimsical miniature mushrooms weighted right to the spine so they move seamlessly with the back!
  const miniShroom = (x: number, y: number, z: number, sc: number, rx: number, rz: number, b: number) => {
    const bw = bw1(b);
    addEllipsoid(x, y + 0.010 * sc, z, 0.0034 * sc, 0.013 * sc, 0.0034 * sc, 5, () => [0, 0, 0, 1], 0, V(0, 1, 0), bw, rx, 0, rz, 7, 5);
    addEllipsoid(x, y + 0.024 * sc, z, 0.0155 * sc, 0.009 * sc, 0.0155 * sc, 5, () => [0, 0, 0, 2], 0, V(0, 1, 0), bw, rx, 0, rz, 10, 6);
  };
  miniShroom(0.004, 0.114, -0.006, 1.05, 0.08, -0.14, B_SPINE);
  miniShroom(-0.012, 0.104, -0.032, 0.80, -0.14, 0.22, B_PELVIS);
  miniShroom(0.009, 0.122, 0.026, 0.72, 0.18, -0.18, B_CHEST);

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('aBoneI', new THREE.Float32BufferAttribute(boneI, 4));
  g.setAttribute('aBoneW', new THREE.Float32BufferAttribute(boneW, 4));
  g.setAttribute('aPart', new THREE.Float32BufferAttribute(part, 1));
  g.setAttribute('aMask', new THREE.Float32BufferAttribute(mask, 4));
  g.setAttribute('aFur', new THREE.Float32BufferAttribute(fur, 1));
  g.setAttribute('aFlow', new THREE.Float32BufferAttribute(flow, 3));
  g.setIndex(idx);
  return g;
}

/** Create one shell-furred, 14-bone-skinned squirrel InstancedMesh. */
function makeSquirrelMesh(geo: THREE.BufferGeometry, setup: (m: THREE.ShaderMaterial) => void, seed: number) {
  const bones = Array.from({ length: BONE_COUNT }, () => new THREE.Matrix4());
  const mat = new THREE.ShaderMaterial({
    vertexShader,
    fragmentShader,
    defines: { FUR_SHELLS, BONE_COUNT },
    uniforms: {
      uBones: { value: bones },
      uSpored: { value: 0 },
      uGrow: { value: 0 },
      uCapCol: { value: new THREE.Color(0xc42212) },
      uSeed: { value: seed },
    },
  });
  setup(mat);
  const mesh = new THREE.InstancedMesh(geo, mat, FUR_SHELLS);
  const id = new THREE.Matrix4();
  for (let i = 0; i < FUR_SHELLS; i++) mesh.setMatrixAt(i, id);
  mesh.instanceMatrix.needsUpdate = true;
  mesh.frustumCulled = false;
  return { mesh, mat, bones };
}

interface Sq {
  mesh: THREE.InstancedMesh;
  mat: THREE.ShaderMaterial;
  bones: THREE.Matrix4[];
  x: number; y: number; z: number;
  yaw: number;
  pitch: number;
  state: State;
  timer: number;
  tx: number; tz: number;
  hopPhase: number;
  speed: number;
  trunk: Trunk | null;
  phi: number;
  climbH: number;
  targetH: number;
  headYaw: number; headTarget: number;
  headPitch: number; headPitchTarget: number;
  headTimer: number;
  tailWag: number;
  spored: number;
  sporeGrow: number;
  sporeEmit: number;
  lodShells: number;
  seed: number;
}

export class Squirrels {
  readonly root = new THREE.Group();
  readonly list: Sq[] = [];
  private geo: THREE.BufferGeometry;
  private onChatter?: (p: THREE.Vector3, alarm: number) => void;
  private onTrail?: (p: THREE.Vector3) => void;
  private elapsed = 0;

  constructor(
    setup: (m: THREE.ShaderMaterial) => void,
    hooks?: { chatter?: (p: THREE.Vector3, alarm: number) => void; trail?: (p: THREE.Vector3) => void },
  ) {
    this.geo = squirrelGeometry();
    this.onChatter = hooks?.chatter;
    this.onTrail = hooks?.trail;
    for (let i = 0; i < COUNT; i++) {
      const { mesh, mat, bones } = makeSquirrelMesh(this.geo, setup, i * 17.3 + 2.1);
      this.root.add(mesh);
      const sq: Sq = {
        mesh, mat, bones,
        x: 0, y: 0, z: 0, yaw: 0, pitch: 0,
        state: 'forage', timer: 1 + i * 0.9,
        tx: 0, tz: 0, hopPhase: 0, speed: 0,
        trunk: null, phi: 0, climbH: 0, targetH: 3.5,
        headYaw: 0, headTarget: 0, headPitch: 0, headPitchTarget: 0, headTimer: 0.4 + i * 0.3,
        tailWag: 0,
        spored: 0, sporeGrow: 0, sporeEmit: 0,
        lodShells: FUR_SHELLS,
        seed: i * 31 + 7,
      };
      this.placeNear(sq, 0, 0, 0, -1, 5.2 + i * 2.2, (i - 0.5) * 0.7);
      this.list.push(sq);
    }
  }

  /** Shadow pass draws only shell 0 (the skinned solid body) so fur shells add zero shadow cost. */
  forShadow(on: boolean) {
    for (const sq of this.list) sq.mesh.count = on ? 1 : sq.lodShells;
  }

  private placeNear(sq: Sq, px: number, pz: number, fx: number, fz: number, dist: number, angleBias = 0) {
    const baseA = Math.atan2(fz, fx) + angleBias;
    for (let tries = 0; tries < 12; tries++) {
      const a = baseA + (tries ? (Math.random() - 0.5) * 1.8 : 0);
      const d = dist + (Math.random() - 0.5) * 2.0;
      const x = px + Math.cos(a) * d, z = pz + Math.sin(a) * d;
      const pd = puddleAt(x, z);
      if (pd && pd.u < 1.15) continue;
      sq.x = x; sq.z = z;
      const g = groundHeight(x, z);
      sq.y = g + 0.04 * mossAt(x, g, z);
      sq.yaw = Math.atan2(px - x, pz - z) + (Math.random() - 0.5) * 1.4;
      sq.pitch = 0;
      sq.trunk = null;
      sq.state = 'forage';
      sq.timer = 1.5 + Math.random() * 2.5;
      return;
    }
  }

  pickRay(origin: THREE.Vector3, dir: THREE.Vector3, maxDist = 11) {
    let best: { sq: Sq; pos: THREE.Vector3; dist: number } | null = null;
    const p = new THREE.Vector3(), to = new THREE.Vector3();
    for (const sq of this.list) {
      p.set(sq.x, sq.y + 0.11, sq.z);
      to.copy(p).sub(origin);
      const t = to.dot(dir);
      if (t < 0.8 || t > maxDist) continue;
      const perp = to.addScaledVector(dir, -t).length();
      if (perp < 0.16 + t * 0.035 && (!best || t < best.dist)) {
        best = { sq, pos: p.clone(), dist: t };
      }
    }
    return best;
  }

  dustNear(p: THREE.Vector3, radius: number, kindColor: THREE.Color) {
    let hit = false;
    const pos = new THREE.Vector3();
    for (const sq of this.list) {
      pos.set(sq.x, sq.y + 0.1, sq.z);
      if (pos.distanceTo(p) > radius) continue;
      hit = true;
      sq.spored = 1;
      sq.sporeGrow = Math.max(sq.sporeGrow, 0.05);
      sq.mat.uniforms.uCapCol.value.copy(kindColor);
      sq.tailWag = 1.5;
      this.onChatter?.(pos, 1.3);
      if (sq.state === 'perch') {
        sq.targetH = Math.min(8.5, sq.climbH + 2.5);
        sq.state = 'climb';
      } else if (sq.state !== 'flee' && sq.state !== 'climb') {
        sq.state = 'flee';
        sq.timer = 0;
      }
    }
    return hit;
  }

  private pickEscape(sq: Sq, px: number, pz: number, trunks: Trunk[]) {
    const ax = sq.x - px, az = sq.z - pz;
    const al = Math.hypot(ax, az) || 1;
    const ux = ax / al, uz = az / al;
    let bestT: Trunk | null = null, bestScore = Infinity;
    for (const t of trunks) {
      if (t.birch && t.r < 0.14) continue;
      const dt = Math.hypot(t.x - sq.x, t.z - sq.z);
      if (dt > 6.5 || dt < 0.4) continue;
      const dWalk = Math.hypot(t.x - px, t.z - pz);
      if (dWalk < 2.6) continue;
      const forwardDot = ((t.x - sq.x) * ux + (t.z - sq.z) * uz) / dt;
      if (forwardDot < -0.25) continue;
      const score = dt - forwardDot * 1.5;
      if (score < bestScore) { bestScore = score; bestT = t; }
    }
    if (bestT) {
      sq.trunk = bestT;
      sq.phi = Math.atan2(sq.z - bestT.z, sq.x - bestT.x);
      const R = trunkRadius(bestT, sq.phi, 0.1) + 0.02;
      sq.tx = bestT.x + Math.cos(sq.phi) * R;
      sq.tz = bestT.z + Math.sin(sq.phi) * R;
      sq.targetH = 2.4 + Math.random() * 2.8;
      return;
    }
    sq.trunk = null;
    for (let k = 0; k < 8; k++) {
      const a = Math.atan2(uz, ux) + (Math.random() - 0.5) * 1.1;
      const d = 6.5 + Math.random() * 3.5;
      const tx = px + Math.cos(a) * d, tz = pz + Math.sin(a) * d;
      const pd = puddleAt(tx, tz);
      if (pd && pd.u < 1.15) continue;
      sq.tx = tx; sq.tz = tz;
      return;
    }
    sq.tx = px + ux * 7.5;
    sq.tz = pz + uz * 7.5;
  }

  update(dt: number, px: number, pz: number, fx: number, fz: number, trunks: Trunk[]) {
    this.elapsed += dt;
    const pos = new THREE.Vector3();
    for (const sq of this.list) {
      const dx = sq.x - px, dz = sq.z - pz;
      const dist = Math.hypot(dx, dz);
      const yawToMe = Math.atan2(px - sq.x, pz - sq.z);

      if (dist > 17) {
        this.placeNear(sq, px, pz, fx, fz, 7.5 + Math.random() * 4, (Math.random() - 0.5) * 1.3);
        continue;
      }

      if (sq.spored > 0) {
        sq.spored = Math.max(0, sq.spored - dt / 14);
        sq.sporeGrow = sq.spored > 0.25 ? Math.min(1, sq.sporeGrow + dt * 1.8) : Math.max(0, sq.sporeGrow - dt * 0.8);
        if ((sq.sporeEmit -= dt) <= 0 && sq.spored > 0.2) {
          sq.sporeEmit = sq.state === 'flee' || sq.state === 'climb' ? 0.08 : 0.25;
          this.onTrail?.(pos.set(sq.x, sq.y + 0.14, sq.z));
        }
      } else {
        sq.sporeGrow = Math.max(0, sq.sporeGrow - dt * 1.2);
      }

      let animMode: AnimMode = 'sit';
      sq.timer -= dt;
      sq.headTimer -= dt;

      if (sq.state === 'forage') {
        sq.pitch += (0 - sq.pitch) * Math.min(1, dt * 8);
        if (sq.headTimer <= 0) {
          // Snappy saccadic head darts with dead-still pauses
          sq.headTarget = (Math.random() - 0.5) * 1.25;
          sq.headPitchTarget = (Math.random() - 0.45) * 0.35;
          sq.headTimer = 0.35 + Math.random() * 1.15;
        }
        if (sq.timer <= 0) {
          if (Math.random() < 0.45) {
            const a = Math.random() * Math.PI * 2, d = 0.8 + Math.random() * 1.6;
            const nx = sq.x + Math.cos(a) * d, nz = sq.z + Math.sin(a) * d;
            const pd = puddleAt(nx, nz);
            if ((!pd || pd.u > 1.15) && Math.hypot(nx - px, nz - pz) > ALERT_DIST) {
              sq.tx = nx; sq.tz = nz;
              sq.trunk = null;
              sq.state = 'flee';
              sq.speed = 1.6;
            }
          }
          sq.tailWag = Math.max(sq.tailWag, 0.35 + Math.random() * 0.45);
          sq.timer = 0.7 + Math.random() * 1.8;
        }
        if (dist < ALERT_DIST) {
          sq.state = 'alert';
          sq.timer = 0.24 + Math.random() * 0.30;
          sq.tailWag = 1.15;
          this.onChatter?.(pos.set(sq.x, sq.y + 0.14, sq.z), 0.7);
        }
      } else if (sq.state === 'alert') {
        animMode = 'alert';
        let diff = yawToMe - sq.yaw;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        sq.headTarget = THREE.MathUtils.clamp(diff, -1.05, 1.05);
        sq.headPitchTarget = 0.08;
        sq.tailWag = Math.max(sq.tailWag, 0.95);
        if (dist < FLEE_DIST || (sq.timer <= 0 && dist < ALERT_DIST + 0.5)) {
          this.pickEscape(sq, px, pz, trunks);
          sq.state = 'flee';
          sq.speed = 2.6 + Math.random() * 0.5;
          this.onChatter?.(pos.set(sq.x, sq.y + 0.14, sq.z), 1.0);
        } else if (dist > ALERT_DIST + 1.2) {
          sq.state = 'forage';
          sq.timer = 1.2;
        }
      } else if (sq.state === 'flee') {
        animMode = 'bound';
        if (dist < FLEE_DIST * 0.85 && !sq.trunk) this.pickEscape(sq, px, pz, trunks);
        const toX = sq.tx - sq.x, toZ = sq.tz - sq.z;
        const rem = Math.hypot(toX, toZ);
        if (rem < 0.18) {
          if (sq.trunk) {
            sq.state = 'climb';
            sq.climbH = 0.18;
          } else {
            sq.state = 'forage';
            sq.timer = 0.9 + Math.random() * 1.4;
          }
        } else {
          const v = Math.max(sq.speed, dist < FLEE_DIST ? 2.8 : 1.6);
          const step = Math.min(rem, v * dt);
          sq.x += (toX / rem) * step;
          sq.z += (toZ / rem) * step;
          const targetYaw = Math.atan2(toX, toZ);
          let dy = targetYaw - sq.yaw;
          while (dy > Math.PI) dy -= Math.PI * 2;
          while (dy < -Math.PI) dy += Math.PI * 2;
          sq.yaw += dy * Math.min(1, dt * 14);
          sq.headTarget = 0;
          sq.headPitchTarget = 0;
          sq.hopPhase += dt * v * 6.8;
          const g = groundHeight(sq.x, sq.z);
          const pd = puddleAt(sq.x, sq.z);
          const surf = Math.max(g + 0.04 * mossAt(sq.x, g, sq.z), pd && pd.u < 1 ? pd.puddle.y : -Infinity);
          const leap = Math.max(0, Math.sin(sq.hopPhase - 0.35)) * (v > 2 ? 0.09 : 0.045);
          sq.y = surf + leap;
          sq.pitch = 0;
        }
      } else if (sq.state === 'climb' && sq.trunk) {
        animMode = 'climb';
        const t = sq.trunk;
        const dir = Math.sign(sq.targetH - sq.climbH) || 1;
        const v = 2.4;
        sq.climbH += dir * v * dt;
        const awayPhi = Math.atan2(t.z - pz, t.x - px);
        let dPhi = awayPhi - sq.phi;
        while (dPhi > Math.PI) dPhi -= Math.PI * 2;
        while (dPhi < -Math.PI) dPhi += Math.PI * 2;
        sq.phi += THREE.MathUtils.clamp(dPhi, -1.6 * dt, 1.6 * dt) + dir * 0.55 * dt;
        const R = trunkRadius(t, sq.phi, Math.max(0, sq.climbH)) + 0.015;
        sq.x = t.x + Math.cos(sq.phi) * R;
        sq.z = t.z + Math.sin(sq.phi) * R;
        sq.y = trunkFoot(t) + Math.max(0.05, sq.climbH);
        sq.yaw = Math.atan2(-Math.cos(sq.phi), -Math.sin(sq.phi));
        sq.pitch = dir > 0 ? -Math.PI * 0.49 : Math.PI * 0.49;
        sq.hopPhase += dt * 18;
        if ((dir > 0 && sq.climbH >= sq.targetH) || (dir < 0 && sq.climbH <= 0.15)) {
          if (dir < 0) {
            sq.trunk = null;
            sq.state = 'forage';
            sq.timer = 1.5;
          } else {
            sq.state = 'perch';
            sq.timer = 3 + Math.random() * 4;
            sq.tailWag = 0.85;
          }
        }
      } else if (sq.state === 'perch' && sq.trunk) {
        animMode = 'perch';
        const t = sq.trunk;
        sq.pitch += (Math.PI * 0.48 - sq.pitch) * Math.min(1, dt * 8);
        if (sq.headTimer <= 0) {
          sq.headTarget = (Math.random() - 0.5) * 0.9;
          sq.headPitchTarget = -0.15 + Math.random() * 0.25;
          sq.headTimer = 0.5 + Math.random() * 1.1;
        }
        if (dist < 2.6 && sq.climbH < 7.5) {
          sq.targetH = sq.climbH + 2.2;
          sq.state = 'climb';
          this.onChatter?.(pos.set(sq.x, sq.y, sq.z), 0.9);
        } else if (sq.timer <= 0 && dist > 6.5) {
          sq.targetH = 0.1;
          sq.state = 'climb';
        }
        const R = trunkRadius(t, sq.phi, Math.max(0, sq.climbH)) + 0.015;
        sq.x = t.x + Math.cos(sq.phi) * R;
        sq.z = t.z + Math.sin(sq.phi) * R;
      }

      if (sq.state === 'forage' || sq.state === 'alert') {
        const g = groundHeight(sq.x, sq.z);
        sq.y = g + 0.04 * mossAt(sq.x, g, sq.z);
      }

      // Snappy saccadic head tracking (fast 70ms dart instead of mushy slow lerp)
      const hEase = 1 - Math.exp(-dt * 24);
      sq.headYaw += (sq.headTarget - sq.headYaw) * hEase;
      sq.headPitch += (sq.headPitchTarget - sq.headPitch) * hEase;
      sq.tailWag = Math.max(0, sq.tailWag - dt * 0.55);

      evalBones(sq.bones, {
        mode: animMode,
        phase: sq.hopPhase,
        time: this.elapsed,
        headYaw: sq.headYaw,
        headPitch: sq.headPitch,
        headRoll: sq.headYaw * 0.18,
        tailFlick: sq.tailWag,
        spored: sq.spored,
        seed: sq.seed,
      });

      sq.mesh.position.set(sq.x, sq.y, sq.z);
      sq.mesh.rotation.order = 'YXZ';
      sq.mesh.rotation.set(sq.pitch, sq.yaw, 0);
      // Distance-based fur-shell LOD: distant squirrels need far fewer shells (huge mobile GPU saving)
      sq.lodShells = dist < 3.6 ? FUR_SHELLS : dist < 6.5 ? Math.min(FUR_SHELLS, coarse ? 3 : 10) : dist < 10 ? Math.min(FUR_SHELLS, coarse ? 2 : 5) : 1;
      sq.mesh.count = sq.lodShells;
      sq.mat.uniforms.uSpored.value = sq.spored;
      sq.mat.uniforms.uGrow.value = sq.sporeGrow;
    }
  }
}

export { squirrelGeometry, makeSquirrelMesh, evalBones };

/** Isolated closeup turntable (`?debug=squirrel`): orbit, zoom, and inspect all poses/animations/spores up close. */
export function runSquirrelDebug(
  renderer: THREE.WebGLRenderer,
  canvas: HTMLCanvasElement,
  setup: (m: THREE.ShaderMaterial) => void,
  lightDir: THREE.Vector3,
  onChatter?: () => void,
) {
  document.body.classList.remove('loading');
  document.body.classList.add('clean');
  document.querySelector('.splash')?.remove();

  const scene = new THREE.Scene();
  renderer.setClearColor(new THREE.Color(0x1b1710));
  const camera = new THREE.PerspectiveCamera(34, innerWidth / innerHeight, 0.01, 20);

  const disc = new THREE.Mesh(
    new THREE.CircleGeometry(0.34, 48).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: 0x262118 }),
  );
  disc.position.y = -0.001;
  scene.add(disc);

  // Subtle vertical bark cylinder shown only in Climb / Perch mode so trunk clinging reads clearly
  const post = new THREE.Mesh(
    new THREE.CylinderGeometry(0.11, 0.12, 0.9, 24),
    new THREE.MeshBasicMaterial({ color: 0x2c2219 }),
  );
  post.position.set(0, 0.22, -0.115);
  post.visible = false;
  scene.add(post);

  const geo = squirrelGeometry();
  const { mesh, mat, bones } = makeSquirrelMesh(geo, setup, 2.1);
  scene.add(mesh);

  const bar = document.createElement('div');
  bar.style.cssText = 'position:fixed;top:14px;right:14px;z-index:30;display:flex;flex-wrap:wrap;gap:6px;padding:8px 10px;border-radius:10px;background:rgba(14,12,8,0.84);color:#f4f4f2;font:600 11px/1.2 Inter,sans-serif;box-shadow:inset 0 0 0 1px rgba(244,244,242,0.18);user-select:none;';
  let mode: AnimMode = 'sit';
  let spored = 0, sporeGrow = 0, autoTurn = true, slowMo = false;
  const sunAngle = Math.atan2(lightDir.z, lightDir.x);
  const modeBtns: Partial<Record<AnimMode, HTMLButtonElement>> = {};
  const btn = (label: string, fn: () => void) => {
    const b = document.createElement('button');
    b.textContent = label;
    b.style.cssText = 'padding:5px 8px;border:0;border-radius:6px;background:rgba(244,244,242,0.12);color:inherit;font:inherit;cursor:pointer;';
    b.onclick = fn;
    bar.append(b);
    return b;
  };
  const setMode = (m: AnimMode) => {
    mode = m;
    for (const [k, el] of Object.entries(modeBtns)) {
      if (el) el.style.background = k === m ? 'rgba(232,140,68,0.45)' : 'rgba(244,244,242,0.12)';
    }
    post.visible = m === 'climb' || m === 'perch';
    disc.visible = !post.visible;
  };
  modeBtns.sit = btn('Sit', () => setMode('sit'));
  modeBtns.alert = btn('Alert', () => setMode('alert'));
  modeBtns.bound = btn('Bound', () => setMode('bound'));
  modeBtns.climb = btn('Climb', () => setMode('climb'));
  modeBtns.perch = btn('Perch', () => setMode('perch'));
  setMode('sit');
  const slowBtn = btn('1x', () => { slowMo = !slowMo; slowBtn.textContent = slowMo ? '0.3x' : '1x'; });
  btn('Spore hit', () => { spored = 1; sporeGrow = 0.05; onChatter?.(); });
  btn('Clear spore', () => { spored = 0; sporeGrow = 0; });
  const turnBtn = btn('Spin: on', () => { autoTurn = !autoTurn; turnBtn.textContent = autoTurn ? 'Spin: on' : 'Spin: off'; });
  document.body.append(bar);

  let yaw = 1.05, pitch = 0.18, dist = 0.58, dragging = false, lx = 0, ly = 0;
  canvas.addEventListener('pointerdown', (e) => { dragging = true; autoTurn = false; turnBtn.textContent = 'Spin: off'; lx = e.clientX; ly = e.clientY; });
  addEventListener('pointermove', (e) => {
    if (!dragging) return;
    yaw -= (e.clientX - lx) * 0.008;
    pitch = THREE.MathUtils.clamp(pitch + (e.clientY - ly) * 0.008, -0.45, 1.25);
    lx = e.clientX; ly = e.clientY;
  });
  addEventListener('pointerup', () => { dragging = false; });
  canvas.addEventListener('wheel', (e) => { dist = THREE.MathUtils.clamp(dist * Math.exp(e.deltaY * 0.001), 0.24, 1.8); }, { passive: true });

  const resize = () => {
    renderer.setSize(innerWidth, innerHeight);
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
  };
  addEventListener('resize', resize);
  resize();

  const clock = new THREE.Clock();
  let hop = 0, simT = 0;
  let headYaw = 0, headTarget = 0, headPitch = 0, headPitchTarget = 0, headTimer = 0.6;
  renderer.setAnimationLoop(() => {
    const rawDt = Math.min(clock.getDelta(), 0.05);
    const dt = rawDt * (slowMo ? 0.3 : 1);
    simT += dt;
    mat.uniforms.uTime.value = simT;
    if (autoTurn) yaw += rawDt * 0.36;

    if (mode === 'bound') hop += dt * 13.5;
    else if (mode === 'climb') hop += dt * 15;
    if (spored > 0) sporeGrow = Math.min(1, sporeGrow + dt * 1.6);

    // Saccadic head darts in sit / alert / perch
    headTimer -= dt;
    if (headTimer <= 0) {
      if (mode === 'sit') {
        headTarget = (Math.random() - 0.5) * 0.95;
        headPitchTarget = (Math.random() - 0.45) * 0.28;
        headTimer = 0.45 + Math.random() * 1.1;
      } else if (mode === 'alert' || mode === 'perch') {
        headTarget = (Math.random() - 0.5) * 0.85;
        headPitchTarget = 0.05;
        headTimer = 0.55 + Math.random() * 0.8;
      } else {
        headTarget = 0; headPitchTarget = 0; headTimer = 0.3;
      }
    }
    const hEase = 1 - Math.exp(-dt * 24);
    headYaw += (headTarget - headYaw) * hEase;
    headPitch += (headPitchTarget - headPitch) * hEase;

    evalBones(bones, {
      mode,
      phase: hop,
      time: simT,
      headYaw,
      headPitch,
      headRoll: headYaw * 0.2,
      tailFlick: mode === 'alert' ? 1.1 : mode === 'perch' ? 0.7 : 0.35,
      spored,
      seed: 2.1,
    });

    if (mode === 'climb') {
      mesh.position.set(0, 0.16, 0);
      mesh.rotation.set(-Math.PI * 0.5, 0, 0);
    } else if (mode === 'perch') {
      mesh.position.set(0, 0.18, 0);
      mesh.rotation.set(Math.PI * 0.5, 0, 0);
    } else if (mode === 'bound') {
      mesh.position.set(0, Math.max(0, Math.sin(hop - 0.35)) * 0.045, 0);
      mesh.rotation.set(0, 0, 0);
    } else {
      mesh.position.set(0, 0, 0);
      mesh.rotation.set(0, 0, 0);
    }

    mat.uniforms.uSpored.value = spored;
    mat.uniforms.uGrow.value = sporeGrow;
    lightDir.set(Math.cos(sunAngle) * 0.72, 0.55, Math.sin(sunAngle) * 0.72).normalize();
    const target = new THREE.Vector3(0, mode === 'climb' || mode === 'perch' ? 0.16 : 0.12, -0.01);
    camera.position.set(
      target.x + Math.sin(yaw) * Math.cos(pitch) * dist,
      target.y + Math.sin(pitch) * dist,
      target.z + Math.cos(yaw) * Math.cos(pitch) * dist,
    );
    camera.lookAt(target);
    renderer.setRenderTarget(null);
    renderer.render(scene, camera);
  });
}

const vertexShader = /* glsl */ `
attribute vec4 aBoneI;
attribute vec4 aBoneW;
attribute float aPart;
attribute vec4 aMask; // x=ivoryBelly/eyeRing, y=darkSpine/tuft, z=glossyEye/nose, w=innerEarOrShroomPart
attribute float aFur;
attribute vec3 aFlow;

uniform mat4 uBones[BONE_COUNT];
uniform float uGrow;
uniform float uSpored;

varying vec3 vWorldPos;
varying vec3 vNormal;
varying vec4 vMask;
varying float vPart;
varying float vSpored;
varying float vShell;
varying float vFur;
varying vec3 vLocal;
varying vec3 vFlow;

void main() {
  float sh = float(gl_InstanceID) / float(FUR_SHELLS - 1);
  vec3 p = position;
  vec3 n = normalize(normal);

  // Sprout miniature back mushrooms smoothly from their anchor along the spine
  if (aPart > 4.5) {
    vec3 pivot = vec3(0.0, 0.110, -0.004);
    float s = smoothstep(0.0, 1.0, uGrow);
    p = pivot + (p - pivot) * s;
  }

  // 4-bone Linear Blend Skinning (seamless across spine, neck, head, tail, and limbs!)
  mat4 skin =
    uBones[int(aBoneI.x + 0.5)] * aBoneW.x +
    uBones[int(aBoneI.y + 0.5)] * aBoneW.y +
    uBones[int(aBoneI.z + 0.5)] * aBoneW.z +
    uBones[int(aBoneI.w + 0.5)] * aBoneW.w;

  vec3 sp = (skin * vec4(p, 1.0)).xyz;
  mat3 skinN = mat3(skin);
  vec3 sn = normalize(skinN * n);
  vec3 sf = normalize(skinN * aFlow + vec3(1e-4));

  // Extrude fur shells AFTER skinning so fur thickness & downward drape stay exact in every pose
  // Ear tufts sweep almost straight upward along sf (pencil-brush tips instead of sideways Q-tip clubs!)
  if (sh > 0.001 && aFur > 0.0004 && aPart < 4.5) {
    bool isEar = aPart > 0.5 && aPart < 1.5;
    float sweep = (aPart > 1.5 && aPart < 2.5) ? 0.56 : 0.42;
    vec3 dir = isEar
      ? normalize(sn * 0.22 + sf * 0.98)
      : normalize(sn + sf * sweep * sh + vec3(0.0, -0.10 * sh * sh, 0.0));
    sp += dir * (aFur * sh);
  }

  vLocal = position;
  vFlow = normalize(aFlow + vec3(1e-4));
  vShell = sh;
  vFur = aFur;
  vec4 wp = modelMatrix * vec4(sp, 1.0);
  vWorldPos = wp.xyz;
  vNormal = normalize(mat3(modelMatrix) * sn);
  vMask = aMask;
  vPart = aPart;
  vSpored = uSpored;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const fragmentShader = /* glsl */ `
precision highp float;
uniform vec3 uLightDir;
uniform vec3 uCapCol;
${mossLighting}

varying vec3 vWorldPos;
varying vec3 vNormal;
varying vec4 vMask;
varying float vPart;
varying float vSpored;
varying float vShell;
varying float vFur;
varying vec3 vLocal;
varying vec3 vFlow;

float h31(vec3 p) { p = fract(p * vec3(0.1031, 0.1030, 0.0973)); p += dot(p, p.yxz + 33.33); return fract((p.x + p.y) * p.z); }
float n3(vec3 p) {
  vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(h31(i), h31(i + vec3(1,0,0)), f.x), mix(h31(i + vec3(0,1,0)), h31(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(h31(i + vec3(0,0,1)), h31(i + vec3(1,0,1)), f.x), mix(h31(i + vec3(0,1,1)), h31(i + vec3(1,1,1)), f.x), f.y), f.z);
}

void main() {
  bool isTail = vPart > 1.5 && vPart < 2.5;
  bool isEar = vPart > 0.5 && vPart < 1.5;

  // Fine directional anisotropic hair strands stretched along vFlow (zero chunky triangular teeth!)
  vec3 F = normalize(vFlow);
  vec3 pPar = F * dot(vLocal, F);
  vec3 pPerp = vLocal - pPar;
  float perpScale = isTail ? 275.0 : isEar ? 440.0 : 510.0;
  float parScale = isTail ? 52.0 : isEar ? 95.0 : 145.0;
  vec3 q = pPerp * perpScale + pPar * parScale;

  if (vShell > 0.001) {
    if (vFur < 0.0004 || vPart > 4.5) discard;
    float fine = n3(q) * 0.56 + n3(q * 2.15 + 5.7) * 0.44;
    float lock = isTail ? n3(pPerp * 82.0 + pPar * 22.0 + 3.1) : 0.5;
    float dens = mix(fine, fine * 0.72 + lock * 0.36, isTail ? 0.52 : 0.12);
    float thresh = mix(0.20, 0.89, pow(vShell, isTail ? 0.86 : 1.04));
    if (dens < thresh) discard;
  }

  DEPTH_ONLY
  vec3 N = normalize(vNormal);
  vec3 V = normalize(cameraPosition - vWorldPos);
  if (dot(N, V) < 0.0) N = -N;
  vec3 L = normalize(uLightDir);

  float shadow = shadowAt(vWorldPos, N);
  float diff = max(dot(N, L), 0.0) * shadow;
  float wrap = max(dot(N, L) * 0.55 + 0.45, 0.0) * shadow;
  float ndv = max(dot(N, V), 0.0);
  float fres = pow(1.0 - ndv, 3.0);

  // Fine agouti hair ticking & natural woodland coat variation
  float tick = n3(q * 0.85) * 0.6 + n3(vLocal * 240.0) * 0.4;
  float patchN = n3(vLocal * 38.0 + 1.9);
  vec3 col;
  float spec = 0.0;
  float fluff = 0.0;

  if (vPart > 4.5) {
    if (vMask.w > 1.5) {
      col = uCapCol * (0.8 + 0.35 * tick);
      float dots = smoothstep(0.76, 0.84, n3(vLocal * 220.0));
      col = mix(col, vec3(0.85, 0.82, 0.72), dots * step(0.4, uCapCol.r - uCapCol.g));
    } else {
      col = vec3(0.55, 0.48, 0.36);
    }
  } else if (vMask.z > 0.5) {
    bool isEye = vMask.z > 0.92;
    col = isEye ? vec3(0.005, 0.004, 0.004) : vec3(0.028, 0.014, 0.012);
    vec3 H = normalize(L + V);
    spec = isEye ? pow(max(dot(N, H), 0.0), 210.0) * 4.2 : pow(max(dot(N, H), 0.0), 38.0) * 0.25;
  } else {
    // True Swedish autumn/winter Sciurus vulgaris agouti coat:
    // dark espresso underfur -> deep autumn chestnut -> warm burnt-sienna flanks with subtle grey-taupe winter grizzling -> copper sheen
    vec3 underUmber = vec3(0.036, 0.014, 0.007);
    vec3 chestnut   = vec3(0.125, 0.034, 0.011);
    vec3 russet     = vec3(0.175, 0.054, 0.016);
    vec3 winterGrey = vec3(0.145, 0.115, 0.088); // subtle Scandinavian winter flank grizzling
    vec3 copperTip  = vec3(0.235, 0.084, 0.026);

    vec3 coat = mix(underUmber, chestnut, smoothstep(0.0, 0.45, vShell) * 0.75 + tick * 0.25);
    coat = mix(coat, russet, tick * 0.65 + patchN * 0.35);
    // Subtle winter grizzled agouti bands on lower flanks & thighs (not tail or ears)
    float flankGrizzle = (1.0 - float(isTail)) * (1.0 - float(isEar)) * smoothstep(0.48, 0.80, tick) * (1.0 - vMask.y) * 0.42;
    coat = mix(coat, winterGrey, flankGrizzle * smoothstep(0.22, 0.9, vShell));
    // Sunlit copper outer guard-hair tips
    coat = mix(coat, copperTip, smoothstep(0.55, 1.0, vShell) * 0.38);
    // Darker mahogany-espresso along dorsal spine, tail core, and winter ear tufts
    vec3 darkMahog = vec3(0.048, 0.016, 0.007);
    coat = mix(coat, darkMahog, vMask.y * mix(0.75, 0.44, vShell));
    // Soft dusky warm-taupe inner ear cup
    if (isEar && vMask.w > 0.02) {
      coat = mix(coat, vec3(0.18, 0.10, 0.075), vMask.w * (1.0 - 0.65 * vShell));
    }

    // Crisp warm-ivory belly, throat, and delicate pale buff eye-ring
    vec3 ivory = mix(vec3(0.42, 0.38, 0.31), vec3(0.60, 0.55, 0.46), tick * 0.45 + vShell * 0.55);
    float belly = smoothstep(0.22, 0.80, vMask.x + (tick - 0.5) * 0.22);
    col = mix(coat, ivory, belly);
    // Self-occlusion deep inside the fur coat (root darker, tips brighter)
    col *= mix(0.58, 1.12, pow(vShell, 0.72));
    fluff = isTail ? 1.0 : isEar ? 0.65 : 0.36;
  }

  if (vSpored > 0.01 && vPart < 4.5 && vMask.z < 0.5) {
    float dust = smoothstep(0.18, 0.78, n3(vLocal * 58.0 + 3.1) * 0.6 + smoothstep(-0.2, 0.7, N.y) * 0.5);
    vec3 sporePow = vec3(0.68, 0.66, 0.36);
    col = mix(col, sporePow, dust * vSpored * (0.45 + 0.55 * vShell) * 0.80);
  }

  // Soft fur lighting + anisotropic hair-sheen highlight + warm sunlit plume backlighting
  vec3 c = col * (0.44 * skyTint(N, 1.0) + 1.75 * wrap + 0.55 * diff);
  vec3 H = normalize(L + V);
  float hairSheen = pow(1.0 - abs(dot(normalize(vFlow), H)), 5.0) * max(dot(N, L), 0.0) * shadow * (1.0 - step(0.5, vMask.z)) * (1.0 - step(4.5, vPart));
  c += col * vec3(1.25, 0.92, 0.65) * hairSheen * 0.42 * mix(0.3, 1.0, vShell);
  float back = pow(max(dot(-V, L), 0.0), 2.5);
  c += col * vec3(1.45, 0.88, 0.34) * fres * (0.30 + 1.35 * back) * fluff * mix(0.35, 1.0, vShell) * mix(0.35, 1.0, shadow);
  c += rimLight(N, V) * col * (1.0 + 1.4 * fluff) * mix(0.35, 1.0, vShell);
  c += vec3(1.0, 0.96, 0.88) * spec;
  c += vec3(0.32, 0.30, 0.12) * vSpored * fres * 0.85;

  gl_FragColor = vec4(tonemap(grade(c)), 1.0);
  #include <colorspace_fragment>
}
`;
