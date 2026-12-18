// Shared geometry, 3D fluid grid mapping, floor puddle grid, bath bomb & particle structs for Day 30 · Dissolve.
// Modern rounded translucent jelly-plastic pill bathtub centered at (0, 0, 0), resting on floor y = 0.
// Length X: [-1.10, +1.10] (2.20m), Width Z: [-0.55, +0.55] (1.10m), Height Y: [0.00, 0.72] (0.72m).

const NX: u32 = 128u;
const NY: u32 = 48u;
const NZ: u32 = 64u;
const GRID_TOTAL: u32 = 393216u; // 128 * 48 * 64

// High-res 2D surface marbling grid (256 x 128) for crisp swirled bath art!
const SNX: u32 = 256u;
const SNZ: u32 = 128u;
const SURF_TOTAL: u32 = 32768u; // 256 * 128

// Pre-baked 512 x 256 world-space chromatic water caustics + foam shadow map
// Domain extends +SUN_DIR.xz so slanted sunlight onto the deep bottom-right steel bowl never edge-clamps!
const CAUSTIC_W: u32 = 512u;
const CAUSTIC_H: u32 = 256u;
const CAUSTIC_MIN: vec2f = vec2f(-1.14, -0.60);
const CAUSTIC_SIZE: vec2f = vec2f(2.68, 1.44);

// 2D floor puddle simulation grid (128 x 128) surrounding the bathtub for overflow spills!
const PNX: u32 = 128u;
const PNZ: u32 = 128u;
const PUDDLE_TOTAL: u32 = 16384u; // 128 * 128
const PMIN: vec2f = vec2f(-2.45, -1.75);
const PMAX: vec2f = vec2f( 2.45,  1.75);
const PSIZE: vec2f = vec2f(4.90, 3.50);

// 1D live colored-liquid advection buffer along the clear spiral drain tube!
const TUBE_FLUID_N: u32 = 512u;
const TUBE_PTS_N: u32 = 128u;
const TUBE_OUTER_R: f32 = 0.042;
const TUBE_INNER_R: f32 = 0.031;

const MAX_BOMBS: u32 = 16u;
const P_COUNT: u32 = 131072u;
const P_MASK: u32 = 131071u;

// Fluid grid world bounds tightly enclosing the inner pill tub cavity
const BMIN: vec3f = vec3f(-1.12, 0.02, -0.58);
const BMAX: vec3f = vec3f( 1.12, 0.74,  0.58);
const BSIZE: vec3f = vec3f(2.24, 0.72, 1.16);

// Rounded jelly-plastic pill-tub architectural dimensions
const TUB_HALF_SEG: f32 = 0.56;    // Straight segment half-length along X
const TUB_MID_R: f32 = 0.514;      // Wall centerline pill radius
const TUB_WALL_R: f32 = 0.029;     // Plush rounded jelly wall half-thickness (5.8 cm rolled lip!)
const TUB_OUTER_R: f32 = 0.543;    // TUB_MID_R + TUB_WALL_R
const TUB_WALL: f32 = 0.058;       // Full wall thickness (2 * TUB_WALL_R)
const TUB_INNER_R: f32 = 0.485;    // TUB_MID_R - TUB_WALL_R
const TUB_TOP_Y: f32 = 0.72;       // Very top crest of rounded rolled lip
const TUB_RIM_CY: f32 = 0.691;     // Centerline height of top lip (TUB_TOP_Y - TUB_WALL_R)
const TUB_FLOOR_MID_Y: f32 = 0.029;// Centerline height of flat bottom (= TUB_WALL_R so base rests on y = 0)
const TUB_FLOOR_THICK: f32 = 0.058;// Inner floor surface y (= 2 * TUB_WALL_R)
const TUB_BOWL_FILLET: f32 = 0.25; // Generous plush curved lower bowl fillet!

