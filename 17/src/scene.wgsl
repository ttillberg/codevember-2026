// Day 17 · Kelp. A soda cup with a lid and a straw, and a small sea in it.
// One fullscreen raymarch: the cup is a single clear solid (zero-thickness wall), water below WY, air above.
// A ray that enters the cup is bent at the wall, marched through the inside (sand, rock, kelp, fish, shell,
// straw, bubbles), mirrored under the water surface, and bent again on the way out.

struct Uniforms {
  res: vec2f,
  time: f32,
  fovTan: f32,
  camPos: vec3f,
  blow: f32,
  camRight: vec3f,
  pad1: f32,
  camUp: vec3f,
  pad2: f32,
  camFwd: vec3f,
  pad3: f32,
};
@group(0) @binding(0) var<uniform> u: Uniforms;

const TAU: f32 = 6.28318530718;

// the cup
const H: f32 = 1.70;        // top of the cup body, the lid sits on it
const R0: f32 = 0.40;       // radius at the foot
const R1: f32 = 0.54;       // radius at the top
const LID_R: f32 = 0.575;
const WY: f32 = 1.40;       // water level
const IOR: f32 = 1.33;

const STRAW_R: f32 = 0.036;
const STRAW_BOT: f32 = 0.10;   // stuck in the sand
const STRAW_TOP: f32 = 2.38;

// everything that lives in the cup is modelled at 1 and drawn at this size
const SC: f32 = 0.5;

// normalize(0.45, 0.85, 0.35)
const SUN: vec3f = vec3f(0.4397, 0.8305, 0.3420);

// linear colours
const BG_LOW: vec3f = vec3f(0.944, 0.674, 0.604);
const BG_HIGH: vec3f = vec3f(0.985, 0.800, 0.730);
const WATER_ABS: vec3f = vec3f(0.42, 0.10, 0.08);
const WATER_SCATTER: vec3f = vec3f(0.22, 0.84, 0.90);

const ID_WALL: f32 = 1.0;
const ID_SURF: f32 = 2.0;
const ID_SAND: f32 = 3.0;
const ID_ROCK: f32 = 4.0;
const ID_SHELL: f32 = 5.0;
const ID_STRAW: f32 = 6.0;
const ID_FISH: f32 = 7.0;
const ID_BUBBLE: f32 = 8.0;
const ID_KELP: f32 = 10.0;  // + stalk index

// x, z, height, phase
const KELP_N: i32 = 7;
const KELP: array<vec4f, 7> = array<vec4f, 7>(
  vec4f(-0.25, -0.17, 0.96, 0.0),
  vec4f(-0.09, -0.29, 1.08, 1.7),
  vec4f( 0.12, -0.27, 0.84, 3.1),
  vec4f( 0.27, -0.11, 1.00, 4.4),
  vec4f(-0.31,  0.04, 0.60, 5.2),
  vec4f( 0.30,  0.07, 0.52, 2.3),
  vec4f(-0.03,  0.31, 0.40, 0.9),
);

struct VsOut {
  @builtin(position) pos: vec4f,
  @location(0) ndc: vec2f,
};

@vertex
fn vs(@builtin(vertex_index) vid: u32) -> VsOut {
  var p = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0));
  var o: VsOut;
  o.pos = vec4f(p[vid], 0.0, 1.0);
  o.ndc = p[vid];
  return o;
}

// ---------------------------------------------------------------- helpers

