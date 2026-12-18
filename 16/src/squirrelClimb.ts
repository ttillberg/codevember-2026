// Morph-target-driven vertical tree-climbing system for the Eurasian red squirrel.
// Builds 14 coherent anatomical morph targets sharing the exact topology, vertex count, and vertex ordering
// of squirrelGeometry(), attaches them as geometry.morphAttributes.position, and packs both position and
// recomputed normal deltas into a single RGBA32F DataTexture for zero-bone GPU morph blending across all 24 fur shells.
//
// 5-phase bounding climb loop (duration ~0.52 s):
//   0–15%  Compression        (all 4 paws grip bark, hind legs tucked, spine arched, head looking up)
//  15–35%  Propulsion         (fast explosive hind push, front paws release & reach high, torso elongates, tail lags)
//  35–50%  Front paw contact  (staggered L/R contact alternating per cycle, claws curl in, shoulders absorb, hind release)
//  50–80%  Recovery           (front legs pull torso up, hind legs swing under arched abdomen, delayed tail wave)
//  80–100% Compression        (hind paws lock grip, shoulders settle, seamless return one stride higher)
import * as THREE from 'three';

export const MORPH_COUNT = 14;
export const CLIMB_STRIDE = 0.145; // metres climbed per bound cycle

// Morph target indices
export const M_BASE      = 0;  // Flat bark-hugging climbing neutral posture (straightened tail, paws on bark plane y = 0)
export const M_COMPRESS  = 1;  // Body compression: arched spine, raised hips, shortened torso
export const M_EXTEND    = 2;  // Body extension: elongated torso, straightened spine against bark
export const M_PAWL_RCH  = 3;  // Left front paw reaching high up trunk, lifting off bark & opening claws
export const M_PAWR_RCH  = 4;  // Right front paw reaching high up trunk, lifting off bark & opening claws
export const M_PAWL_GRP  = 5;  // Left front paw gripping bark & pulling down as torso climbs over it
export const M_PAWR_GRP  = 6;  // Right front paw gripping bark & pulling down as torso climbs over it
export const M_HIND_TUCK = 7;  // Hind legs tucking tightly underneath arched abdomen
export const M_HIND_PUSH = 8;  // Hind legs gripping & extending forcefully downward to propel body up
export const M_SHLD_ALT  = 9;  // Alternating shoulder & hip forward/lateral rotation for organic weight transfer
export const M_HEAD_UP   = 10; // Head looking upward toward next grip + neck stretch + ear acceleration flex
export const M_TAIL_BASE = 11; // Tail counterbalance curvature (base & mid)
export const M_TAIL_TIP  = 12; // Tail progressive delayed wave (mid & tip flick)
export const M_TOES_CURL = 13; // Toe & claw articulation (+1 curled gripping bark, -1 splayed open)

export const MORPH_NAMES = [
  'climbBase', 'bodyCompress', 'bodyExtend',
  'pawLReach', 'pawRReach', 'pawLGrip', 'pawRGrip',
  'hindTuck', 'hindPush', 'shoulderAlt', 'headUp',
  'tailBase', 'tailTip', 'toesCurl',
] as const;

export interface ClimbMorphAtlas {
  texture: THREE.DataTexture;
  targets: THREE.Float32BufferAttribute[];
  texWidth: number;
  texHeight: number;
  rowsPerTarget: number;
  vertexCount: number;
}

export interface ClimbEvalOut {
  weights: Float32Array;
  /** Cumulative stride progress within the current cycle [0..1] (smooth monotonic climb). */
  strideU: number;
  /** Instantaneous normalized vertical velocity (for root translation & synchronized bark scrolling). */
  velNorm: number;
  /** Instantaneous normalized vertical acceleration (drives subtle ear/fur inertia). */
  accelNorm: number;
}

// Anatomical bone indices matching squirrels.ts (used ONLY at build time to compute coherent vertex masks)
const B_PELVIS = 0, B_SPINE = 1, B_CHEST = 2, B_NECK = 3, B_HEAD = 4;
const B_TAIL0 = 5, B_TAIL1 = 6, B_TAIL2 = 7;
const B_THIGH_L = 8, B_FOOT_L = 9, B_THIGH_R = 10, B_FOOT_R = 11;
const B_ARM_L = 12, B_ARM_R = 13;