// Faucet spout, inline tap valve, tub drain & studio floor drain (golvbrunn) positions
const TAP_SPOUT_POS: vec3f = vec3f(0.84, 0.85, 0.0);
const TAP_VALVE_POS: vec3f = vec3f(0.84, 1.08, 0.0);
const DRAIN_POS: vec3f = vec3f(-0.62, 0.059, 0.0);
const FLOOR_DRAIN_POS: vec2f = vec2f(1.06, 0.74);
const FLOOR_DRAIN_R: f32 = 0.105;

fn gridIdx(x: u32, y: u32, z: u32) -> u32 {
  return x + y * NX + z * (NX * NY);
}

fn waveIdx(x: u32, z: u32) -> u32 {
  return x + z * NX;
}

fn surfIdx(x: u32, z: u32) -> u32 {
  return x + z * SNX;
}

fn puddleIdx(x: u32, z: u32) -> u32 {
  return x + z * PNX;
}

fn cellToWorld(p: vec3f) -> vec3f {
  return BMIN + (p / vec3f(f32(NX), f32(NY), f32(NZ))) * BSIZE;
}

fn worldToCell(w: vec3f) -> vec3f {
  return ((w - BMIN) / BSIZE) * vec3f(f32(NX), f32(NY), f32(NZ));
}

// 2D stadium / pill signed distance in XZ plane (0 at perimeter, negative inside)
fn sdPillXZ(xz: vec2f, halfSeg: f32, rad: f32) -> f32 {
  let q = vec2f(max(abs(xz.x) - halfSeg, 0.0), xz.y);
  return length(q) - rad;
}

// Exact C1-smooth open rounded jelly-plastic pill bathtub shell SDF!
// Constructed from a smooth 2D profile (flat floor -> generous quarter-circle bowl -> vertical wall -> rolled half-round lip)
// thickened uniformly by TUB_WALL_R so every edge, shoulder, and rim is buttery smooth and glossy!
fn sdGlassTub(p: vec3f) -> f32 {
  let u = sdPillXZ(p.xz, TUB_HALF_SEG, TUB_MID_R);
  let y = p.y;
  let k = TUB_BOWL_FILLET;
  let fy = TUB_FLOOR_MID_Y;

  // 1. Flat floor centerline segment: u <= -k, y = fy
  let dFloor = length(vec2f(max(u + k, 0.0), y - fy));

  // 2. Quarter-circle lower bowl arc centered at (-k, fy + k) with radius k (theta in [-PI/2, 0])
  let ac = vec2f(-k, fy + k);
  let rel = vec2f(u, y) - ac;
  let theta = clamp(atan2(rel.y, rel.x), -1.5707963, 0.0);
  let arcPt = ac + vec2f(cos(theta), sin(theta)) * k;
  let dArc = length(vec2f(u, y) - arcPt);

  // 3. Vertical wall centerline segment: u = 0, y in [fy + k, TUB_RIM_CY]
  let dWall = length(vec2f(u, y - clamp(y, fy + k, TUB_RIM_CY)));

  return min(dFloor, min(dArc, dWall)) - TUB_WALL_R;
}

// Smooth outer volume enclosed by the tub exterior (for bounds/hit tests)
fn sdOuterTubVolume(p: vec3f) -> f32 {
  let dXZ = sdPillXZ(p.xz, TUB_HALF_SEG, TUB_OUTER_R);
  let k = TUB_BOWL_FILLET + TUB_WALL_R;
  let dWall = dXZ + k;
  let dBot = k - p.y;
  var d = length(max(vec2f(dWall, dBot), vec2f(0.0))) + min(max(dWall, dBot), 0.0) - k;
  d = max(d, -p.y);
  d = max(d, p.y - TUB_TOP_Y);
  return d;
}

