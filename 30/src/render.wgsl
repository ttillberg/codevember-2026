// Modern Rounded Glossy Jelly-Plastic Pill Bathtub + 3D Volumetric Dye + High-Res Surface Marbling
// + Vertical Aerated Tap Plunge + Textured 3-Color Bath Bombs + Refractive Caustics + Floor Puddles + Warm Steam

struct RenderUniforms {
  viewProj: mat4x4f,
  camPos: vec4f,      // xyz, fovTan
  camRight: vec4f,    // xyz, aspect
  camUp: vec4f,       // xyz, time
  camFwd: vec4f,      // xyz, waterLevel
  fxMeta: vec4f,      // tapOn (0..1), drainOn (0..1), bombCount, frame
  res: vec4f,         // width, height, 1/width, 1/height
  overflowMeta: vec4f,// x = spillIntensity (0..1), y = spillDirX, z = spillDirZ, w = sloshEnergy
  duckPos: vec4f,     // xyz = duck world pos, w = yaw radians
  duckTilt: vec4f,    // x = pitch, y = roll, z = squish/bob, w = sceneFlags bitmask (1=hasFoam, 2=hasFloorBomb, 4=hasOverflowFoam)
};

struct TubeGeo {
  pts: array<vec4f, 128>, // xyz centerline pos, w = normalized arc-length s (0..1)
};

@group(0) @binding(0) var<uniform> u: RenderUniforms;
@group(0) @binding(1) var<storage, read> dyeBuf: array<vec4f>;
@group(0) @binding(2) var<storage, read> waveBuf: array<vec2f>;
@group(0) @binding(3) var<storage, read> bombs: array<Bomb, 16>;
@group(0) @binding(4) var<storage, read> surfDyeBuf: array<vec4f>;
@group(0) @binding(5) var<storage, read> puddleBuf: array<vec4f>;
@group(0) @binding(6) var<storage, read> tubeFluidBuf: array<vec4f>;
@group(0) @binding(7) var<uniform> tubeGeo: TubeGeo;

// Pre-baked world-space caustics + half-resolution volumetric water & steam textures (used by fs_main)
@group(1) @binding(0) var linearSamp: sampler;
@group(1) @binding(1) var causticTex: texture_2d<f32>;
@group(1) @binding(2) var volScatterTex: texture_2d<f32>;
@group(1) @binding(3) var volTransTex: texture_2d<f32>;
@group(1) @binding(4) var volSteamTex: texture_2d<f32>;

struct VsOut {
  @builtin(position) pos: vec4f,
  @location(0) ndc: vec2f,
};

@vertex
fn vs_main(@builtin(vertex_index) vid: u32) -> VsOut {
  var p = array<vec2f, 3>(
    vec2f(-1.0, -1.0),
    vec2f(3.0, -1.0),
    vec2f(-1.0, 3.0)
  );
  var out: VsOut;
  out.pos = vec4f(p[vid], 0.0, 1.0);
  out.ndc = p[vid];
  return out;
}

const SUN_DIR: vec3f = vec3f(0.56, 0.75, 0.35);
const SUN_COL: vec3f = vec3f(1.85, 1.76, 1.62);
const SKY_TOP: vec3f = vec3f(0.58, 0.57, 0.55);
const SKY_HOR: vec3f = vec3f(0.74, 0.72, 0.68);

fn clampCellR(p: vec3i) -> vec3u {
  return vec3u(clamp(p, vec3i(0), vec3i(i32(NX) - 1, i32(NY) - 1, i32(NZ) - 1)));
}

fn sampleDye3D(w: vec3f) -> vec4f {
  let c = worldToCell(w);
  let q = clamp(c - vec3f(0.5), vec3f(0.0), vec3f(f32(NX) - 1.001, f32(NY) - 1.001, f32(NZ) - 1.001));
  let i = vec3i(floor(q));
  let f = fract(q);
  let i0 = vec3u(i);
  let i1 = clampCellR(i + vec3i(1));

  let d000 = dyeBuf[gridIdx(i0.x, i0.y, i0.z)];
  let d100 = dyeBuf[gridIdx(i1.x, i0.y, i0.z)];
  let d010 = dyeBuf[gridIdx(i0.x, i1.y, i0.z)];
  let d110 = dyeBuf[gridIdx(i1.x, i1.y, i0.z)];
  let d001 = dyeBuf[gridIdx(i0.x, i0.y, i1.z)];
  let d101 = dyeBuf[gridIdx(i1.x, i0.y, i1.z)];
  let d011 = dyeBuf[gridIdx(i0.x, i1.y, i1.z)];
  let d111 = dyeBuf[gridIdx(i1.x, i1.y, i1.z)];

  let x00 = mix(d000, d100, f.x);
  let x10 = mix(d010, d110, f.x);
  let x01 = mix(d001, d101, f.x);
  let x11 = mix(d011, d111, f.x);
  return mix(mix(x00, x10, f.y), mix(x01, x11, f.y), f.z);
}

// High-res 256 x 128 bilinear surface marbling lookup
fn sampleSurfDye2D(xz: vec2f) -> vec4f {
  let uCoord = ((xz.x - BMIN.x) / BSIZE.x) * f32(SNX) - 0.5;
  let vCoord = ((xz.y - BMIN.z) / BSIZE.z) * f32(SNZ) - 0.5;
  let q = clamp(vec2f(uCoord, vCoord), vec2f(0.0), vec2f(f32(SNX) - 1.001, f32(SNZ) - 1.001));
  let i = vec2u(floor(q));
  let f = fract(q);
  let i1 = min(i + vec2u(1u), vec2u(SNX - 1u, SNZ - 1u));
  let d00 = surfDyeBuf[surfIdx(i.x, i.y)];
  let d10 = surfDyeBuf[surfIdx(i1.x, i.y)];
  let d01 = surfDyeBuf[surfIdx(i.x, i1.y)];
  let d11 = surfDyeBuf[surfIdx(i1.x, i1.y)];
  return mix(mix(d00, d10, f.x), mix(d01, d11, f.x), f.y);
}

// 128 x 128 bilinear floor puddle lookup
fn samplePuddle2D(xz: vec2f) -> vec4f {
  if (xz.x <= PMIN.x || xz.x >= PMAX.x || xz.y <= PMIN.y || xz.y >= PMAX.y) {
    return vec4f(0.0);
  }
  let uC = ((xz.x - PMIN.x) / PSIZE.x) * f32(PNX) - 0.5;
  let vC = ((xz.y - PMIN.y) / PSIZE.y) * f32(PNZ) - 0.5;
  let q = clamp(vec2f(uC, vC), vec2f(0.0), vec2f(f32(PNX) - 1.001, f32(PNZ) - 1.001));
  let i = vec2u(floor(q));
  let f = fract(q);
  let i1 = min(i + vec2u(1u), vec2u(PNX - 1u, PNZ - 1u));
  let p00 = puddleBuf[puddleIdx(i.x, i.y)];
  let p10 = puddleBuf[puddleIdx(i1.x, i.y)];
  let p01 = puddleBuf[puddleIdx(i.x, i1.y)];
  let p11 = puddleBuf[puddleIdx(i1.x, i1.y)];
  return mix(mix(p00, p10, f.x), mix(p01, p11, f.x), f.y);
}

fn sampleWaveH(xz: vec2f) -> f32 {
  let uC = ((xz.x - BMIN.x) / BSIZE.x) * f32(NX) - 0.5;
  let vC = ((xz.y - BMIN.z) / BSIZE.z) * f32(NZ) - 0.5;
  let q = clamp(vec2f(uC, vC), vec2f(0.0), vec2f(f32(NX) - 1.001, f32(NZ) - 1.001));
  let i = vec2u(floor(q));
  let f = fract(q);
  let i1 = min(i + vec2u(1u), vec2u(NX - 1u, NZ - 1u));
  let h00 = waveBuf[waveIdx(i.x, i.y)].x;
  let h10 = waveBuf[waveIdx(i1.x, i.y)].x;
  let h01 = waveBuf[waveIdx(i.x, i1.y)].x;
  let h11 = waveBuf[waveIdx(i1.x, i1.y)].x;
  return mix(mix(h00, h10, f.x), mix(h01, h11, f.x), f.y);
}

fn calcWaveNormal(xz: vec2f, time: f32) -> vec3f {
  let e = 0.020;
  let hL = sampleWaveH(xz - vec2f(e, 0.0));
  let hR = sampleWaveH(xz + vec2f(e, 0.0));
  let hB = sampleWaveH(xz - vec2f(0.0, e));
  let hF = sampleWaveH(xz + vec2f(0.0, e));
  let microX = sin(xz.x * 16.0 + time * 1.55) * cos(xz.y * 14.0 - time * 1.2) * 0.015
             + sin(xz.x * 29.0 - xz.y * 19.0 + time * 2.1) * 0.006;
  let microZ = cos(xz.x * 15.0 - time * 1.3) * sin(xz.y * 17.0 + time * 1.5) * 0.015
             + cos(xz.x * 23.0 + xz.y * 27.0 - time * 1.9) * 0.006;
  return normalize(vec3f((hL - hR) * (0.82 / e) + microX, 1.0, (hB - hF) * (0.82 / e) + microZ));
}

// 3D Sculpted Bath Foam Heightfield above waterY (driven by surfDyeBuf.a > 1.0 from Cloud Foam bombs!)
struct FoamSample {
  topY: f32,
  pile: f32,
  bubble: f32,
  hero: f32,
  col: vec3f,
};

// True 1:1 spherical soap-bubble cluster in world meters: returns (domeHeightMeters, normalizedCrown 0..1)
// Exact max-union of true spheres gives plump round bubbles with crisp V-crevice seams!
fn voronoiSphereMeters(xz: vec2f, cellSize: f32, seedZ: i32, density: f32) -> vec2f {
  let p = xz / cellSize;
  let n = floor(p);
  let f = fract(p);
  var bestH = 0.0;
  var bestNorm = 0.0;
  for (var j = -1; j <= 1; j = j + 1) {
    for (var i = -1; i <= 1; i = i + 1) {
      let g = vec2f(f32(i), f32(j));
      let h = hash33(vec3u(vec3i(i32(n.x) + i + 2048, i32(n.y) + j + 2048, seedZ)));
      // Sparse density lets giant hero bubbles sit organically atop medium bubble cushions
      if (h.z > density) { continue; }
      let sz = h.z / max(density, 0.01);
      let center = g + 0.16 + h.xy * 0.68;
      let d = length(center - f);
      let radCell = 0.34 + sz * 0.25; // true radius in cell units
      if (d < radCell) {
        let u = d / radCell;
        let sph = sqrt(max(0.0, 1.0 - u * u));
        // Exact 1:1 spherical height in meters (never stretched into tall spikes!)
        let hMeters = sph * radCell * cellSize * 0.92;
        if (hMeters > bestH) {
          bestH = hMeters;
          bestNorm = sph;
        }
      }
    }
  }
  return vec2f(bestH, bestNorm);
}

// Fast micro-foam surface height for raymarch traversal (skips 1mm micro-grain until final normal/shading!)
fn evalFoamHeightFast(xz: vec2f, waterY: f32, time: f32) -> vec2f {
  let sd = sampleSurfDye2D(xz);
  let rawThick = max(0.0, sd.a - 1.0);
  if (rawThick <= 0.008) {
    return vec2f(waterY - 0.05, 0.0);
  }
  let wallClip = smoothstep(0.006, -0.075, sdPillXZ(xz, TUB_HALF_SEG, TUB_INNER_R));
  let pile = rawThick * wallClip;
  if (pile <= 0.008) {
    return vec2f(waterY - 0.05, 0.0);
  }
  let dDuck = length(xz - u.duckPos.xz);
  let duckCradle = mix(0.25, 1.0, smoothstep(0.045, 0.145, dDuck));
  let drift = vec2f(time * 0.018, -time * 0.014);
  let m1 = 0.52 + 0.48 * valueNoise3(vec3f((xz.x + drift.x) * 4.6, 1.3, (xz.y + drift.y) * 4.6));
  let m2 = 0.68 + 0.32 * valueNoise3(vec3f((xz.x - drift.y) * 11.5 + 3.1, 2.7, (xz.y + drift.x) * 11.5 - 2.4));
  let edgeEase = smoothstep(0.01, 0.32, pile);
  let basePillow = pile * 0.032 * m1 * m2 * duckCradle + 0.007 * edgeEase * duckCradle;
  return vec2f(waterY + sampleWaveH(xz) + basePillow, pile);
}

fn evalFoamSurface(xz: vec2f, waterY: f32, time: f32) -> FoamSample {
  let sd = sampleSurfDye2D(xz);
  let rawThick = max(0.0, sd.a - 1.0);
  if (rawThick <= 0.008) {
    return FoamSample(waterY - 0.05, 0.0, 0.0, 0.0, vec3f(0.96));
  }
  let wallClip = smoothstep(0.006, -0.075, sdPillXZ(xz, TUB_HALF_SEG, TUB_INNER_R));
  let pile = rawThick * wallClip;
  if (pile <= 0.008) {
    return FoamSample(waterY - 0.05, 0.0, 0.0, 0.0, vec3f(0.96));
  }
  // Gently cradle the floating rubber duckie so the soft foam wraps around its body cleanly
  let dDuck = length(xz - u.duckPos.xz);
  let duckCradle = mix(0.25, 1.0, smoothstep(0.045, 0.145, dDuck));

  // Silky, plush, fine-grained micro-foam layer (zero stretched polka-dot domes — pure soft whipped foam!)
  let drift = vec2f(time * 0.018, -time * 0.014);
  let m1 = 0.52 + 0.48 * valueNoise3(vec3f((xz.x + drift.x) * 4.6, 1.3, (xz.y + drift.y) * 4.6));
  let m2 = 0.68 + 0.32 * valueNoise3(vec3f((xz.x - drift.y) * 11.5 + 3.1, 2.7, (xz.y + drift.x) * 11.5 - 2.4));
  let microSuds = (valueNoise3(vec3f(xz.x * 36.0, 4.1, xz.y * 36.0)) - 0.5) * 0.0032
                + (valueNoise3(vec3f(xz.x * 74.0, 7.3, xz.y * 74.0)) - 0.5) * 0.0014;

  let edgeEase = smoothstep(0.01, 0.32, pile);
  let basePillow = pile * 0.032 * m1 * m2 * duckCradle + 0.007 * edgeEase * duckCradle;
  let h = waterY + sampleWaveH(xz) + basePillow + microSuds * edgeEase;
  let col = sd.rgb / max(sd.a, 0.001);
  return FoamSample(h, pile, m1 * m2, 0.0, col);
}

// Smooth 3D pure-white whipped-foam cloud FBM (organic plump marshmallow/suds lobes — no flat sheets!)
fn foamCloud3D(p: vec3f) -> f32 {
  var v = valueNoise3(p * 6.5) * 0.56;
  v += valueNoise3(p * 13.8 + vec3f(4.2, -1.7, 2.9)) * 0.30;
  v += valueNoise3(p * 29.0 + vec3f(-3.1, 6.4, -5.2)) * 0.14;
  return v;
}

// Continuous smooth SDF for pure-white whipped foam spilling organically over the rim & billowing on the floor!
// Zero hard branches -> smooth scalloped cloud edges and rounded draping puffs (just white, no bubbles!).
fn sdOverflowFoam(p: vec3f, waterY: f32, time: f32) -> f32 {
  let dOut = sdPillXZ(p.xz, TUB_HALF_SEG, TUB_OUTER_R);
  let inFloorZone = p.y < 0.28;
  let inRimZone = dOut > -0.10 && dOut < 0.24 && p.y > 0.02 && p.y < TUB_TOP_Y + 0.22;
  if (!inFloorZone && !inRimZone) {
    // Fast exact empty-space skip straight toward the floor layer or rim band (zero noise evaluations!)
    let dToFloor = max(p.y - 0.26, 0.0);
    let dToRim = max(max(dOut - 0.22, -0.10 - dOut), max(p.y - (TUB_TOP_Y + 0.20), 0.0));
    return max(0.05, min(dToFloor, dToRim));
  }

  let padFade = smoothstep(-0.14, 0.02, dOut);
  var hasCloud = false;
  var cloud = 0.0;
  var microPuff = 0.0;

  // 1. Plush scalloped pure-white foam drifts resting on the studio floor (encoded in puddleBuf.a > 1.0)
  var dBest = 1e5;
  if (inFloorZone) {
    let pud = samplePuddle2D(p.xz);
    let flPile = max(0.0, pud.a - 1.0) * padFade;
    if (flPile > 0.015) {
      cloud = foamCloud3D(p + vec3f(0.0, time * 0.03, 0.0));
      microPuff = valueNoise3(p * 42.0) * 0.011;
      hasCloud = true;
      let mask = smoothstep(0.015, 0.22, flPile);
      // Soft dome profile that tapers smoothly to 0 at edges -> zero blocky grid cliffs!
      let flH = (flPile * 0.064 + 0.022) * mask * (0.42 + 0.85 * cloud) + microPuff * mask;
      let dFl = select(max(p.y + 0.025, 0.03), p.y - flH, flH > 0.0025);
      dBest = min(dBest, dFl);
    } else {
      dBest = min(dBest, max(p.y + 0.025, 0.045));
    }
  }

  // 2. Organic billowing pure-white foam pillows cresting over & tumbling softly down the rounded rim!
  // Uses true 3D world-space cloud noise (NEVER constant along straight walls!) -> zero towel/curtain look!
  if (inRimZone) {
    let spineX = clamp(p.x, -TUB_HALF_SEG, TUB_HALF_SEG);
    let outVec = vec2f(p.x - spineX, p.z);
    let outDir = outVec / max(length(outVec), 0.001);
    let rimInXZ = vec2f(spineX, 0.0) + outDir * (TUB_INNER_R - 0.075);
    let rimPile = max(0.0, sampleSurfDye2D(rimInXZ).a - 1.0);
    let rimTop = waterY + rimPile * 0.044;
    let overAmt = clamp((rimTop - (TUB_TOP_Y - 0.028)) * 8.0, 0.0, 1.0);
    if (overAmt > 0.015) {
      if (!hasCloud) {
        cloud = foamCloud3D(p + vec3f(0.0, time * 0.03, 0.0));
        microPuff = valueNoise3(p * 42.0) * 0.011;
      }
      // Independent organic spill tongues along the true 3D perimeter (varies smoothly along X & Z!)
      let rimP = vec3f(spineX + outDir.x * TUB_OUTER_R, TUB_TOP_Y, outDir.y * TUB_OUTER_R);
      let tongue = valueNoise3(rimP * 3.8 + vec3f(2.1, 0.0, -1.4)) * 0.65
                 + valueNoise3(rimP * 8.2 + vec3f(-4.3, 1.2, 3.7)) * 0.35;
      let tongueMask = smoothstep(0.28, 0.72, tongue) * overAmt;

      // Smooth rounded puff-tube hugging the rolled rim crest (y = TUB_TOP_Y)
      let dCrest = length(vec2f(dOut + 0.015, p.y - (TUB_TOP_Y + 0.010)))
                 - (0.044 + 0.048 * cloud) * (0.35 + 0.65 * tongueMask) * overAmt;

      // Soft rounded bulbous foam pillows spilling organically over the rolled rim!
      let hangLen = (0.04 + 0.19 * tongueMask * tongueMask);
      let yClamp = clamp(p.y, TUB_TOP_Y - hangLen, TUB_TOP_Y + 0.015);
      let tDrop = clamp((TUB_TOP_Y - yClamp) / max(hangLen, 0.04), 0.0, 1.0);
      let belly = 0.72 + 0.42 * sin(tDrop * 2.55);
      let bulgeR = (0.038 + 0.036 * cloud) * tongueMask * belly + microPuff * tongueMask;
      let dTongue = length(vec2f(dOut - 0.018 * (0.65 + 0.35 * sin(tDrop * 3.14159)), p.y - yClamp)) - bulgeR;

      let dRimFoam = smin(dCrest, dTongue, 0.032);
      // Keep strictly outside the inner water cavity below the rim so interior glass stays crystal clear!
      let dOutside = select(dRimFoam, max(dRimFoam, -(dOut + 0.035)), p.y < TUB_TOP_Y - 0.02);
      dBest = min(dBest, dOutside);
    }
  }

  return dBest;
}

