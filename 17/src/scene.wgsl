// Day 17 · Kelp. A soda cup with a lid and a straw, and a small sea in it.
// One fullscreen raymarch: the cup is a single clear solid (zero-thickness wall), water below WY, air above.
// A ray that enters the cup is bent at the wall, marched through the inside (sand, rock, kelp, fish, shell,
// straw, bubbles), mirrored under the water surface, and bent again on the way out.

struct Uniforms {
  res: vec2f,
  time: f32,
  fovTan: f32,
  camPos: vec3f,
  study: f32,   // 1: one plant alone on white, to hold against the reference
  camRight: vec3f,
  pad1: f32,
  camUp: vec3f,
  pixel: f32,  // 1: the low-res pixel look (?px): thin things keep a pixel's width, no noise
  camFwd: vec3f,
  pad3: f32,
  // from fish.ts. A fish is three: place and size / heading (x, z) and the sine and cosine of its pitch /
  // tail phase, bend into the turn, tail swing, which colours
  fish: array<vec4f, 9>,
  // how far each plant is pushed over (x, z): five bladderwrack, the hair algae, two clumps of milfoil
  sway: array<vec4f, 8>,
  // from straw.ts: the bubbles blown down the straw (place, radius; 0 is none), then how troubled the
  // surface is over them, whether there is a bubble at all, and where they come up (x, z)
  blown: array<vec4f, 160>,
  blow: vec4f,
  // x: how far the clam stands open. y: whether any sand hangs in the water. zw: how far the fish under the
  // the sand lies over on its side (cosine, sine)
  odd: vec4f,
  // sand in the water where that fish went through it: place, size (0 is none)
  puff: array<vec4f, 8>,
};
@group(0) @binding(0) var<uniform> u: Uniforms;
@group(0) @binding(1) var linearSamp: sampler;
@group(0) @binding(2) var frondGeo: texture_2d<f32>;  // r: distance to the outline, g: half thickness
@group(0) @binding(3) var frondCol: texture_2d<f32>;  // rgb: colour, a: bladder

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
const ID_CLAM: f32 = 9.0;
const ID_KELP: f32 = 10.0;  // + stalk index