// Exact matching inner cavity SDF: negative strictly INSIDE the water-holding jelly bowl!
fn sdInnerCavity(p: vec3f) -> f32 {
  let dXZ = sdPillXZ(p.xz, TUB_HALF_SEG, TUB_INNER_R);
  let k = TUB_BOWL_FILLET - TUB_WALL_R;
  let dWall = dXZ + k;
  let dBot = (TUB_FLOOR_THICK + k) - p.y;
  let dBowl = length(max(vec2f(dWall, dBot), vec2f(0.0))) + min(max(dWall, dBot), 0.0) - k;
  return max(dBowl, TUB_FLOOR_THICK - p.y);
}

fn isFluidCell(w: vec3f) -> bool {
  return sdInnerCavity(w) < -0.004 && w.y < TUB_TOP_Y - 0.006;
}

// Fast deterministic hashes & noise
fn hash13(p3: vec3u) -> f32 {
  var p = p3 * vec3u(374761393u, 668265263u, 2147483647u);
  var h = p.x ^ p.y ^ p.z;
  h = (h ^ (h >> 13u)) * 1274126177u;
  h = h ^ (h >> 16u);
  return f32(h & 0x00ffffffu) * (1.0 / 16777216.0);
}

fn hash33(p: vec3u) -> vec3f {
  var q = p * vec3u(1597334677u, 3812015801u, 2798796415u);
  q = (q.x ^ q.y ^ q.z) * vec3u(1597334677u, 3812015801u, 2798796415u);
  return vec3f(q & vec3u(0x00ffffffu)) * (1.0 / 16777216.0);
}

fn valueNoise3(p: vec3f) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  let b = vec3u(vec3i(i) + vec3i(2048));
  let n000 = hash13(b + vec3u(0u, 0u, 0u));
  let n100 = hash13(b + vec3u(1u, 0u, 0u));
  let n010 = hash13(b + vec3u(0u, 1u, 0u));
  let n110 = hash13(b + vec3u(1u, 1u, 0u));
  let n001 = hash13(b + vec3u(0u, 0u, 1u));
  let n101 = hash13(b + vec3u(1u, 0u, 1u));
  let n011 = hash13(b + vec3u(0u, 1u, 1u));
  let n111 = hash13(b + vec3u(1u, 1u, 1u));
  let nx00 = mix(n000, n100, u.x);
  let nx10 = mix(n010, n110, u.x);
  let nx01 = mix(n001, n101, u.x);
  let nx11 = mix(n011, n111, u.x);
  return mix(mix(nx00, nx10, u.y), mix(nx01, nx11, u.y), u.z);
}

fn intersectBox(ro: vec3f, invRd: vec3f, bmin: vec3f, bmax: vec3f) -> vec2f {
  let t0 = (bmin - ro) * invRd;
  let t1 = (bmax - ro) * invRd;
  let tmin = min(t0, t1);
  let tmax = max(t0, t1);
  return vec2f(max(max(tmin.x, tmin.y), tmin.z), min(min(tmax.x, tmax.y), tmax.z));
}

// Active bath bomb struct (80 bytes, 16 slots): 3-color swirled pressed-powder sphere with full 3D orientation!
struct Bomb {
  posRad: vec4f,    // xyz world pos, w = current radius (0 = inactive)
  colorA: vec4f,    // rgb primary body color, w = initial radius
  colorB: vec4f,    // rgb ribbon stripe 1 color, w = fizzRate
  colorC: vec4f,    // rgb ribbon stripe 2 color, w = spinPhase (0..1)
  quat: vec4f,      // xyzw unit orientation quaternion (random 3D angle & tumbling!)
};

// Inverse unit-quaternion rotation (conjugate = (-q.xyz, q.w)) into bomb-local 3D space
fn bombLocal(rel: vec3f, q: vec4f) -> vec3f {
  let qi = -q.xyz;
  let t = 2.0 * cross(qi, rel);
  return rel + q.w * t + cross(qi, t);
}

