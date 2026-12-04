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