// Pure velvety snow-white whipped foam shading (just pure white plush cloud puffs — NO iridescent bubbles!)
fn shadePureWhiteFoam(p: vec3f, N: vec3f, rd: vec3f) -> vec3f {
  let snowAlbedo = vec3f(0.91, 0.93, 0.955);
  let puffAO = mix(0.76, 1.0, smoothstep(0.18, 0.78, foamCloud3D(p * 1.15)));
  let wrapDiff = max(dot(N, SUN_DIR) + 0.28, 0.0) / 1.28;
  let skyFill = mix(vec3f(0.40, 0.48, 0.56), vec3f(0.80, 0.84, 0.88), 0.5 + 0.5 * N.y);
  let ndv = max(dot(N, -rd), 0.0);
  let rim = pow(1.0 - ndv, 2.4) * 0.16;
  // Fine creamy whipped-foam micro-texture (zero harsh glossy plastic sheen, pure fluffy white suds!)
  let micro = (valueNoise3(p * 105.0) - 0.5) * 0.06;
  let floorAO = mix(0.78, 1.0, smoothstep(0.0, 0.048, p.y));
  var col = (snowAlbedo + micro) * (skyFill * 0.58 + SUN_COL * (wrapDiff * 0.48)) * puffAO * floorAO;
  col += vec3f(0.96, 0.98, 1.0) * rim;
  return col;
}

// Shade a delicate, crystal-transparent iridescent 3D soap bubble perched atop the soft white foam layer!
fn shadeSoapBubble(ro: vec3f, rd: vec3f, center: vec3f, rad: f32, tNear: f32, tFar: f32, tOpaque: f32, bgCol: vec3f, tintCol: vec3f, time: f32) -> vec3f {
  let pF = ro + rd * tNear;
  let N = normalize(pF - center);
  let ndv = max(dot(N, -rd), 0.0);

  // Ultra-transparent glass-thin center (~96% see-through!) with crisp soap-film rim Fresnel
  let fres = 0.025 + 0.90 * pow(1.0 - ndv, 3.0);
  let rimRing = pow(1.0 - ndv, 2.15);

  // Subtle realistic thin-film soap iridescence along the grazing edge
  let filmThick = 1.48 + 0.46 * sin(pF.x * 19.0 + pF.y * 15.0 - time * 0.50)
                + 0.28 * cos(pF.z * 22.0 + time * 0.38);
  let cosThetaT = sqrt(max(0.06, 1.0 - (1.0 - ndv * ndv) * 0.56));
  let phase = 6.28318 * (filmThick * cosThetaT);
  let soapIri = 0.54 + 0.46 * cos(phase + vec3f(0.0, 2.094, 4.188));

  let envR = sampleJellyEnv(reflect(rd, N));
  let H1 = normalize(SUN_DIR - rd);
  let H2 = normalize(normalize(vec3f(-0.68, 0.56, 0.48)) - rd);
  let specSharp = pow(max(dot(N, H1), 0.0), 340.0) * 5.0;
  let specSoft  = pow(max(dot(N, H1), 0.0), 40.0) * 0.16;
  let specFill  = pow(max(dot(N, H2), 0.0), 170.0) * 1.65;

  // Crisp glassy cool-tinted rim outline so clear transparent bubbles read cleanly right over snow-white foam!
  let rimTint = mix(vec3f(0.56, 0.68, 0.78), clamp(tintCol, vec3f(0.42), vec3f(0.95)), 0.22);
  var col = bgCol * mix(vec3f(0.996), rimTint, rimRing * 0.68);

  // Subtle back-wall internal glint when the far hemisphere sits above the foam bed
  if (tFar < tOpaque) {
    let pB = ro + rd * tFar;
    let NB = normalize(center - pB);
    let ndvB = max(dot(NB, -rd), 0.0);
    let backSpec = pow(max(dot(NB, H1), 0.0), 170.0) * 0.52;
    col += soapIri * pow(1.0 - ndvB, 3.0) * 0.16 + SUN_COL * backSpec * 0.34;
  }

  // Feather-light reflective soap film + pinpoint studio softbox catchlights
  let shellCol = mix(envR * 0.94, soapIri * 1.08, 0.40);
  col = mix(col, shellCol, fres * 0.62);
  col += soapIri * rimRing * 0.34;
  col += SUN_COL * (specSharp + specSoft) * 0.74 + vec3f(0.97, 0.99, 1.0) * specFill * 0.66;
  return col;
}

// Back-to-front exact 2D DDA sweep over an airy, organically clustered layer of transparent 3D soap bubbles!
fn compositeBubbleLayer(
  ro: vec3f, rd: vec3f, tStart: f32, tEnd: f32, tOpaque: f32,
  waterY: f32, time: f32,
  cellSize: f32, seedZ: i32, minR: f32, maxR: f32, density: f32, yLift: f32,
  colIn: vec3f
) -> vec3f {
  var col = colIn;
  let pEnd = ro + rd * tEnd;
  var cell = vec2i(floor(pEnd.xz / cellSize));

  // Step backwards along ray (-rd) from tEnd toward tStart for exact back-to-front transparency!
  let dir = -rd.xz;
  let stepX = select(-1, 1, dir.x >= 0.0);
  let stepZ = select(-1, 1, dir.y >= 0.0);

  let nextBX = (f32(cell.x) + select(0.0, 1.0, dir.x >= 0.0)) * cellSize;
  let nextBZ = (f32(cell.y) + select(0.0, 1.0, dir.y >= 0.0)) * cellSize;

  var tMaxX = select(1e6, (nextBX - pEnd.x) / dir.x, abs(dir.x) > 1e-5);
  var tMaxZ = select(1e6, (nextBZ - pEnd.z) / dir.y, abs(dir.y) > 1e-5);
  let tDeltaX = select(1e6, cellSize / abs(dir.x), abs(dir.x) > 1e-5);
  let tDeltaZ = select(1e6, cellSize / abs(dir.y), abs(dir.y) > 1e-5);
  let maxDist = tEnd - tStart;

  var tTrav = 0.0;
  for (var iter = 0; iter < 18; iter = iter + 1) {
    let h = hash33(vec3u(vec3i(cell.x + 2048, cell.y + 2048, seedZ)));
    let margin0 = min(maxR + 0.002, cellSize * 0.45);
    let span0 = max(0.0, cellSize - 2.0 * margin0);
    let cx0 = f32(cell.x) * cellSize + margin0 + h.x * span0;
    let cz0 = f32(cell.y) * cellSize + margin0 + h.y * span0;
    // Fast skip before 3D cluster noise when cell is outside tub or has no foam layer!
    let sd0 = sampleSurfDye2D(vec2f(cx0, cz0));
    if (sd0.a > 1.06 && sdPillXZ(vec2f(cx0, cz0), TUB_HALF_SEG, TUB_INNER_R) < 0.02) {
      // Organic patchy cluster mask so transparent bubbles gather naturally with calm smooth foam breathing between them
      let cluster = smoothstep(0.28, 0.72, valueNoise3(vec3f(cx0 * 3.4, f32(seedZ) * 0.13, cz0 * 3.4)));
      let localDensity = density * (0.28 + 0.72 * cluster);
      if (h.z < localDensity) {
        let sz = h.z / max(localDensity, 0.01);
        var rad = mix(minR, maxR, sz);
        let margin = min(rad + 0.002, cellSize * 0.46);
        let span = max(0.0, cellSize - 2.0 * margin);
        let cx = f32(cell.x) * cellSize + margin + h.x * span;
        let cz = f32(cell.y) * cellSize + margin + h.y * span;

        let dPill = sdPillXZ(vec2f(cx, cz), TUB_HALF_SEG, TUB_INNER_R - rad * 0.82);
        let dDuck = length(vec2f(cx, cz) - u.duckPos.xz);
        if (dPill < 0.0 && dDuck > 0.082) {
          let sd = sampleSurfDye2D(vec2f(cx, cz));
          let thick = max(0.0, sd.a - 1.0);
          if (thick > 0.08) {
            rad *= smoothstep(0.06, 0.42, thick);
            if (rad > 0.012) {
              // Sit snugly right on the exact top crest of the soft white foam layer (never buried or floating!)
              let foamTop = evalFoamSurface(vec2f(cx, cz), waterY, time).topY;
              let bob = sin(time * 1.35 + h.x * 6.283 + h.y * 3.14) * 0.0022;
              let center = vec3f(cx, foamTop + rad * 0.58 + yLift + bob, cz);

              let oc = ro - center;
              let b = dot(oc, rd);
              let c = dot(oc, oc) - rad * rad;
              let disc = b * b - c;
              if (disc > 0.0) {
                let sq = sqrt(disc);
                let tNear = -b - sq;
                let tFar = -b + sq;
                if (tNear > 0.005 && tNear < tOpaque) {
                  let tint = sd.rgb / max(sd.a, 0.001);
                  col = shadeSoapBubble(ro, rd, center, rad, tNear, tFar, tOpaque, col, tint, time);
                }
              }
            }
          }
        }
      }
    }

    if (tMaxX < tMaxZ) {
      tTrav = tMaxX;
      tMaxX += tDeltaX;
      cell.x += stepX;
    } else {
      tTrav = tMaxZ;
      tMaxZ += tDeltaZ;
      cell.y += stepZ;
    }
    if (tTrav > maxDist + cellSize) { break; }
  }
  return col;
}

// Fast 2D Voronoi distance for tiny lacy dark foam pinholes
fn voronoiPore2D(p: vec2f) -> f32 {
  let n = floor(p);
  let f = fract(p);
  var md = 2.0;
  for (var j = -1; j <= 1; j = j + 1) {
    for (var i = -1; i <= 1; i = i + 1) {
      let g = vec2f(f32(i), f32(j));
      let h = hash33(vec3u(vec3i(i32(n.x) + i + 2048, i32(n.y) + j + 2048, 7)));
      let r = g + h.xy * 0.85 - f;
      md = min(md, dot(r, r));
    }
  }
  return sqrt(md);
}

// Multi-octave 3D fBm for cozy sunlit volumetric steam rising off the warm water
fn fbmSteam(p: vec3f) -> f32 {
  var v = 0.0;
  var a = 0.52;
  var q = p;
  for (var i = 0; i < 3; i = i + 1) {
    v += a * valueNoise3(q);
    q = q * 2.07 + vec3f(7.3, -11.1, 5.9);
    a *= 0.48;
  }
  return v;
}

// --- SDF Primitives ---
fn sdCapsule3(p: vec3f, a: vec3f, b: vec3f, r: f32) -> f32 {
  let pa = p - a;
  let ba = b - a;
  let h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
  return length(pa - ba * h) - r;
}

fn sdCylinderY(p: vec3f, r: f32, h: f32) -> f32 {
  let d = abs(vec2f(length(p.xz), p.y)) - vec2f(r, h);
  return min(max(d.x, d.y), 0.0) + length(max(d, vec2f(0.0)));
}

// Transparent glossy jelly-plastic water supply pipe descending straight down from the ceiling (roof)!
// Open cylinder wall with smooth half-round rolled bottom nozzle lip at y = TAP_SPOUT_POS.y!
fn sdSupplyPipe(p: vec3f) -> f32 {
  let midR = 0.5 * (TUBE_OUTER_R + TUBE_INNER_R);
  let wallR = 0.5 * (TUBE_OUTER_R - TUBE_INNER_R);
  let rXZ = length(p.xz - TAP_SPOUT_POS.xz);
  let dRadial = abs(rXZ - midR);
  let dVert = max(TAP_SPOUT_POS.y + wallR - p.y, 0.0);
  return length(vec2f(dRadial, dVert)) - wallR;
}

// Shade transparent glossy ceiling supply pipe + sparkling clear water rushing downward when auto-filling!
fn shadeSupplyPipe(ro: vec3f, rd: vec3f, tPipe: f32, bgCol: vec3f, tapOn: f32, time: f32) -> vec3f {
  let p = ro + rd * tPipe;
  let e = 0.0018;
  let k0 = vec3f( 1.0, -1.0, -1.0);
  let k1 = vec3f(-1.0, -1.0,  1.0);
  let k2 = vec3f(-1.0,  1.0, -1.0);
  let k3 = vec3f( 1.0,  1.0,  1.0);
  let N = normalize(
    k0 * sdSupplyPipe(p + k0 * e) +
    k1 * sdSupplyPipe(p + k1 * e) +
    k2 * sdSupplyPipe(p + k2 * e) +
    k3 * sdSupplyPipe(p + k3 * e)
  );
  let ndv = max(dot(N, -rd), 0.0);

  var col = bgCol;

  // 1. Analytical ray-vs-inner-water-column cylinder intersection
  //    Standing clear water waits above the inline tap valve; opening the tap rushes sparkling water down below!
  let oc = p.xz - TAP_SPOUT_POS.xz;
  let a = dot(rd.xz, rd.xz);
  let b = dot(oc, rd.xz);
  let c = dot(oc, oc) - TUBE_INNER_R * TUBE_INNER_R;
  let disc = b * b - a * c;
  let aboveValve = smoothstep(TAP_VALVE_POS.y - 0.02, TAP_VALVE_POS.y + 0.04, p.y);
  let colFill = max(tapOn, aboveValve * 0.52);
  if (disc > 0.0 && a > 1e-5 && p.y > TAP_SPOUT_POS.y && colFill > 0.02) {
    let sq = sqrt(disc);
    let t0 = max(0.0, (-b - sq) / a);
    let t1 = max(t0, (-b + sq) / a);
    let chord = t1 - t0;
    let pMid = p + rd * ((t0 + t1) * 0.5);
    let flowSpeed = mix(0.35, 9.5, tapOn);
    let flowN = valueNoise3(vec3f(pMid.x * 26.0, pMid.y * 14.0 + time * flowSpeed, pMid.z * 26.0));
    let shimmer = smoothstep(0.60, 0.88, flowN) * 0.24 * tapOn;
    let waterAbs = exp(-vec3f(0.28, 0.10, 0.06) * (chord * 34.0 * colFill));
    col = col * waterAbs + vec3f(0.74, 0.92, 0.98) * (0.12 * chord * 18.0 * colFill) + vec3f(0.95, 0.99, 1.0) * shimmer;
  }

  // 2. Smooth glossy translucent jelly-plastic pipe wall (twin of the spiral drain tube & bathtub!)
  let fres = 0.045 + 0.84 * pow(1.0 - ndv, 3.6);
  let graze = pow(1.0 - ndv, 1.9);
  let nozzleLip = smoothstep(0.032, 0.0, abs(p.y - TAP_SPOUT_POS.y));
  let jellyEdge = vec3f(0.66, 0.78, 0.85);
  col = col * mix(vec3f(0.95, 0.975, 0.988), jellyEdge, clamp(graze * 0.62 + nozzleLip * 0.35, 0.0, 0.82));

  let envR = sampleJellyEnv(reflect(rd, N));
  let H1 = normalize(SUN_DIR - rd);
  let H2 = normalize(normalize(vec3f(-0.68, 0.56, 0.48)) - rd);
  let specSharp = pow(max(dot(N, H1), 0.0), 320.0) * 2.75;
  let specPlush = pow(max(dot(N, H1), 0.0), 40.0) * 0.30;
  let specFill  = pow(max(dot(N, H2), 0.0), 120.0) * 1.05;

  col = mix(col, envR, fres * 0.54);
  col += SUN_COL * (specSharp + specPlush) + vec3f(0.97, 0.99, 1.0) * (specFill + nozzleLip * 0.16);
  return col;
}