// Exact 3D pressed-powder color map at a world offset `rel` from bomb center!
// Shared by BOTH the 3D rendered bomb AND the fluid/surface dye shaders so colors dissolve
// directly from whichever stripe or inner core of the tumbling ball is touching the water!
fn evalBombColorSrgb(b: Bomb, bi: u32, rel: vec3f) -> vec3f {
  let initRad = max(b.colorA.w, 0.01);
  let q = bombLocal(rel, b.quat);

  let warp = (valueNoise3(q * 28.0 + vec3f(f32(bi) * 4.3)) - 0.5) * 0.28
           + (valueNoise3(q * 72.0) - 0.5) * 0.10;
  let yn = q.y / initRad + warp;
  let rn = length(q) / initRad;

  var srgb = b.colorA.rgb;
  let bandB = smoothstep(0.06, 0.14, yn) * (1.0 - smoothstep(0.24, 0.34, yn));
  let bandC = smoothstep(-0.10, -0.02, yn) * (1.0 - smoothstep(0.06, 0.14, yn));
  let bandLowB = smoothstep(-0.62, -0.54, yn) * (1.0 - smoothstep(-0.46, -0.38, yn));
  let bandLowC = smoothstep(-0.74, -0.66, yn) * (1.0 - smoothstep(-0.60, -0.53, yn));

  srgb = mix(srgb, b.colorB.rgb, clamp(bandB + bandLowB, 0.0, 1.0));
  srgb = mix(srgb, b.colorC.rgb, clamp(bandC + bandLowC, 0.0, 1.0));

  // Hidden swirled colorful inner core exposed as outer layers physically carve away!
  let coreWarp = (valueNoise3(q * 34.0 + vec3f(f32(bi) * 9.1, 2.7, 1.4)) - 0.5) * 0.18;
  let coreMask = smoothstep(0.62, 0.44, rn + coreWarp);
  let coreSwirl = smoothstep(0.32, 0.68, valueNoise3(q * 48.0 + vec3f(3.1, f32(bi) * 5.2, 7.4)));
  let coreCol = mix(b.colorB.rgb, b.colorC.rgb, coreSwirl);
  return mix(srgb, coreCol, coreMask);
}

// GPU Particle struct (32 bytes, 131,072 particles)
// kind: 0 = twinkling mica glitter flake, 1 = effervescent fizz bubble, 2 = soft surface bath foam, 3 = splash droplet
struct Particle {
  posSize: vec4f,   // xyz world pos, w = size (<= 0 dead)
  velLife: vec4f,   // xyz vel, w = packed (bits 0..7 R, 8..15 G, 16..23 B, 24..25 kind, 26..31 life/phase)
};

// Store color + kind + life in two fields cleanly using bitcast<f32>(u32) in velLife.w?
// Even cleaner: use explicit u32 in Particle struct!
struct GpuParticle {
  pos: vec3f,
  size: f32,
  vel: vec3f,
  packed: u32, // 0..1 kind (0=glitter,1=bubble,2=foam,3=splash), 2..13 life(0..4095), 14..19 R(0..63), 20..25 G(0..63), 26..31 B(0..63)
};

fn packMeta(kind: u32, life: u32, col: vec3f) -> u32 {
  let r = u32(clamp(col.r, 0.0, 1.0) * 63.0);
  let g = u32(clamp(col.g, 0.0, 1.0) * 63.0);
  let b = u32(clamp(col.b, 0.0, 1.0) * 63.0);
  return (kind & 3u)
    | ((life & 4095u) << 2u)
    | ((r & 63u) << 14u)
    | ((g & 63u) << 20u)
    | ((b & 63u) << 26u);
}

fn metaKind(m: u32) -> u32 { return m & 3u; }
fn metaLife(m: u32) -> u32 { return (m >> 2u) & 4095u; }
fn metaColor(m: u32) -> vec3f {
  return vec3f(
    f32((m >> 14u) & 63u) * (1.0 / 63.0),
    f32((m >> 20u) & 63u) * (1.0 / 63.0),
    f32((m >> 26u) & 63u) * (1.0 / 63.0)
  );
}