// bladderwrack: x, z, size, seed
const FUCUS_N: i32 = 5;
const FUCUS: array<vec4f, 5> = array<vec4f, 5>(
  vec4f(-0.20, -0.13, 1.30, 1.0),
  vec4f( 0.19, -0.15, 1.08, 2.3),
  vec4f( 0.24,  0.09, 0.85, 4.1),
  vec4f(-0.04,  0.25, 0.74, 5.6),
  vec4f( 0.03, -0.29, 0.66, 7.2),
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

// The straw leans five degrees, its foot out from the middle. Everything about it is worked out in its own
// upright space: a turn about the point where it goes through the lid.
const STRAW_PIVOT: f32 = 1.73;
const STRAW_LEAN: vec2f = vec2f(0.966, -0.259);  // the way its foot goes
const STRAW_S: f32 = 0.08716;
const STRAW_C: f32 = 0.99619;

fn strawTurn(v: vec3f, s: f32) -> vec3f {
  let a = dot(v.xz, STRAW_LEAN);
  let b = v.xz - STRAW_LEAN * a;
  let a2 = STRAW_C * a + s * v.y;
  return vec3f(STRAW_LEAN.x * a2 + b.x, STRAW_C * v.y - s * a, STRAW_LEAN.y * a2 + b.y);
}

// a point, a direction into the straw's space, and a direction back out of it
fn strawLocal(p: vec3f) -> vec3f {
  return strawTurn(p - vec3f(0.0, STRAW_PIVOT, 0.0), STRAW_S) + vec3f(0.0, STRAW_PIVOT, 0.0);
}
fn strawDir(v: vec3f) -> vec3f { return strawTurn(v, STRAW_S); }
fn strawOut(v: vec3f) -> vec3f { return strawTurn(v, -STRAW_S); }

// the straw above the lid, analytic: a capped cylinder on its own axis
fn hitStrawTop(ro0: vec3f, rd0: vec3f) -> vec2f {
  let ro = strawLocal(ro0);
  let rd = strawDir(rd0);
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

fn sdRockQ(q: vec3f) -> f32 {
  var d = sdEllipsoid(q, vec3f(0.15, 0.105, 0.12));
  d = smin(d, sdEllipsoid(q - vec3f(0.115, -0.03, 0.05), vec3f(0.08, 0.06, 0.07)), 0.04);
  return d + (noise3(q * 13.0) - 0.5) * 0.014;
}

fn sdRock(p: vec3f) -> f32 {
  return sdRockQ(rockLocal(p)) * SC;
}

// Green hair algae (Cladophora) on the stone. Its threads are finer than a pixel, so it is not a surface
// but a haze: a density and a colour at each point, gathered along the ray. In the stone's own space.
const SLICK_ROOT: vec3f = vec3f(-0.02, 0.05, 0.0);
const SLICK_H: f32 = 1.25;
var<private> gJitter: f32 = 0.5;

// rgb: colour, a: density
fn slickAt(q0: vec3f) -> vec4f {
  var q = q0 - SLICK_ROOT;
  let v = q.y / SLICK_H; // 0 at the root, 1 at the tip
  if (v < 0.0 || v > 1.0) { return vec4f(0.0); }
  let t = u.time;
  // the water leans it, and a slow wave runs up it
  // held at the root: nothing moves where it grips the stone
  let free = smoothstep(0.0, 0.4, v);
  // and a fish going by pushes it over
  let push = u.sway[5].xy;
  q.x -= (0.06 + 0.07 * sin(t * 0.7) + push.x) * v * v + 0.02 * free * sin(v * 11.0 - t * 1.3);
  q.z -= (0.06 * cos(t * 0.55 + 1.0) + push.y) * v * v + 0.015 * free * sin(v * 13.0 - t * 1.1 + 2.0);
  // the outline: it covers the top of the stone, is widest a third of the way up and thins to a wisp
  let wide = 0.21 * (0.5 + 0.5 * smoothstep(0.0, 0.3, v)) * pow(1.0 - pow(v, 1.5), 0.7) + 0.012;
  // tongues: the edge is ragged, in long licks
  let rag = noise3(vec3f(q.x * 8.0, q.y * 2.6, q.z * 8.0) + 3.0);
  let rad = length(vec2f(q.x, q.z * 1.3)) / (wide * mix(0.5 + 1.0 * rag, 2.6 * rag * rag, smoothstep(0.45, 0.95, v)));
  if (rad > 1.0) { return vec4f(0.0); }
  let body = 1.0 - rad; // 0 at the edge, 1 on the axis
  // the threads: noise drawn out along the flow, frizzing across it
  let fz = vec2f(sin(q.y * 41.0 + q.x * 60.0 + q.z * 45.0), cos(q.y * 37.0 - q.x * 50.0 + q.z * 55.0)) * 0.006;
  let th = noise3(vec3f((q.x + fz.x) * 150.0, q.y * 7.0, (q.z + fz.y) * 150.0));
  // few threads at the edge, more further in, and low in the middle a thick dark heart
  let inside = smoothstep(0.0, 0.28, body);
  let need = mix(0.80, 0.56, inside);
  let thread = smoothstep(need, need + 0.05, th);
  let core = smoothstep(0.08, 0.4, body + (th - 0.5) * 0.3) * smoothstep(0.8, 0.35, v);
  let dens = thread + core * 1.6;
  var col = mix(vec3f(0.56, 0.66, 0.07), vec3f(0.15, 0.28, 0.03), inside);
  col = mix(col, vec3f(0.035, 0.13, 0.025), smoothstep(0.1, 0.8, core));
  col *= 0.6 + 0.7 * th;
  return vec4f(col, dens);
}

// what the tuft lays over a ray from o along rd up to tmax, all in the stone's space: colour (already
// weighted) and cover
fn slickRay(o: vec3f, rd: vec3f, tmax: f32) -> vec4f {
  // a ball squeezed round it
  let rr = vec3f(0.40, SLICK_H * 0.5 + 0.02, 0.32);
  let oc = (o - SLICK_ROOT - vec3f(0.04, SLICK_H * 0.5, 0.0)) / rr;
  let dr = rd / rr;
  let a = dot(dr, dr);
  let b = dot(oc, dr);
  let disc = b * b - a * (dot(oc, oc) - 1.0);
  if (disc < 0.0) { return vec4f(0.0); }
  let sq = sqrt(disc);
  let t0 = max((-b - sq) / a, 0.0);
  let t1 = min((-b + sq) / a, tmax);
  if (t1 <= t0) { return vec4f(0.0); }
  const N: i32 = 24;
  let dt = (t1 - t0) / f32(N);
  var col = vec3f(0.0);
  var cover = 0.0;
  for (var i = 0; i < N; i++) {
    let q = o + rd * (t0 + (f32(i) + gJitter) * dt);
    let sm = slickAt(q);
    if (sm.a <= 0.0) { continue; }
    let al = 1.0 - exp(-sm.a * 110.0 * dt);
    // lit from above, and through: the thin parts glow
    let lit = 0.62 + 0.55 * clamp((q.y - SLICK_ROOT.y) / SLICK_H, 0.0, 1.0);
    col += (1.0 - cover) * al * sm.rgb * lit;
    cover += (1.0 - cover) * al;
    if (cover > 0.97) { break; }
  }
  return vec4f(col, cover);
}

fn slick(ro: vec3f, rd: vec3f, tmax: f32) -> vec4f {
  return slickRay(rockLocal(ro), rd, tmax / SC);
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

// A clam on the sand, its mouth toward the wall and a little up. Local space: +x out of the mouth, y up,
// z along the hinge. u.odd.x: how far it stands open
const CLAM_AT: vec3f = vec3f(-0.19, 0.232, 0.27);
const CLAM_SC: f32 = 0.6;
const CLAM_R: vec3f = vec3f(0.095, 0.046, 0.105);
const CLAM_HINGE: f32 = -0.082;
const CLAM_GAPE: f32 = 0.6;

fn clamLocal(p: vec3f) -> vec3f {
  let d = p - CLAM_AT;
  return vec3f(dot(d, vec3f(-0.540, 0.342, 0.769)), dot(d, vec3f(0.197, 0.940, -0.280)), dot(d, vec3f(0.818, 0.0, 0.575))) / CLAM_SC;
}

// one valve: a hollow dome with a scalloped back, its flat side down
fn sdValve(q: vec3f) -> f32 {
  let fan = vec2f(q.x - CLAM_HINGE, q.z);
  let rib = 0.5 + 0.5 * cos(atan2(fan.y, fan.x) * 13.0);
  let outer = sdEllipsoid(q, CLAM_R) - 0.006 * rib * smoothstep(0.02, 0.12, length(fan));
  let inner = sdEllipsoid(q, CLAM_R * vec3f(0.88, 0.78, 0.88));
  return max(max(outer, -inner), -q.y);
}

// the point in the space of the upper valve (turned about the hinge by a)
fn clamTurn(q: vec3f, a: f32) -> vec3f {
  let h = rot2(vec2f(q.x - CLAM_HINGE, q.y), a);
  return vec3f(h.x + CLAM_HINGE, h.y, q.z);
}

// where its eyes are, in the space half way between the valves: they come forward as it opens
fn clamEye(m: vec3f) -> vec3f {
  return vec3f(m.x - 0.040 - 0.036 * u.odd.x, m.y, abs(m.z) - 0.036);
}

fn sdClam(p: vec3f) -> f32 {
  let q = clamLocal(p);
  let bound = length(q) - 0.15;
  if (bound > 0.06) { return bound * CLAM_SC; }
  let a = u.odd.x * CLAM_GAPE;
  var d = sdValve(vec3f(q.x, -q.y, q.z));
  d = min(d, sdValve(clamTurn(q, a)));
  // what lives in it, in the middle of the gap: a soft body and two eyes
  let m = clamTurn(q, a * 0.5);
  d = min(d, sdEllipsoid(m, vec3f(0.076, 0.008 + 0.020 * u.odd.x, 0.086)));
  d = min(d, length(clamEye(m)) - 0.022);
  return d * CLAM_SC * 0.8;
}

fn sdStrawIn(p0: vec3f) -> f32 {
  let p = strawLocal(p0);
  return sdRound2(length(p.xz) - STRAW_R, max(STRAW_BOT - p.y, p.y - (H + 0.09)), 0.004);
}

// Two fish, moved by fish.ts, and a third that lives under the sand (sandfish.ts). Local space: +x the
// nose, y up, z the side
const FISH_N: i32 = 3;

fn fishLocal(p: vec3f, i: i32) -> vec3f {
  let A = u.fish[i * 3];
  let B = u.fish[i * 3 + 1];
  let q = p - A.xyz;
  let x = dot(q.xz, B.xy);
  var l = vec3f(B.w * x + B.z * q.y, B.w * q.y - B.z * x, dot(q.xz, vec2f(-B.y, B.x)));
  return l / (SC * A.w);
}

struct Skin {
  alb: vec3f,
  gloss: f32,
  shin: f32,
  glow: f32,
};

// The flatfish that lives under the sand: sandy and freckled on top, pale underneath, and underneath is
// where its two eyes are, looking down through the base of the cup. The eyes are drawn straight down, so
// the same paint serves the slice seen through the base
fn flatSkin(q: vec3f) -> Skin {
  var s: Skin;
  let top = smoothstep(-0.006, 0.006, q.y);
  let rim = smoothstep(0.75, 1.0, length(q.xz / vec2f(0.105, 0.092)));
  let pale = mix(vec3f(1.0, 0.90, 0.72), vec3f(0.98, 0.76, 0.50), rim);
  let back = mix(vec3f(0.92, 0.62, 0.30), vec3f(0.98, 0.76, 0.48), rim);
  s.alb = mix(pale, mix(back, vec3f(0.52, 0.34, 0.22), smoothstep(0.58, 0.72, noise3(q * 62.0)) * 0.8), top);
  s.alb = mix(s.alb, vec3f(0.98, 0.78, 0.50), smoothstep(-0.10, -0.15, q.x));
  s.gloss = 0.5;
  s.shin = 50.0;
  s.glow = 0.0;
  let under = 1.0 - top;
  // cheeks, and a small mouth between them
  let ck = length(vec2f(q.x - 0.036, abs(q.z) - 0.058));
  s.alb = mix(s.alb, vec3f(1.0, 0.36, 0.42), under * smoothstep(0.020, 0.008, ck) * 0.75);
  let mo = vec2f(q.x - 0.020, q.z);
  let smile = abs(length(mo - vec2f(0.012, 0.0)) - 0.014);
  s.alb = mix(s.alb, vec3f(0.35, 0.16, 0.14), under * smoothstep(0.0035, 0.0015, smile) * step(mo.x, 0.003));
  // eyes
  let qe = vec2f(q.x - 0.050, abs(q.z) - 0.027);
  if (q.y < 0.004 && length(qe) < 0.0195) {
    let pd = vec2f(0.004, -0.003);
    s.alb = mix(vec3f(1.0), vec3f(0.03, 0.03, 0.05), smoothstep(0.0130, 0.0110, length(qe - pd)));
    let glint = smoothstep(0.0050, 0.0035, length(qe - pd - vec2f(0.005, 0.005)));
    s.alb = mix(s.alb, vec3f(1.0), glint);
    s.glow = glint * 0.6;
    s.gloss = 0.9;
    s.shin = 120.0;
  }
  return s;
}

// what a fish looks like at a place on it. hue: 0 the orange one, 1 the lilac, 2 the flat one
fn fishSkin(q: vec3f, hue: f32) -> Skin {
  if (hue > 1.5) { return flatSkin(q); }
  let lilac = min(hue, 1.0);
  let sandy = step(1.5, hue);
  let back = mix(mix(vec3f(1.0, 0.42, 0.10), vec3f(0.56, 0.44, 1.0), lilac), vec3f(0.92, 0.62, 0.30), sandy);
  let belly = mix(mix(vec3f(1.0, 0.70, 0.28), vec3f(0.86, 0.78, 1.0), lilac), vec3f(1.0, 0.88, 0.66), sandy);
  let fins = mix(mix(vec3f(1.0, 0.80, 0.35), vec3f(1.0, 0.66, 0.86), lilac), vec3f(0.98, 0.78, 0.50), sandy);
  var s: Skin;
  s.alb = mix(back, belly, smoothstep(0.03, -0.05, q.y));
  // the sandy one is freckled like the sand it lies in
  s.alb = mix(s.alb, vec3f(0.52, 0.34, 0.22), sandy * smoothstep(0.60, 0.72, noise3(q * 62.0)) * smoothstep(-0.03, 0.02, q.y) * 0.8);
  s.alb = mix(s.alb, fins, smoothstep(-0.07, -0.16, q.x));
  // cheeks
  let ck = length(vec3f(q.x - 0.03, q.y + 0.016, abs(q.z) - 0.045));
  s.alb = mix(s.alb, vec3f(1.0, 0.36, 0.42), smoothstep(0.022, 0.008, ck) * 0.75);
  s.gloss = 0.5;
  s.shin = 50.0;
  s.glow = 0.0;
  // eyes
  let qe = vec3f(q.x, q.y, abs(q.z)) - vec3f(0.045, 0.014, 0.037);
  if (length(qe) < 0.0205) {
    let pd = normalize(vec3f(0.45, 0.05, 1.0)) * 0.019;
    s.alb = mix(vec3f(1.0), vec3f(0.03, 0.03, 0.05), smoothstep(0.0135, 0.0115, length(qe - pd)));
    let glint = smoothstep(0.0055, 0.004, length(qe - pd - vec3f(0.004, 0.006, 0.0)));
    s.alb = mix(s.alb, vec3f(1.0), glint);
    s.glow = glint * 0.6;
    s.gloss = 0.9;
    s.shin = 120.0;
  }
  return s;
}

// C: tail phase, bend into the turn, how wide the tail swings
fn sdFish(q0: vec3f, C: vec4f) -> f32 {
  var q = q0;
  let bound = length(q) - 0.19;
  if (bound > 0.08) { return bound; }
  // the tail end swings, and the whole body curls into a turn
  q.z -= sin(C.x + q.x * 16.0) * 0.016 * C.z * smoothstep(0.03, -0.13, q.x)
       + C.y * q.x * q.x * select(0.5, 1.0, q.x < 0.0);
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
  return d * 0.8;
}

// The flat one: a disc with a frill of fin round it and a small fan of a tail, its eyes underneath. It
// swims by a wave running down its body, up and down, not side to side
fn sdFlat(q0: vec3f, C: vec4f) -> f32 {
  var q = q0;
  let bound = length(q) - 0.19;
  if (bound > 0.08) { return bound; }
  q.y -= sin(C.x + q.x * 16.0) * 0.011 * C.z * smoothstep(0.06, -0.13, q.x);
  q.z -= C.y * q.x * q.x * select(0.5, 1.0, q.x < 0.0);
  var d = sdEllipsoid(q, vec3f(0.098, 0.024, 0.072));
  // the frill
  d = smin(d, sdEllipsoid(q + vec3f(0.006, 0.0, 0.0), vec3f(0.106, 0.006, 0.094)), 0.016);
  // tail
  d = smin(d, sdEllipsoid(q + vec3f(0.128, 0.0, 0.0), vec3f(0.040, 0.006, 0.036)), 0.022);
  // eyes, underneath
  d = smin(d, length(vec3f(q.x - 0.050, q.y + 0.016, abs(q.z) - 0.027)) - 0.017, 0.006);
  return d * 0.7;
}

// Bladderwrack (Fucus vesiculosus). Three fronds fan out from one holdfast. A frond is flat, so its outline,
// its thickness (rib, bladders) and its colour are baked once into an atlas (bake.wgsl): here a frond is one
// texture read, pushed out of its plane by a soft bend. Modelled about 0.75 tall, rooted at the origin.
struct Fuc {
  d: f32,
  uv: vec2f,  // where in the atlas the nearest frond was read
};

// a rotation by a small angle without the trigonometry: good to a thousandth below one radian
fn rotS(p: vec2f, a: f32) -> vec2f {
  let a2 = a * a;
  let s = a * (1.0 - a2 * (0.1666667 - a2 * 0.0083333));
  let c = 1.0 - a2 * (0.5 - a2 * (0.0416667 - a2 * 0.0013889));
  return vec2f(c * p.x + s * p.y, -s * p.x + c * p.y);
}

fn fucus(p0: vec3f, seed: f32) -> Fuc {
  var o: Fuc;
  o.uv = vec2f(0.0);
  let bound = max(length(p0 - vec3f(0.0, 0.36, 0.0)) - 0.70, abs(p0.z) - 0.47);
  if (bound > 0.1) {
    o.d = bound;
    return o;
  }
  var p = p0;
  let t = u.time;
  // the water leans the whole plant, more the higher up
  let lean = p.y * p.y;
  p.x += sin(t * 0.8 + seed) * 0.07 * lean;
  p.z += cos(t * 0.6 + seed * 1.7) * 0.07 * lean;

  // the holdfast
  var d = sdEllipsoid(p, vec3f(0.04, 0.014, 0.04));
  for (var j = 0; j < 3; j++) {
    let fs = seed + f32(j) * 17.0;
    let ha = hash11(fs * 1.9 + 0.5);
    let hb = hash11(fs * 2.3 + 4.0);
    let hc = hash11(fs * 3.1 + 8.0);
    // where the frond points in the fan, how it is turned on itself, how big it is
    let size = select(0.78 + 0.2 * hc, 1.0, j == 1);
    var q = vec3f(rotS(p.xy, -((f32(j) - 1.0) * 0.52 + (ha - 0.5) * 0.3)), p.z);
    q = vec3f(rotS(q.xz, (hc - 0.5) * 0.9), q.y).xzy / size;
    // out of its plane: a twist, a curl that the water works on, a ripple across
    q.z -= (hc - 0.5) * 1.1 * q.x * q.y
         + ((hb - 0.5) * 0.5 + 0.10 * sin(t * 0.9 + fs)) * q.y * q.y
         + 0.012 * sin(q.y * 15.0 + fs) * q.x * 6.0;
    // far from the slab the frond lies in, the slab is answer enough
    let far = max(abs(q.x) - 0.44, max(max(q.y - 0.78, -0.05 - q.y), abs(q.z) - 0.04));
    if (far > 0.05) {
      d = min(d, far * size);
      continue;
    }
    // one of four variants, either way round
    let tile = floor(ha * 3.999);
    let x = q.x * select(-1.0, 1.0, hb > 0.5);
    let lo = vec2f(-TILE_W * 0.5 + 0.004, TILE_Y0 + 0.004);
    let hi = vec2f(TILE_W * 0.5 - 0.004, TILE_Y0 + TILE_H - 0.004);
    let c = clamp(vec2f(x, q.y), lo, hi);
    let beyond = length(vec2f(x, q.y) - c);
    let uv = (vec2f(tile % 2.0, floor(tile * 0.5)) + vec2f(c.x / TILE_W + 0.5, (c.y - TILE_Y0) / TILE_H)) * 0.5;
    let g = textureSampleLevel(frondGeo, linearSamp, uv, 0.0).xy;
    // the baked outline, pushed out to the thickness baked beside it
    let d2 = select(g.x, length(vec2f(beyond, max(g.x, 0.0))), beyond > 0.0);
    let dz = abs(q.z) - g.y;
    let df = (min(max(d2, dz), 0.0) + length(max(vec2f(d2, dz), vec2f(0.0))) - 0.002) * size;
    if (df < d) {
      d = df;
      o.uv = uv;
    }
  }
  o.d = d * 0.62;
  return o;
}

// into a plant's own space: unscaled, turned so its fan lies along the wall
fn fucusLocal(p: vec3f, i: i32) -> vec3f {
  let K = FUCUS[i];
  var q = (p - vec3f(K.x, sandH(K.xy) - 0.008, K.y)) / (SC * K.z);
  // a fish going by pushes it over, the top the most
  let up = max(q.y, 0.0);
  q = vec3f(q.x - u.sway[i].x * up * up, q.y, q.z - u.sway[i].y * up * up);
  let yaw = atan2(K.y, K.x) + 1.5708 + (hash11(K.w * 5.3) - 0.5) * 0.9;
  return vec3f(rot2(q.xz, yaw), q.y).xzy;
}

// Spiked water-milfoil (Myriophyllum spicatum): long thin stems with a whorl of four feathered leaves
// every few millimetres. The feathers are finer than a pixel and far too many to march.
const MF_N: i32 = 6;
// stems: root x, z, length, seed
const MF: array<vec4f, 6> = array<vec4f, 6>(
  vec4f(-0.310, -0.020, 1.02, 1.0),
  vec4f(-0.295, -0.045, 0.78, 2.0),
  vec4f(-0.325,  0.005, 0.56, 3.0),
  vec4f( 0.110,  0.310, 0.88, 4.0),
  vec4f( 0.135,  0.295, 0.62, 5.0),
  vec4f( 0.085,  0.320, 0.44, 6.0),
);
const MF_R: f32 = 0.068;   // how far a leaf reaches
const MF_GAP: f32 = 0.042;  // from whorl to whorl

struct MfStem {
  root: vec3f,
  lean: vec2f,  // sideways per unit of height
  bend: vec2f,  // sideways per unit of height squared: the droop and the water's push
  len: f32,
  seed: f32,
};

fn mfStem(K: vec4f, clump: i32) -> MfStem {
  var s: MfStem;
  s.root = vec3f(K.x, sandH(K.xy) - 0.01, K.y);
  // it ends where a whorl ends, so the last one is whole
  s.len = (ceil(K.z / MF_GAP + K.w * 0.37) - K.w * 0.37) * MF_GAP;
  s.seed = K.w;
  let hv = vec2f(hash11(K.w * 3.7 + 1.0), hash11(K.w * 5.1 + 2.0)) - 0.5;
  // toward the middle of the cup, each its own way
  s.lean = -normalize(K.xy) * 0.10 + hv * 0.26;
  let t = u.time;
  s.bend = (vec2f(hv.y, -hv.x) * 0.16 + vec2f(sin(t * 0.6 + K.w * 2.0), cos(t * 0.5 + K.w * 3.1)) * 0.06) / K.z
    + u.sway[6 + clump].xy;
  return s;
}

fn mfCentre(s: MfStem, h: f32) -> vec2f {
  return s.root.xz + s.lean * h + s.bend * h * h;
}

// one pair of leaves of a whorl, seen from the side. x: sideways from the stem, f: 0..1 up the whorl's
// cell, fac: how much of the leaf's length this view leaves. Returns cover and how far out along the leaf
fn mfLeaf(x: f32, f: f32, reach: f32, fac: f32, tilt: f32, px: f32) -> vec2f {
  let rn = x / (reach * max(fac, 0.08));
  if (rn > 1.0) { return vec2f(0.0); }
  let rt = rn * reach; // along the leaf itself
  // it leaves the stem a little above its node and arches out: e is the height over its rib
  let e = (f - 0.15) * MF_GAP - rt * (tilt - 0.3 * rn);
  // threads leave the rib forward on both sides, longest in the middle of the leaf
  let ext = 0.017 * sqrt(max(sin(3.1416 * pow(rn, 0.75)), 0.0));
  let w0 = 0.00055;
  let w = max(w0, px * 0.75);
  // never closer than can be told apart: a leaf seen end on keeps a few threads, it does not fill in
  let pg = max(reach / 8.0 * fac, w * 4.0);
  let dl = abs(fract((x - abs(e) * fac) / pg) - 0.5) * pg * 0.7;
  let thread = (1.0 - smoothstep(w * 0.5, w * 1.5, dl)) * (1.0 - smoothstep(ext * 0.85, ext, abs(e)));
  let rib = 1.0 - smoothstep(w * 0.8, w * 1.8, abs(e));
  // a thread thinner than a pixel fades, except in the pixel look, where it keeps its pixel
  return vec2f(max(thread, rib) * max(min(w0 / w * 4.0, 1.0), 0.8 * u.pixel) * mix(0.6, 1.0, fac), rn);
}

// what the milfoil lays over a ray up to tmax: colour (already weighted) and cover. No march: each stem
// is a card that turns to face the ray, and the turn of each whorl shortens its leaves as it would
fn milfoil(ro: vec3f, rd: vec3f, tmax: f32) -> vec4f {
  var col = vec3f(0.0);
  var cover = 0.0;
  let dxz = rd.xz;
  let dd = dot(dxz, dxz);
  if (dd < 1e-4) { return vec4f(0.0); }
  let view = atan2(dxz.y, dxz.x);
  for (var i = 0; i < MF_N; i++) {
    let K = MF[i];
    // a tall ball first: most rays pass every stem by
    let mid = vec3f(K.x, 0.2 + K.z * 0.5, K.y) - ro;
    let along = dot(mid, rd);
    let reachB = K.z * 0.5 + 0.2;
    if (dot(mid, mid) - along * along > reachB * reachB) { continue; }
    let s = mfStem(K, i / 3);
    // where the ray passes the stem nearest, seen from above
    var c = s.root.xz;
    var tS = dot(c - ro.xz, dxz) / dd;
    for (var k = 0; k < 2; k++) {
      c = mfCentre(s, clamp(ro.y + rd.y * tS - s.root.y, 0.0, s.len));
      tS = dot(c - ro.xz, dxz) / dd;
    }
    if (tS < 0.0 || tS > tmax) { continue; }
    let pS = ro + rd * tS;
    let h = pS.y - s.root.y;
    if (h < 0.0 || h > s.len) { continue; }
    let off = pS.xz - mfCentre(s, h);
    let x = length(off);
    let side = sign(dxz.x * off.y - dxz.y * off.x);
    if (x > MF_R * 1.3) { continue; }
    let px = length(pS - u.camPos) * 2.0 * u.fovTan / u.res.y;
    let up = h / s.len;

    // the stem
    let rs = 0.0030 * (1.0 - 0.5 * up);
    let rsE = max(rs, px * 0.6);
    let stem = (1.0 - smoothstep(rsE * 0.6, rsE * 1.4, x)) * max(min(rs / rsE * 1.5, 1.0), u.pixel);
    let stemCol = mix(vec3f(0.50, 0.30, 0.20), vec3f(0.74, 0.50, 0.36), up);

    // its whorl here: four leaves, two pairs at right angles, each whorl turned from the last
    let sv = h / MF_GAP + s.seed * 0.37;
    let cell = floor(sv);
    let hc = hash11(cell * 1.7 + s.seed * 9.1);
    // the lowest whorls have dropped, the youngest at the tip are short
    // no two leaves alike: each side of each whorl has its own length and lift
    let hs = hash11(cell * 3.3 + side * 1.9 + s.seed * 4.7);
    let tilt = 0.42 + 0.22 * hs;
    let reach = MF_R * (0.65 + 0.2 * hc + 0.15 * hs) * smoothstep(0.02, 0.14, h) * (0.35 + 0.65 * smoothstep(s.len, s.len - 0.16, h));
    let turn = cell * 0.9 + s.seed - view;
    let la = mfLeaf(x, fract(sv), reach, abs(sin(turn)), tilt, px);
    let lb = mfLeaf(x, fract(sv), reach * 0.9, abs(cos(turn)), tilt + 0.1, px);
    let leaf = 1.0 - (1.0 - la.x) * (1.0 - lb.x);
    let leafCol = mix(vec3f(0.24, 0.33, 0.06), vec3f(0.44, 0.50, 0.12), max(la.y, lb.y)) * (0.75 + 0.45 * up);

    col += (1.0 - cover) * stem * stemCol;
    cover += (1.0 - cover) * stem;
    col += (1.0 - cover) * leaf * leafCol;
    cover += (1.0 - cover) * leaf;
    if (cover > 0.98) { break; }
  }
  return vec4f(col, cover);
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

// The bubbles blown down the straw. Too many to march and nothing solid about them: each is looked at once
// along the ray, where the ray passes it nearest, and laid over what is behind as a rim of light. A bubble
// is not a ball: the big ones are pressed flat by their own rise, flatter below than above, and all of them
// wobble. Returns colour (already weighted) and cover.
const BLOWN_N: i32 = 160;

fn blown(ro: vec3f, rd: vec3f, tmax: f32) -> vec4f {
  if (u.blow.y < 0.5) { return vec4f(0.0); }
  // the column they rise in, seen from above: most rays pass it by
  let oc = u.blow.zw - ro.xz;
  let dd = dot(rd.xz, rd.xz);
  let across = oc.x * rd.z - oc.y * rd.x;
  if (dd > 1e-5 && across * across > 0.30 * 0.30 * dd) { return vec4f(0.0); }
  var col = vec3f(0.0);
  var cover = 0.0;
  let hv = normalize(SUN - rd);
  for (var i = 0; i < BLOWN_N; i++) {
    let B = u.blown[i];
    if (B.w <= 0.0) { continue; }
    let c = B.xyz - ro;
    let along = dot(c, rd);
    if (along < 0.0 || along > tmax) { continue; }
    let off = dot(c, c) - along * along;
    if (off > B.w * B.w * 2.6) { continue; }
    // its shape now: wider than tall, more so the bigger, breathing
    let fi = f32(i);
    let big = clamp((B.w - 0.008) * 30.0, 0.0, 1.0);
    let flat = 0.03 + 0.20 * big + (0.04 + 0.05 * big) * sin(u.time * 13.0 + fi * 2.4);
    let wide = B.w * (1.0 + flat);
    let tall = B.w / (1.0 + flat);
    // the ray in a space where the bubble is a unit ball
    let sc = vec3f(1.0 / wide, 1.0 / tall, 1.0 / wide);
    let o = -c * sc;
    let d = rd * sc;
    let tn = -dot(o, d) / dot(d, d);
    var m = o + d * tn;
    // it rocks as it climbs, and its underside is flatter the bigger it is: a cap, not a ball
    m.y += dot(m.xz, vec2f(cos(fi * 1.9), sin(fi * 1.9))) * (0.10 + 0.30 * big) * sin(u.time * 8.0 + fi * 1.7);
    if (m.y < 0.0) { m.y *= 1.0 + 0.7 * big; }
    let rho = length(m);
    // never thinner than a pixel can show
    let px = along * 2.0 * u.fovTan / u.res.y;
    let grow = max(1.0, px * 0.8 / B.w);
    let rr = rho / grow;
    if (rr >= 1.0) { continue; }
    let seen = 1.0 / (grow * grow);
    // which way its skin faces where the ray meets it
    let n = normalize(m * sc - rd * sqrt(max(1.0 - rr * rr, 0.0)) * (1.0 / B.w));
    let up = m.y / max(rho, 1e-4);
    // Air under water is a mirror at a glance. Big enough to see: a dark skin round it, the sky as a bright
    // crescent in its crown, a glint. Smaller than that: a white speck
    let shows = smoothstep(1.5, 5.0, B.w / px);
    let rim = smoothstep(0.58, 0.92, rr);
    let edge = 1.0 - smoothstep(0.9, 1.0, rr);
    let crown = smoothstep(0.30, 0.62, rr) * (1.0 - smoothstep(0.66, 0.86, rr)) * smoothstep(0.05, 0.75, up);
    let belly = smoothstep(0.2, 0.7, rr) * smoothstep(0.1, 0.8, -up);
    var c3 = mix(vec3f(0.84, 0.97, 0.99), mix(vec3f(1.0), vec3f(0.33, 0.66, 0.76), shows), rim);
    c3 = mix(c3, vec3f(0.62, 0.86, 0.92), belly * 0.5 * shows);
    c3 = mix(c3, vec3f(1.0), crown * shows);
    c3 += vec3f(1.0) * pow(max(dot(n, hv), 0.0), 40.0) * 1.2;
    let body = mix(0.6, 0.30 + 0.20 * belly, shows);
    let al = min(body + 0.62 * rim + 0.7 * crown * shows, 0.94) * edge * mix(seen, max(seen, 0.7), u.pixel);
    col += (1.0 - cover) * al * c3;
    cover += (1.0 - cover) * al;
    if (cover > 0.97) { break; }
  }
  return vec4f(col, cover);
}

// Sand thrown up into the water: a few clouds of grains, gathered along the ray like the other hazes. A cloud
// is thick while it is small, thins as it spreads, and is gone by the time it is wide
fn sandPuff(ro: vec3f, rd: vec3f, tmax: f32) -> vec4f {
  if (u.odd.y < 0.5) { return vec4f(0.0); }
  var clear = 1.0;
  for (var i = 0; i < 8; i++) {
    let P = u.puff[i];
    if (P.w <= 0.0) { continue; }
    let m = ro + rd * clamp(dot(P.xyz - ro, rd), 0.0, tmax);
    let off = m - P.xyz;
    let d2 = dot(off, off) / (P.w * P.w);
    if (d2 > 4.0) { continue; }
    let thick = smoothstep(0.010, 0.03, P.w) * (1.0 - smoothstep(0.07, 0.14, P.w));
    // grains, not smoke
    let grain = smoothstep(0.42, 0.74, noise3(m * 170.0 + vec3f(0.0, u.time * 0.5, f32(i))));
    let wisp = noise3(m * 38.0 - vec3f(0.0, u.time * 0.25, f32(i) * 3.0));
    clear *= 1.0 - min(exp(-d2 * 1.5) * thick * (0.25 + 1.2 * grain) * (0.5 + wisp), 0.95);
  }
  return vec4f(vec3f(0.98, 0.84, 0.60) * (1.0 - clear), 1.0 - clear);
}

// everything in the cup that is a thing
fn mapObjs(p: vec3f) -> vec2f {
  var res = vec2f((p.y - sandH(p.xz)) * 0.8, ID_SAND);
  res = opU(res, vec2f(sdStrawIn(p), ID_STRAW));
  if (p.y < WY + 0.05) {
    res = opU(res, vec2f(sdRock(p), ID_ROCK));
    res = opU(res, vec2f(sdShell(p), ID_SHELL));
    res = opU(res, vec2f(sdClam(p), ID_CLAM));
    for (var i = 0; i < FISH_N; i++) {
      let A = u.fish[i * 3];
      if (A.w <= 0.0) { continue; }
      let ball = length(p - A.xyz) - 0.19 * SC * A.w;
      if (ball > 0.05) {
        res = opU(res, vec2f(ball, ID_FISH));
        continue;
      }
      let fq = fishLocal(p, i);
      var fd = 0.0;
      if (i == 2) { fd = sdFlat(fq, u.fish[i * 3 + 2]); } else { fd = sdFish(fq, u.fish[i * 3 + 2]); }
      res = opU(res, vec2f(fd * SC * A.w, ID_FISH));
    }
    res = opU(res, vec2f(sdBubbles(p), ID_BUBBLE));
    for (var i = 0; i < FUCUS_N; i++) {
      let K = FUCUS[i];
      let sz = SC * K.z;
      // a cheap ball round the plant first: turning the point into its space is not free
      let ball = length(p - vec3f(K.x, 0.20 + 0.36 * sz, K.y)) - 0.76 * sz;
      if (ball > 0.06) {
        res = opU(res, vec2f(ball, ID_KELP + f32(i)));
        continue;
      }
      res = opU(res, vec2f(fucus(fucusLocal(p, i), K.w).d * sz, ID_KELP + f32(i)));
    }
  }
  return res;
}

fn waterH(xz: vec2f) -> f32 {
  let t = u.time;
  var h = WY + 0.004 * sin(xz.x * 11.0 + t * 1.7) + 0.003 * sin(xz.y * 14.0 - t * 2.1 + xz.x * 5.0);
  // where bubbles break it: rings going out from the straw, and a chop across them
  if (u.blow.x > 0.002) {
    let r = length(xz - u.blow.zw);
    h += u.blow.x * exp(-r * 3.6) * (0.012 * sin(r * 46.0 - t * 11.0) + 0.013 * sin(xz.x * 31.0 + t * 9.0) * sin(xz.y * 29.0 - t * 10.0));
  }
  return h;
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
  var thin = vec3f(0.0);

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
      // through the base: the flatfish that lies under the sand, its eyes against the glass
      let A = u.fish[6];
      if (nCut.y < -0.5 && A.w > 0.0) {
        let q = fishLocal(vec3f(p.x, A.y, p.z), 2);
        if (length(q) < 0.3) {
          let d = sdFlat(q, u.fish[8]) / 0.7;
          let there = smoothstep(0.20, 0.08, A.y);
          let skin = flatSkin(vec3f(q.x, -0.02, q.z));
          // the hollow it has pressed, then the fish itself, a few grains still on it
          alb *= 1.0 - 0.30 * there * smoothstep(0.035, 0.0, d);
          alb = mix(alb, skin.alb, there * smoothstep(0.003, -0.003, d) * (0.82 + 0.18 * smoothstep(0.75, 0.6, g)));
          glow = skin.glow * there * step(d, 0.0);
        }
      }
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
    alb = strawColor(strawLocal(p));
    gloss = 0.6;
    shin = 70.0;
  } else if (id < ID_FISH + 0.5) {
    // whichever is nearest
    var fi = 0;
    var best = 1e9;
    for (var i = 0; i < FISH_N; i++) {
      let A = u.fish[i * 3];
      if (A.w <= 0.0) { continue; }
      let dd = length(p - A.xyz) / A.w;
      if (dd < best) {
        best = dd;
        fi = i;
      }
    }
    let skin = fishSkin(fishLocal(p, fi), u.fish[fi * 3 + 2].w);
    alb = skin.alb;
    gloss = skin.gloss;
    shin = skin.shin;
    glow = skin.glow;
  } else if (id < ID_BUBBLE + 0.5) {
    alb = vec3f(0.75, 0.97, 1.0);
    gloss = 1.4;
    shin = 90.0;
    glow = 0.35 + 0.9 * pow(1.0 - max(dot(n, -rd), 0.0), 2.0);
  } else if (id < ID_CLAM + 0.5) {
    let q = clamLocal(p);
    let a = u.odd.x * CLAM_GAPE;
    let m = clamTurn(q, a * 0.5);
    let qe = clamEye(m);
    // the valve this is on: above or below the middle of the gap
    var v = vec3f(q.x, -q.y, q.z);
    if (m.y > 0.0) { v = clamTurn(q, a); }
    if (length(qe) < 0.0235) {
      // an eye, looking out of the mouth
      let pd = normalize(vec3f(1.0, 0.22, -0.25)) * 0.022;
      alb = mix(vec3f(1.0), vec3f(0.03, 0.03, 0.05), smoothstep(0.0165, 0.0145, length(qe - pd)));
      let glint = smoothstep(0.0065, 0.005, length(qe - pd - vec3f(0.0, 0.008, 0.004)));
      alb = mix(alb, vec3f(1.0), glint);
      glow = glint * 0.6;
      gloss = 0.9;
      shin = 120.0;
    } else if (sdEllipsoid(m, vec3f(0.076, 0.008 + 0.020 * u.odd.x, 0.086)) < 0.004) {
      // the soft of it
      alb = vec3f(1.0, 0.56, 0.50);
      gloss = 0.5;
    } else {
      let fan = vec2f(v.x - CLAM_HINGE, v.z);
      let rib = 0.5 + 0.5 * cos(atan2(fan.y, fan.x) * 13.0);
      let ring = 0.5 + 0.5 * sin(length(fan) * 150.0);
      alb = mix(vec3f(0.80, 0.62, 0.98), vec3f(1.0, 0.90, 0.97), smoothstep(0.2, 0.75, rib));
      alb *= 0.93 + 0.07 * ring;
      // inside, and along the lip, mother of pearl
      let inner = sdEllipsoid(v, CLAM_R * vec3f(0.88, 0.78, 0.88));
      alb = mix(alb, vec3f(1.0, 0.90, 0.88), smoothstep(0.006, 0.0, inner));
      gloss = 0.7;
      shin = 60.0;
    }
  } else {
    let ki = i32(id - ID_KELP + 0.5);
    let K = FUCUS[ki];
    let q = fucusLocal(p, ki);
    let c = textureSampleLevel(frondCol, linearSamp, fucus(q, K.w).uv, 0.0);
    alb = c.rgb;
    gloss = mix(0.22, 0.9, c.a);
    shin = mix(30.0, 110.0, c.a);
    // a thin blade lets the light through
    thin = alb * vec3f(1.5, 1.15, 0.6) * mix(0.9, 0.35, c.a);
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
  col += thin * sun * (max(-ndl, 0.0) * 0.9 + 0.12) / max(wrap, 0.25);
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
    let ps = strawLocal(p);
    d = min(d, sdRound2(length(ps.xz) - STRAW_R, max(H - ps.y, ps.y - STRAW_TOP), 0.004));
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
    // Light that lands close to the cup came in low, through the sand, and the sand lets nothing through:
    // its shadow is plain. The water's colour starts where the light cleared the sand at the wall
    let reach = along - sqrt(max(R0 * R0 - lat * lat, 0.0));
    let wet = smoothstep(0.15, 0.27, reach * SUN.y / length(SUN.xz));
    col = mix(mix(BG_LOW * vec3f(0.86, 0.82, 0.86), through, wet), BG_LOW, s);
    col *= 1.0 - 0.4 * exp(-max(r - R0, 0.0) * 9.0);
  }
  return col;
}

fn shadeStrawOut(p0: vec3f, rd: vec3f, cap: f32) -> vec3f {
  let p = strawLocal(p0);
  var n = normalize(vec3f(p.x, 0.0, p.z));
  var alb = strawColor(p);
  if (cap > 0.5) {
    n = vec3f(0.0, 1.0, 0.0);
    alb = mix(alb * 0.25, alb, smoothstep(STRAW_R * 0.70, STRAW_R * 0.82, length(p.xz)));
  }
  n = strawOut(n);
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
  // seen from under it the floor is not there: the cup stands on nothing, and its base shows
  if (rd.y < -0.0005 && ro.y > -0.02) {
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
      // the hair algae and the milfoil hang in the water in front of whatever the leg ends on
      let sl = slick(p, rd, h.x);
      let mf = milfoil(p, rd, h.x);
      let bl = blown(p, rd, h.x);
      var haze = vec4f(sl.rgb + (1.0 - sl.a) * mf.rgb, 1.0 - (1.0 - sl.a) * (1.0 - mf.a));
      haze = vec4f(bl.rgb + (1.0 - bl.a) * haze.rgb, 1.0 - (1.0 - bl.a) * (1.0 - haze.a));
      let sp = sandPuff(p, rd, h.x);
      haze = vec4f(sp.rgb + (1.0 - sp.a) * haze.rgb, 1.0 - (1.0 - sp.a) * (1.0 - haze.a));
      col += trans * haze.rgb;
      fog += trans * (1.0 - exp(-h.x * 0.9)) * WATER_SCATTER * 0.7 * (1.0 - 0.6 * haze.a);
      trans *= exp(-WATER_ABS * h.x) * (1.0 - haze.a);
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

// one plant alone on white, lit flat from the front: the shot the reference was taken in
fn renderStudy(ro: vec3f, rd: vec3f) -> vec3f {
  let seed = u.pad1;
  var t = 0.0;
  var hit = false;
  for (var i = 0; i < 160; i++) {
    let d = fucus(ro + rd * t, seed).d;
    if (d < 0.0005) { hit = true; break; }
    t += d;
    if (t > 12.0) { break; }
  }
  if (!hit) { return vec3f(1.0); }
  let p = ro + rd * t;
  let e = vec2f(0.0008, -0.0008);
  let n = normalize(
    e.xyy * fucus(p + e.xyy, seed).d + e.yyx * fucus(p + e.yyx, seed).d +
    e.yxy * fucus(p + e.yxy, seed).d + e.xxx * fucus(p + e.xxx, seed).d);
  let c = textureSampleLevel(frondCol, linearSamp, fucus(p, seed).uv, 0.0);
  let alb = c.rgb;
  let L = normalize(vec3f(0.35, 0.6, 0.72));
  let ndl = dot(n, L);
  var col = alb * (1.0 * clamp(ndl * 0.6 + 0.4, 0.0, 1.0) + 0.45);
  // lit from behind as well, as on a light table
  col += alb * vec3f(1.5, 1.15, 0.6) * mix(0.9, 0.35, c.a) * 0.25;
  col += mix(0.22, 0.9, c.a) * pow(max(dot(n, normalize(L - rd)), 0.0), mix(30.0, 110.0, c.a));
  return col;
}

// the stone and its tuft alone on white
fn renderStudySlick(ro: vec3f, rd: vec3f) -> vec3f {
  var t = 0.0;
  var hit = false;
  for (var i = 0; i < 90; i++) {
    let d = sdRockQ(ro + rd * t);
    if (d < 0.0005) { hit = true; break; }
    t += d;
    if (t > 12.0) { break; }
  }
  var col = vec3f(1.0);
  if (hit) {
    let p = ro + rd * t;
    let e = vec2f(0.001, -0.001);
    let n = normalize(
      e.xyy * sdRockQ(p + e.xyy) + e.yyx * sdRockQ(p + e.yyx) +
      e.yxy * sdRockQ(p + e.yxy) + e.xxx * sdRockQ(p + e.xxx));
    let alb = mix(vec3f(0.56, 0.54, 0.66), vec3f(0.74, 0.72, 0.80), noise3(p * 26.0));
    col = alb * (0.45 + 0.75 * clamp(dot(n, normalize(vec3f(0.35, 0.6, 0.72))) * 0.6 + 0.4, 0.0, 1.0));
  }
  let sl = slickRay(ro, rd, select(100.0, t, hit));
  return col * (1.0 - sl.a) + sl.rgb * 1.25;
}

// the first clump of milfoil alone on white
fn renderStudyMilfoil(ro0: vec3f, rd: vec3f) -> vec3f {
  let ro = ro0 + vec3f(MF[0].x, 0.0, MF[0].y);
  let mf = milfoil(ro, rd, 100.0);
  return vec3f(1.0) * (1.0 - mf.a) + mf.rgb;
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
  var col = vec3f(0.0);
  gJitter = fract(sin(dot(in.pos.xy, vec2f(12.9898, 78.233))) * 43758.5453);
  // in the pixel look the samples are not staggered at all: no grain, no pattern
  if (u.pixel > 0.5) { gJitter = 0.5; }
  if (u.study > 2.5) {
    col = renderStudyMilfoil(u.camPos, rd);
  } else if (u.study > 1.5) {
    col = renderStudySlick(u.camPos, rd);
  } else if (u.study > 0.5) {
    col = renderStudy(u.camPos, rd);
  } else {
    col = render(u.camPos, rd);
  }
  return vec4f(clamp(col, vec3f(0.0), vec3f(12.0)), 1.0);
}