// White rubber/plastic bath drain plug pulled up cleanly by its stainless-steel rim chain!
// Drain pipe runs strictly UNDERNEATH the tub base (zero tube poking inside the water!)
fn drainPlugPos(drainOn: f32) -> vec3f {
  return vec3f(
    DRAIN_POS.x - 0.055 * drainOn,
    TUB_FLOOR_THICK + 0.009 + 0.095 * drainOn,
    DRAIN_POS.z + 0.018 * drainOn
  );
}

fn sdDrain(p: vec3f, drainOn: f32) -> f32 {
  // Outer hollow flange ring seated flush in the steel floor
  let rD = length(p.xz - DRAIN_POS.xz);
  let dRing = length(vec2f(max(abs(rD - 0.055) - 0.013, 0.0), max(abs(p.y - (TUB_FLOOR_THICK + 0.004)) - 0.004, 0.0))) - 0.003;

  // Liftable white circular plug + central chain-eye boss (tilts gently toward the chain when pulled!)
  let plugCenter = drainPlugPos(drainOn);
  let rel = p - plugCenter;
  let ang = drainOn * 0.42;
  let c = cos(ang);
  let s = sin(ang);
  let q = vec3f(c * rel.x + s * rel.y, -s * rel.x + c * rel.y, rel.z);
  let cap = sdCylinderY(q, 0.047, 0.0055) - 0.003;
  let knob = sdCapsule3(q, vec3f(0.0, 0.004, 0.0), vec3f(0.0, 0.017, 0.0), 0.0075);

  // Clean white plastic under-base exit collar strictly OUTSIDE & underneath the lower-left curve of the tub!
  let exitCollar = sdCylinderY(vec3f(p.y - TUBE_OUTER_R, p.x + 1.03, p.z), 0.050, 0.020) - 0.006;
  return min(min(dRing, min(cap, knob)), exitCollar);
}

fn sdBeadSeg(p: vec3f, a: vec3f, b: vec3f, s0: f32) -> f32 {
  let ba = b - a;
  let segLen = length(ba);
  let h = clamp(dot(p - a, ba) / max(dot(ba, ba), 1e-6), 0.0, 1.0);
  let s = s0 + h * segLen;
  // Crisp gleaming stainless-steel ball-chain beads along a slim steel core
  let bead = pow(0.5 + 0.5 * sin(s * 285.0), 1.5);
  let r = 0.0040 + 0.0029 * bead;
  return length((p - a) - ba * h) - r;
}

// Gleaming stainless-steel beaded bath chain running from the drain plug up over the front-left bathtub rim
// and hanging down to a pullable circular steel ring (always visible even through opaque colored bathwater!).
fn sdDrainChain(p: vec3f, drainOn: f32) -> f32 {
  // Fast tight AABB early-out -> zero cost for ~98% of rays
  let boxC = vec3f(-0.855, 0.405, 0.085);
  let boxH = vec3f(0.325, 0.375, 0.175);
  let bq = abs(p - boxC) - boxH;
  let boxD = length(max(bq, vec3f(0.0))) + min(max(bq.x, max(bq.y, bq.z)), 0.0);
  if (boxD > 0.045) { return boxD + 0.01; }

  let plugPos = drainPlugPos(drainOn);
  let p0 = plugPos + vec3f(0.0, 0.018, 0.0);

  // Front-left pill rim crossover (~18 deg toward camera so pull-ring sits cleanly in silhouette!)
  let pInTop  = vec3f(-1.008, 0.692, 0.145);
  let pRimTop = vec3f(-1.049, 0.728, 0.159);
  let pOutTop = vec3f(-1.088, 0.692, 0.172);
  let pRingTop = vec3f(-1.092, mix(0.595, 0.495, drainOn), 0.174);
  let pCtrl = mix(vec3f(-0.920, 0.255, 0.108), vec3f(-0.875, 0.445, 0.095), drainOn);

  // 1. Inner beaded catenary chain from plug eye up to inner tub rim (6 quadratic Bezier segments)
  var d = 1e5;
  var prev = p0;
  var sAcc = 0.0;
  for (var i = 1; i <= 6; i = i + 1) {
    let t = f32(i) / 6.0;
    let omt = 1.0 - t;
    let cur = omt * omt * p0 + 2.0 * omt * t * pCtrl + t * t * pInTop;
    d = min(d, sdBeadSeg(p, prev, cur, sAcc));
    sAcc += length(cur - prev);
    prev = cur;
  }

  // 2. Arch cleanly over the rolled bathtub border & hang down outside the front-left lip!
  d = min(d, sdBeadSeg(p, pInTop, pRimTop, sAcc));
  sAcc += length(pRimTop - pInTop);
  d = min(d, sdBeadSeg(p, pRimTop, pOutTop, sAcc));
  sAcc += length(pOutTop - pRimTop);
  d = min(d, sdBeadSeg(p, pOutTop, pRingTop, sAcc));

  // 3. Sleek stainless-steel rim guide collar perched right on the border crest
  let dClip = length(p - vec3f(-1.049, 0.726, 0.159)) - 0.011;
  d = min(d, dClip);

  // 4. Tactile circular brushed-steel pull-ring hanging cleanly outside the bathtub border!
  let ringC = pRingTop - vec3f(0.0, 0.024, 0.0);
  let rp = p - ringC;
  // Align ring plane tangent to the curved front-left tub wall (normal nRim = (-0.9511, 0, 0.3090))
  let nRim = vec3f(-0.9511, 0.0, 0.3090);
  let ax = dot(rp, nRim);
  let inPlane = length(rp - nRim * ax);
  let dPullRing = length(vec2f(inPlane - 0.023, ax)) - 0.0052;
  d = min(d, dPullRing);

  // 5. Small connecting eyelet ring right on top of the white plug
  let ep = p - p0;
  let dPlugEye = length(vec2f(length(ep.xy) - 0.010, ep.z)) - 0.0032;
  return min(d, dPlugEye);
}

// Smooth polynomial union for organic sculptural rubber-duckie curves!
fn smin(a: f32, b: f32, k: f32) -> f32 {
  let h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0);
  return mix(b, a, h) - k * h * (1.0 - h);
}

fn sdEllipsoid(p: vec3f, r: vec3f) -> f32 {
  let k0 = length(p / r);
  let k1 = length(p / (r * r));
  return k0 * (k0 - 1.0) / max(k1, 1e-5);
}

// Transform world point into rubber-duck local frame (+Z forward, +Y up, +X right)
fn duckLocal(p: vec3f) -> vec3f {
  let rel = p - u.duckPos.xyz;
  // Inverse yaw
  let cy = cos(-u.duckPos.w);
  let sy = sin(-u.duckPos.w);
  let p1 = vec3f(cy * rel.x + sy * rel.z, rel.y, -sy * rel.x + cy * rel.z);
  // Inverse pitch (around X) & roll (around Z)
  let cp = cos(-u.duckTilt.x);
  let sp = sin(-u.duckTilt.x);
  let p2 = vec3f(p1.x, cp * p1.y - sp * p1.z, sp * p1.y + cp * p1.z);
  let cr = cos(-u.duckTilt.y);
  let sr = sin(-u.duckTilt.y);
  let q = vec3f(cr * p2.x - sr * p2.y, sr * p2.x + cr * p2.y, p2.z);
  // Cute gentle squish when clicked!
  let sq = u.duckTilt.z;
  return vec3f(q.x / (1.0 + sq * 0.14), q.y / max(0.75, 1.0 - sq * 0.22), q.z / (1.0 + sq * 0.14));
}

struct DuckHit {
  d: f32,
  id: i32, // 4 = yellow rubber body, 5 = orange bill, 6 = glossy black eye
};

// Classic glossy sculpted floating rubber duckie!
fn sdDuck(p: vec3f) -> DuckHit {
  let roughD = length(p - u.duckPos.xyz) - 0.135;
  if (roughD > 0.05) { return DuckHit(roughD, 4); }

  let q = duckLocal(p);
  let qSym = vec3f(abs(q.x), q.y, q.z);

  // 1. Plump rounded floating duck body
  let dBody = sdEllipsoid(q - vec3f(0.0, -0.012, -0.004), vec3f(0.052, 0.041, 0.068));

  // 2. Cute upturned sculpted tail tip
  let dTail = sdCapsule3(q, vec3f(0.0, -0.002, -0.054), vec3f(0.0, 0.028, -0.080), 0.016);

  // 3. Soft symmetrical tucked side wings
  let dWing = sdEllipsoid(qSym - vec3f(0.046, -0.006, -0.010), vec3f(0.015, 0.022, 0.042));

  // 4. Smooth curved neck + adorable round head + tiny tuft crest
  let dNeck = sdCapsule3(q, vec3f(0.0, 0.012, 0.028), vec3f(0.0, 0.052, 0.036), 0.023);
  let dHead = length(q - vec3f(0.0, 0.058, 0.036)) - 0.038;
  let dTuft = sdCapsule3(q, vec3f(0.0, 0.092, 0.032), vec3f(0.0, 0.100, 0.020), 0.008);

  var dYellow = smin(dBody, dTail, 0.022);
  dYellow = smin(dYellow, dWing, 0.014);
  dYellow = smin(dYellow, dNeck, 0.018);
  dYellow = smin(dYellow, dHead, 0.016);
  dYellow = smin(dYellow, dTuft, 0.010);

  // 5. Classic wide rounded orange duck bill (upper + lower smile!)
  let dBillTop = sdEllipsoid(q - vec3f(0.0, 0.051, 0.072), vec3f(0.021, 0.0085, 0.020));
  let dBillBot = sdEllipsoid(q - vec3f(0.0, 0.044, 0.068), vec3f(0.018, 0.0065, 0.016));
  let dBill = smin(dBillTop, dBillBot, 0.006);

  // 6. Glossy jet-black button eyes
  let dEye = length(qSym - vec3f(0.024, 0.068, 0.061)) - 0.0072;

  var bestD = dYellow;
  var bestId = 4;
  if (dBill < bestD) {
    bestD = dBill;
    bestId = 5;
  }
  if (dEye < bestD) {
    bestD = dEye;
    bestId = 6;
  }
  return DuckHit(bestD, bestId);
}

// Dark circular drain throat exposed clearly inside the white flange ring when the lid flips open!
fn sdDrainHole(p: vec3f) -> f32 {
  return sdCylinderY(p - vec3f(DRAIN_POS.x, TUB_FLOOR_THICK + 0.001, DRAIN_POS.z), 0.042, 0.004);
}

struct TapHit {
  d: f32,
  id: i32, // 1 = white molded valve sleeve, 7 = dark glossy quarter-turn lever handle
};

// Tactile architectural inline ball-valve tap mounted directly on the transparent ceiling supply tube!
// Lever points horizontally (+X) when CLOSED and turns 90 deg downward (-Y, aligned with tube) when OPEN!
fn sdTapValve(p: vec3f, tapOn: f32) -> TapHit {
  let rel = p - TAP_VALVE_POS;
  let roughD = length(rel) - 0.24;
  if (roughD > 0.05) { return TapHit(roughD, 1); }

  // 1. Smooth white molded ABS inline valve housing + upper/lower compression collars around the tube
  let dBody = sdCylinderY(rel, 0.056, 0.044) - 0.010;
  let dTopCollar = sdCylinderY(rel - vec3f(0.0, 0.062, 0.0), 0.049, 0.011) - 0.005;
  let dBotCollar = sdCylinderY(rel - vec3f(0.0, -0.062, 0.0), 0.049, 0.011) - 0.005;
  let dBoss = sdCapsule3(rel, vec3f(0.0, 0.0, 0.038), vec3f(0.0, 0.0, 0.072), 0.023);
  let dValveBody = smin(min(dBody, min(dTopCollar, dBotCollar)), dBoss, 0.007);

  // 2. Glossy dark charcoal quarter-turn lever handle (pivots 90 deg around +Z stem axis!)
  let h = rel - vec3f(0.0, 0.0, 0.088);
  let ang = tapOn * 1.5707963;
  let c = cos(ang);
  let s = sin(ang);
  let q = vec3f(c * h.x - s * h.y, s * h.x + c * h.y, h.z);

  let dHub = sdCapsule3(q, vec3f(0.0, 0.0, -0.014), vec3f(0.0, 0.0, 0.008), 0.022);
  let dArm = sdCapsule3(q, vec3f(-0.020, 0.0, 0.003), vec3f(0.128, 0.0, 0.006), 0.0135);
  let dPaddle = sdEllipsoid(q - vec3f(0.082, 0.0, 0.006), vec3f(0.062, 0.0175, 0.011));
  let dHandle = smin(dHub, smin(dArm, dPaddle, 0.007), 0.007);

  if (dHandle < dValveBody) {
    return TapHit(dHandle, 7);
  }
  return TapHit(dValveBody, 1);
}

// 1D linear lookup along live colored liquid inside the spiral drain tube
fn sampleTubeFluid(s: f32) -> vec4f {
  let q = clamp(s * f32(TUBE_FLUID_N - 1u), 0.0, f32(TUBE_FLUID_N - 1u) - 0.001);
  let i0 = u32(floor(q));
  let i1 = min(i0 + 1u, TUBE_FLUID_N - 1u);
  return mix(tubeFluidBuf[i0], tubeFluidBuf[i1], fract(q));
}

struct TubeEval {
  d: f32,
  s: f32,
  closest: vec3f,
  tangent: vec3f,
};

// Fast exact piecewise-capsule SDF along the 128-point spiral drain tube with 4-bucket X-partitioning!
fn evalDrainTube(p: vec3f) -> TubeEval {
  var iStart = 0u;
  var iEnd = TUBE_PTS_N - 1u;
  if (p.x > -1.04) {
    iEnd = 12u;
  } else if (p.x < -2.45) {
    iStart = 112u;
  } else if (p.x > -1.72) {
    iStart = 0u;
    iEnd = 72u;
  } else {
    iStart = 54u;
    iEnd = 119u;
  }

  var bestD2 = 1e9;
  var bestS = 0.0;
  var bestC = vec3f(0.0);
  var bestI = 0u;
  var bestH = 0.0;

  for (var i = iStart; i < iEnd; i = i + 1u) {
    let a = tubeGeo.pts[i];
    let b = tubeGeo.pts[i + 1u];
    let ba = b.xyz - a.xyz;
    let pa = p - a.xyz;
    let denom = max(dot(ba, ba), 1e-6);
    let h = clamp(dot(pa, ba) / denom, 0.0, 1.0);
    let c = a.xyz + ba * h;
    let diff = p - c;
    let d2 = dot(diff, diff);
    if (d2 < bestD2) {
      bestD2 = d2;
      bestS = mix(a.w, b.w, h);
      bestC = c;
      bestI = i;
      bestH = h;
    }
  }
  // Smoothly interpolate vertex tangents so inner bore & highlights have zero segment creases!
  let iPrev = select(bestI - 1u, 0u, bestI == 0u);
  let iNext = min(bestI + 1u, TUBE_PTS_N - 1u);
  let iNext2 = min(bestI + 2u, TUBE_PTS_N - 1u);
  let t0 = normalize(tubeGeo.pts[iNext].xyz - tubeGeo.pts[iPrev].xyz);
  let t1 = normalize(tubeGeo.pts[iNext2].xyz - tubeGeo.pts[bestI].xyz);
  let bestT = normalize(mix(t0, t1, bestH));
  return TubeEval(sqrt(bestD2) - TUBE_OUTER_R, bestS, bestC, bestT);
}

