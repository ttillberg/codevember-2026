// Bloom (bright pass at quarter size, separable blur) and the composite to the screen.

@group(0) @binding(0) var linearSamp: sampler;
@group(0) @binding(1) var srcTex: texture_2d<f32>;
@group(1) @binding(0) var bloomTex: texture_2d<f32>;

struct PostVsOut {
  @builtin(position) pos: vec4f,
  @location(0) uv: vec2f,
};

@vertex
fn vs_post(@builtin(vertex_index) vid: u32) -> PostVsOut {
  var p = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0));
  let ndc = p[vid];
  var out: PostVsOut;
  out.pos = vec4f(ndc, 0.0, 1.0);
  out.uv = vec2f(ndc.x * 0.5 + 0.5, 0.5 - ndc.y * 0.5);
  return out;
}

@fragment
fn fs_extract(in: PostVsOut) -> @location(0) vec4f {
  let texel = 1.0 / vec2f(textureDimensions(srcTex));
  let c0 = textureSampleLevel(srcTex, linearSamp, in.uv + vec2f(-texel.x, -texel.y), 0.0).rgb;
  let c1 = textureSampleLevel(srcTex, linearSamp, in.uv + vec2f( texel.x, -texel.y), 0.0).rgb;
  let c2 = textureSampleLevel(srcTex, linearSamp, in.uv + vec2f(-texel.x,  texel.y), 0.0).rgb;
  let c3 = textureSampleLevel(srcTex, linearSamp, in.uv + vec2f( texel.x,  texel.y), 0.0).rgb;
  let c = clamp((c0 + c1 + c2 + c3) * 0.25, vec3f(0.0), vec3f(12.0));
  let lum = dot(c, vec3f(0.2126, 0.7152, 0.0722));
  let thresh = 1.25;
  let knee = 0.35;
  let soft = clamp(lum - thresh + knee, 0.0, 2.0 * knee);
  let contrib = max((soft * soft) / (4.0 * knee + 1e-4), lum - thresh) / max(lum, 1e-4);
  return vec4f(min(c * contrib, vec3f(4.0)), 1.0);
}

fn blur1D(uv: vec2f, dir: vec2f) -> vec3f {
  let texel = dir / vec2f(textureDimensions(srcTex));
  var sum = textureSampleLevel(srcTex, linearSamp, uv, 0.0).rgb * 0.22702703;
  sum += textureSampleLevel(srcTex, linearSamp, uv + texel * 1.38461538, 0.0).rgb * 0.31621622;
  sum += textureSampleLevel(srcTex, linearSamp, uv - texel * 1.38461538, 0.0).rgb * 0.31621622;
  sum += textureSampleLevel(srcTex, linearSamp, uv + texel * 3.23076923, 0.0).rgb * 0.07027027;
  sum += textureSampleLevel(srcTex, linearSamp, uv - texel * 3.23076923, 0.0).rgb * 0.07027027;
  return sum;
}

@fragment
fn fs_blur_h(in: PostVsOut) -> @location(0) vec4f {
  return vec4f(blur1D(in.uv, vec2f(1.6, 0.0)), 1.0);
}

@fragment
fn fs_blur_v(in: PostVsOut) -> @location(0) vec4f {
  return vec4f(blur1D(in.uv, vec2f(0.0, 1.6)), 1.0);
}

// Khronos PBR Neutral without its toe: leaves pastels where they are, only rolls the highlights off
fn neutral(c0: vec3f) -> vec3f {
  let start = 0.86;
  let desat = 0.15;
  var c = c0;
  let peak = max(c.r, max(c.g, c.b));
  if (peak < start) { return c; }
  let d = 1.0 - start;
  let newPeak = 1.0 - d * d / (peak + d - start);
  c *= newPeak / peak;
  let g = 1.0 - 1.0 / (desat * (peak - newPeak) + 1.0);
  return mix(c, vec3f(newPeak), g);
}

@fragment
fn fs_composite(in: PostVsOut) -> @location(0) vec4f {
  let hdr = textureSampleLevel(srcTex, linearSamp, in.uv, 0.0).rgb;
  let bloom = textureSampleLevel(bloomTex, linearSamp, in.uv, 0.0).rgb;
  var col = hdr + bloom * 0.22;
  // a breath of vignette
  let v = in.uv - 0.5;
  col *= 1.0 - 0.22 * dot(v, v);
  col = neutral(col);
  col = pow(max(col, vec3f(0.0)), vec3f(1.0 / 2.2));
  // dither the soft gradients
  let n = fract(sin(dot(in.pos.xy, vec2f(12.9898, 78.233))) * 43758.5453);
  col += (n - 0.5) / 255.0;
  return vec4f(col, 1.0);
}