// Rotate point p around pivot c by Euler rx, ry, rz (YXZ order)
const _tv = new THREE.Vector3();
const _te = new THREE.Euler(0, 0, 0, 'YXZ');
const _tq = new THREE.Quaternion();
function rotAround(p: THREE.Vector3, cx: number, cy: number, cz: number, rx: number, ry: number, rz: number, w: number) {
  if (w <= 1e-5) return;
  _tv.set(p.x - cx, p.y - cy, p.z - cz);
  _te.set(rx * w, ry * w, rz * w, 'YXZ');
  _tq.setFromEuler(_te);
  _tv.applyQuaternion(_tq);
  p.set(cx + _tv.x, cy + _tv.y, cz + _tv.z);
}

/**
 * Build all 14 coherent anatomical morph targets on `geo`, attach `geo.morphAttributes.position`,
 * compute exact recomputed vertex normals for every morph target, and pack position+normal deltas
 * into an RGBA32F DataTexture (`row = m * 2 * rowsPerTarget` for pos, `+ rowsPerTarget` for normal).
 */
export function buildClimbMorphAtlas(geo: THREE.BufferGeometry): ClimbMorphAtlas {
  const posAttr = geo.getAttribute('position') as THREE.BufferAttribute;
  const norAttr = geo.getAttribute('normal') as THREE.BufferAttribute;
  const biAttr  = geo.getAttribute('aBoneI') as THREE.BufferAttribute;
  const bwAttr  = geo.getAttribute('aBoneW') as THREE.BufferAttribute;
  const ptAttr  = geo.getAttribute('aPart') as THREE.BufferAttribute;
  const V = posAttr.count;

  // Pre-extract per-vertex smooth anatomical region weights (0..1) so deformations blend seamlessly across skin
  const wReg = new Float32Array(V * 14);
  for (let i = 0; i < V; i++) {
    const o = i * 14;
    wReg[o + Math.round(biAttr.getX(i))] += bwAttr.getX(i);
    wReg[o + Math.round(biAttr.getY(i))] += bwAttr.getY(i);
    wReg[o + Math.round(biAttr.getZ(i))] += bwAttr.getZ(i);
    wReg[o + Math.round(biAttr.getW(i))] += bwAttr.getW(i);
  }

  // Compute the neutral bark-hugging climbing base pose (M_BASE) first, then express targets 1..13 as deltas from it
  const basePos = new Float32Array(V * 3);
  const p = new THREE.Vector3();

  for (let i = 0; i < V; i++) {
    p.set(posAttr.getX(i), posAttr.getY(i), posAttr.getZ(i));
    const o = i * 14;
    const wPelv = wReg[o + B_PELVIS], wSpin = wReg[o + B_SPINE], wChst = wReg[o + B_CHEST];
    const wNeck = wReg[o + B_NECK],   wHead = wReg[o + B_HEAD];
    const wT0   = wReg[o + B_TAIL0],  wT1   = wReg[o + B_TAIL1], wT2   = wReg[o + B_TAIL2];
    const wThL  = wReg[o + B_THIGH_L], wFtL = wReg[o + B_FOOT_L];
    const wThR  = wReg[o + B_THIGH_R], wFtR = wReg[o + B_FOOT_R];
    const wArmL = wReg[o + B_ARM_L],   wArmR = wReg[o + B_ARM_R];
    const wTail = wT0 + wT1 + wT2;
    const wHindL = wThL + wFtL, wHindR = wThR + wFtR;

    // 1. Straighten the curved rest tail (+151 deg) cleanly down along the vertical trunk (-Z)
    if (wTail > 1e-4) {
      rotAround(p, 0, 0.208, -0.136, -0.84, 0, 0, wT2);
      rotAround(p, 0, 0.122, -0.144, -0.96, 0, 0, wT1 + wT2);
      rotAround(p, 0, 0.060, -0.076, -0.78, 0, 0, wTail);
      p.y += 0.008 * wTail;
    }

    // 2. Flatten torso closer to the bark plane (y ~ 0) so the squirrel hugs the trunk naturally
    const wTorso = wPelv + wSpin + wChst + wNeck + wHead;
    p.y -= 0.024 * (wPelv + wSpin + wChst) + 0.020 * (wNeck + wHead);

    // 3. Bring both front paws down onto the bark plane (y = 0) and splay elbows gently outward
    if (wArmL > 1e-4) {
      const distArm = THREE.MathUtils.smoothstep(p.z, 0.036, 0.078);
      p.x += 0.022 * wArmL * (0.35 + 0.65 * distArm);
      p.y -= 0.024 * wArmL * (0.4 + 0.6 * distArm);
      p.z += 0.012 * wArmL * distArm;
    }
    if (wArmR > 1e-4) {
      const distArm = THREE.MathUtils.smoothstep(p.z, 0.036, 0.078);
      p.x -= 0.022 * wArmR * (0.35 + 0.65 * distArm);
      p.y -= 0.024 * wArmR * (0.4 + 0.6 * distArm);
      p.z += 0.012 * wArmR * distArm;
    }

    // 4. Splay hind knees & feet slightly wider to wrap around the curved bark
    if (wHindL > 1e-4) {
      p.x += 0.018 * wHindL;
      p.y -= 0.004 * wThL;
      rotAround(p, 0.018, 0.044, -0.044, 0.08, -0.18, 0.24, wHindL);
    }
    if (wHindR > 1e-4) {
      p.x -= 0.018 * wHindR;
      p.y -= 0.004 * wThR;
      rotAround(p, -0.018, 0.044, -0.044, 0.08, 0.18, -0.24, wHindR);
    }

    // 5. Gently level head looking up along +Z
    if (wHead + wNeck > 1e-4) {
      rotAround(p, 0, 0.084, 0.062, -0.16, 0, 0, wHead + wNeck * 0.5);
    }
    void wTorso;

    basePos[i * 3] = p.x;
    basePos[i * 3 + 1] = p.y;
    basePos[i * 3 + 2] = p.z;
  }

  // Helper to evaluate a target deformation on top of basePos and return absolute positions
  const makeTarget = (fn: (out: THREE.Vector3, i: number, bx: number, by: number, bz: number, part: number) => void) => {
    const arr = new Float32Array(V * 3);
    for (let i = 0; i < V; i++) {
      const bx = basePos[i * 3], by = basePos[i * 3 + 1], bz = basePos[i * 3 + 2];
      p.set(bx, by, bz);
      fn(p, i, bx, by, bz, ptAttr.getX(i));
      arr[i * 3] = p.x;
      arr[i * 3 + 1] = p.y;
      arr[i * 3 + 2] = p.z;
    }
    return arr;
  };

  const targetAbs: Float32Array[] = new Array(MORPH_COUNT);
  targetAbs[M_BASE] = basePos;

  // M_COMPRESS: Arched spine, raised hips, shortened torso, hind quarters tucked under abdomen
  targetAbs[M_COMPRESS] = makeTarget((v, i, _bx, _by, bz) => {
    const o = i * 14;
    const wPelv = wReg[o + B_PELVIS], wSpin = wReg[o + B_SPINE], wChst = wReg[o + B_CHEST];
    const wNeck = wReg[o + B_NECK],   wHead = wReg[o + B_HEAD];
    const wTail = wReg[o + B_TAIL0] + wReg[o + B_TAIL1] + wReg[o + B_TAIL2];
    const wHind = wReg[o + B_THIGH_L] + wReg[o + B_FOOT_L] + wReg[o + B_THIGH_R] + wReg[o + B_FOOT_R];
    const wArm  = wReg[o + B_ARM_L] + wReg[o + B_ARM_R];
    // Pronounced upward dorsal arch peaking at mid-back & hips
    const arch = Math.exp(-Math.pow((bz + 0.015) / 0.068, 2));
    v.y += 0.030 * arch * (wSpin + wPelv * 0.85 + wChst * 0.55);
    v.y += 0.018 * wPelv;
    // Compress longitudinally: hips pull forward (+Z), chest & head tuck slightly back (-Z)
    v.z += 0.026 * (wPelv + wTail * 0.85 + wHind * 0.65);
    v.z -= 0.016 * (wChst + wNeck + wHead + wArm * 0.45);
    // Keep head & neck counter-angled slightly outward so nose never digs into bark
    rotAround(v, 0, 0.088, 0.056, -0.22, 0, 0, wHead + wNeck * 0.55);
  });

  // M_EXTEND: Elongated torso, straightened spine pressed flat against bark, shoulders reaching up
  targetAbs[M_EXTEND] = makeTarget((v, i) => {
    const o = i * 14;
    const wPelv = wReg[o + B_PELVIS], wSpin = wReg[o + B_SPINE], wChst = wReg[o + B_CHEST];
    const wNeck = wReg[o + B_NECK],   wHead = wReg[o + B_HEAD];
    const wTail = wReg[o + B_TAIL0] + wReg[o + B_TAIL1] + wReg[o + B_TAIL2];
    const wArm  = wReg[o + B_ARM_L] + wReg[o + B_ARM_R];
    const wHind = wReg[o + B_THIGH_L] + wReg[o + B_FOOT_L] + wReg[o + B_THIGH_R] + wReg[o + B_FOOT_R];
    // Stretch vertically along trunk (+Z front, -Z rear) and flatten spine low to bark
    v.z += 0.034 * (wChst + wNeck + wHead + wArm * 0.85) + 0.012 * wSpin;
    v.z -= 0.020 * (wPelv + wTail + wHind * 0.75);
    v.y -= 0.010 * (wSpin + wChst * 0.7 + wPelv * 0.5);
  });

  // M_PAWL_RCH / M_PAWR_RCH: Independent front paw reaching high up the trunk & lifting off bark to clear ridges
  const buildPawReach = (side: 1 | -1) => makeTarget((v, i, bx, _by, bz) => {
    const o = i * 14;
    const wArm = wReg[o + (side > 0 ? B_ARM_L : B_ARM_R)];
    const wChst = wReg[o + B_CHEST];
    // Smooth shoulder bleed on the matching side of the ribcage so limb & chest deform coherently
    const sideBleed = wChst * THREE.MathUtils.smoothstep(bx * side, 0.004, 0.024) * THREE.MathUtils.smoothstep(bz, 0.005, 0.055);
    const w = Math.min(1, wArm + sideBleed * 0.45);
    if (w <= 1e-4) return;
    const tip = THREE.MathUtils.smoothstep(bz, 0.032, 0.088);
    // Reach high upward (+Z), lift paw cleanly off bark (+Y) mid-reach, slightly narrow inward toward upper trunk
    v.z += (0.022 + 0.044 * tip) * w;
    v.y += (0.006 + 0.016 * tip) * wArm;
    v.x -= side * 0.008 * tip * wArm;
  });
  targetAbs[M_PAWL_RCH] = buildPawReach(1);
  targetAbs[M_PAWR_RCH] = buildPawReach(-1);

  // M_PAWL_GRP / M_PAWR_GRP: Independent front paw firmly gripping bark & pulling downward along -Z
  const buildPawGrip = (side: 1 | -1) => makeTarget((v, i, bx, _by, bz) => {
    const o = i * 14;
    const wArm = wReg[o + (side > 0 ? B_ARM_L : B_ARM_R)];
    const wChst = wReg[o + B_CHEST];
    const sideBleed = wChst * THREE.MathUtils.smoothstep(bx * side, 0.004, 0.024) * THREE.MathUtils.smoothstep(bz, 0.005, 0.055);
    const w = Math.min(1, wArm + sideBleed * 0.35);
    if (w <= 1e-4) return;
    const tip = THREE.MathUtils.smoothstep(bz, 0.032, 0.088);
    // Pull downward along bark (-Z) as torso hauls upward over the planted paw; elbows bow slightly outward gripping trunk
    v.z -= (0.014 + 0.036 * tip) * w;
    v.y -= 0.006 * tip * wArm;
    v.x += side * 0.010 * (1 - 0.5 * tip) * wArm;
  });
  targetAbs[M_PAWL_GRP] = buildPawGrip(1);
  targetAbs[M_PAWR_GRP] = buildPawGrip(-1);

  // M_HIND_TUCK: Hind legs swinging far forward underneath abdomen to find new grip below front paws
  targetAbs[M_HIND_TUCK] = makeTarget((v, i, _bx, _by, bz) => {
    const o = i * 14;
    const wTh = wReg[o + B_THIGH_L] + wReg[o + B_THIGH_R];
    const wFt = wReg[o + B_FOOT_L] + wReg[o + B_FOOT_R];
    const wPelv = wReg[o + B_PELVIS];
    const w = wTh + wFt;
    if (w + wPelv <= 1e-4) return;
    const s = Math.sign(v.x) || 1;
    // Tuck forward (+Z), knees wide against trunk, toes gripping forward below chest
    v.z += 0.048 * wFt + 0.036 * wTh + 0.010 * wPelv;
    v.x += s * (0.012 * wTh + 0.006 * wFt);
    v.y += 0.008 * wTh * THREE.MathUtils.smoothstep(bz, -0.06, -0.01);
  });

  // M_HIND_PUSH: Hind legs forcefully extending downward (-Z) to propel body up the trunk
  targetAbs[M_HIND_PUSH] = makeTarget((v, i) => {
    const o = i * 14;
    const wTh = wReg[o + B_THIGH_L] + wReg[o + B_THIGH_R];
    const wFt = wReg[o + B_FOOT_L] + wReg[o + B_FOOT_R];
    const wPelv = wReg[o + B_PELVIS];
    const w = wTh + wFt;
    if (w + wPelv <= 1e-4) return;
    const s = Math.sign(v.x) || 1;
    // Straighten & drive far downward (-Z) along bark
    v.z -= 0.056 * wFt + 0.030 * wTh + 0.008 * wPelv;
    v.x -= s * 0.008 * wFt;
    v.y -= 0.004 * wFt;
  });

  // M_SHLD_ALT: Alternating lateral shoulder & hip counter-rotation (+ = L shoulder high / R hip forward)
  targetAbs[M_SHLD_ALT] = makeTarget((v, i, bx) => {
    const o = i * 14;
    const wUpper = wReg[o + B_CHEST] + wReg[o + B_ARM_L] + wReg[o + B_ARM_R] + wReg[o + B_SPINE] * 0.4;
    const wLower = wReg[o + B_PELVIS] + wReg[o + B_THIGH_L] + wReg[o + B_FOOT_L] + wReg[o + B_THIGH_R] + wReg[o + B_FOOT_R];
    const wTail  = wReg[o + B_TAIL0] + wReg[o + B_TAIL1] + wReg[o + B_TAIL2];
    if (wUpper > 1e-4) {
      rotAround(v, 0, 0.064, 0.032, 0, 0.14, 0.10, wUpper);
      v.z += bx * 0.22 * wUpper;
    }
    if (wLower > 1e-4) {
      rotAround(v, 0, 0.044, -0.044, 0, -0.12, -0.08, wLower);
    }
    if (wTail > 1e-4) {
      v.x -= 0.016 * wTail;
    }
  });

  // M_HEAD_UP: Head looking upward toward next grip + neck extension + subtle ear acceleration reaction
  targetAbs[M_HEAD_UP] = makeTarget((v, i, _bx, _by, _bz, part) => {
    const o = i * 14;
    const wHead = wReg[o + B_HEAD];
    const wNeck = wReg[o + B_NECK];
    const w = wHead + wNeck * 0.6;
    if (w <= 1e-4) return;
    // Slight neck reach upward (+Z) & chin lift away from bark (-rx) to eye the next bark grip
    v.z += 0.012 * w;
    v.y += 0.008 * wHead;
    rotAround(v, 0, 0.088, 0.062, -0.24, 0, 0, w);
    // Ears fold subtly back along the trunk during upward acceleration
    if (part > 0.5 && part < 1.5) {
      v.z -= 0.010;
      v.y -= 0.004;
    }
  });

  // M_TAIL_BASE: Counterbalance wave across tail base & mid (+ = bow gently away from bark & slightly side)
  targetAbs[M_TAIL_BASE] = makeTarget((v, i) => {
    const o = i * 14;
    const wT0 = wReg[o + B_TAIL0], wT1 = wReg[o + B_TAIL1], wT2 = wReg[o + B_TAIL2];
    const w = wT0 + wT1 + wT2;
    if (w <= 1e-4) return;
    rotAround(v, 0, 0.044, -0.076, 0.36, 0.14, 0, w);
  });

  // M_TAIL_TIP: Progressive delayed flick at mid & tip of tail
  targetAbs[M_TAIL_TIP] = makeTarget((v, i) => {
    const o = i * 14;
    const wT1 = wReg[o + B_TAIL1], wT2 = wReg[o + B_TAIL2];
    const w = wT1 * 0.45 + wT2;
    if (w <= 1e-4) return;
    rotAround(v, 0, 0.048, -0.165, 0.54, -0.18, 0, w);
  });

  // M_TOES_CURL: Toe & claw grip articulation (+1 = claws curled inward gripping bark; -1 = splayed wide open)
  targetAbs[M_TOES_CURL] = makeTarget((v, i, bx, _by, bz, part) => {
    if (part < 2.5 || part > 3.5) return;
    const o = i * 14;
    const wArm = wReg[o + B_ARM_L] + wReg[o + B_ARM_R];
    const wFt  = wReg[o + B_FOOT_L] + wReg[o + B_FOOT_R];
    if (wArm > 0.5 && bz > 0.068) {
      const tip = THREE.MathUtils.smoothstep(bz, 0.068, 0.095);
      // Curl fingertips down into bark (-Y) and slightly inward (-Z); negative weight splays them open!
      v.y -= 0.0065 * tip;
      v.z -= 0.0045 * tip;
      v.x -= Math.sign(bx) * 0.003 * tip;
    } else if (wFt > 0.5 && bz > -0.015) {
      const tip = THREE.MathUtils.smoothstep(bz, -0.015, 0.020);
      v.y -= 0.006 * tip;
      v.z -= 0.004 * tip;
      v.x -= Math.sign(bx) * 0.003 * tip;
    }
  });

  // Recompute smooth vertex normals for each target pose and pack deltas into geo.morphAttributes & DataTexture
  const scratchGeo = new THREE.BufferGeometry();
  scratchGeo.setIndex(geo.getIndex());
  const morphPosAttrs: THREE.Float32BufferAttribute[] = [];

  const TEX_W = 256;
  const rowsPerTarget = Math.ceil(V / TEX_W);
  const totalRows = MORPH_COUNT * 2 * rowsPerTarget; // 2 blocks per target: pos delta, normal delta
  const texData = new Float32Array(TEX_W * totalRows * 4);

  const restPos = posAttr.array as Float32Array;
  const restNor = norAttr.array as Float32Array;

  // Base pose normals (deltas for targets 1..13 are relative to basePos / baseNor so M_BASE=1 + linear morphs compose cleanly)
  scratchGeo.setAttribute('position', new THREE.Float32BufferAttribute(basePos, 3));
  scratchGeo.computeVertexNormals();
  const baseNor = new Float32Array((scratchGeo.getAttribute('normal') as THREE.BufferAttribute).array as Float32Array);

  for (let m = 0; m < MORPH_COUNT; m++) {
    const absPos = targetAbs[m];
    let absNor: Float32Array;
    if (m === M_BASE) {
      absNor = baseNor;
    } else {
      scratchGeo.setAttribute('position', new THREE.Float32BufferAttribute(absPos, 3));
      scratchGeo.computeVertexNormals();
      absNor = (scratchGeo.getAttribute('normal') as THREE.BufferAttribute).array as Float32Array;
    }

    const refPos = m === M_BASE ? restPos : basePos;
    const refNor = m === M_BASE ? restNor : baseNor;
    const deltaPos = new Float32Array(V * 3);

    const posRowBase = (m * 2) * rowsPerTarget;
    const norRowBase = (m * 2 + 1) * rowsPerTarget;

    for (let i = 0; i < V; i++) {
      const i3 = i * 3;
      const dx = absPos[i3]     - refPos[i3];
      const dy = absPos[i3 + 1] - refPos[i3 + 1];
      const dz = absPos[i3 + 2] - refPos[i3 + 2];
      deltaPos[i3]     = dx;
      deltaPos[i3 + 1] = dy;
      deltaPos[i3 + 2] = dz;

      const dnx = absNor[i3]     - refNor[i3];
      const dny = absNor[i3 + 1] - refNor[i3 + 1];
      const dnz = absNor[i3 + 2] - refNor[i3 + 2];

      const row = (i / TEX_W) | 0;
      const col = i - row * TEX_W;
      const pOff = ((posRowBase + row) * TEX_W + col) * 4;
      texData[pOff]     = dx;
      texData[pOff + 1] = dy;
      texData[pOff + 2] = dz;
      texData[pOff + 3] = 0;

      const nOff = ((norRowBase + row) * TEX_W + col) * 4;
      texData[nOff]     = dnx;
      texData[nOff + 1] = dny;
      texData[nOff + 2] = dnz;
      texData[nOff + 3] = 0;
    }

    const attr = new THREE.Float32BufferAttribute(deltaPos, 3);
    attr.name = MORPH_NAMES[m];
    morphPosAttrs.push(attr);
  }
  scratchGeo.dispose();

  // Attach vertex ID attribute for GLSL ES 1.00 DataTexture lookup.
  // Keep morph target buffers on the returned atlas (not geo.morphAttributes.position) so Three.js's built-in
  // WebGLMorphtargets doesn't try to read InstancedMesh.morphTargetInfluences (undefined when using custom uMorphTex).
  const vertIds = new Float32Array(V);
  for (let i = 0; i < V; i++) vertIds[i] = i;
  geo.setAttribute('aVertId', new THREE.Float32BufferAttribute(vertIds, 1));

  const texture = new THREE.DataTexture(texData, TEX_W, totalRows, THREE.RGBAFormat, THREE.FloatType);
  texture.minFilter = THREE.NearestFilter;
  texture.magFilter = THREE.NearestFilter;
  texture.generateMipmaps = false;
  texture.flipY = false;
  texture.needsUpdate = true;

  return { texture, targets: morphPosAttrs, texWidth: TEX_W, texHeight: totalRows, rowsPerTarget, vertexCount: V };
}