// Shade clear glossy jelly-plastic spiral tube + live swirling colored liquid bore!
fn shadeDrainTube(ro: vec3f, rd: vec3f, tTube: f32, bgCol: vec3f, time: f32) -> vec3f {
  let p = ro + rd * tTube;
  let ev = evalDrainTube(p);
  let N = normalize(p - ev.closest);
  let T = ev.tangent;
  let ndv = max(dot(N, -rd), 0.0);

  var col = bgCol;
  var liqPresence = 0.0;
  var liqColorPunch = 0.0;

  // 1. Exact analytical ray-vs-inner-bore cylinder intersection for crisp flowing colored liquid!
  let oc = p - ev.closest;
  let rdP = rd - T * dot(rd, T);
  let ocP = oc - T * dot(oc, T);
  let a = dot(rdP, rdP);
  let b = dot(ocP, rdP);
  let c = dot(ocP, ocP) - TUBE_INNER_R * TUBE_INNER_R;
  let disc = b * b - a * c;

  if (disc > 0.0 && a > 1e-5) {
    let sq = sqrt(disc);
    let t0 = max(0.0, (-b - sq) / a);
    let t1 = max(t0, (-b + sq) / a);
    let chord = t1 - t0;
    let pMid = p + rd * ((t0 + t1) * 0.5);

    let liq = sampleTubeFluid(ev.s);
    if (liq.a > 0.015) {
      let liqSrgb = liq.rgb / max(liq.a, 0.001);
      // Separate plain clear water from vivid bath-bomb colors so colored bands shine richly inside the tube!
      let clearRef = vec3f(0.62, 0.88, 0.96);
      let isColored = smoothstep(0.05, 0.22, length(liqSrgb - clearRef));
      let luma = dot(liqSrgb, vec3f(0.299, 0.587, 0.114));
      let satBoost = mix(1.05, 1.38, isColored);
      let satSrgb = clamp(mix(vec3f(luma), liqSrgb, satBoost), vec3f(0.0), vec3f(1.06));
      let liqLin = pow(satSrgb, vec3f(2.05));

      // Gravity meniscus fill height inside circular bore when partially filled!
      let localY = clamp((pMid.y - ev.closest.y) / TUBE_INNER_R, -1.0, 1.0);
      let fillH = mix(-0.98, 1.25, liq.a);
      let fillMask = smoothstep(fillH + 0.28, fillH - 0.22, localY) * smoothstep(0.015, 0.08, liq.a);
      liqPresence = fillMask * clamp(chord / (TUBE_INNER_R * 1.4), 0.0, 1.0);
      liqColorPunch = liqPresence * isColored;

      // Subtle flowing marbled streaks & tiny air-bubble glints traveling along the spiral!
      let flowN = valueNoise3(vec3f(ev.s * 48.0 - time * 5.2, pMid.y * 28.0, pMid.z * 28.0));
      let swirlMod = 0.88 + 0.24 * flowN;
      let frontFoam = smoothstep(0.04, 0.35, liq.a) * (1.0 - smoothstep(0.55, 0.90, liq.a));

      // Crystal-clear water when uncolored; lush jewel-bright colored bathwater bands when dyed!
      let opticalDepth = chord * mix(20.0, 86.0, isColored) * fillMask;
      let trans = exp(-(vec3f(1.08) - liqLin * 0.92) * opticalDepth);
      let sunLit = 0.52 + 0.62 * max(dot(N, SUN_DIR) * 0.5 + 0.5, 0.0);
      let liqEmit = liqLin * swirlMod * sunLit * (vec3f(1.0) - trans) * mix(0.85, 1.48, isColored);
      col = col * trans + liqEmit;
      col = mix(col, vec3f(1.04, 1.06, 1.08), frontFoam * fillMask * 0.26 * flowN);
    }
  }

  // 2. Smooth glossy translucent jelly-plastic tube wall (matching the bathtub with crisp curved rim contrast!)
  let fres = 0.045 + 0.84 * pow(1.0 - ndv, 3.6);
  let graze = pow(1.0 - ndv, 1.9);
  let jellyEdge = vec3f(0.64, 0.76, 0.83);
  col = col * mix(vec3f(0.95, 0.975, 0.988), jellyEdge, graze * mix(0.62, 0.38, liqColorPunch));

  let envR = sampleJellyEnv(reflect(rd, N));
  let H1 = normalize(SUN_DIR - rd);
  let H2 = normalize(normalize(vec3f(-0.68, 0.56, 0.48)) - rd);
  let specSharp = pow(max(dot(N, H1), 0.0), 320.0) * 2.75;
  let specPlush = pow(max(dot(N, H1), 0.0), 40.0) * 0.30;
  let specFill  = pow(max(dot(N, H2), 0.0), 120.0) * 1.05;

  col = mix(col, envR, fres * mix(0.52, 0.22, max(liqPresence * 0.5, liqColorPunch)));
  col += SUN_COL * (specSharp + specPlush) + vec3f(0.97, 0.99, 1.0) * specFill;

  // Gently blend distant far-left offscreen tail into studio fog only past 6.5m
  let distC = length(p.xz);
  let farFade = smoothstep(6.2, 8.8, distC);
  return mix(col, bgCol, farFade);
}

// Straight vertical glossy water stream emerging from the transparent ceiling pipe!
fn sdWaterStream(p: vec3f, waterY: f32, tapOn: f32, time: f32) -> f32 {
  if (tapOn <= 0.02) { return 1e5; }
  let topY = TAP_SPOUT_POS.y + 0.010;
  let botY = max(TUB_FLOOR_THICK, waterY - 0.02);
  if (p.y > topY + 0.01 || p.y < botY - 0.02) { return 1e5; }
  let t = clamp((topY - p.y) / max(0.05, topY - botY), 0.0, 1.0);
  let cx = TAP_SPOUT_POS.x + sin(time * 24.0 - t * 9.0) * 0.0008 * t;
  let cz = TAP_SPOUT_POS.z + cos(time * 21.0 - t * 10.0) * 0.0008 * t;
  // Emerges smoothly from inner pipe bore (0.026) and gravity-necks cleanly down to a crisp stream!
  let nozzleNeck = mix(0.026, 0.017, smoothstep(0.0, 0.35, t));
  let flare = smoothstep(0.84, 1.0, t) * 0.013;
  let streamR = (nozzleNeck - 0.002 * t + flare + sin(time * 32.0 - p.y * 44.0) * 0.0010) * sqrt(tapOn);
  return length(vec2f(p.x - cx, p.z - cz)) - streamR;
}

// O(1) exact C1-continuous 3D spherical pinhole / pore pocket inside each lattice cell!
// Center stays strictly inside [0.28, 0.72]^3 and max radius <= 0.24 so no pore ever crosses a cell boundary.
fn bombPoreLayer(p: vec3f, occupancy: f32, rMin: f32, rMax: f32) -> f32 {
  let cell = floor(p);
  let f = fract(p);
  let h = hash33(vec3u(vec3i(cell) + vec3i(4096)));
  let h2 = hash13(vec3u(vec3i(cell) + vec3i(8192)));
  if (h2 > occupancy) { return 0.0; }
  let c = vec3f(0.28) + h * 0.44;
  let r = mix(rMin, rMax, fract(h2 * 17.31));
  let d = length(f - c);
  let u = clamp(1.0 - d / r, 0.0, 1.0);
  // Crisp flat-bottomed concave pinhole profile with C1-smooth rim transition
  return smoothstep(0.0, 0.55, u);
}

// Multi-scale porous pressed-powder bath-bomb holes in fixed 1:1 bomb-local space q.
// Returns vec2f(physicalDepthMeters, cavityAO) so both SDF geometry & shading show crisp small holes!
fn evalBombPores(q: vec3f, bi: u32) -> vec2f {
  let seed = vec3f(f32(bi) * 3.7, f32(bi) * 5.3, f32(bi) * 2.9);

  // Two exact orthonormal rotations break up any axis-aligned lattice cues across all 3 pore scales
  let qR1 = vec3f(
    q.x * 0.80 - q.y * 0.48 + q.z * 0.36,
    q.x * 0.60 + q.y * 0.64 - q.z * 0.48,
    q.y * 0.60 + q.z * 0.80
  );
  let qR2 = vec3f(
    q.x * 0.60 - q.y * 0.80,
    q.x * 0.64 + q.y * 0.48 - q.z * 0.60,
    q.x * 0.48 + q.y * 0.36 + q.z * 0.80
  );

  // 1. Primary small circular pores (~2–3.5mm) scattered across pressed powder
  let pMed = bombPoreLayer(q * 60.0 + seed, 0.90, 0.17, 0.24);
  // 2. Dense fine micro-pinholes (~1–2mm)
  let pFine = bombPoreLayer(qR1 * 106.0 + seed * 1.7 + vec3f(11.3, 4.7, 8.1), 0.90, 0.16, 0.24);
  // 3. Occasional slightly deeper air-pocket pits (~3.5–5mm)
  let pPit = bombPoreLayer(qR2 * 38.0 + seed * 0.6 + vec3f(5.1, 14.2, 2.3), 0.64, 0.16, 0.23);

  let depth = min(0.0056, pPit * 0.0044 + pMed * 0.0036 + pFine * 0.0018);
  let ao = clamp(pPit * 0.96 + pMed * 0.90 + pFine * 0.66, 0.0, 1.0);
  return vec2f(depth, ao);
}

// Round pressed-powder 3-color bath bomb that CARVES FROM THE OUTSIDE without scaling its texture!
// All powder grain, porous small holes, press grooves, and 3D color layers stay at fixed 1:1 physical scale
// while organic dissolution cavities carve inward from the outside!
fn sdSingleBomb(p: vec3f, b: Bomb, bi: u32, time: f32, waterY: f32) -> f32 {
  let rad = b.posRad.w;
  if (rad <= 0.003) { return 1e5; }
  let initRad = max(b.colorA.w, 0.01);
  let rel = p - b.posRad.xyz;
  let roughD = length(rel) - (rad + 0.024);
  if (roughD > 0.06) { return roughD; }

  let q = bombLocal(rel, b.quat);

  let rLen = length(q);
  let prog = clamp(1.0 - rad / initRad, 0.0, 1.0);
  var d = rLen - rad;

  // Original factory mold seam & concentric top grooves live ONLY on the intact outer crust
  // and physically dissolve away once the outer shell is carved off!
  let outerCrust = smoothstep(0.76, 0.94, rLen / initRad);
  let seam = exp(-abs(q.y) * 80.0) * 0.0017 * outerCrust;
  d -= seam;

  // Fixed-scale pressed baking-soda & citric-acid grain + crisp porous small holes (raw bomb-local q -> NEVER shrinks!)
  let grain = (valueNoise3(q * 145.0) - 0.5) * 0.0019 + (valueNoise3(q * 66.0) - 0.5) * 0.0014;
  let pores = evalBombPores(q, bi);
  let rPol = length(q.xz) / initRad;
  let swirlGroove = sin(rPol * 24.0 + atan2(q.z, q.x) * 2.0) * 0.0007
                  * smoothstep(0.2, 0.8, abs(q.y / initRad)) * outerCrust;
  d += grain + pores.x + swirlGroove;

  // True outside-in carving erosion: fixed-scale 3D cavities eat deeper into the bomb as it dissolves!
  let inTub = sdPillXZ(b.posRad.xz, TUB_HALF_SEG, TUB_INNER_R) < 0.02;
  if (inTub && prog > 0.005) {
    // Wet submerged underside erodes faster & deeper than dry floating cap!
    let wetBoost = mix(0.45, 1.35, smoothstep(waterY + 0.022, waterY - 0.022, p.y));
    let seed = vec3f(f32(bi) * 7.3, f32(bi) * 3.1, f32(bi) * 5.9);
    // Static bomb-local carved hollows (rotate naturally with the bomb as it spins!)
    let carveMacro = (valueNoise3(q * 34.0 + seed) - 0.46) * (0.021 * smoothstep(0.01, 0.65, prog) * wetBoost);
    // Porous secondary fizz craters & lively micro-pitting along dissolving surface
    let carveMicro = (valueNoise3(q * 80.0 + seed + vec3f(0.0, -time * 1.4, 0.0)) - 0.48)
                   * (0.0085 * (0.35 + 0.65 * prog) * wetBoost);
    d += carveMacro + carveMicro;
  }
  return d;
}

struct OpaqueMap {
  d: f32,
  id: i32,
};

fn mapOpaque(p: vec3f, time: f32, waterY: f32, drainOn: f32, tapOn: f32, nBombs: u32) -> OpaqueMap {
  var bestD = sdDrain(p, drainOn);
  var bestId = 2;

  if (drainOn > 0.05) {
    let dHole = sdDrainHole(p);
    if (dHole < bestD) {
      bestD = dHole;
      bestId = 3;
    }
  }

  let dChain = sdDrainChain(p, drainOn);
  if (dChain < bestD) {
    bestD = dChain;
    bestId = 8;
  }

  let tv = sdTapValve(p, tapOn);
  if (tv.d < bestD) {
    bestD = tv.d;
    bestId = tv.id;
  }

  let dk = sdDuck(p);
  if (dk.d < bestD) {
    bestD = dk.d;
    bestId = dk.id;
  }

  for (var i: u32 = 0u; i < nBombs; i = i + 1u) {
    let db = sdSingleBomb(p, bombs[i], i, time, waterY);
    if (db < bestD) {
      bestD = db;
      bestId = 10 + i32(i);
    }
  }
  return OpaqueMap(bestD, bestId);
}

fn calcOpaqueNormal(p: vec3f, time: f32, waterY: f32, drainOn: f32, tapOn: f32, nBombs: u32) -> vec3f {
  let e = 0.0020;
  let k0 = vec3f( 1.0, -1.0, -1.0);
  let k1 = vec3f(-1.0, -1.0,  1.0);
  let k2 = vec3f(-1.0,  1.0, -1.0);
  let k3 = vec3f( 1.0,  1.0,  1.0);
  let g = k0 * mapOpaque(p + k0 * e, time, waterY, drainOn, tapOn, nBombs).d
        + k1 * mapOpaque(p + k1 * e, time, waterY, drainOn, tapOn, nBombs).d
        + k2 * mapOpaque(p + k2 * e, time, waterY, drainOn, tapOn, nBombs).d
        + k3 * mapOpaque(p + k3 * e, time, waterY, drainOn, tapOn, nBombs).d;
  return normalize(g);
}

fn calcGlassNormal(p: vec3f) -> vec3f {
  let e = 0.0022;
  let k0 = vec3f( 1.0, -1.0, -1.0);
  let k1 = vec3f(-1.0, -1.0,  1.0);
  let k2 = vec3f(-1.0,  1.0, -1.0);
  let k3 = vec3f( 1.0,  1.0,  1.0);
  let g = k0 * sdGlassTub(p + k0 * e)
        + k1 * sdGlassTub(p + k1 * e)
        + k2 * sdGlassTub(p + k2 * e)
        + k3 * sdGlassTub(p + k3 * e);
  return normalize(g);
}

// Macro outward normal of the bathtub bowl (always points from tub interior outward through walls & floor!)
// Used to split the tub smoothly into two view-dependent materials:
//   facing > 0 (front side toward camera) -> crystal-clear glossy jelly-plastic
//   facing < 0 (back/other side away from camera) -> sleek deep dark glossy resin!
fn calcTubOutwardNormal(p: vec3f) -> vec3f {
  let e = 0.004;
  let k0 = vec3f( 1.0, -1.0, -1.0);
  let k1 = vec3f(-1.0, -1.0,  1.0);
  let k2 = vec3f(-1.0,  1.0, -1.0);
  let k3 = vec3f( 1.0,  1.0,  1.0);
  let g = k0 * sdInnerCavity(p + k0 * e)
        + k1 * sdInnerCavity(p + k1 * e)
        + k2 * sdInnerCavity(p + k2 * e)
        + k3 * sdInnerCavity(p + k3 * e);
  return normalize(g);
}

// High-contrast architectural studio reflection map for real brushed stainless steel!
// Deep dark metallic reflection ribbons framed by crisp bright studio softboxes -> unmistakable real steel!
fn sampleSteelEnv(r: vec3f) -> vec3f {
  // Deep slate-gunmetal studio horizon band contrasts sharply against bright studio softboxes
  let horizonDark = exp(-pow((r.y + 0.02) * 3.8, 2.0));
  let sideDark = smoothstep(-0.2, 0.75, abs(r.x)) * (1.0 - smoothstep(0.18, 0.55, abs(r.y)));
  let skyTint = mix(vec3f(0.14, 0.19, 0.23), vec3f(0.42, 0.66, 0.78), smoothstep(-0.04, 0.78, r.y));
  let floorRefl = mix(vec3f(0.09, 0.13, 0.15), vec3f(0.24, 0.34, 0.33), smoothstep(-0.85, -0.10, r.y));
  var col = mix(floorRefl, skyTint, smoothstep(-0.08, 0.16, r.y));
  col = mix(col, vec3f(0.035, 0.045, 0.058), clamp(horizonDark * 0.84 + sideDark * 0.42, 0.0, 0.90));

  // Razor-crisp overhead & flanking studio softbox reflection bands (classic luxury brushed-steel signature!)
  let softTop   = smoothstep(0.72, 0.92, dot(r, normalize(vec3f(0.24, 0.91, 0.32))));
  let softLeft  = smoothstep(0.78, 0.95, dot(r, normalize(vec3f(-0.78, 0.44, 0.44))));
  let softRight = smoothstep(0.78, 0.95, dot(r, normalize(vec3f(0.76, 0.36, -0.54))));
  let softRim   = smoothstep(0.82, 0.96, dot(r, normalize(vec3f(-0.18, 0.24, -0.95))));
  let bandAz = smoothstep(0.55, 0.88, sin(atan2(r.z, r.x) * 3.0 + 0.8)) * exp(-pow((r.y - 0.12) * 4.5, 2.0));
  col += vec3f(2.15, 2.20, 2.26) * softTop * 0.95;
  col += vec3f(1.65, 1.78, 1.88) * softLeft * 0.82;
  col += vec3f(1.55, 1.64, 1.70) * softRight * 0.72;
  col += vec3f(1.30, 1.44, 1.54) * softRim * 0.56;
  col += vec3f(0.95, 1.06, 1.14) * bandAz * 0.52;
  return col;
}