fn hash21(p: vec2f) -> f32 {
  var q = fract(vec3f(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}

fn hash31(p: vec3f) -> f32 {
  var q = fract(p * 0.1031);
  q += dot(q, q.zyx + 31.32);
  return fract((q.x + q.y) * q.z);
}

fn noise3(p: vec3f) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let w = f * f * (3.0 - 2.0 * f);
  let a = mix(hash31(i), hash31(i + vec3f(1.0, 0.0, 0.0)), w.x);
  let b = mix(hash31(i + vec3f(0.0, 1.0, 0.0)), hash31(i + vec3f(1.0, 1.0, 0.0)), w.x);
  let c = mix(hash31(i + vec3f(0.0, 0.0, 1.0)), hash31(i + vec3f(1.0, 0.0, 1.0)), w.x);
  let d = mix(hash31(i + vec3f(0.0, 1.0, 1.0)), hash31(i + vec3f(1.0, 1.0, 1.0)), w.x);
  return mix(mix(a, b, w.y), mix(c, d, w.y), w.z);
}

fn smin(a: f32, b: f32, k: f32) -> f32 {
  let h = max(k - abs(a - b), 0.0) / k;
  return min(a, b) - h * h * k * 0.25;
}

fn rot2(p: vec2f, a: f32) -> vec2f {
  let c = cos(a);
  let s = sin(a);
  return vec2f(c * p.x + s * p.y, -s * p.x + c * p.y);
}

fn opU(a: vec2f, b: vec2f) -> vec2f {
  if (b.x < a.x) { return b; }
  return a;
}

fn sdEllipsoid(p: vec3f, r: vec3f) -> f32 {
  let k0 = length(p / r);
  let k1 = length(p / (r * r));
  return k0 * (k0 - 1.0) / max(k1, 1e-5);
}

// a rounded profile: dr and dy are the signed distances to the side and to the caps
fn sdRound2(dr: f32, dy: f32, r: f32) -> f32 {
  let q = vec2f(dr, dy) + r;
  return min(max(q.x, q.y), 0.0) + length(max(q, vec2f(0.0))) - r;
}

fn angWrap(a: f32) -> f32 {
  return a - TAU * round(a / TAU);
}

// ---------------------------------------------------------------- the cup

fn sdCup(p: vec3f) -> f32 {
  let rl = length(p.xz);
  let rb = mix(R0, R1, clamp(p.y / H, 0.0, 1.0));
  let body = sdRound2((rl - rb) * 0.9966, max(-p.y, p.y - H), 0.035);
  // the lid: a disc, a rolled edge, a raised step in the middle
  let disc = sdRound2(rl - LID_R, abs(p.y - (H + 0.008)) - 0.03, 0.02);
  let roll = length(vec2f(rl - (LID_R - 0.035), p.y - (H + 0.04))) - 0.024;
  let plateau = sdRound2(rl - 0.34, abs(p.y - (H + 0.045)) - 0.024, 0.02);
  let lid = smin(smin(disc, roll, 0.02), plateau, 0.03);
  return min(body, lid);
}

fn cupNormal(p: vec3f) -> vec3f {
  let e = vec2f(0.0012, -0.0012);
  return normalize(
    e.xyy * sdCup(p + e.xyy) + e.yyx * sdCup(p + e.yyx) +
    e.yxy * sdCup(p + e.yxy) + e.xxx * sdCup(p + e.xxx));
}

fn marchCup(ro: vec3f, rd: vec3f) -> f32 {
  var t = 0.0;
  for (var i = 0; i < 72; i++) {
    let d = sdCup(ro + rd * t);
    if (d < 0.0004) { return t; }
    t += d;
    if (t > 14.0) { break; }
  }
  return -1.0;
}

// the straw above the lid, analytic: a capped cylinder on the y axis
fn hitStrawTop(ro: vec3f, rd: vec3f) -> vec2f {
  let y0 = H + 0.03;
  let a = dot(rd.xz, rd.xz);
  let b = dot(ro.xz, rd.xz);
  let c = dot(ro.xz, ro.xz) - STRAW_R * STRAW_R;
  let h = b * b - a * c;
  if (h < 0.0 || a < 1e-6) { return vec2f(-1.0, 0.0); }
  let t = (-b - sqrt(h)) / a;
  let y = ro.y + t * rd.y;
  if (t > 0.0 && y > y0 && y < STRAW_TOP) { return vec2f(t, 0.0); }
  if (rd.y < 0.0) {
    let tc = (STRAW_TOP - ro.y) / rd.y;
    let q = ro.xz + rd.xz * tc;
    if (tc > 0.0 && dot(q, q) < STRAW_R * STRAW_R) { return vec2f(tc, 1.0); }
  }
  return vec2f(-1.0, 0.0);
}

fn strawColor(p: vec3f) -> vec3f {
  let a = atan2(p.z, p.x) / TAU;
  let s = fract(p.y * 4.2 + a);
  let band = smoothstep(0.44, 0.5, s) - smoothstep(0.94, 1.0, s);
  return mix(vec3f(0.96, 0.95, 0.92), vec3f(0.93, 0.16, 0.24), band);
}

// ---------------------------------------------------------------- the light around it

fn backdrop(rd: vec3f) -> vec3f {
  return mix(BG_LOW, BG_HIGH, smoothstep(0.0, 0.7, rd.y));
}

// what the glass mirrors: the backdrop and tall light panels that stand on the floor and turn with the camera,
// so the cup keeps its streaks from every side
fn env(rd: vec3f) -> vec3f {
  var c = backdrop(rd);
  let fh = normalize(u.camFwd.xz);
  // azimuth from the direction back to the camera, positive to its right
  let az = atan2(rd.x * fh.y - rd.z * fh.x, -dot(rd.xz, fh));
  let el = asin(clamp(rd.y, -1.0, 1.0));
  let tall = smoothstep(-1.15, -0.95, el) * smoothstep(1.0, 0.85, el);
  let d1 = abs(angWrap(az + 1.25));
  c += vec3f(1.0, 0.98, 0.95) * 8.0 * smoothstep(0.24, 0.17, d1) * tall;
  let d2 = abs(angWrap(az - 1.62));
  c += vec3f(0.92, 0.97, 1.0) * 5.0 * smoothstep(0.085, 0.06, d2) * tall;
  c += vec3f(1.0) * 0.9 * smoothstep(1.15, 1.35, el);
  return c;
}

// Tileable water caustic, after Dave Hoskins
fn caustic(uv: vec2f, t: f32) -> f32 {
  let p = fract(uv) * TAU - 250.0;
  var i = p;
  var c = 1.0;
  let inten = 0.005;
  for (var n = 0; n < 5; n++) {
    let tt = t * (1.0 - (3.5 / f32(n + 1)));
    i = p + vec2f(cos(tt - i.x) + sin(tt + i.y), sin(tt - i.y) + cos(tt + i.x));
    c += 1.0 / length(vec2f(p.x / (sin(i.x + tt) / inten), p.y / (cos(i.y + tt) / inten)));
  }
  c /= 5.0;
  c = 1.17 - pow(c, 1.4);
  return pow(abs(c), 8.0);
}

fn causticRGB(uv: vec2f) -> vec3f {
  let t = u.time * 0.55 + 23.0;
  return vec3f(
    caustic(uv + vec2f(0.014, 0.004), t),
    caustic(uv, t),
    caustic(uv - vec2f(0.014, 0.004), t));
}

// ---------------------------------------------------------------- inside the cup

fn sandH(xz: vec2f) -> f32 {
  return 0.19
    + 0.030 * sin(xz.x * 7.0 + 0.6) * sin(xz.y * 6.0 + 1.9)
    + 0.010 * sin(xz.x * 17.0 - xz.y * 13.0)
    + 0.16 * dot(xz, xz);
}

// the stone and the shell sit on the sand (its height there worked out by hand), in their own unscaled space
fn rockLocal(p: vec3f) -> vec3f {
  return (p - vec3f(-0.17, 0.195 + 0.055 * SC, 0.10)) / SC;
}

fn sdRock(p: vec3f) -> f32 {
  let q = rockLocal(p);
  var d = sdEllipsoid(q, vec3f(0.15, 0.105, 0.12));
  d = smin(d, sdEllipsoid(q - vec3f(0.115, -0.03, 0.05), vec3f(0.08, 0.06, 0.07)), 0.04);
  return (d + (noise3(q * 13.0) - 0.5) * 0.014) * SC;
}

fn shellLocal(p: vec3f) -> vec3f {
  return (p - vec3f(0.19, 0.207 + 0.038 * SC, 0.21)) / SC;
}

// a little turban shell: four shrinking beads along a tilted axis
fn sdShell(p: vec3f) -> f32 {
  let q = shellLocal(p);
  let ax = vec3f(0.799, 0.449, -0.400);
  var d = length(q) - 0.055;
  d = smin(d, length(q - ax * 0.050) - 0.040, 0.012);
  d = smin(d, length(q - ax * 0.088) - 0.027, 0.010);
  d = smin(d, length(q - ax * 0.114) - 0.016, 0.008);
  return d * SC;
}

fn sdStrawIn(p: vec3f) -> f32 {
  return sdRound2(length(p.xz) - STRAW_R, max(STRAW_BOT - p.y, p.y - (H + 0.09)), 0.004);
}

// the fish swims a circle round the straw. Local space: +x the nose, y up, z the side
fn fishLocal(p: vec3f) -> vec3f {
  let a = u.time * 0.36;
  let c = vec3f(cos(a) * 0.19, 0.84 + 0.08 * sin(u.time * 0.63), sin(a) * 0.19);
  let q = p - c;
  let fwd = vec2f(-sin(a), cos(a));
  let rad = vec2f(cos(a), sin(a));
  return vec3f(dot(q.xz, fwd), q.y, dot(q.xz, rad)) / SC;
}

fn sdFish(q0: vec3f) -> f32 {
  var q = q0;
  let bound = length(q) - 0.19;
  if (bound > 0.08) { return bound; }
  // the tail end swings
  q.z -= sin(u.time * 7.0 + q.x * 16.0) * 0.016 * smoothstep(0.03, -0.13, q.x);
  var d = sdEllipsoid(q, vec3f(0.088, 0.066, 0.052));
  // tail: two lobes
  let tq = vec3f(q.x + 0.108, abs(q.y), q.z);
  let tl = vec3f(rot2(tq.xy - vec2f(-0.012, 0.026), -0.55), tq.z);
  d = smin(d, sdEllipsoid(tl, vec3f(0.044, 0.026, 0.008)), 0.03);
  // back fin
  d = smin(d, sdEllipsoid(q - vec3f(-0.012, 0.066, 0.0), vec3f(0.04, 0.026, 0.007)), 0.018);
  // side fins
  let sf = vec3f(q.x - 0.004, q.y + 0.026, abs(q.z) - 0.05);
  d = smin(d, sdEllipsoid(vec3f(rot2(sf.xz, 0.5), sf.y).xzy, vec3f(0.024, 0.012, 0.007)), 0.012);
  // eyes
  d = smin(d, length(vec3f(q.x - 0.045, q.y - 0.014, abs(q.z) - 0.037)) - 0.019, 0.006);
  return d * 0.85;
}

// one kelp blade: a swaying, twisting ribbon. Returns (distance, across the blade -1..1, along it 0..1)
fn kelpBlade(p: vec3f, K: vec4f) -> vec3f {
  let hgt = K.z;
  let ph = K.w;
  var q = (p - vec3f(K.x, 0.17, K.y)) / SC;
  let bound = max(length(q.xz) - 0.15, q.y - hgt - 0.1);
  if (bound > 0.1) { return vec3f(bound * SC, 0.0, 0.0); }
  // rooted just under the sand
  q.y -= (sandH(K.xy) - 0.012 - 0.17) / SC;
  let s = clamp(q.y / hgt, 0.0, 1.0);
  let t = u.time;
  let off = vec2f(sin(t * 0.9 + ph + s * 2.6), cos(t * 0.7 + ph * 1.7 + s * 2.1)) * vec2f(0.07, 0.05) * s * s
          + vec2f(sin(s * 5.0 + ph), cos(s * 4.0 + ph * 2.0)) * 0.022 * s;
  var xz = q.xz - off;
  xz = rot2(xz, ph * 2.0 + s * 2.2 + sin(t * 0.5 + ph) * 0.35);
  let w = (0.02 + 0.032 * smoothstep(0.0, 0.35, s))
        * sqrt(max(1.0 - pow(s, 5.0), 0.0))
        * (1.0 + 0.2 * sin(s * 26.0 + ph * 3.0));
  // the blade ruffles: its edges curl one way, then the other
  xz.y += sin(s * 21.0 + ph) * 0.012 * (xz.x / 0.05) * (xz.x / 0.05);
  let dx = abs(xz.x) - w;
  let dz = abs(xz.y) - 0.004;
  var d = length(max(vec2f(dx, dz), vec2f(0.0))) + min(max(dx, dz), 0.0) - 0.004;
  d = max(d, q.y - hgt);
  return vec3f(d * 0.5 * SC, xz.x / max(w, 0.001), s);
}

fn sdBubbles(p: vec3f) -> f32 {
  var d = 1e3;
  for (var i = 0; i < 2; i++) {
    let base = select(vec2f(-0.10, 0.20), vec2f(0.09, 0.06), i == 1);
    let speed = select(0.20, 0.34, i == 1);
    let gap = select(0.34, 0.21, i == 1);
    let hd = length(p.xz - base);
    if (hd > 0.1) {
      d = min(d, hd - 0.05);
      continue;
    }
    let yy = p.y - u.time * speed - f32(i) * 0.13;
    let cell = floor(yy / gap);
    let fy = yy - (cell + 0.5) * gap;
    let wob = vec2f(sin(cell * 2.1 + p.y * 7.0), cos(cell * 1.3 + p.y * 6.0)) * 0.014 * SC;
    let r = (0.010 + 0.010 * fract(sin(cell * 12.9898 + f32(i) * 4.1) * 43758.5453)) * SC;
    var db = length(vec3f(p.x - base.x - wob.x, fy, p.z - base.y - wob.y)) - r;
    db = max(db, max(0.26 - p.y, p.y - (WY - 0.03)));
    d = min(d, min(db * 0.8, 0.06));
  }
  return d;
}

// everything in the cup that is a thing
fn mapObjs(p: vec3f) -> vec2f {
  var res = vec2f((p.y - sandH(p.xz)) * 0.8, ID_SAND);
  res = opU(res, vec2f(sdStrawIn(p), ID_STRAW));
  if (p.y < WY + 0.05) {
    res = opU(res, vec2f(sdRock(p), ID_ROCK));
    res = opU(res, vec2f(sdShell(p), ID_SHELL));
    res = opU(res, vec2f(sdFish(fishLocal(p)) * SC, ID_FISH));
    res = opU(res, vec2f(sdBubbles(p), ID_BUBBLE));
    for (var i = 0; i < KELP_N; i++) {
      res = opU(res, vec2f(kelpBlade(p, KELP[i]).x, ID_KELP + f32(i)));
    }
  }
  return res;
}

fn waterH(xz: vec2f) -> f32 {
  let t = u.time;
  return WY + 0.004 * sin(xz.x * 11.0 + t * 1.7) + 0.003 * sin(xz.y * 14.0 - t * 2.1 + xz.x * 5.0);
}

fn waterNormal(xz: vec2f) -> vec3f {
  let e = 0.01;
  let h = waterH(xz);
  return normalize(vec3f(h - waterH(xz + vec2f(e, 0.0)), e, h - waterH(xz + vec2f(0.0, e))));
}

// the things, the wall and the water surface. medium: 1 in water, 0 in air
fn mapIn(p: vec3f, medium: f32) -> vec2f {
  var res = vec2f(-sdCup(p), ID_WALL);
  let up = waterH(p.xz) - p.y;
  res = opU(res, vec2f(select(-up, up, medium > 0.5) * 0.9, ID_SURF));
  return opU(res, mapObjs(p));
}

fn marchIn(ro: vec3f, rd: vec3f, medium: f32) -> vec2f {
  var t = 0.0;
  for (var i = 0; i < 110; i++) {
    let h = mapIn(ro + rd * t, medium);
    if (h.x < 0.0006) { return vec2f(t, h.y); }
    t += h.x;
    if (t > 3.5) { break; }
  }
  return vec2f(t, ID_WALL);
}

fn nrmObjs(p: vec3f) -> vec3f {
  let e = vec2f(0.0007, -0.0007);
  return normalize(
    e.xyy * mapObjs(p + e.xyy).x + e.yyx * mapObjs(p + e.yyx).x +
    e.yxy * mapObjs(p + e.yxy).x + e.xxx * mapObjs(p + e.xxx).x);
}

fn shadowIn(ro: vec3f) -> f32 {
  var res = 1.0;
  var t = 0.01;
  for (var i = 0; i < 20; i++) {
    let p = ro + SUN * t;
    if (p.y > WY) { break; }
    let d = mapObjs(p).x;
    res = min(res, 9.0 * d / t);
    t += clamp(d, 0.008, 0.09);
    if (res < 0.02) { break; }
  }
  return clamp(res, 0.0, 1.0);
}

fn aoIn(p: vec3f, n: vec3f) -> f32 {
  var o = 0.0;
  var w = 1.0;
  for (var i = 1; i <= 4; i++) {
    let h = 0.016 * SC * f32(i);
    o += (h - mapObjs(p + n * h).x) * w;
    w *= 0.7;
  }
  return clamp(1.0 - 5.0 / SC * o, 0.0, 1.0);
}

// cut > 0.5: the sand seen in section against the wall, lit as the wall is, not as the bed
fn shadeIn(p: vec3f, rd: vec3f, id: f32, cut: f32, nCut: vec3f) -> vec3f {
  var n = nrmObjs(p);
  if (cut > 0.5) { n = nCut; }
  var alb = vec3f(0.8);
  var gloss = 0.1;
  var shin = 40.0;
  var glow = 0.0;

  if (id < ID_SAND + 0.5) {
    let g = noise3(p * 110.0);
    let g2 = noise3(p * 36.0 + 7.0);
    alb = mix(vec3f(0.80, 0.62, 0.40), vec3f(0.95, 0.82, 0.60), g) * (0.88 + 0.24 * g2);
    alb = mix(alb, vec3f(1.0, 0.62, 0.55), smoothstep(0.83, 0.9, noise3(p * 190.0 + 3.0)) * 0.7);
    gloss = 0.25 * smoothstep(0.7, 0.9, g);
    shin = 90.0;
    if (cut > 0.5) {
      // layers, the way sand settles in a jar
      let depth = sandH(p.xz) - p.y;
      let band = 0.5 + 0.5 * sin(depth * 95.0 + 1.2 * sin(atan2(p.z, p.x) * 3.0) + g2 * 2.0);
      alb = mix(alb, vec3f(1.0, 0.80, 0.66), smoothstep(0.55, 0.9, band) * 0.6);
      alb *= 1.0 - 0.12 * smoothstep(0.0, 0.16, depth);
    }
  } else if (id < ID_ROCK + 0.5) {
    let q = rockLocal(p);
    let g = noise3(q * 26.0);
    alb = mix(vec3f(0.56, 0.54, 0.66), vec3f(0.74, 0.72, 0.80), g);
    // moss on top
    let moss = smoothstep(0.35, 0.8, n.y + (noise3(q * 40.0) - 0.5) * 0.7) * smoothstep(-0.03, 0.05, q.y);
    alb = mix(alb, vec3f(0.42, 0.72, 0.36), moss * 0.85);
    gloss = 0.15;
  } else if (id < ID_SHELL + 0.5) {
    let q = shellLocal(p);
    let ax = vec3f(0.799, 0.449, -0.400);
    let along = dot(q, ax);
    let side = q - ax * along;
    let ang = atan2(side.y, side.z - side.x);
    let stripe = 0.5 + 0.5 * sin(along * 150.0 + ang * 2.0);
    alb = mix(vec3f(1.0, 0.86, 0.80), vec3f(1.0, 0.52, 0.56), smoothstep(0.35, 0.75, stripe));
    gloss = 0.7;
    shin = 60.0;
  } else if (id < ID_STRAW + 0.5) {
    alb = strawColor(p);
    gloss = 0.6;
    shin = 70.0;
  } else if (id < ID_FISH + 0.5) {
    let q = fishLocal(p);
    alb = mix(vec3f(1.0, 0.42, 0.10), vec3f(1.0, 0.70, 0.28), smoothstep(0.03, -0.05, q.y));
    alb = mix(alb, vec3f(1.0, 0.80, 0.35), smoothstep(-0.07, -0.16, q.x));
    // cheeks
    let ck = length(vec3f(q.x - 0.03, q.y + 0.016, abs(q.z) - 0.045));
    alb = mix(alb, vec3f(1.0, 0.36, 0.42), smoothstep(0.022, 0.008, ck) * 0.75);
    // eyes
    let ec = vec3f(0.045, 0.014, 0.037);
    let qe = vec3f(q.x, q.y, abs(q.z)) - ec;
    if (length(qe) < 0.0205) {
      alb = vec3f(1.0);
      let pd = normalize(vec3f(0.45, 0.05, 1.0)) * 0.019;
      let dp = length(qe - pd);
      alb = mix(alb, vec3f(0.03, 0.03, 0.05), smoothstep(0.0135, 0.0115, dp));
      let dg = length(qe - pd - vec3f(0.004, 0.006, 0.0));
      let glint = smoothstep(0.0055, 0.004, dg);
      alb = mix(alb, vec3f(1.0), glint);
      glow = glint * 0.6;
      gloss = 0.9;
      shin = 120.0;
    } else {
      gloss = 0.5;
      shin = 50.0;
    }
  } else if (id < ID_BUBBLE + 0.5) {
    alb = vec3f(0.75, 0.97, 1.0);
    gloss = 1.4;
    shin = 90.0;
    glow = 0.35 + 0.9 * pow(1.0 - max(dot(n, -rd), 0.0), 2.0);
  } else {
    let ki = i32(id - ID_KELP + 0.5);
    let k = kelpBlade(p, KELP[ki]);
    let pink = (ki % 3) == 2;
    let lo = select(vec3f(0.05, 0.36, 0.20), vec3f(0.62, 0.14, 0.34), pink);
    let hi = select(vec3f(0.52, 0.84, 0.22), vec3f(1.0, 0.52, 0.60), pink);
    alb = mix(lo, hi, smoothstep(0.0, 1.0, k.z));
    // a darker rib down the middle, lighter edges
    alb *= 0.78 + 0.32 * smoothstep(0.0, 0.5, abs(k.y));
    gloss = 0.45;
    shin = 30.0;
    glow = 0.12;
  }

  let ndl = dot(n, SUN);
  let wrap = clamp(ndl * 0.6 + 0.4, 0.0, 1.0);
  var sh = 1.0;
  var ao = 1.0;
  if (cut < 0.5) {
    sh = mix(0.3, 1.0, shadowIn(p + n * 0.004));
    ao = aoIn(p, n);
  }
  var sun = vec3f(1.0, 0.96, 0.88) * 1.15 * wrap * sh;
  if (cut > 0.5) {
    sun = vec3f(1.0, 0.96, 0.88) * (0.85 + 0.45 * wrap);
  } else if (p.y < WY) {
    let cuv = (p.xz + SUN.xz * ((WY - p.y) / SUN.y)) * 3.3;
    sun *= 0.5 + 1.9 * causticRGB(cuv);
  }
  let amb = mix(vec3f(0.30, 0.50, 0.58), vec3f(0.80, 0.97, 1.0), n.y * 0.5 + 0.5) * 0.46 * ao;
  var col = alb * (sun + amb + glow);
  let hv = normalize(SUN - rd);
  col += gloss * pow(max(dot(n, hv), 0.0), shin) * sh;
  col += gloss * 0.22 * pow(1.0 - max(dot(n, -rd), 0.0), 3.0) * vec3f(0.8, 0.95, 1.0);
  return col;
}

// ---------------------------------------------------------------- outside the cup

fn cupShadow(fp: vec3f) -> f32 {
  var res = 1.0;
  var t = 0.03;
  for (var i = 0; i < 24; i++) {
    let p = fp + SUN * t;
    var d = sdCup(p);
    d = min(d, sdRound2(length(p.xz) - STRAW_R, max(H - p.y, p.y - STRAW_TOP), 0.004));
    res = min(res, 7.0 * d / t);
    t += clamp(d, 0.02, 0.2);
    if (res < 0.005 || t > 3.4) { break; }
  }
  return clamp(res, 0.0, 1.0);
}

fn shadeFloor(fp: vec3f) -> vec3f {
  let r = length(fp.xz);
  var col = BG_LOW;
  if (r < 4.5) {
    let s = cupShadow(fp);
    // light that went through the water lands in the shadow: tinted, and gathered along its middle
    let axis = normalize(-SUN.xz);
    let along = dot(fp.xz, axis);
    let lat = fp.x * axis.y - fp.z * axis.x;
    let focus = exp(-lat * lat * 26.0) * smoothstep(0.15, 0.6, along) * smoothstep(1.5, 0.7, along);
    let ca = caustic(fp.xz * 2.6 + 3.0, u.time * 0.5 + 9.0);
    let through = vec3f(0.60, 0.74, 0.80) + vec3f(0.75, 1.0, 0.95) * (0.16 + 0.5 * ca) * focus;
    col = mix(through, BG_LOW, s);
    col *= 1.0 - 0.4 * exp(-max(r - R0, 0.0) * 9.0);
  }
  return col;
}

fn shadeStrawOut(p: vec3f, rd: vec3f, cap: f32) -> vec3f {
  var n = normalize(vec3f(p.x, 0.0, p.z));
  var alb = strawColor(p);
  if (cap > 0.5) {
    n = vec3f(0.0, 1.0, 0.0);
    alb = mix(alb * 0.25, alb, smoothstep(STRAW_R * 0.70, STRAW_R * 0.82, length(p.xz)));
  }
  let wrap = clamp(dot(n, SUN) * 0.6 + 0.4, 0.0, 1.0);
  var col = alb * (vec3f(1.0, 0.96, 0.88) * 1.3 * wrap + vec3f(0.95, 0.80, 0.78) * 0.45);
  let hv = normalize(SUN - rd);
  col += 0.6 * pow(max(dot(n, hv), 0.0), 60.0);
  col += 0.3 * pow(1.0 - max(dot(n, -rd), 0.0), 3.0);
  return col;
}

// the floor, the backdrop and the top of the straw: all there is outside the cup
fn shadeOutside(ro: vec3f, rd: vec3f) -> vec3f {
  var col = backdrop(rd);
  var tHit = 1e5;
  if (rd.y < -0.0005) {
    tHit = max(-ro.y / rd.y, 0.0);
    col = shadeFloor(ro + rd * tHit);
  }
  let ts = hitStrawTop(ro, rd);
  if (ts.x > 0.0 && ts.x < tHit) {
    col = shadeStrawOut(ro + rd * ts.x, rd, ts.y);
  }
  return col;
}

// ---------------------------------------------------------------- through the cup

fn traceCup(hit: vec3f, rd0: vec3f, n0: vec3f) -> vec3f {
  var medium = select(0.0, 1.0, hit.y < WY);
  var rd = rd0;
  if (medium > 0.5) { rd = refract(rd0, n0, 1.0 / IOR); }
  var p = hit - n0 * 0.006;
  var trans = vec3f(1.0);
  var col = vec3f(0.0);
  var fog = vec3f(0.0); // the water's own colour, gathered along the way
  var done = false;

  for (var b = 0; b < 5; b++) {
    let h = marchIn(p, rd, medium);
    let hp = p + rd * h.x;
    if (medium > 0.5) {
      fog += trans * (1.0 - exp(-h.x * 0.9)) * WATER_SCATTER * 0.7;
      trans *= exp(-WATER_ABS * h.x);
    }
    if (h.y < ID_WALL + 0.5) {
      let nOut = cupNormal(hp);
      var rdo = rd;
      if (medium > 0.5) {
        rdo = refract(rd, -nOut, IOR);
        if (dot(rdo, rdo) < 0.01) {
          // caught inside: the wall is a mirror from here
          rd = reflect(rd, -nOut);
          p = hp - nOut * 0.004;
          continue;
        }
      }
      var oc = shadeOutside(hp + nOut * 0.004, rdo);
      if (hp.y > H - 0.015) {
        // the lid is a little milky, more so at a glance
        let milk = mix(0.08, 0.34, pow(1.0 - abs(dot(nOut, rdo)), 2.0));
        oc = mix(oc, vec3f(0.97, 0.95, 0.95) * (0.78 + 0.35 * max(dot(nOut, SUN), 0.0)), milk);
      }
      col += trans * oc;
      done = true;
      break;
    } else if (h.y < ID_SURF + 0.5) {
      let ns = waterNormal(hp.xz);
      if (medium < 0.5) {
        let f = 0.02 + 0.98 * pow(1.0 - max(dot(-rd, ns), 0.0), 5.0);
        col += trans * f * env(reflect(rd, ns));
        trans *= 1.0 - f;
        rd = refract(rd, ns, 1.0 / IOR);
        medium = 1.0;
      } else {
        let r2 = refract(rd, -ns, IOR);
        if (dot(r2, r2) < 0.01) {
          rd = reflect(rd, -ns);
          trans *= 0.97;
        } else {
          rd = r2;
          medium = 0.0;
        }
      }
      p = hp + rd * 0.006;
      continue;
    } else {
      let cut = select(0.0, 1.0, b == 0 && h.x < 0.004 && h.y < ID_SAND + 0.5);
      col += trans * shadeIn(hp, rd, h.y, cut, n0);
      // things keep their colour: only a little of the haze lies over them
      fog *= 0.4;
      done = true;
      break;
    }
  }
  if (!done) { col += trans * WATER_SCATTER * 0.6; }
  return col + fog;
}

fn render(ro: vec3f, rd: vec3f) -> vec3f {
  let tc = marchCup(ro, rd);
  let ts = hitStrawTop(ro, rd);
  if (tc < 0.0 || (ts.x > 0.0 && ts.x < tc)) {
    return shadeOutside(ro, rd);
  }
  let p = ro + rd * tc;
  let n = cupNormal(p);
  let ndv = max(dot(n, -rd), 0.0);
  var f = 0.04 + 0.96 * pow(1.0 - ndv, 5.0);
  var inner = traceCup(p, rd, n);
  if (p.y > H - 0.015) {
    let milk = mix(0.08, 0.34, pow(1.0 - ndv, 2.0));
    inner = mix(inner, vec3f(0.97, 0.95, 0.95) * (0.78 + 0.35 * max(dot(n, SUN), 0.0)), milk);
    f = min(f * 1.5 + 0.015, 1.0);
  }
  let rr = reflect(rd, n);
  var col = inner * (1.0 - f) + env(rr) * f;
  col += pow(max(dot(rr, SUN), 0.0), 500.0) * 5.0;
  // the plastic thickens toward the outline
  col = mix(col, vec3f(1.0, 0.98, 0.97), pow(1.0 - ndv, 6.0) * 0.25);
  return col;
}

@fragment
fn fs(in: VsOut) -> @location(0) vec4f {
  let aspect = u.res.x / u.res.y;
  let rd = normalize(u.camFwd + u.camRight * (in.ndc.x * aspect * u.fovTan) + u.camUp * (in.ndc.y * u.fovTan));
  let col = render(u.camPos, rd);
  return vec4f(clamp(col, vec3f(0.0), vec3f(12.0)), 1.0);
}