// Cyclic Catmull-Rom spline over 20 uniform phase samples (5% increments: 0%, 5%, 10%, ..., 95%)
// Guarantees C1 continuity (matching values AND velocities) across the 0% <-> 100% loop boundary!
function sample20(u: number, v: readonly number[]): number {
  const n = v.length;
  const f = (((u % 1) + 1) % 1) * n;
  const i = Math.floor(f);
  const t = f - i;
  const p0 = v[(i - 1 + n) % n];
  const p1 = v[i % n];
  const p2 = v[(i + 1) % n];
  const p3 = v[(i + 2) % n];
  const t2 = t * t, t3 = t2 * t;
  return 0.5 * (
    (2 * p1) +
    (-p0 + p2) * t +
    (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
    (-p0 + 3 * p1 - 3 * p2 + p3) * t3
  );
}

// 20-sample (every 5% of cycle) morph weight curves matching the exact 5-phase vertical climb specification:
//   idx:   0    1    2    3  | 4    5    6    7  | 8    9   10  | 11   12   13   14   15   16 | 17   18   19
//   %:     0    5   10   15  |20   25   30   35  |40   45   50  | 55   60   65   70   75   80 | 85   90   95
//         [  COMPRESSION   ] [   PROPULSION    ] [ FRONT CNT  ] [         RECOVERY          ] [ COMPRESSION ]
const W_COMP = [0.95, 1.00, 0.96, 0.80, 0.42, 0.12, 0.00, 0.00, 0.00, 0.04, 0.14, 0.28, 0.44, 0.60, 0.74, 0.86, 0.92, 0.95, 0.96, 0.96];
const W_EXT  = [0.00, 0.00, 0.04, 0.22, 0.58, 0.90, 1.00, 0.96, 0.82, 0.64, 0.46, 0.30, 0.16, 0.06, 0.00, 0.00, 0.00, 0.00, 0.00, 0.00];
const W_PRCH = [0.00, 0.00, 0.05, 0.32, 0.72, 0.96, 1.00, 0.84, 0.44, 0.10, 0.00, 0.00, 0.00, 0.00, 0.00, 0.00, 0.00, 0.00, 0.00, 0.00];
const W_PGRP = [0.58, 0.55, 0.40, 0.12, 0.00, 0.00, 0.00, 0.14, 0.52, 0.86, 0.98, 1.00, 0.96, 0.88, 0.78, 0.70, 0.65, 0.62, 0.60, 0.59];
const W_HTCK = [0.96, 1.00, 0.92, 0.62, 0.18, 0.00, 0.00, 0.00, 0.00, 0.06, 0.20, 0.40, 0.62, 0.80, 0.92, 0.98, 1.00, 0.98, 0.97, 0.96];
const W_HPSH = [0.00, 0.00, 0.08, 0.38, 0.78, 1.00, 0.98, 0.80, 0.48, 0.20, 0.04, 0.00, 0.00, 0.00, 0.00, 0.00, 0.00, 0.00, 0.00, 0.00];
const W_HEAD = [0.72, 0.82, 0.90, 0.85, 0.62, 0.32, 0.12, 0.04, 0.10, 0.22, 0.32, 0.40, 0.46, 0.52, 0.56, 0.60, 0.64, 0.66, 0.68, 0.70];
const W_TAIL = [0.22, 0.10, 0.00, -0.22, -0.58, -0.74, -0.68, -0.45, -0.12, 0.18, 0.45, 0.68, 0.86, 0.96, 0.92, 0.78, 0.62, 0.48, 0.36, 0.28];
const W_TOES = [0.95, 0.98, 0.90, 0.35, -0.55, -0.82, -0.70, -0.10, 0.72, 0.96, 1.00, 0.98, 0.95, 0.92, 0.90, 0.92, 0.94, 0.95, 0.95, 0.95];

// Normalized root vertical velocity profile (mean = 1.0 across the 20 samples):
//   - Near-zero during 0-15% & 80-100% compression (paws locked stationary!)
//   - Fast explosive launch during 15-35% propulsion (synced to hind leg push-off!)
//   - Steady controlled pull-up during 50-80% recovery (synced to front paw pull!)
const W_VEL  = [0.12, 0.10, 0.22, 0.88, 2.15, 2.75, 2.65, 1.95, 1.15, 0.78, 0.85, 1.05, 1.18, 1.14, 0.96, 0.74, 0.52, 0.36, 0.26, 0.19];

// Precomputed cumulative stride integral (0 -> 1) over the 20 samples for exact position locking
const STRIDE_LUT: number[] = (() => {
  const out = [0];
  let sum = 0;
  for (let i = 0; i < W_VEL.length; i++) {
    sum += W_VEL[i];
    out.push(sum);
  }
  for (let i = 0; i < out.length; i++) out[i] /= sum;
  return out;
})();

/**
 * Evaluate all 14 climbing morph target weights + synchronized root stride velocity & acceleration.
 * `cycle`: continuous unbounded cycle counter (e.g. `elapsed / 0.52`), where each integer step = 1 bound up the trunk.
 */
export function evalClimbMorphs(out: ClimbEvalOut, cycle: number, seed = 0) {
  const cycIdx = Math.floor(cycle);
  const u = cycle - cycIdx; // [0..1)
  // Alternate slight left/right lead asymmetry smoothly between consecutive cycles (no mechanical repetition!)
  const nextSign = ((cycIdx + 1) & 1) ? -1 : 1;
  const curSign  = (cycIdx & 1) ? -1 : 1;
  // Blend the alternation sign smoothly across the quiescent compression window (0.85..1.0) so loop boundary is seamless
  const altMix = THREE.MathUtils.smoothstep(u, 0.84, 0.99);
  const asym = curSign + (nextSign - curSign) * altMix;
  const stagger = 0.036 * asym; // ~3.6% cycle timing difference between left & right front paw contact

  // Subtle organic cycle-to-cycle amplitude variation (~6%)
  const ampVar = 1 + 0.06 * Math.sin(cycle * 1.7 + seed);

  const w = out.weights;
  w[M_BASE]      = 1.0;
  w[M_COMPRESS]  = THREE.MathUtils.clamp(sample20(u, W_COMP) * ampVar, 0, 1.15);
  w[M_EXTEND]    = THREE.MathUtils.clamp(sample20(u, W_EXT) * ampVar, 0, 1.15);
  w[M_PAWL_RCH]  = THREE.MathUtils.clamp(sample20(u - stagger, W_PRCH), 0, 1.1);
  w[M_PAWR_RCH]  = THREE.MathUtils.clamp(sample20(u + stagger, W_PRCH), 0, 1.1);
  w[M_PAWL_GRP]  = THREE.MathUtils.clamp(sample20(u - stagger, W_PGRP), 0, 1.1);
  w[M_PAWR_GRP]  = THREE.MathUtils.clamp(sample20(u + stagger, W_PGRP), 0, 1.1);
  w[M_HIND_TUCK] = THREE.MathUtils.clamp(sample20(u, W_HTCK), 0, 1.1);
  w[M_HIND_PUSH] = THREE.MathUtils.clamp(sample20(u, W_HPSH) * ampVar, 0, 1.15);
  // Subtle alternating shoulder & hip rotation peaking during propulsion & staggered front paw impact
  w[M_SHLD_ALT]  = Math.sin(u * Math.PI * 2 - 0.5) * 0.65 * asym;
  w[M_HEAD_UP]   = sample20(u, W_HEAD);
  // Tail wave propagates from base -> tip with increasing progressive delay (~14% cycle lag!)
  w[M_TAIL_BASE] = sample20(u - 0.04, W_TAIL) * 0.85;
  w[M_TAIL_TIP]  = sample20(u - 0.18, W_TAIL) * 1.05;
  w[M_TOES_CURL] = sample20(u, W_TOES);

  // Synchronized root stride progress, velocity, and acceleration
  const f = u * W_VEL.length;
  const idx = Math.floor(f);
  const frac = f - idx;
  out.strideU = STRIDE_LUT[idx] + (STRIDE_LUT[idx + 1] - STRIDE_LUT[idx]) * frac;
  out.velNorm = Math.max(0.05, sample20(u, W_VEL));
  out.accelNorm = (sample20(u + 0.025, W_VEL) - sample20(u - 0.025, W_VEL)) * 2.5;
}