// Brushed architectural stainless steel material for the back / inner side of the bathtub!
// Features anisotropic horizontal brushed grain, high-contrast metallic studio reflections & glowing caustics!
fn shadeDarkTub(p: vec3f, gN: vec3f, V: vec3f, waterY: f32, time: f32) -> vec3f {
  let N0 = select(-gN, gN, dot(gN, V) >= 0.0);

  // Anisotropic brushed metal tangent frame wrapping cleanly around the curved pill basin
  let isWall = smoothstep(0.18, 0.65, length(N0.xz));
  let wallT = normalize(vec3f(-N0.z, 0.0, N0.x) + vec3f(1e-5, 0.0, 0.0));
  let T = normalize(mix(vec3f(1.0, 0.0, 0.0), wallT, isWall));
  let B = normalize(cross(N0, T));

  // Fine continuous brushed-steel micro-streaks (circumferential on walls, linear along X on basin floor)
  let spineX = clamp(p.x, -TUB_HALF_SEG, TUB_HALF_SEG);
  let arcAng = atan2(p.z, p.x - spineX);
  let alongBrush = mix(p.x * 8.0, p.x * 7.0 + arcAng * 4.0, isWall);
  let acrossBrush = mix(p.z * 210.0, p.y * 235.0, isWall);
  let brushFine = (valueNoise3(vec3f(alongBrush, acrossBrush, 3.7)) - 0.5) * 0.16
                + (valueNoise3(vec3f(alongBrush * 2.2, acrossBrush * 2.3, 9.1)) - 0.5) * 0.07;
  let N = normalize(N0 + B * (brushFine * 0.55));

  let ndv = max(dot(N, V), 0.0);
  let ndl = max(dot(N, SUN_DIR), 0.0);
  let R = reflect(-V, N);

  // Broadened dual-sample brushed reflection (satin metallic softness along brush grain!)
  let envCenter = sampleSteelEnv(R);
  let envSpread = 0.5 * (sampleSteelEnv(normalize(R + B * 0.095)) + sampleSteelEnv(normalize(R - B * 0.095)));
  let envMetal = mix(envCenter, envSpread, 0.52);

  // Architectural brushed stainless steel F0 (cool gunmetal-silver satin steel) + sculptural basin AO
  let steelF0 = vec3f(0.46, 0.50, 0.55) * (1.0 + brushFine * 0.55);
  let fresMetal = steelF0 + (vec3f(0.92, 0.95, 0.98) - steelF0) * pow(1.0 - ndv, 4.0);
  let bowlAO = mix(0.46, 1.0, smoothstep(0.04, 0.58, p.y));
  let submerge = smoothstep(waterY + 0.015, waterY - 0.04, p.y) * smoothstep(0.09, 0.22, waterY);
  // Wet brushed steel deepens underwater so caustics, foam & colorful bath bombs gleam vividly!
  let wetDepth = mix(1.0, 0.72, submerge);

  let diffFill = steelF0 * (0.08 + 0.16 * ndl);
  var col = (diffFill + envMetal * fresMetal * 0.92) * bowlAO * wetDepth;

  // Anisotropic brushed steel specular bands (stretched across the brush grain!)
  let H1 = normalize(SUN_DIR + V);
  let H2 = normalize(normalize(vec3f(-0.68, 0.56, 0.48)) + V);
  let h1T = dot(H1, T);
  let h1B = dot(H1, B);
  let h1N = max(dot(H1, N), 0.001);
  let aniso1 = exp(-(h1T * h1T * 85.0 + h1B * h1B * 14.0) / max(h1N * h1N, 0.08));
  let specTight = pow(max(dot(N, H1), 0.0), 190.0) * 1.15;
  let specFill  = pow(max(dot(N, H2), 0.0), 68.0) * 0.55;

  col += (SUN_COL * (aniso1 * 0.42 + specTight * 0.48) + vec3f(0.92, 0.97, 1.0) * specFill) * steelF0 * bowlAO;

  // Subtle, natural pre-baked Voronoi water caustics + soft foam floor shadow (1 hardware bilinear fetch!)
  if (submerge > 0.01) {
    let depth = max(0.0, waterY - p.y);
    let cPos = p.xz + SUN_DIR.xz * (depth / max(SUN_DIR.y, 0.25));
    let cUV = clamp((cPos - CAUSTIC_MIN) / CAUSTIC_SIZE, vec2f(0.001), vec2f(0.999));
    let bakedC = textureSampleLevel(causticTex, linearSamp, cUV, 0.0);

    // Foam & bubble blanket completely blocks direct refracted caustics and casts a soft cozy floor shadow
    col *= mix(1.0, bakedC.a, submerge);

    let cRGB = bakedC.rgb * 4.0;
    if (max(cRGB.r, max(cRGB.g, cRGB.b)) > 0.004) {
      let dyeSample = sampleDye3D(vec3f(p.x, min(waterY - 0.02, p.y + 0.06), p.z));
      let dyeNorm = dyeSample.rgb / max(dyeSample.a, 0.001);
      let dyeTint = pow(clamp(dyeNorm, vec3f(0.0), vec3f(1.0)), vec3f(1.6));
      let clarity = exp(-dyeSample.a * 0.48);
      let causticTint = mix(vec3f(0.72, 0.94, 1.0), dyeTint * 1.45, clamp(dyeSample.a * 0.80, 0.0, 0.92));

      // Fade caustics cleanly out toward the top waterline & vertical upper edges (sunlight hasn't focused yet!)
      let maxDepth = max(0.06, waterY - TUB_FLOOR_THICK);
      let topFade = smoothstep(0.025, min(0.24, maxDepth * 0.60), depth);
      let wallFade = smoothstep(-0.04, 0.56, N0.y);
      // Clip caustics gently where slanted sun ray enters outside the inner water perimeter
      let sunInTub = smoothstep(0.04, -0.14, sdPillXZ(cPos, TUB_HALF_SEG, TUB_INNER_R));
      // Subtle softening across the very bottom floor & outer perimeter so the shimmer feels delicate, not harsh
      let botFade = mix(0.46, 0.92, smoothstep(TUB_FLOOR_THICK, TUB_FLOOR_THICK + 0.16, p.y));
      let edgeSoft = mix(0.45, 1.0, smoothstep(0.0, -0.14, sdPillXZ(p.xz, TUB_HALF_SEG, TUB_INNER_R)));
      let causticMask = submerge * topFade * wallFade * sunInTub * botFade * edgeSoft;

      col += cRGB * causticTint * (causticMask * (0.11 + 0.21 * clarity));
    }
  }

  return col;
}

fn sampleEnv(rd: vec3f) -> vec3f {
  let t = clamp(rd.y * 1.3 + 0.18, 0.0, 1.0);
  var col = mix(SKY_HOR, SKY_TOP, smoothstep(0.0, 1.0, t));
  let skyPanel = smoothstep(0.55, 0.92, dot(rd, normalize(vec3f(0.35, 0.88, 0.25))));
  let sideWindow = smoothstep(0.75, 0.96, dot(rd, normalize(vec3f(-0.78, 0.42, 0.45))));
  col += vec3f(1.4, 1.35, 1.25) * skyPanel * 0.55;
  col += vec3f(1.1, 1.15, 1.22) * sideWindow * 0.35;
  return col;
}

// Rich full-page Nordic green-blue spa gradient spanning the whole viewport & cyclorama floor!
// Airy Nordic sky-blue at top -> sea-glass aqua -> luminous pale eucalyptus-mint behind the tub -> soft sage green below.
fn sampleBackdrop(ndc: vec2f, rd: vec3f) -> vec3f {
  // Subtle diagonal tilt so the full-page gradient sweeps gracefully across the whole viewport
  let v = clamp((ndc.y * 0.5 + 0.5) - ndc.x * 0.10, 0.0, 1.0);

  let stopBot  = vec3f(0.36, 0.62, 0.50); // Grounded Nordic sage-eucalyptus green at bottom
  let stopMid1 = vec3f(0.58, 0.84, 0.72); // Luminous pale mint-celadon behind the tub
  let stopMid2 = vec3f(0.46, 0.76, 0.80); // Airy sea-glass aqua-mist transition
  let stopTop  = vec3f(0.28, 0.54, 0.80); // Crisp serene Nordic sky-blue at top

  var col = mix(stopBot, stopMid1, smoothstep(0.0, 0.38, v));
  col = mix(col, stopMid2, smoothstep(0.36, 0.70, v));
  col = mix(col, stopTop,  smoothstep(0.64, 1.00, v));

  // Soft sunlit mist glow gently framing the bathtub silhouette
  let glowDist = length(vec2f((ndc.x - 0.04) * 0.68, (ndc.y - 0.02) * 1.05));
  let halo = exp(-glowDist * glowDist * 1.45);
  col += vec3f(0.08, 0.11, 0.10) * halo;

  // Keep subtle sky continuity when pitching very low in Side view
  col = mix(col, mix(stopMid2, stopTop, 0.55), smoothstep(0.06, 0.45, rd.y) * 0.18);
  return col;
}

// High-contrast studio softbox environment specifically for glossy jelly-plastic reflections!
fn sampleJellyEnv(rd: vec3f) -> vec3f {
  var col = sampleEnv(rd);
  // Crisp overhead & angled architectural softbox light strips -> luscious glossy curved reflections!
  let boxTop = smoothstep(0.76, 0.94, dot(rd, normalize(vec3f(0.28, 0.92, 0.26))));
  let boxLeft = smoothstep(0.84, 0.965, dot(rd, normalize(vec3f(-0.72, 0.52, 0.46))));
  let boxRim = smoothstep(0.86, 0.975, dot(rd, normalize(vec3f(0.66, 0.38, -0.64))));
  col += vec3f(2.1, 2.08, 2.02) * boxTop * 0.95;
  col += vec3f(1.7, 1.76, 1.85) * boxLeft * 0.85;
  col += vec3f(1.5, 1.54, 1.60) * boxRim * 0.55;
  // Soft warm floor bounce on downward-facing glossy undersides
  let floorBounce = smoothstep(0.05, -0.55, rd.y);
  col = mix(col, vec3f(0.80, 0.77, 0.72), floorBounce * 0.65);
  return col;
}

// Shade plain smooth white molded plastic fixtures OR matte pressed-powder 3-color bath bombs!
fn shadeOpaque(p: vec3f, N: vec3f, V: vec3f, id: i32, time: f32, waterY: f32) -> vec3f {
  let ndl = max(dot(N, SUN_DIR), 0.0);
  let H = normalize(SUN_DIR + V);
  let envRefl = sampleJellyEnv(reflect(-V, N));

  if (id == 3) {
    // Dark recessed circular drain throat (clearly shows the drain valve is OPEN!)
    let rH = length(p.xz - DRAIN_POS.xz) / 0.042;
    let depthShade = mix(vec3f(0.05, 0.07, 0.09), vec3f(0.22, 0.25, 0.28), smoothstep(0.60, 1.0, rH));
    return depthShade;
  }

  if (id == 1 || id == 2) {
    // Plain smooth white molded plastic (clean tactile designer ABS/polypropylene — zero metal tint!)
    let plasticWhite = vec3f(0.86, 0.855, 0.845);
    let ndv = max(dot(N, V), 0.0);
    let fres = 0.04 + 0.52 * pow(1.0 - ndv, 4.5);
    let wrapDiff = max(dot(N, SUN_DIR) + 0.16, 0.0) / 1.16;
    let skyBounce = mix(vec3f(0.36, 0.35, 0.33), vec3f(0.56, 0.57, 0.58), 0.5 + 0.5 * N.y);
    let ao = mix(0.76, 1.0, smoothstep(0.0, 0.16, p.y));
    let specTight = pow(max(dot(N, H), 0.0), 110.0) * 1.15;
    let specSoft = pow(max(dot(N, H), 0.0), 22.0) * 0.16;
    let H2 = normalize(normalize(vec3f(-0.7, 0.55, 0.45)) + V);
    let specFill = pow(max(dot(N, H2), 0.0), 64.0) * 0.38;

    var col = plasticWhite * (skyBounce * 0.72 + SUN_COL * (wrapDiff * 0.58)) * ao;
    col = mix(col, envRefl, fres * 0.32);
    col += SUN_COL * (specTight + specSoft) * 0.45 + vec3f(1.0) * specFill;
    return col;
  }

  if (id == 7 || id == 8) {
    // Satin brushed architectural stainless steel (7 = tap lever, 8 = gleaming beaded plug chain & rim pull-ring!)
    let steelF0 = select(vec3f(0.42, 0.46, 0.52), vec3f(0.56, 0.60, 0.66), id == 8);
    let ndv = max(dot(N, V), 0.0);
    let fresM = steelF0 + (vec3f(0.95, 0.97, 1.0) - steelF0) * pow(1.0 - ndv, 3.6);
    let envS = sampleSteelEnv(reflect(-V, N));
    let specSharp = pow(max(dot(N, H), 0.0), select(190.0, 260.0, id == 8)) * select(1.65, 2.35, id == 8);
    let specSoft = pow(max(dot(N, H), 0.0), 30.0) * 0.30;
    let H2 = normalize(normalize(vec3f(-0.7, 0.55, 0.45)) + V);
    let specFill = pow(max(dot(N, H2), 0.0), 80.0) * select(0.55, 0.85, id == 8);

    var col = steelF0 * (0.10 + 0.18 * ndl) + envS * fresM * 0.96;
    col += (SUN_COL * (specSharp + specSoft) * 0.55 + vec3f(0.95, 0.98, 1.0) * specFill) * steelF0;
    return col;
  }

  if (id == 4 || id == 5 || id == 6) {
    // Classic glossy molded vinyl rubber duckie (4 = sunshine yellow, 5 = tangerine bill, 6 = jet-black eyes!)
    let ndv = max(dot(N, V), 0.0);
    let fres = 0.045 + 0.62 * pow(1.0 - ndv, 4.2);
    let wrapDiff = max(dot(N, SUN_DIR) + 0.24, 0.0) / 1.24;
    let skyBounce = mix(vec3f(0.32, 0.28, 0.22), vec3f(0.58, 0.59, 0.60), 0.5 + 0.5 * N.y);
    let specSharp = pow(max(dot(N, H), 0.0), select(120.0, 260.0, id == 6)) * select(1.25, 2.4, id == 6);
    let specSoft = pow(max(dot(N, H), 0.0), 26.0) * 0.22;
    let H2 = normalize(normalize(vec3f(-0.7, 0.55, 0.45)) + V);
    let specFill = pow(max(dot(N, H2), 0.0), 70.0) * 0.45;

    var baseCol = vec3f(0.98, 0.60, 0.012); // rich linear warm sunshine yellow (sRGB ~ #ffce18)
    if (id == 5) {
      baseCol = vec3f(0.98, 0.16, 0.008);   // vibrant linear coral-orange duck bill!
    } else if (id == 6) {
      baseCol = vec3f(0.008, 0.009, 0.012); // glossy jet-black button eyes!
    }

    var col = baseCol * (skyBounce * 0.78 + SUN_COL * (wrapDiff * 0.72));
    // Warm subsurface toy-vinyl bounce on yellow body & orange bill
    if (id != 6) {
      col += baseCol * pow(1.0 - ndv, 2.6) * 0.24;
    }
    col = mix(col, envRefl, fres * select(0.30, 0.65, id == 6));
    col += SUN_COL * (specSharp + specSoft) * 0.52 + vec3f(1.0) * specFill;
    return col;
  }

  // --- MATTE PRESSED-POWDER 3-COLOR SWIRLED BATH BOMB (FIXED 1:1 TEXTURE SCALE — CARVED FROM OUTSIDE!) ---
  let bi = u32(id - 10);
  let b = bombs[bi];
  let rel = p - b.posRad.xyz;
  let q = bombLocal(rel, b.quat);

  // Shared 3D color map (exact match with fluid & surface dye emission where the ball touches water!)
  var srgb = evalBombColorSrgb(b, bi, rel);

  // Fixed-millimeter baking-soda, porous small holes & coarse sea-salt powder speckle!
  let powderGrain = (valueNoise3(q * 175.0) - 0.5) * 0.16;
  let saltCrystal = smoothstep(0.92, 0.99, valueNoise3(q * 110.0 + vec3f(13.0, 5.0, 9.0)));
  let pores = evalBombPores(q, bi);
  srgb = mix(srgb * (1.0 + powderGrain), vec3f(0.96, 0.95, 0.92), saltCrystal * 0.45);

  var albedo = pow(clamp(srgb, vec3f(0.0), vec3f(1.1)), vec3f(2.2));
  // Recessed ambient-occlusion shadow inside each small pressed-powder hole so pores read crisply!
  albedo *= mix(1.0, 0.34, pores.y);

  let inTub = sdPillXZ(b.posRad.xz, TUB_HALF_SEG, TUB_INNER_R) < 0.02;
  var wet = 0.0;
  if (inTub) {
    wet = smoothstep(waterY + 0.015, waterY - 0.018, p.y);
    let waterline = smoothstep(0.022, 0.0, abs(p.y - waterY));
    albedo = mix(albedo, vec3f(0.92, 0.93, 0.94), waterline * 0.35);
  } else {
    // Slightly wet base if resting in a floor puddle!
    let pud = samplePuddle2D(b.posRad.xz).a;
    wet = smoothstep(0.025, 0.0, p.y) * smoothstep(0.015, 0.06, pud);
  }
  albedo *= mix(1.0, 0.84, wet);

  let skyW = 0.5 + 0.5 * N.y;
  let ambient = mix(vec3f(0.30, 0.28, 0.26), vec3f(0.46, 0.50, 0.54), skyW);
  let wrapDiff = (max(dot(N, SUN_DIR) + 0.22, 0.0) / 1.22);
  let rim = pow(clamp(1.0 - max(dot(N, V), 0.0), 0.0, 1.0), 2.8) * (1.0 - pores.y * 0.72);

  var col = albedo * (ambient * 0.72 + SUN_COL * (wrapDiff * 0.78));
  col += albedo * rim * 0.22;
  let wetSpec = pow(max(dot(N, H), 0.0), 28.0) * wet * 0.18 * (1.0 - pores.y * 0.65);
  col += vec3f(1.0) * wetSpec;
  return col;
}

