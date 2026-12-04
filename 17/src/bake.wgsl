// The bladderwrack frond, drawn once into an atlas of four variants (lib.wgsl goes in front of this).
// A frond is a flat strap with a rib down its middle that forks in two, three times over, with air bladders in
// pairs beside the rib and two bare lobes at every tip. The forks are folded: at each one the point is mirrored
// onto one child, so a frond's eight tips cost four straps. Every branch has its own angle and length from a hash
// of its path; the angles and lengths are picked so that no branch grows back across a fold.
// Out: the distance to the outline and the half thickness there (geo), the colour and the bladders (col).

struct BakeVs {
  @builtin(position) pos: vec4f,
  @location(0) uv: vec2f,
};

@vertex
fn vs_bake(@builtin(vertex_index) vid: u32) -> BakeVs {
  var p = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0));
  var o: BakeVs;
  o.pos = vec4f(p[vid], 0.0, 1.0);
  o.uv = vec2f(p[vid].x * 0.5 + 0.5, 0.5 - p[vid].y * 0.5);
  return o;
}

struct Frond {
  d: f32,        // to the outline, in the frond's plane
  thick: f32,    // half thickness: the blade, its rib, a bladder's dome
  bladder: f32,  // 0 blade, 1 bladder
  lvl: f32,      // 0 at the root, 1 at the tips
  across: f32,   // -1..1 over the strap
  v: f32,        // the branch's own random
};

fn frond(q0: vec2f, seed: f32) -> Frond {
  var o: Frond;
  o.thick = 0.003;
  o.bladder = 0.0;
  o.lvl = 0.0;
  o.across = 0.0;
  o.v = 0.5;
  var q = q0;
  var bid = 1.0;
  var d = 1e3;
  for (var i = 0; i < 4; i++) {
    var h = hash11(seed * 3.3 + 1.0);
    var h2 = hash11(seed * 5.9 + 2.0);
    if (i > 0) {
      bid = bid * 2.0 + step(0.0, q.x);
      h = hash11(bid * 1.37 + seed * 13.1);
      h2 = hash11(bid * 2.71 + seed * 7.3 + 3.0);
      q.x = abs(q.x);
      // the fork: half its angle
      var ang = 0.39 + 0.08 * h;
      if (i == 2) { ang = 0.32 + 0.06 * h; }
      if (i == 3) { ang = 0.27 + 0.08 * h; }
      q = rot2(q, -ang);
    }
    var len = 0.185 + 0.05 * h2;
    if (i == 0) { len = 0.11 + 0.05 * h2; }
    if (i == 3) { len = 0.095 + 0.055 * h2; }
    // an uneven outline: the strap is never the same width twice
    var w = (0.040 + 0.006 * h) * (1.0 + 0.09 * sin(q.y * 29.0 + h * 20.0) + 0.06 * sin(q.y * 67.0 + h2 * 30.0));
    var ribH = 0.0032;
    // the first strap grows out of a thin stipe, the last two are narrow bare lobes
    if (i == 0) { w *= mix(0.22, 0.85, smoothstep(0.0, len, q.y)); }
    if (i == 3) {
      w *= 0.56 - 0.10 * smoothstep(0.0, len, q.y);
      ribH = 0.0015;
    }
    let yy = q.y - clamp(q.y, 0.0, len);
    var ds = length(vec2f(q.x, yy)) - w;
    var thick = 0.003 + ribH * exp(-q.x * q.x / 0.00005);
    var bl = 0.0;
    if (i == 1 || i == 2) {
      // bladders, in pairs up the strap, swelling past its edge. Each side of the rib has its own say:
      // a pair, a single one, or none, and no two the same size
      let gap = 0.084;
      let n = floor((len - 0.05) / gap);
      let k = clamp(round((q.y - 0.05) / gap), 0.0, max(n, 0.0));
      let hb = hash11(bid * 3.1 + k * 7.7 + seed + step(0.0, q.x) * 0.37);
      if (hb > 0.22) {
        let r = vec3f(w * 0.50, 0.036, 0.027) * (0.55 + 0.6 * hb);
        let bq = vec2f(abs(q.x) - w * 0.47, q.y - (0.05 + k * gap + (hb - 0.6) * 0.03));
        let e = length(bq / r.xy);
        bl = smoothstep(1.06, 0.86, e);
        thick = max(thick, r.z * sqrt(max(1.0 - e * e, 0.0)));
        ds = smin(ds, (e - 1.0) * min(r.x, r.y), 0.005);
      }
    }
    if (ds < d) {
      o.thick = thick;
      o.bladder = bl;
      o.lvl = (f32(i) + clamp(q.y / len, 0.0, 1.0)) / 4.0;
      o.across = q.x / w;
      o.v = h;
    }
    d = smin(d, ds, 0.014);
    q.y -= len;
  }
  o.d = d;
  return o;
}

// linear colours off the reference: red-brown where it is old and thick, mustard olive up the straps,
// yellow in the lobes, the bladders a greener, darker olive with a dark seam round each
fn frondColor(f: Frond, q: vec3f) -> vec3f {
  let n1 = noise3(q * 34.0);
  let n2 = noise3(q * 11.0 + 5.0);
  var blade = mix(vec3f(0.11, 0.035, 0.004), vec3f(0.22, 0.135, 0.009), smoothstep(0.06, 0.34, f.lvl + (n2 - 0.5) * 0.25));
  // rust where it is bruised
  blade = mix(blade, vec3f(0.30, 0.10, 0.006), smoothstep(0.62, 0.8, noise3(q * 7.0 + 11.0)) * 0.55);
  blade = mix(blade, vec3f(0.34, 0.245, 0.014), smoothstep(0.70, 0.95, f.lvl + (f.v - 0.5) * 0.12));
  blade *= 0.75 + 0.5 * n1;
  // the rib is darker, the margin thinner and lighter
  blade = mix(blade, blade * vec3f(0.6, 0.5, 0.45), exp(-f.across * f.across * 30.0) * 0.7);
  blade = mix(blade, blade * vec3f(1.5, 1.55, 2.0), smoothstep(0.5, 1.0, abs(f.across)) * 0.7);
  let olive = vec3f(0.165, 0.160, 0.014) * (0.7 + 0.6 * n1) * (0.8 + 0.45 * f.v);
  let col = mix(blade, olive, smoothstep(0.3, 0.8, f.bladder));
  let seam = 1.0 - abs(f.bladder * 2.0 - 1.0);
  return col * (1.0 - 0.32 * smoothstep(0.3, 1.0, seam));
}

struct BakeOut {
  @location(0) geo: vec4f,
  @location(1) col: vec4f,
};

@fragment
fn fs_bake(in: BakeVs) -> BakeOut {
  let t = in.uv * 2.0;
  let tile = floor(t);
  let f = fract(t);
  let q = vec2f((f.x - 0.5) * TILE_W, TILE_Y0 + f.y * TILE_H);
  let seed = 11.0 + (tile.x + tile.y * 2.0) * 17.0;
  let fr = frond(q, seed);
  var o: BakeOut;
  o.geo = vec4f(fr.d, fr.thick, 0.0, 1.0);
  o.col = vec4f(frondColor(fr, vec3f(q, seed)), fr.bladder);
  return o;
}