// The pixel look (?px) is the small frame scaled up hard-edged and nothing more. ?px&pal adds this: every
// pixel is given the nearest of a few colours. The colours are the scene's own: most were taken out of
// frames of it (ffmpeg's palettegen over the inside of the cup, a little more saturated than it is), the
// first sixteen by hand: the bladderwrack's ochres (or its bladders borrow the fish's orange), the room,
// the straw, the fish. With pal=dither a pixel is nudged by an ordered dither before the choice, so where
// a slope falls between two colours they weave, and where it does not the colour lies flat.
const PAL_N: i32 = 35;
const PAL = array<vec3f, 35>(
  vec3f(0.690, 0.541, 0.227),
  vec3f(0.824, 0.678, 0.333),
  vec3f(0.965, 0.827, 0.780),
  vec3f(0.886, 0.667, 0.651),
  vec3f(0.776, 0.859, 0.878),
  vec3f(1.000, 1.000, 1.000),
  vec3f(0.961, 0.914, 0.784),
  vec3f(0.937, 0.353, 0.439),
  vec3f(0.725, 0.235, 0.333),
  vec3f(0.961, 0.604, 0.227),
  vec3f(0.847, 0.439, 0.165),
  vec3f(0.976, 0.812, 0.549),
  vec3f(0.604, 0.549, 0.918),
  vec3f(0.824, 0.784, 0.973),
  vec3f(0.145, 0.133, 0.180),
  vec3f(0.941, 0.549, 0.604),
  vec3f(0.345, 0.357, 0.239),
  vec3f(0.420, 0.435, 0.298),
  vec3f(0.420, 0.541, 0.349),
  vec3f(0.498, 0.624, 0.400),
  vec3f(0.518, 0.694, 0.545),
  vec3f(0.549, 0.533, 0.333),
  vec3f(0.616, 0.671, 0.537),
  vec3f(0.635, 0.478, 0.424),
  vec3f(0.635, 0.745, 0.384),
  vec3f(0.635, 0.773, 0.565),
  vec3f(0.635, 0.863, 0.831),
  vec3f(0.694, 0.839, 0.608),
  vec3f(0.702, 0.753, 0.635),
  vec3f(0.725, 0.698, 0.576),
  vec3f(0.796, 0.886, 0.659),
  vec3f(0.839, 0.784, 0.667),
  vec3f(0.859, 0.965, 0.886),
  vec3f(0.863, 0.639, 0.596),
  vec3f(0.882, 0.992, 0.953),
);
const WEAVE: f32 = 0.07;

fn bayer4(p: vec2f) -> f32 {
  const M = array<f32, 16>(0.0, 8.0, 2.0, 10.0, 12.0, 4.0, 14.0, 6.0, 3.0, 11.0, 1.0, 9.0, 15.0, 7.0, 13.0, 5.0);
  let i = (u32(p.y) & 3u) * 4u + (u32(p.x) & 3u);
  return (M[i] + 0.5) / 16.0;
}

fn toPalette(in: PostVsOut, weave: f32) -> vec4f {
  let hdr = textureSampleLevel(srcTex, linearSamp, in.uv, 0.0).rgb;
  let bloom = textureSampleLevel(bloomTex, linearSamp, in.uv, 0.0).rgb;
  var col = neutral(hdr + bloom * 0.22);
  col = pow(max(col, vec3f(0.0)), vec3f(1.0 / 2.2));
  // a little more colour and bite than the soft frame has, as the palette was made
  col = mix(vec3f(dot(col, vec3f(0.299, 0.587, 0.114))), col, 1.35);
  col = (col - 0.5) * 1.06 + 0.5;
  col += (bayer4(in.pos.xy) - 0.5) * weave;
  var best = PAL[0];
  var near = 1e9;
  for (var i = 0; i < PAL_N; i++) {
    let d = col - PAL[i];
    let dd = dot(d, d);
    if (dd < near) {
      near = dd;
      best = PAL[i];
    }
  }
  return vec4f(best, 1.0);
}

// ?px&pal: the palette alone, every colour flat
@fragment
fn fs_composite_pal(in: PostVsOut) -> @location(0) vec4f {
  return toPalette(in, 0.0);
}

// ?px&pal=dither: and the weave between neighbouring colours
@fragment
fn fs_composite_dither(in: PostVsOut) -> @location(0) vec4f {
  return toPalette(in, WEAVE);
}