fn shadeFloor(fp: vec3f, rd: vec3f, bgCol: vec3f, waterY: f32, time: f32, nBombs: u32) -> vec3f {
  let distC = length(fp.xz);
  let grain = (valueNoise3(vec3f(fp.x * 5.0, 0.0, fp.z * 5.0)) - 0.5) * 0.026;
  // Seamless infinite studio cyclorama floor driven directly by the backdrop gradient!
  var floorCol = bgCol * (1.0 + grain);

  let dPill = sdPillXZ(fp.xz, TUB_HALF_SEG, TUB_OUTER_R);
  let baseAO = mix(0.78, 1.0, smoothstep(-0.08, 0.24, dPill));

  // Grounded soft studio contact shadow under the two-material dark-back / clear-front bathtub
  let shPos = fp.xz + SUN_DIR.xz * (0.28 / max(SUN_DIR.y, 0.2));
  let dShPill = sdPillXZ(shPos, TUB_HALF_SEG, TUB_OUTER_R - 0.02);
  let inTubShadow = smoothstep(0.14, -0.06, dShPill);
  var shade = floorCol * baseAO * mix(1.0, 0.80, inTubShadow * 0.65);

  // Soft contact & height-scaled shadows for spilled or carried bath bombs outside the tub!
  for (var bi: u32 = 0u; bi < nBombs; bi = bi + 1u) {
    let b = bombs[bi];
    let rad = b.posRad.w;
    if (rad <= 0.004) { continue; }
    if (sdPillXZ(b.posRad.xz, TUB_HALF_SEG, TUB_OUTER_R) > -0.02 && b.posRad.y < 1.15) {
      let shB = b.posRad.xz - SUN_DIR.xz * (b.posRad.y / max(SUN_DIR.y, 0.25));
      let dB = length(fp.xz - shB);
      let spread = 1.0 + b.posRad.y * 1.4;
      let darkAmt = mix(0.62, 0.88, clamp(b.posRad.y * 0.9, 0.0, 1.0));
      let bAO = mix(darkAmt, 1.0, smoothstep(rad * 0.35 * spread, rad * 1.7 * spread, dB));
      shade *= bAO;
    }
  }

  // --- ARCHITECTURAL CIRCULAR BRUSHED-STEEL FLOOR DRAIN (GOLVBRUNN) ---
  let relFD = fp.xz - FLOOR_DRAIN_POS;
  let rFD = length(relFD);
  if (rFD < FLOOR_DRAIN_R + 0.045) {
    let haloAO = mix(0.88, 1.0, smoothstep(FLOOR_DRAIN_R - 0.002, FLOOR_DRAIN_R + 0.042, rFD));
    shade *= haloAO;

    if (rFD < FLOOR_DRAIN_R + 0.003) {
      let outerMask = smoothstep(FLOOR_DRAIN_R + 0.0025, FLOOR_DRAIN_R - 0.0015, rFD);
      let brush = (sin(rFD * 460.0) * 0.5 + sin(relFD.x * 320.0) * 0.5) * 0.025;
      let envM = sampleJellyEnv(reflect(rd, vec3f(0.0, 1.0, 0.0)));
      let H = normalize(SUN_DIR - rd);
      let mSpec = pow(max(H.y, 0.0), 64.0) * 0.34;
      let steelCol = (vec3f(0.56, 0.575, 0.595) + brush) * (0.62 + 0.38 * envM.y) + envM * 0.24 + SUN_COL * mSpec * 0.35;

      let seamGap = smoothstep(0.0032, 0.0008, abs(rFD - (FLOOR_DRAIN_R - 0.015)));
      let rimCatch = smoothstep(0.004, 0.0, abs(rFD - (FLOOR_DRAIN_R - 0.004)))
                   * max(dot(normalize(relFD + vec2f(1e-5)), SUN_DIR.xz), 0.0);

      // 5 crisp parallel rounded drainage slots cut cleanly into the circular brushed-steel plate
      let slotStep = 0.0245;
      let row = clamp(round(relFD.y / slotStep), -2.0, 2.0);
      let rowY = row * slotStep;
      let maxSlotHalfX = sqrt(max(0.0, (FLOOR_DRAIN_R - 0.026) * (FLOOR_DRAIN_R - 0.026) - rowY * rowY)) - 0.007;
      var inSlot = 0.0;
      var slotBevel = 0.0;
      if (maxSlotHalfX > 0.004) {
        let qx = max(abs(relFD.x) - maxSlotHalfX, 0.0);
        let qy = relFD.y - rowY;
        let dSlot = length(vec2f(qx, qy)) - 0.0052;
        inSlot = smoothstep(0.0014, -0.0012, dSlot);
        let shOff = vec2f(max(abs(relFD.x - 0.0022) - maxSlotHalfX, 0.0), (relFD.y - 0.0016) - rowY);
        let dSlotSh = length(shOff) - 0.0052;
        slotBevel = inSlot * smoothstep(-0.0004, 0.0018, dSlotSh);
      }

      let sumpVoid = vec3f(0.032, 0.036, 0.044);
      var drainCol = steelCol + vec3f(0.18) * rimCatch;
      drainCol = mix(drainCol, sumpVoid, max(seamGap * 0.85, inSlot));
      drainCol += vec3f(0.24, 0.25, 0.27) * slotBevel;
      shade = mix(shade, drainCol, outerMask);
    }
  }

  // --- GLOSSY OVERFLOW FLOOR PUDDLE (beveled meniscus rim, vivid bathwater dye tint, & crisp sky reflection!) ---
  if (dPill > -0.24) {
    let pud = samplePuddle2D(fp.xz);
    // Smooth organic boundary fade right up against the rounded tub base pad
    let padMask = smoothstep(-0.23, -0.10, dPill);
    // Soft grounded shadow under any overflowed pure-white floor foam mounds (pud.a > 1.0)!
    let flFoam = max(0.0, pud.a - 1.0) * padMask;
    if (flFoam > 0.005) {
      shade *= mix(1.0, 0.80, smoothstep(0.005, 0.12, flFoam));
    }
    let pDepth = min(pud.a, 1.0) * padMask;
    let wetEdge = smoothstep(0.022, 0.062, pDepth);
    if (wetEdge > 0.002) {
      let pe = 0.032;
      let pL = min(samplePuddle2D(fp.xz - vec2f(pe, 0.0)).a, 1.0) * padMask;
      let pR = min(samplePuddle2D(fp.xz + vec2f(pe, 0.0)).a, 1.0) * padMask;
      let pB = min(samplePuddle2D(fp.xz - vec2f(0.0, pe)).a, 1.0) * padMask;
      let pF = min(samplePuddle2D(fp.xz + vec2f(0.0, pe)).a, 1.0) * padMask;
      let ripX = sin(fp.x * 26.0 + time * 2.1) * cos(fp.z * 22.0 - time * 1.7) * 0.006;
      let ripZ = cos(fp.x * 24.0 - time * 1.8) * sin(fp.z * 27.0 + time * 2.0) * 0.006;
      // Subtle inward suction ripples when spilled bathwater streams into the floor drain!
      let drainWave = smoothstep(FLOOR_DRAIN_R * 2.4, FLOOR_DRAIN_R * 0.4, rFD) * sin(rFD * 95.0 + time * 8.0) * 0.045;
      let fdDir = relFD / max(rFD, 0.005);
      let pN = normalize(vec3f((pL - pR) * 8.5 + ripX + fdDir.x * drainWave, 1.0, (pB - pF) * 8.5 + ripZ + fdDir.y * drainWave));

      // Wet darkening of studio limestone underneath + Beer-Lambert translucent colored bathwater tint!
      shade *= mix(1.0, 0.84, wetEdge);

      let pColRaw = pud.rgb / max(pud.a, 0.001);
      let pLin = pow(clamp(pColRaw, vec3f(0.0), vec3f(1.0)), vec3f(1.8));
      let absorption = exp(-(vec3f(1.08) - pLin * 0.92) * (pDepth * 3.4));
      let liquidCol = shade * absorption + pLin * (0.28 * clamp(pDepth * 2.2, 0.0, 0.72));
      shade = mix(shade, liquidCol, wetEdge);

      // Glossy liquid Fresnel reflection & crisp sunlit meniscus bead highlight!
      let ndv = max(dot(-rd, pN), 0.0);
      let fres = 0.03 + 0.58 * pow(1.0 - ndv, 4.6);
      let envR = sampleJellyEnv(reflect(rd, pN));
      let H = normalize(SUN_DIR - rd);
      let meniscusRim = smoothstep(0.022, 0.050, pDepth) * (1.0 - smoothstep(0.062, 0.14, pDepth));
      let spec = pow(max(dot(pN, H), 0.0), 220.0) * (1.25 + 1.8 * meniscusRim);

      shade = mix(shade, envR * 0.96, fres * wetEdge * 0.48);
      shade += SUN_COL * spec * wetEdge * 0.65;
      shade += vec3f(0.24, 0.26, 0.28) * meniscusRim * (0.35 + 0.65 * max(dot(pN, SUN_DIR), 0.0));
    }
  }

  // Soft spiral drain tube shadow & subtle colored liquid light transmission on the studio floor!
  if (fp.x < -0.84 && fp.x > -4.82 && fp.z > -0.36 && fp.z < 0.76) {
    let evGround = evalDrainTube(vec3f(fp.x, TUBE_OUTER_R, fp.z));
    let contactAO = mix(0.74, 1.0, smoothstep(-0.01, 0.075, evGround.d));
    // Cast soft shadow from raised spiral arches along SUN_DIR
    let sunShift = fp + SUN_DIR * 0.24;
    let evArch = evalDrainTube(sunShift);
    let archSh = mix(0.84, 1.0, smoothstep(-0.01, 0.085, evArch.d));
    shade *= contactAO * archSh;

    // Delicate colored light transmission onto floor right under liquid-filled spiral segments!
    let nearTube = smoothstep(0.09, -0.01, min(evGround.d, evArch.d));
    if (nearTube > 0.01) {
      let sPick = select(evArch.s, evGround.s, evGround.d < evArch.d);
      let liq = sampleTubeFluid(sPick);
      if (liq.a > 0.04) {
        let liqTint = pow(clamp(liq.rgb / max(liq.a, 0.001), vec3f(0.0), vec3f(1.0)), vec3f(1.7));
        shade += liqTint * (nearTube * liq.a * 0.14);
      }
    }
  }

  let fade = smoothstep(3.4, 8.6, distC);
  return mix(shade, bgCol, fade);
}

fn acesTone(x: vec3f) -> vec3f {
  let a = 2.51;
  let b = 0.03;
  let c = 2.43;
  let d = 0.59;
  let e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), vec3f(0.0), vec3f(1.0));
}

struct WaterVol {
  scatter: vec3f,
  trans: vec3f,
};

fn marchWaterVolume(
  ro: vec3f,
  rd: vec3f,
  tStart: f32,
  tEnd: f32,
  waterY: f32,
  tapOn: f32,
  time: f32,
  jitter: f32,
  steps: i32
) -> WaterVol {
  let dt = (tEnd - tStart) / f32(steps);
  var transmittance = vec3f(1.0);
  var scatter = vec3f(0.0);
  let tapImpactXZ = TAP_SPOUT_POS.xz;

  for (var s = 0; s < steps; s = s + 1) {
    let t = tStart + (f32(s) + jitter) * dt;
    let p = ro + rd * t;
    let dCav = sdInnerCavity(p);

    if (dCav < 0.0) {
      let wH = waterY + sampleWaveH(p.xz);
      if (p.y <= wH) {
        let dye = sampleDye3D(p);
        let dens = dye.a;

        // Realistic straight-down volumetric aerated whitewater plunge cone directly beneath spout!
        var aeration = 0.0;
        if (tapOn > 0.05) {
          let depthBelowTap = wH - p.y;
          if (depthBelowTap >= 0.0 && depthBelowTap < 0.28) {
            let dHoriz = length(p.xz - tapImpactXZ);
            let coneR = 0.020 + depthBelowTap * 0.30;
            if (dHoriz < coneR) {
              let radial = pow(1.0 - dHoriz / coneR, 1.55);
              let vertFade = smoothstep(0.28, 0.02, depthBelowTap);
              let churn = 0.45 + 0.55 * valueNoise3(p * 26.0 + vec3f(0.0, time * 8.5, 0.0));
              aeration = radial * vertFade * churn * tapOn * 6.2;
            }
          }
        }

        let baseExt = vec3f(0.20, 0.08, 0.05);
        let dyeAlbedo = pow(clamp(dye.rgb / max(dens, 0.001), vec3f(0.0), vec3f(1.0)), vec3f(2.0));
        let colorAbsorb = (vec3f(1.06) - dyeAlbedo * 0.92) * (dens * 7.6);
        let cloudScatter = dens * 3.1;

        let depthBelow = clamp(wH - p.y, 0.0, 0.65);
        let foamAbove = sampleSurfDye2D(p.xz + SUN_DIR.xz * (depthBelow / max(SUN_DIR.y, 0.25))).a;
        let foamSunBlock = mix(1.0, 0.42, smoothstep(0.65, 1.40, foamAbove));
        let sunDepth = exp(-depthBelow * (0.75 + dens * 1.05)) * foamSunBlock;

        let stepTrans = exp(-(baseExt + colorAbsorb + vec3f(aeration * 0.72)) * dt);
        let inLight = vec3f(0.38, 0.40, 0.44) + SUN_COL * (0.64 * sunDepth);
        let dyeEmit = (dyeAlbedo * cloudScatter * 0.95 + vec3f(0.06, 0.11, 0.14) * 0.20) * inLight;
        let aerEmit = vec3f(0.95, 0.98, 1.0) * aeration * (0.55 + 0.45 * sunDepth);

        scatter += transmittance * (dyeEmit + aerEmit) * dt;
        transmittance *= stepTrans;
        if (max(transmittance.r, max(transmittance.g, transmittance.b)) < 0.015) {
          break;
        }
      }
    }
  }

  return WaterVol(scatter, transmittance);
}

struct VolOut {
  @location(0) scatterDepth: vec4f, // rgb = water scatter, a = min(tOpaque, 100.0)
  @location(1) trans: vec4f,        // rgb = water transmittance, a = hasWater (0/1)
  @location(2) steam: vec4f,        // rgb = steam scatter, a = steamTrans
};

// Half-resolution (0.5x width x 0.5x height = 0.25x pixels) volumetric bathwater dye + warm rising steam pass!
@fragment
fn vol_fs(in: VsOut) -> VolOut {
  let fovTan = u.camPos.w;
  let aspect = u.camRight.w;
  let time = u.camUp.w;
  let waterY = u.camFwd.w;
  let tapOn = u.fxMeta.x;
  let drainOn = u.fxMeta.y;
  let nBombs = u32(u.fxMeta.z + 0.5);

  let ro = u.camPos.xyz;
  let rd = normalize(
    u.camFwd.xyz
    + u.camRight.xyz * (in.ndc.x * aspect * fovTan)
    + u.camUp.xyz * (in.ndc.y * fovTan)
  );
  let invRd = 1.0 / select(rd, vec3f(1e-6), abs(rd) < vec3f(1e-6));

  let tubBox = intersectBox(ro, invRd, BMIN - vec3f(0.02), BMAX + vec3f(0.06));
  let hitTubBox = (tubBox.y > max(tubBox.x, 0.0)) && (waterY > 0.075);
  let steamMin = vec3f(-1.28, waterY - 0.02, -0.72);
  let steamMax = vec3f( 1.28, waterY + 0.68,  0.72);
  let stHit = intersectBox(ro, invRd, steamMin, steamMax);
  let hitSteamBox = (waterY > 0.14) && (stHit.y > max(stHit.x, 0.0));

  var out: VolOut;
  out.scatterDepth = vec4f(0.0, 0.0, 0.0, 100.0);
  out.trans = vec4f(1.0, 1.0, 1.0, 0.0);
  out.steam = vec4f(0.0, 0.0, 0.0, 1.0);
  if (!hitTubBox && !hitSteamBox) {
    return out;
  }

  // Smooth static Interleaved Gradient Noise -> zero temporal shimmer + clean bilinear upsampling
  let jitter = fract(52.9829189 * fract(dot(in.pos.xy, vec2f(0.06711056, 0.00583715))));

  var tFloor = 1e6;
  if (rd.y < -0.0005 && ro.y > 0.0) {
    let tf = -ro.y / rd.y;
    if (tf > 0.0 && tf < 24.0) {
      tFloor = tf;
    }
  }

  let glassBox = intersectBox(ro, invRd, vec3f(-1.16, 0.0, -0.60), vec3f(1.16, 0.76, 0.60));
  var hitBackTub = false;
  var tBackTub = 1e6;
  var backDarkMask = 0.0;
  if (glassBox.y > max(glassBox.x, 0.0)) {
    var tb = max(glassBox.x, 0.005);
    let tbMax = min(glassBox.y, tFloor);
    for (var i = 0; i < 84; i = i + 1) {
      if (tb >= tbMax) { break; }
      let pb = ro + rd * tb;
      let db = sdGlassTub(pb);
      if (db < 0.0016) {
        let outN = calcTubOutwardNormal(pb);
        let facing = dot(outN, -rd);
        let dMask = smoothstep(0.14, -0.08, facing);
        if (dMask > 0.03) {
          hitBackTub = true;
          tBackTub = tb;
          backDarkMask = dMask;
          break;
        }
        tb += max(-db * 1.05, 0.011);
      } else {
        tb += max(db * 0.90, 0.005);
      }
    }
  }

  var tOpaque = select(tFloor, min(tFloor, tBackTub + 0.003), hitBackTub && backDarkMask > 0.80);
  var hitOpaqueObj = false;

  let sceneFlags = u32(u.duckTilt.w + 0.5);
  let hasFloorBomb = (sceneFlags & 2u) != 0u;
  let sceneMin = select(vec3f(-1.22, 0.0, -0.64), vec3f(-2.45, 0.0, -1.75), hasFloorBomb);
  let sceneMax = select(vec3f( 1.22, 1.28, 0.64), vec3f( 2.45, 1.28, 1.75), hasFloorBomb);
  let sceneBox = intersectBox(ro, invRd, sceneMin, sceneMax);
  if (sceneBox.y > max(sceneBox.x, 0.0)) {
    var t = max(sceneBox.x, 0.005);
    let tMax = min(sceneBox.y, tOpaque);
    for (var i = 0; i < 80; i = i + 1) {
      if (t >= tMax) { break; }
      let p = ro + rd * t;
      let m = mapOpaque(p, time, waterY, drainOn, tapOn, nBombs);
      if (m.d < 0.0014) {
        tOpaque = t;
        hitOpaqueObj = true;
        break;
      }
      t += max(m.d * 0.66, 0.0024);
    }
  }

  if (!hitOpaqueObj && hitBackTub && tBackTub < tFloor && backDarkMask > 0.5) {
    tOpaque = min(tOpaque, tBackTub);
  }

  let refDepth = min(tOpaque, 100.0);
  out.scatterDepth.a = refDepth;

  // 1. Half-res 24-step volumetric 3D bathwater + vertical aerated tap plunge
  if (hitTubBox) {
    let tStart = max(tubBox.x, 0.005);
    let tEnd = min(tubBox.y, tOpaque);
    if (tEnd > tStart) {
      let wv = marchWaterVolume(ro, rd, tStart, tEnd, waterY, tapOn, time, jitter, 24);
      out.scatterDepth = vec4f(wv.scatter, refDepth);
      out.trans = vec4f(wv.trans, 1.0);
    }
  }

  // 2. Half-res 14-step warm volumetric steam rising off the bathwater
  if (hitSteamBox) {
    let sStart = max(stHit.x, 0.01);
    let sEnd = min(stHit.y, tOpaque);
    if (sEnd > sStart) {
      let sSteps = 14;
      let sdt = (sEnd - sStart) / f32(sSteps);
      var steamTrans = 1.0;
      var steamAccum = vec3f(0.0);
      let warmth = smoothstep(0.14, 0.36, waterY) * (0.76 + 0.40 * tapOn);

      for (var k = 0; k < sSteps; k = k + 1) {
        let t = sStart + (f32(k) + jitter) * sdt;
        let p = ro + rd * t;
        let hAbove = p.y - waterY;
        if (hAbove < 0.0 || hAbove > 0.68) { continue; }

        let expand = hAbove * 0.32;
        let dPill = sdPillXZ(p.xz - vec2f(hAbove * 0.12, -hAbove * 0.05), TUB_HALF_SEG, TUB_OUTER_R - 0.04 + expand);
        let horizMask = smoothstep(0.08, -0.26, dPill);
        if (horizMask <= 0.001) { continue; }

        let vertMask = smoothstep(0.04, 0.22, hAbove) * pow(1.0 - clamp(hAbove / 0.68, 0.0, 1.0), 1.40);

        let q = p * vec3f(2.1, 1.7, 2.1) + vec3f(-time * 0.08, -time * 0.25, time * 0.05);
        let warp = vec3f(
          valueNoise3(q * 0.9 + vec3f(1.3, 4.1, 2.7)) - 0.5,
          0.0,
          valueNoise3(q * 0.9 + vec3f(8.2, 1.9, 6.4)) - 0.5
        );
        let n = fbmSteam(q + warp * 1.35);
        let wisp = smoothstep(0.32, 0.65, n);

        let dens = wisp * horizMask * vertMask * warmth * 1.32;
        if (dens > 0.002) {
          let sunSample = valueNoise3((q + warp * 1.35 + SUN_DIR * 0.38));
          let litFactor = clamp(0.68 + (n - sunSample) * 1.6, 0.32, 1.28);
          let phaseHG = 0.95 + 0.35 * pow(max(dot(rd, SUN_DIR), 0.0), 3.0);
          let steamCol = mix(vec3f(0.95, 0.96, 0.98), vec3f(1.48, 1.46, 1.42), litFactor) * phaseHG;

          let alpha = 1.0 - exp(-dens * sdt * 2.25);
          steamAccum += steamTrans * steamCol * alpha;
          steamTrans *= (1.0 - alpha);
          if (steamTrans < 0.25) { break; }
        }
      }

      out.steam = vec4f(steamAccum, steamTrans);
    }
  }

  return out;
}

struct FragOut {
  @location(0) color: vec4f,
  @builtin(frag_depth) depth: f32,
};

@fragment
fn fs_main(in: VsOut) -> FragOut {
  let fovTan = u.camPos.w;
  let aspect = u.camRight.w;
  let time = u.camUp.w;
  let waterY = u.camFwd.w;
  let tapOn = u.fxMeta.x;
  let drainOn = u.fxMeta.y;
  let nBombs = u32(u.fxMeta.z + 0.5);
  let spillAmt = u.overflowMeta.x;
  let spillDir = u.overflowMeta.yz;

  let ro = u.camPos.xyz;
  let rd = normalize(
    u.camFwd.xyz
    + u.camRight.xyz * (in.ndc.x * aspect * fovTan)
    + u.camUp.xyz * (in.ndc.y * fovTan)
  );
  let invRd = 1.0 / select(rd, vec3f(1e-6), abs(rd) < vec3f(1e-6));

  let screenUV = in.pos.xy * u.res.zw;
  let jitter = fract(52.9829189 * fract(dot(in.pos.xy, vec2f(0.06711056, 0.00583715))));

  let bgCol = sampleBackdrop(in.ndc, rd);
  var baseCol = bgCol;
  var tFloor = 1e6;
  var hitFloor = false;

  // 1. Intersect studio floor y = 0
  if (rd.y < -0.0005 && ro.y > 0.0) {
    let tf = -ro.y / rd.y;
    if (tf > 0.0 && tf < 24.0) {
      tFloor = tf;
      hitFloor = true;
    }
  }

  // 1b. Raymarch BOTH the transparent front wall & dark back side of the two-material view-dependent bathtub in ONE pass!
  //     (Facing toward camera = transparent jelly -> record hitFrontTub & march through; facing away = dark back bowl!)
  let glassBox = intersectBox(ro, invRd, vec3f(-1.16, 0.0, -0.60), vec3f(1.16, 0.76, 0.60));
  var hitFrontTub = false;
  var tFrontTub = 1e6;
  var frontClearMask = 0.0;
  var hitBackTub = false;
  var tBackTub = 1e6;
  var backDarkMask = 0.0;
  var backHitPos = vec3f(0.0);
  if (glassBox.y > max(glassBox.x, 0.0)) {
    var tb = max(glassBox.x, 0.005);
    let tbMax = min(glassBox.y, tFloor);
    for (var i = 0; i < 84; i = i + 1) {
      if (tb >= tbMax) { break; }
      let pb = ro + rd * tb;
      let db = sdGlassTub(pb);
      if (db < 0.0016) {
        let outN = calcTubOutwardNormal(pb);
        let facing = dot(outN, -rd);
        let dMask = smoothstep(0.14, -0.08, facing);
        if (dMask > 0.03) {
          hitBackTub = true;
          tBackTub = tb;
          backDarkMask = dMask;
          backHitPos = pb;
          break;
        }
        if (!hitFrontTub) {
          let cMask = smoothstep(-0.08, 0.14, facing);
          if (cMask >= 0.02) {
            hitFrontTub = true;
            tFrontTub = tb;
            frontClearMask = cMask;
          }
        }
        // Smoothly step through the transparent front wall (zero quantized grazing halo rings!)
        tb += max(-db * 1.05, 0.011);
      } else {
        tb += select(max(db * 0.90, 0.005), max(db * 0.85, 0.004), !hitFrontTub);
      }
    }
  }

  var tOpaque = select(tFloor, min(tFloor, tBackTub + 0.003), hitBackTub && backDarkMask > 0.80);
  var opaqueId = select(0, -1, hitFloor);

  // 2. Raymarch opaque objects (inline tap valve, white plastic drain fittings, duckie & carved bath bombs!)
  let sceneFlags = u32(u.duckTilt.w + 0.5);
  let hasFloorBomb = (sceneFlags & 2u) != 0u;
  let sceneMin = select(vec3f(-1.22, 0.0, -0.64), vec3f(-2.45, 0.0, -1.75), hasFloorBomb);
  let sceneMax = select(vec3f( 1.22, 1.28, 0.64), vec3f( 2.45, 1.28, 1.75), hasFloorBomb);
  let sceneBox = intersectBox(ro, invRd, sceneMin, sceneMax);
  if (sceneBox.y > max(sceneBox.x, 0.0)) {
    var t = max(sceneBox.x, 0.005);
    let tMax = min(sceneBox.y, tOpaque);
    for (var i = 0; i < 80; i = i + 1) {
      if (t >= tMax) { break; }
      let p = ro + rd * t;
      let m = mapOpaque(p, time, waterY, drainOn, tapOn, nBombs);
      if (m.d < 0.0014) {
        tOpaque = t;
        opaqueId = m.id;
        break;
      }
      t += max(m.d * 0.66, 0.0024);
    }
  }

  // Resolve background: studio floor -> blended dark back tub shell -> drain/tap/duck/bath bombs in front!
  if (opaqueId > 0) {
    let pHit = ro + rd * tOpaque;
    let N = calcOpaqueNormal(pHit, time, waterY, drainOn, tapOn, nBombs);
    baseCol = shadeOpaque(pHit, N, -rd, opaqueId, time, waterY);
  } else {
    if (hitFloor) {
      baseCol = shadeFloor(ro + rd * tFloor, rd, bgCol, waterY, time, nBombs);
    }
    if (hitBackTub && tBackTub < tFloor) {
      let gNBack = calcGlassNormal(backHitPos);
      let darkCol = shadeDarkTub(backHitPos, gNBack, -rd, waterY, time);
      baseCol = mix(baseCol, darkCol, backDarkMask);
      if (backDarkMask > 0.5) {
        tOpaque = min(tOpaque, tBackTub);
      }
    }
  }

  var finalCol = baseCol;
  // Snapshot opaque depth matching vol_fs before external spiral tube tweaks tOpaque
  let volRefDepth = min(tOpaque, 100.0);

  // Pre-test Spiral Drain Tube hits (strictly OUTSIDE & underneath the tub -> never pokes into the basin!)
  var hitTube = false;
  var tTube = 1e6;
  var hitTube2 = false;
  var tTube2 = 1e6;
  let tubeBox = intersectBox(ro, invRd, vec3f(-4.66, -0.01, -0.23), vec3f(-0.92, 0.44, 0.59));
  if (tubeBox.y > max(tubeBox.x, 0.0)) {
    var tt = max(tubeBox.x, 0.005);
    let ttMax = min(tubeBox.y, tOpaque);
    for (var i = 0; i < 64; i = i + 1) {
      if (tt >= ttMax) { break; }
      let pt = ro + rd * tt;
      if (sdInnerCavity(pt) < 0.005) {
        tt += 0.018;
        continue;
      }
      let dtub = evalDrainTube(pt).d;
      if (dtub < 0.0014) {
        if (!hitTube) {
          hitTube = true;
          tTube = tt;
          tt += TUBE_OUTER_R * 2.4;
        } else {
          hitTube2 = true;
          tTube2 = tt;
          break;
        }
      } else {
        tt += max(dtub * 0.85, 0.003);
      }
    }
  }

  let tubeBehindOrUnderTub = hitTube && (
    glassBox.y > max(glassBox.x, 0.0) && tTube > max(glassBox.x, 0.0) + 0.04
  );
  if (tubeBehindOrUnderTub) {
    if (hitTube2) {
      finalCol = shadeDrainTube(ro, rd, tTube2, finalCol, time);
    }
    finalCol = shadeDrainTube(ro, rd, tTube, finalCol, time);
    tOpaque = min(tOpaque, tTube);
  }

  // 3. VOLUMETRIC 3D BATHWATER + STRAIGHT VERTICAL AERATED TAP PLUNGE + EXACT TOP-SURFACE MARBLING!
  let tubBox = intersectBox(ro, invRd, BMIN - vec3f(0.02), BMAX + vec3f(0.06));
  if (tubBox.y > max(tubBox.x, 0.0) && waterY > 0.075) {
    let tStart = max(tubBox.x, 0.005);
    let tEnd = min(tubBox.y, tOpaque);

    // Exact analytical intersection with the top water surface
    var hitTopSurf = false;
    var topSurfPos = vec3f(0.0);
    if (ro.y > waterY && rd.y < -0.001) {
      let tPlane0 = (waterY - ro.y) / rd.y;
      if (tPlane0 > 0.005 && tPlane0 < tOpaque) {
        let p0 = ro + rd * tPlane0;
        let wH0 = waterY + sampleWaveH(p0.xz);
        let tPlane = (wH0 - ro.y) / rd.y;
        if (tPlane > 0.005 && tPlane < tOpaque) {
          let pS = ro + rd * tPlane;
          if (sdInnerCavity(vec3f(pS.x, min(pS.y, waterY - 0.005), pS.z)) < 0.006) {
            hitTopSurf = true;
            topSurfPos = pS;
          }
        }
      }
    }

    if (tEnd > tStart) {
      // Depth-aware 4-tap bilateral upsample from half-resolution volumetric bathwater pass
      let vDimU = textureDimensions(volScatterTex);
      let vDim = vec2f(vDimU);
      let vMax = vec2i(vDimU) - vec2i(1);
      let vCoord = screenUV * vDim - vec2f(0.5);
      let i0 = vec2i(floor(vCoord));
      let f = fract(vCoord);

      let c00 = clamp(i0, vec2i(0), vMax);
      let c10 = clamp(i0 + vec2i(1, 0), vec2i(0), vMax);
      let c01 = clamp(i0 + vec2i(0, 1), vec2i(0), vMax);
      let c11 = clamp(i0 + vec2i(1, 1), vec2i(0), vMax);

      let s00 = textureLoad(volScatterTex, c00, 0);
      let s10 = textureLoad(volScatterTex, c10, 0);
      let s01 = textureLoad(volScatterTex, c01, 0);
      let s11 = textureLoad(volScatterTex, c11, 0);

      let t00 = textureLoad(volTransTex, c00, 0);
      let t10 = textureLoad(volTransTex, c10, 0);
      let t01 = textureLoad(volTransTex, c01, 0);
      let t11 = textureLoad(volTransTex, c11, 0);

      let w00 = (1.0 - f.x) * (1.0 - f.y) * exp(-abs(volRefDepth - s00.a) * 18.0) * t00.a;
      let w10 = f.x         * (1.0 - f.y) * exp(-abs(volRefDepth - s10.a) * 18.0) * t10.a;
      let w01 = (1.0 - f.x) * f.y         * exp(-abs(volRefDepth - s01.a) * 18.0) * t01.a;
      let w11 = f.x         * f.y         * exp(-abs(volRefDepth - s11.a) * 18.0) * t11.a;
      let wSum = w00 + w10 + w01 + w11;

      var transmittance = vec3f(1.0);
      var scatter = vec3f(0.0);
      if (wSum > 0.08) {
        let invW = 1.0 / wSum;
        scatter = (s00.rgb * w00 + s10.rgb * w10 + s01.rgb * w01 + s11.rgb * w11) * invW;
        transmittance = (t00.rgb * w00 + t10.rgb * w10 + t01.rgb * w01 + t11.rgb * w11) * invW;
      } else {
        // Crisp 1-px silhouette fallback (duckie, bombs, plug, beaded chain) -> zero bilateral halos!
        let wv = marchWaterVolume(ro, rd, tStart, tEnd, waterY, tapOn, time, jitter, 12);
        scatter = wv.scatter;
        transmittance = wv.trans;
      }

      // Keep the white drain plug & stainless-steel pull chain subtly readable even in deeply colored bathwater!
      let isDrainHw = (opaqueId == 2 || opaqueId == 3 || opaqueId == 8);
      if (isDrainHw) {
        transmittance = max(transmittance, vec3f(0.38));
        scatter *= 0.78;
      }

      finalCol = finalCol * transmittance + scatter;

      // --- TOP WATER SURFACE: HIGH-RES MARBLED FOAM ART + LACY MICRO-PORES + CRISP STUDIO WATER REFLECTIONS ---
      if (hitTopSurf) {
        let wN = calcWaveNormal(topSurfPos.xz, time);
        let ndv = max(dot(-rd, wN), 0.0);
        let fres = 0.026 + 0.36 * pow(1.0 - ndv, 4.2);
        let reflDir = reflect(rd, wN);
        var envR = sampleJellyEnv(reflDir);

        // Subtle crisp architectural skylight & gallery window reflections rippling naturally across clear water
        let skyWinDir = normalize(vec3f(-0.32, 0.66, -0.68));
        let skyPatchDir = normalize(vec3f(-0.46, 0.48, -0.75));
        let wallRecess = smoothstep(0.0, -0.09, sdPillXZ(topSurfPos.xz, TUB_HALF_SEG, TUB_INNER_R));
        let softPatch = smoothstep(0.945, 0.992, dot(reflDir, skyPatchDir)) * wallRecess;
        let skyWindow = smoothstep(0.90, 0.985, dot(reflDir, skyWinDir)) * wallRecess;
        envR += vec3f(0.95, 1.00, 1.06) * (softPatch * 0.85 + skyWindow * 0.65);

        // Crisp sparkling specular glints on tilted wave crests & ripples (triggers subtle optical bloom!)
        let HSun = normalize(SUN_DIR - rd);
        let HSky = normalize(skyWinDir - rd);
        let sparkSun = pow(max(dot(wN, HSun), 0.0), 210.0) * 1.9;
        let sparkRipple = pow(max(dot(wN, HSky), 0.0), 380.0) * 1.45 * wallRecess;
        let sparkSheen  = pow(max(dot(wN, HSky), 0.0), 64.0) * 0.045 * wallRecess;
        let waterSpec = SUN_COL * sparkSun + vec3f(1.05, 1.08, 1.12) * (sparkRipple + sparkSheen);

        let sd = sampleSurfDye2D(topSurfPos.xz);
        let rawFoam = clamp(sd.a, 0.0, 1.0);
        if (rawFoam > 0.015) {
          let foamSrgb = sd.rgb / max(sd.a, 0.001);
          let foamLin = pow(clamp(foamSrgb, vec3f(0.0), vec3f(1.05)), vec3f(2.05));

          let poreLarge = voronoiPore2D(topSurfPos.xz * 44.0 + vec2f(time * 0.06, -time * 0.05));
          let poreFine = voronoiPore2D(topSurfPos.xz * 96.0 - vec2f(time * 0.09, time * 0.07));
          let poreThresh = mix(0.30, 0.11, smoothstep(0.20, 0.85, rawFoam));
          let lacyMask = smoothstep(poreThresh - 0.05, poreThresh + 0.07, poreLarge)
                       * smoothstep(poreThresh * 0.62 - 0.04, poreThresh * 0.62 + 0.06, poreFine);

          let foamNdl = max(dot(wN, SUN_DIR), 0.0);
          let foamLit = foamLin * (vec3f(0.45, 0.46, 0.48) + SUN_COL * (0.58 * foamNdl + 0.16));
          let cover = smoothstep(0.015, 0.58, rawFoam) * mix(0.38, 1.0, lacyMask) * select(0.92, 0.48, isDrainHw);
          finalCol = mix(finalCol, foamLit, cover);
          finalCol = mix(finalCol, envR, fres * (1.0 - cover * 0.72)) + waterSpec * (1.0 - cover * 0.76);
        } else {
          finalCol = mix(finalCol, envR, fres) + waterSpec;
        }
      }
    }
  }

  let hasFoam = (sceneFlags & 1u) != 0u;
  let hasOverflowFoam = (sceneFlags & 4u) != 0u;

  // 3b. 3D SCULPTED BILLOWING BATH FOAM CLOUDS WITH BIG PLUMP SOAP BUBBLES!
  if (hasFoam && waterY > 0.09) {
    let fTopMax = waterY + 0.16;
    let fBox = intersectBox(ro, invRd, vec3f(-1.12, waterY - 0.004, -0.58), vec3f(1.12, fTopMax, 0.58));
    if (fBox.y > max(fBox.x, 0.0)) {
      var tf = max(fBox.x, 0.005);
      let tfEnd = min(fBox.y, tOpaque);
      var prevTf = tf;
      var hitFoam = false;
      var hitFoamT = tf;

      for (var i = 0; i < 44; i = i + 1) {
        if (tf >= tfEnd) { break; }
        let pf = ro + rd * tf;
        let fh = evalFoamHeightFast(pf.xz, waterY, time);
        if (fh.y > 0.015 && pf.y <= fh.x && pf.y >= waterY - 0.004) {
          // 4 binary refinement steps for silky-crisp foam silhouettes
          var lo = prevTf;
          var hi = tf;
          for (var b = 0; b < 4; b = b + 1) {
            let mid = 0.5 * (lo + hi);
            let pm = ro + rd * mid;
            let fhm = evalFoamHeightFast(pm.xz, waterY, time);
            if (fhm.y > 0.015 && pm.y <= fhm.x) {
              hi = mid;
            } else {
              lo = mid;
            }
          }
          hitFoam = true;
          hitFoamT = hi;
          break;
        }
        prevTf = tf;
        let stepLen = select(max((pf.y - fh.x) * 0.48, 0.0055), 0.048, fh.y <= 0.012);
        tf += stepLen;
      }

      if (hitFoam) {
        let pf = ro + rd * hitFoamT;
        let fsC = evalFoamSurface(pf.xz, waterY, time);
        let fe = 0.0038;
        let hL = evalFoamSurface(pf.xz - vec2f(fe, 0.0), waterY, time).topY;
        let hR = evalFoamSurface(pf.xz + vec2f(fe, 0.0), waterY, time).topY;
        let hB = evalFoamSurface(pf.xz - vec2f(0.0, fe), waterY, time).topY;
        let hF = evalFoamSurface(pf.xz + vec2f(0.0, fe), waterY, time).topY;
        let fN = normalize(vec3f(hL - hR, 2.0 * fe, hB - hF));

        // Silky, velvety pure-white micro-foam layer (clean whipped suds — zero grey polka-dots!)
        let tintLin = pow(clamp(fsC.col, vec3f(0.0), vec3f(1.0)), vec3f(1.9));
        let foamAlbedo = mix(vec3f(0.92, 0.94, 0.96), tintLin * 0.96, 0.14);
        let wrapDiff = max(dot(fN, SUN_DIR) + 0.30, 0.0) / 1.30;
        let skyFill = mix(vec3f(0.42, 0.49, 0.56), vec3f(0.80, 0.84, 0.88), 0.5 + 0.5 * fN.y);
        let ndv = max(dot(fN, -rd), 0.0);
        let rim = pow(1.0 - ndv, 2.5) * 0.14;
        // Delicate fine whipped-foam micro-grain & soft waterline depth AO
        let micro = (valueNoise3(pf * 115.0) - 0.5) * 0.055;
        let puffAO = mix(0.86, 1.0, clamp(fsC.bubble, 0.0, 1.0));
        let depthAO = mix(0.84, 1.0, smoothstep(0.0, 0.036, pf.y - waterY));

        var foamCol = (foamAlbedo + micro) * (skyFill * 0.58 + SUN_COL * (wrapDiff * 0.48)) * puffAO * depthAO;
        foamCol += vec3f(0.96, 0.98, 1.0) * rim;

        let alpha = smoothstep(0.015, 0.14, fsC.pile);
        finalCol = mix(finalCol, foamCol, alpha);
        if (alpha > 0.6) {
          tOpaque = min(tOpaque, hitFoamT);
        }
      }
    }

    // 3c. AIRY, DELICATE CRYSTAL-TRANSPARENT 3D SOAP BUBBLES PERCHED LIGHTLY ON THE SOFT FOAM LAYER!
    let bubBox = intersectBox(ro, invRd, vec3f(-1.12, waterY, -0.58), vec3f(1.12, waterY + 0.24, 0.58));
    if (bubBox.y > max(bubBox.x, 0.0)) {
      let bStart = max(bubBox.x, 0.005);
      let bEnd = min(bubBox.y, tOpaque);
      if (bEnd > bStart) {
        // Layer 1: Delicate small-to-medium transparent soap bubbles (3.0 - 5.6 cm) nestled softly into the foam
        finalCol = compositeBubbleLayer(ro, rd, bStart, bEnd, tOpaque, waterY, time, 0.068, 41, 0.015, 0.028, 0.58, -0.003, finalCol);
        // Layer 2: Occasional graceful crystal-clear hero soap bubbles (6.0 - 9.8 cm) resting lightly on top
        finalCol = compositeBubbleLayer(ro, rd, bStart, bEnd, tOpaque, waterY, time, 0.138, 73, 0.030, 0.049, 0.40, 0.004, finalCol);
      }
    }
  }

  // 3d. PURE-WHITE WHIPPED FOAM OVERFLOWING OVER THE RIM & PILING ON THE STUDIO FLOOR (JUST WHITE, NO BUBBLES!)
  if (hasOverflowFoam) {
    let ovRimBox = intersectBox(ro, invRd, vec3f(-1.38, 0.02, -0.82), vec3f(1.38, TUB_TOP_Y + 0.22, 0.82));
    let ovFloorBox = intersectBox(ro, invRd, vec3f(-2.25, -0.005, -1.60), vec3f(2.25, 0.25, 1.60));
    let hitOvRim = ovRimBox.y > max(ovRimBox.x, 0.0);
    let hitOvFloor = ovFloorBox.y > max(ovFloorBox.x, 0.0);
    if (hitOvRim || hitOvFloor) {
      let ovStart = select(ovFloorBox.x, select(ovRimBox.x, min(ovRimBox.x, ovFloorBox.x), hitOvFloor), hitOvRim);
      let ovEndRaw = select(ovFloorBox.y, select(ovRimBox.y, max(ovRimBox.y, ovFloorBox.y), hitOvFloor), hitOvRim);
      var tov = max(ovStart, 0.005);
      let tovEnd = min(ovEndRaw, tOpaque);
      var prevTov = tov;
      var hitOv = false;
      var hitOvT = tov;
      for (var i = 0; i < 48; i = i + 1) {
        if (tov >= tovEnd) { break; }
        let po = ro + rd * tov;
        let dov = sdOverflowFoam(po, waterY, time);
        if (dov < 0.0022) {
          // 4 binary refinement steps -> silky-smooth organic cloud silhouettes with zero grid stepping!
          var lo = prevTov;
          var hi = tov;
          for (var b = 0; b < 4; b = b + 1) {
            let mid = 0.5 * (lo + hi);
            if (sdOverflowFoam(ro + rd * mid, waterY, time) < 0.001) {
              hi = mid;
            } else {
              lo = mid;
            }
          }
          hitOv = true;
          hitOvT = hi;
          break;
        }
        prevTov = tov;
        tov += clamp(dov * 0.55, 0.007, 0.14);
      }
      if (hitOv) {
        let po = ro + rd * hitOvT;
        let e = 0.005;
        let k0 = vec3f( 1.0, -1.0, -1.0);
        let k1 = vec3f(-1.0, -1.0,  1.0);
        let k2 = vec3f(-1.0,  1.0, -1.0);
        let k3 = vec3f( 1.0,  1.0,  1.0);
        let gOv = k0 * sdOverflowFoam(po + k0 * e, waterY, time)
                + k1 * sdOverflowFoam(po + k1 * e, waterY, time)
                + k2 * sdOverflowFoam(po + k2 * e, waterY, time)
                + k3 * sdOverflowFoam(po + k3 * e, waterY, time);
        let ovN = normalize(gOv + vec3f(0.0, 0.001, 0.0));
        finalCol = shadePureWhiteFoam(po, ovN, rd);
        tOpaque = min(tOpaque, hitOvT);
      }
    }
  }

  // 4. Straight Vertical Glossy Water Stream + Transparent Glossy Ceiling Supply Pipe!
  if (tapOn > 0.02) {
    let stBox = intersectBox(ro, invRd, vec3f(TAP_SPOUT_POS.x - 0.06, 0.05, -0.06), vec3f(TAP_SPOUT_POS.x + 0.06, TAP_SPOUT_POS.y + 0.03, 0.06));
    if (stBox.y > max(stBox.x, 0.0)) {
      var ts = max(stBox.x, 0.005);
      let tsEnd = min(stBox.y, tOpaque);
      for (var i = 0; i < 36; i = i + 1) {
        if (ts >= tsEnd) { break; }
        let ps = ro + rd * ts;
        let ds = sdWaterStream(ps, waterY, tapOn, time);
        if (ds < 0.0015) {
          let e = 0.002;
          let sN = normalize(vec3f(
            sdWaterStream(ps + vec3f(e, 0.0, 0.0), waterY, tapOn, time) - sdWaterStream(ps - vec3f(e, 0.0, 0.0), waterY, tapOn, time),
            sdWaterStream(ps + vec3f(0.0, e, 0.0), waterY, tapOn, time) - sdWaterStream(ps - vec3f(0.0, e, 0.0), waterY, tapOn, time),
            sdWaterStream(ps + vec3f(0.0, 0.0, e), waterY, tapOn, time) - sdWaterStream(ps - vec3f(0.0, 0.0, e), waterY, tapOn, time)
          ));
          let ndv = max(dot(-rd, sN), 0.0);
          let edgeDark = mix(0.70, 0.97, ndv);
          let fres = 0.16 + 0.78 * pow(1.0 - ndv, 2.6);
          let H = normalize(SUN_DIR - rd);
          let spec = pow(max(dot(sN, H), 0.0), 110.0) * 2.6;
          let streamEnv = sampleJellyEnv(reflect(rd, sN));
          let entryFroth = smoothstep(waterY + 0.052, waterY - 0.005, ps.y) * 0.44;
          var sCol = mix(finalCol * vec3f(0.80, 0.94, 0.98) * edgeDark, streamEnv * 1.15, fres * 0.62) + SUN_COL * spec;
          finalCol = mix(sCol, vec3f(1.12, 1.15, 1.18), entryFroth);
          break;
        }
        ts += max(ds * 0.75, 0.003);
      }
    }
  }

  // 4b. Transparent glossy ceiling supply pipe descending straight down from the roof!
  let supBox = intersectBox(
    ro, invRd,
    vec3f(TAP_SPOUT_POS.x - TUBE_OUTER_R - 0.02, TAP_SPOUT_POS.y - 0.02, TAP_SPOUT_POS.z - TUBE_OUTER_R - 0.02),
    vec3f(TAP_SPOUT_POS.x + TUBE_OUTER_R + 0.02, 6.2, TAP_SPOUT_POS.z + TUBE_OUTER_R + 0.02)
  );
  if (supBox.y > max(supBox.x, 0.0)) {
    var tp = max(supBox.x, 0.005);
    let tpEnd = min(supBox.y, tOpaque);
    for (var i = 0; i < 48; i = i + 1) {
      if (tp >= tpEnd) { break; }
      let pp = ro + rd * tp;
      let dp = sdSupplyPipe(pp);
      if (dp < 0.0014) {
        finalCol = shadeSupplyPipe(ro, rd, tp, finalCol, tapOn, time);
        tOpaque = min(tOpaque, tp);
        break;
      }
      tp += max(dp * 0.85, 0.003);
    }
  }

  // 5. TRANSPARENT GLOSSY JELLY-PLASTIC FRONT SIDE OF THE BATHTUB SHELL!
  //    (Reuses hitFrontTub captured during Step 1b -> zero duplicate raymarch loop!)
  if (hitFrontTub && tFrontTub < min(tOpaque, tBackTub - 0.004)) {
    let pg = ro + rd * tFrontTub;
    let clearMask = frontClearMask;
    let gN = calcGlassNormal(pg);
    let frontFacing = dot(gN, -rd) >= 0.0;
    let N = select(-gN, gN, frontFacing);
    let ndv = max(dot(N, -rd), 0.0);

    // Dielectric glossy acrylic / jelly-resin Fresnel (IOR ~ 1.49 -> F0 = 0.04)
    let fres = 0.04 + 0.86 * pow(1.0 - ndv, 4.0);
    let graze = pow(1.0 - ndv, 2.4);
    let rolledLip = smoothstep(0.068, 0.0, abs(pg.y - TUB_RIM_CY));
    let lowerBelly = smoothstep(0.32, 0.04, pg.y);

    let jellyMilky = vec3f(0.95, 0.975, 0.985);
    let envR = sampleJellyEnv(reflect(rd, N));

    let H1 = normalize(SUN_DIR - rd);
    let H2 = normalize(normalize(vec3f(-0.68, 0.56, 0.48)) - rd);
    let H3 = normalize(normalize(vec3f(0.18, 0.94, 0.28)) - rd);
    let specSharp = pow(max(dot(N, H1), 0.0), 340.0) * select(0.55, 2.85, frontFacing);
    let specPlush = pow(max(dot(N, H1), 0.0), 42.0) * select(0.12, 0.34, frontFacing);
    let specFill  = pow(max(dot(N, H2), 0.0), 130.0) * select(0.24, 1.10, frontFacing);
    let specTop   = pow(max(dot(N, H3), 0.0), 160.0) * select(0.18, 0.95, frontFacing) * (0.35 + 0.65 * rolledLip);

    let jellyEdge = vec3f(0.74, 0.84, 0.89);
    let bodyMask = clamp(graze * 0.62 + rolledLip * 0.45 + lowerBelly * 0.16, 0.0, 0.82);
    var jellyCol = finalCol * mix(vec3f(0.96, 0.98, 0.99), jellyEdge, bodyMask * 0.52);

    let sssGlow = (graze * 0.48 + rolledLip * 0.52) * (0.45 + 0.55 * max(dot(N, SUN_DIR) * 0.5 + 0.5, 0.0));
    jellyCol = mix(jellyCol, jellyMilky * (0.90 + 0.22 * max(N.y, 0.0)), sssGlow * select(0.10, 0.24, frontFacing));

    jellyCol = mix(jellyCol, envR, fres * select(0.22, 0.62, frontFacing));
    jellyCol += SUN_COL * (specSharp * 1.15 + specPlush * 1.25) + vec3f(0.97, 0.99, 1.0) * (specFill * 1.15 + specTop * 1.20);

    if (frontFacing && spillAmt > 0.02 && pg.y < TUB_TOP_Y) {
      let outDir = normalize(vec2f(pg.x - clamp(pg.x, -TUB_HALF_SEG, TUB_HALF_SEG), pg.z) + vec2f(1e-4));
      let dirAlign = clamp(0.42 + 0.58 * dot(outDir, spillDir), 0.15, 1.0);
      let rivNoise = valueNoise3(vec3f(pg.x * 16.0, pg.y * 5.0 + time * 4.5, pg.z * 16.0));
      let riv = smoothstep(0.56, 0.80, rivNoise) * spillAmt * dirAlign;
      jellyCol += vec3f(0.45, 0.52, 0.56) * riv * (0.4 + 0.8 * pow(max(dot(N, H1), 0.0), 48.0));
    }

    finalCol = mix(finalCol, jellyCol, clearMask);
  }

  // 5b. CLEAR GLOSSY SPIRAL DRAIN TUBE (back-to-front compositing when beside or in front of bathtub!)
  if (hitTube && !tubeBehindOrUnderTub) {
    if (hitTube2) {
      finalCol = shadeDrainTube(ro, rd, tTube2, finalCol, time);
    }
    finalCol = shadeDrainTube(ro, rd, tTube, finalCol, time);
    tOpaque = min(tOpaque, tTube);
  }

  // 6. COZY VOLUMETRIC WARM STEAM RISING GENTLY OFF THE BATHWATER (1-tap hardware bilinear lookup!)
  if (waterY > 0.14) {
    let st = textureSampleLevel(volSteamTex, linearSamp, screenUV, 0.0);
    finalCol = finalCol * st.a + st.rgb;
  }

  // Output linear HDR directly -> multi-pass bloom & ACES tonemap run in post.wgsl!
  finalCol = max(finalCol, vec3f(0.0));

  var outDepth = 0.99999;
  if (tOpaque < 1e5) {
    let clip = u.viewProj * vec4f(ro + rd * tOpaque, 1.0);
    outDepth = clamp(clip.z / clip.w, 0.0, 0.99998);
  }

  var out: FragOut;
  out.color = vec4f(finalCol, 1.0);
  out.depth = outDepth;
  return out;
}
